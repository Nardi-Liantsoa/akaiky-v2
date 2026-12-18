package mg.nosytech.akaiky

import android.app.Activity
import android.app.ActivityManager
import android.app.AlarmManager
import android.app.PendingIntent
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.telephony.TelephonyManager
import java.lang.ref.WeakReference
import android.os.UserManager
import android.provider.Settings
import android.util.Log
import android.telecom.TelecomManager

/**
 * Mode appareil dédié de l'app enfant (NAR-167), appliqué par l'app Device Owner.
 *
 * - « Armé » (posé par l'écran de l'enfant une fois le téléphone appairé, retiré s'il
 *   est retiré par le parent) : restrictions, lanceur par défaut, liste du lock task.
 * - « Verrouillé » : armé et aucune fenêtre de sortie ouverte. L'activité principale
 *   entre en lock task à chaque reprise (Kiosk.enforce depuis KioskPlugin.handleOnResume).
 * - Fenêtre de sortie (code parent) : 15 minutes au plus, fermée par une alarme qui
 *   rouvre l'app, par l'écran de l'enfant, et par tout redémarrage.
 *
 * Sans Device Owner (app installée à la main), mode simple (NAR-317) : l'app s'épingle elle-même
 * (`startLockTask()`, confirmation touchée par la garde), se désépingle pour la sortie du parent et
 * pour tout appel, et se ré-épingle ensuite (KioskPolicy.partialPin) ; aucune restriction.
 */
object Kiosk {
    // Aussi lues par AllowedApps (liste autorisée, apps cachées par nous, NAR-143).
    internal const val PREFS = "akaiky.kiosk"
    private const val RELOCK_REQUEST = 1670

    // Restrictions selon l'état (verrouillé, sortie du parent, libéré) : KioskPolicy.restrictions (NAR-215).
    private fun restrictions(state: KioskPolicy.State) = KioskPolicy.restrictions(state, Build.VERSION.SDK_INT, BuildConfig.DEBUG)

    // Écran verrouillé (NAR-215) : ni caméra, ni widgets, ni raccourcis (Android 14+) depuis l'écran
    // de verrouillage du téléphone, tant qu'il est armé. Les notifications restent (appel, SOS).
    private fun keyguardFlags(): Int {
        var flags = DevicePolicyManager.KEYGUARD_DISABLE_SECURE_CAMERA or DevicePolicyManager.KEYGUARD_DISABLE_WIDGETS_ALL
        if (Build.VERSION.SDK_INT >= 34) flags = flags or DevicePolicyManager.KEYGUARD_DISABLE_SHORTCUTS_ALL
        return flags
    }

    private fun prefs(context: Context) = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    private fun dpm(context: Context) = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
    private fun admin(context: Context) = ComponentName(context, AkaikyDeviceAdminReceiver::class.java)
    private fun home(context: Context) = ComponentName(context.packageName, "mg.nosytech.akaiky.MainActivity")

    fun isDeviceOwner(context: Context): Boolean = dpm(context).isDeviceOwnerApp(context.packageName)
    fun isArmed(context: Context): Boolean = prefs(context).getBoolean("armed", false)

    private fun bootCount(context: Context): Int =
        Settings.Global.getInt(context.contentResolver, Settings.Global.BOOT_COUNT, -1)

    private fun window(context: Context): KioskPolicy.Window? {
        val p = prefs(context)
        if (!p.contains("until")) return null
        return KioskPolicy.Window(p.getLong("start", 0), p.getLong("until", 0), p.getInt("boot", -1))
    }

    fun isUnlocked(context: Context): Boolean =
        KioskPolicy.isOpen(window(context), SystemClock.elapsedRealtime(), bootCount(context))

    /** Début (horloge monotone) de la sortie ouverte en ce moment, null si verrouillé : identifie CETTE sortie (NAR-257). */
    fun openWindowStart(context: Context): Long? = window(context)?.takeIf { isUnlocked(context) }?.startElapsed

    /** Secondes depuis l'ouverture de la sortie ouverte en ce moment (horloge monotone), null si verrouillé (NAR-257). */
    fun openedAgoS(context: Context): Long? {
        val w = window(context) ?: return null
        if (!isUnlocked(context)) return null
        return ((SystemClock.elapsedRealtime() - w.startElapsed) / 1000).coerceAtLeast(0)
    }

    /** Heure réelle (ms) de la dernière fermeture d'une sortie, pour la durée au journal (NAR-257). */
    fun closedAt(context: Context): Long? = prefs(context).getLong("closed_at", 0L).takeIf { it > 0 }

    /** Fin de la sortie en cours, en heure réelle (ms), pour l'affichage ; null si verrouillé. */
    fun unlockedUntil(context: Context): Long? {
        val w = window(context) ?: return null
        if (!isUnlocked(context)) return null
        return System.currentTimeMillis() + (w.untilElapsed - SystemClock.elapsedRealtime())
    }

    fun isInLockTask(context: Context): Boolean {
        val am = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
        return am.lockTaskModeState != ActivityManager.LOCK_TASK_MODE_NONE
    }

    fun arm(context: Context) {
        prefs(context).edit().putBoolean("armed", true).apply()
    }

    fun openWindow(context: Context, minutes: Int) {
        val w = KioskPolicy.open(SystemClock.elapsedRealtime(), bootCount(context), minutes)
        prefs(context).edit().putLong("start", w.startElapsed).putLong("until", w.untilElapsed).putInt("boot", w.boot).apply()
        scheduleRelock(context, w.untilElapsed)
    }

    fun closeWindow(context: Context) {
        // Heure de fermeture (NAR-257) : une sortie refermée par le natif (réveil `config`) pendant
        // que l'écran dort est notée au journal avec sa vraie durée, pas jusqu'au retour de l'écran.
        val p = prefs(context)
        // Seulement une sortie qui existait : un appel sans fenêtre (libération, nettoyage) ne
        // change pas l'heure de la dernière fermeture. Fenêtre déjà échue (fermée longtemps après,
        // au démarrage ou à la reprise) : son échéance, pas l'heure du nettoyage.
        val w = window(context)
        val closedAt = when {
            w == null -> null
            isUnlocked(context) -> System.currentTimeMillis()
            w.boot == bootCount(context) -> System.currentTimeMillis() - (SystemClock.elapsedRealtime() - w.untilElapsed).coerceAtLeast(0)
            else -> null
        }
        p.edit().remove("start").remove("until").remove("boot").apply { if (closedAt != null) putLong("closed_at", closedAt) }.apply()
        cancelRelock(context)
    }

    /**
     * Applique l'état voulu. Appelée à chaque reprise de l'activité, à chaque action de
     * l'écran de l'enfant, et par l'alarme de fin de sortie. À appeler sur le fil principal.
     */
    fun enforce(context: Context, activity: Activity?) {
        if (!isArmed(context)) return
        if (!isDeviceOwner(context)) { enforcePartial(context, activity); return }
        val dpm = dpm(context)
        val admin = admin(context)
        // Chaque politique isolément : un refus d'un constructeur (exception) n'empêche
        // jamais les suivantes, et surtout pas le verrou d'écran en fin de fonction.
        // Mise à jour de l'app (NAR-170) : une fenêtre d'installation abandonnée est refermée ;
        // celle que ce processus tient pour une installation en cours n'est pas reposée ici.
        safely("mise à jour") { ApkUpdate.restoreIfNeeded(context) }
        val installing = try { ApkUpdate.installAllowedNow(context) } catch (e: Exception) { false }
        // Verrouillé : tout ; sortie du parent : réglages rendus, réinitialisation et installation gardées.
        // Lu une fois : restrictions et lock task suivent la même décision, même si la sortie
        // échoit pendant l'appel.
        val unlocked = isUnlocked(context)
        val wanted = restrictions(if (unlocked) KioskPolicy.State.PARENT_WINDOW else KioskPolicy.State.LOCKED)
        for (r in wanted.add) {
            if (installing && r == UserManager.DISALLOW_INSTALL_APPS) continue
            safely("restriction $r") { dpm.addUserRestriction(admin, r) }
        }
        for (r in wanted.clear) safely("restriction levée $r") { dpm.clearUserRestriction(admin, r) }
        safely("écran verrouillé") { dpm.setKeyguardDisabledFeatures(admin, keyguardFlags()) }
        // Position rallumée si elle était coupée (Android 11+) : DISALLOW_CONFIG_LOCATION la fige
        // dans son état, et le SOS comme « Où est … ? » en ont besoin.
        if (Build.VERSION.SDK_INT >= 30) safely("position") { dpm.setLocationEnabled(admin, true) }
        // Claviers et services d'accessibilité : ceux du système seulement (liste vide = système),
        // un clavier ou un service installé ne mène ni au web ni aux réglages (NAR-215), plus la
        // garde du verrou de l'app elle-même (NAR-261).
        safely("claviers") { dpm.setPermittedInputMethods(admin, emptyList()) }
        safely("accessibilité") { dpm.setPermittedAccessibilityServices(admin, listOf(context.packageName)) }
        // Lanceur par défaut : le bouton d'accueil et le redémarrage ramènent ici (C06).
        safely("lanceur") {
            val homeFilter = IntentFilter(Intent.ACTION_MAIN).apply {
                addCategory(Intent.CATEGORY_HOME)
                addCategory(Intent.CATEGORY_DEFAULT)
            }
            dpm.addPersistentPreferredActivity(admin, homeFilter, home(context))
        }
        safely("paquets") { dpm.setLockTaskPackages(admin, lockTaskPackages(context)) }
        // Filtre des appels sortants d'Android 8–9 (NAR-169).
        safely("appels sortants") { OutgoingCalls.grant(context) }
        // Filtre des appels entrants d'Android 8–9 (NAR-172).
        safely("appels entrants") { LegacyIncomingCalls.grant(context) }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            // Accueil (sans effet : l'accueil, c'est l'app), écran d'appel entrant
            // (porté par les notifications), menu d'arrêt. Ni aperçu des apps, ni infos système.
            safely("fonctions") {
                dpm.setLockTaskFeatures(
                    admin,
                    DevicePolicyManager.LOCK_TASK_FEATURE_HOME or
                        DevicePolicyManager.LOCK_TASK_FEATURE_NOTIFICATIONS or
                        DevicePolicyManager.LOCK_TASK_FEATURE_GLOBAL_ACTIONS
                )
            }
        }
        if (unlocked) {
            safely("barre d'état") { dpm.setStatusBarDisabled(admin, false) }
            if (activity != null && isInLockTask(context)) safely("fin du lock task") { activity.stopLockTask() }
        } else {
            if (window(context) != null) closeWindow(context)
            safely("barre d'état") { dpm.setStatusBarDisabled(admin, true) }
            if (activity != null && !isInLockTask(context)) safely("lock task") { activity.startLockTask() }
        }
    }

    private inline fun safely(what: String, block: () -> Unit) {
        try { block() } catch (e: Exception) { Log.w("AkaikyKiosk", "Politique non appliquée : $what", e) }
    }

    /** Téléphone retiré par le parent : il redevient un téléphone ordinaire, réinitialisable. */
    fun disarm(context: Context, activity: Activity?) {
        prefs(context).edit().putBoolean("armed", false).apply()
        closeWindow(context)
        if (!isDeviceOwner(context)) {
            // Mode simple : l'app se désépingle elle-même, rien d'autre n'a été posé.
            clearExit(context)
            if (activity != null && isInLockTask(context)) safely("fin de l'épinglage") { activity.stopLockTask() }
            // Libéré : redevenu un téléphone ordinaire, l'administrateur d'appareil (désinstallation) est retiré.
            safely("administrateur") { dpm(context).removeActiveAdmin(admin(context)) }
            return
        }
        val dpm = dpm(context)
        val admin = admin(context)
        if (activity != null && isInLockTask(context)) safely("fin du lock task") { activity.stopLockTask() }
        safely("paquets") { dpm.setLockTaskPackages(admin, emptyArray()) }
        safely("barre d'état") { dpm.setStatusBarDisabled(admin, false) }
        safely("lanceur") { dpm.clearPackagePersistentPreferredActivities(admin, context.packageName) }
        // Apps cachées (NAR-143) : liste autorisée oubliée tout de suite, puis toutes rendues.
        safely("applications") { AllowedApps.releaseAll(context) }
        for (r in restrictions(KioskPolicy.State.RELEASED).clear) safely("restriction $r") { dpm.clearUserRestriction(admin, r) }
        safely("écran verrouillé") { dpm.setKeyguardDisabledFeatures(admin, DevicePolicyManager.KEYGUARD_DISABLE_FEATURES_NONE) }
        safely("claviers") { dpm.setPermittedInputMethods(admin, null) }
        safely("accessibilité") { dpm.setPermittedAccessibilityServices(admin, null) }
    }

    /**
     * Mode simple, « Retirer » l'épinglage (NAR-347) : verrou plus voulu, app désépinglée ; rien d'autre
     * (l'administrateur d'appareil reste, contrairement à `disarm`).
     */
    fun unarmPartial(context: Context, activity: Activity?) {
        prefs(context).edit().putBoolean("armed", false).apply()
        closeWindow(context)
        clearExit(context)
        if (activity != null && isInLockTask(context)) safely("fin de l'épinglage") { activity.stopLockTask() }
    }

    /** Mode simple : administrateur d'appareil retiré (la désinstallation redevient possible). */
    fun removeAdmin(context: Context) {
        safely("administrateur") { dpm(context).removeActiveAdmin(admin(context)) }
    }

    private fun lockTaskPackages(context: Context): Array<String> {
        val telecom = context.getSystemService(Context.TELECOM_SERVICE) as? TelecomManager
        val system = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) telecom?.systemDialerPackage else null
        val base = KioskPolicy.lockTaskPackages(
            context.packageName,
            listOf(telecom?.defaultDialerPackage, system, "com.android.server.telecom", "com.android.phone"),
        )
        // Apps autorisées par le parent (NAR-143) : lancées depuis l'écran, sans quitter le verrou ;
        // retirées pendant une plage « école » (relu à chaque enforce : début et fin de plage vus
        // par le minuteur de l'écran, plages reçues, ouverture d'app, retour au premier plan).
        return AppsPolicy.lockTaskPackages(base, AllowedApps.allowed(context), IncomingCalls.inSchool(context))
    }

    private fun relockIntent(context: Context): PendingIntent =
        PendingIntent.getBroadcast(
            context, RELOCK_REQUEST,
            Intent(context, RelockReceiver::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

    // Alarme exacte (USE_EXACT_ALARM : APK hors Play Store) : le verrou revient à l'heure,
    // même app fermée. Sans droit d'alarme exacte, alarme approchée : l'écran de l'enfant
    // et chaque reprise de l'app referment aussi la fenêtre.
    private fun scheduleRelock(context: Context, atElapsed: Long) {
        val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val pi = relockIntent(context)
        val exact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || am.canScheduleExactAlarms()
        if (exact) am.setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, atElapsed, pi)
        else am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, atElapsed, pi)
    }

    private fun cancelRelock(context: Context) {
        val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        am.cancel(relockIntent(context))
    }

    /** Applique l'état voulu depuis n'importe quel fil (passe par le fil principal). */
    fun enforceOnMain(context: Context, activity: Activity?) {
        val run = Runnable { safely("verrou") { enforce(context, activity) } }
        if (activity != null) activity.runOnUiThread(run)
        else android.os.Handler(android.os.Looper.getMainLooper()).post(run)
    }

    /** Ramène l'app au premier plan (fin de sortie) : sa reprise remet le verrou. */
    fun bringToFront(context: Context) {
        val intent = Intent(Intent.ACTION_MAIN).apply {
            component = home(context)
            addCategory(Intent.CATEGORY_HOME)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)
        }
        runCatching { context.startActivity(intent) }
    }

    // --- Mode simple (NAR-317) --------------------------------------------------------------------

    fun mode(context: Context): KioskPolicy.Mode = KioskPolicy.mode(isDeviceOwner(context))

    fun isPartial(context: Context): Boolean = mode(context) == KioskPolicy.Mode.PARTIAL

    /** Activité de l'app vue par KioskPlugin (le service du SOS et la garde n'ont pas `stopLockTask`). */
    @Volatile private var activityRef: WeakReference<Activity>? = null
    @Volatile private var activityResumed = false

    fun attach(activity: Activity?) { activityRef = activity?.let { WeakReference(it) } }
    /** Activité vivante de l'app autre que `current` (seconde instance lancée par Android, NAR-335). */
    fun otherLiveActivity(current: Activity?): Activity? = liveActivity()?.takeIf { it !== current }
    /** Fin d'une activité : détachée seulement si c'est elle qui est suivie (une plus récente reste). */
    fun detach(activity: Activity?) {
        if (activityRef?.get() !== activity) return
        activityResumed = false
        activityRef = null
    }
    fun onActivityResumed(resumed: Boolean) { activityResumed = resumed }
    private fun liveActivity(): Activity? = activityRef?.get()?.takeIf { !it.isFinishing && !it.isDestroyed }

    /** Dernier épinglage demandé par l'app (horloge monotone) : la garde ne touche la boîte qu'après lui. */
    @Volatile var pinRequestedAt = 0L
        private set
    /** Dernier essai d'épinglage encore sans réponse (0 : aucun, ou épinglage tenu depuis) : espace les essais. */
    @Volatile private var pendingPinAt = 0L

    /** Épinglage tenu (garde) : le prochain désépinglage est suivi d'un essai immédiat, sans attendre 4 s. */
    fun notePinned() { pendingPinAt = 0L }

    /** Dernière fois que la garde a ramené l'app pour l'épingler (sans `startLockTask`, donc sans boîte). */
    @Volatile private var broughtAt = 0L

    /** Sortie pour appel du mode simple, gardée avec le démarrage (horloge monotone). */
    fun exit(context: Context): KioskPolicy.Exit {
        val p = prefs(context)
        val reason = runCatching { KioskPolicy.Exit.valueOf(p.getString("exit", null) ?: "NONE") }.getOrDefault(KioskPolicy.Exit.NONE)
        return KioskPolicy.activeExit(reason, p.getLong("exit_start", 0), p.getInt("exit_boot", -1), SystemClock.elapsedRealtime(), bootCount(context))
    }

    private fun beginExit(context: Context, exit: KioskPolicy.Exit) {
        prefs(context).edit().putString("exit", exit.name).putLong("exit_start", SystemClock.elapsedRealtime()).putInt("exit_boot", bootCount(context)).apply()
    }

    fun clearExit(context: Context) {
        prefs(context).edit().remove("exit").remove("exit_start").remove("exit_boot").apply()
    }

    /** Appel en cours, sonnerie comprise (Telecom, sinon téléphonie) ; null si illisible (permission). */
    fun inCall(context: Context): Boolean? {
        try {
            val telecom = context.getSystemService(Context.TELECOM_SERVICE) as? TelecomManager
            if (telecom != null) return telecom.isInCall
        } catch (e: SecurityException) {
            // READ_PHONE_STATE absente : repli sur la téléphonie (lisible sans permission avant Android 12).
        }
        return try {
            val tm = context.getSystemService(Context.TELEPHONY_SERVICE) as? TelephonyManager ?: return null
            @Suppress("DEPRECATION") (tm.callState != TelephonyManager.CALL_STATE_IDLE)
        } catch (e: Exception) { null }
    }

    fun sosActive(): Boolean = try { SosService.running?.inProgress() == true } catch (e: Exception) { false }

    /** Entrées de la règle du mode simple, lues maintenant. Un appel vu en cours consomme la sortie pour appel. */
    fun pinInputs(context: Context): KioskPolicy.PinInputs {
        val call = inCall(context)
        var exit = exit(context)
        if (exit != KioskPolicy.Exit.NONE && KioskPolicy.nextExit(exit, call) == KioskPolicy.Exit.NONE) {
            clearExit(context)
            exit = KioskPolicy.Exit.NONE
        }
        return KioskPolicy.PinInputs(isArmed(context), isUnlocked(context), isInLockTask(context), call, sosActive(), exit)
    }

    /** Verrou du mode simple : sortie du parent ou appel, désépinglée ; sinon épinglée (KioskPolicy.partialPin). */
    private fun enforcePartial(context: Context, activity: Activity?) {
        if (!isUnlocked(context) && window(context) != null) closeWindow(context)
        if (activity == null) return
        when (KioskPolicy.partialPin(pinInputs(context))) {
            // Seulement app devant (un essai sur une activité en pause échouerait et retarderait le
            // suivant) : sinon sa reprise, ou la garde, l'épingle.
            KioskPolicy.PinAction.PIN -> if (activityResumed) startPin(activity)
            KioskPolicy.PinAction.UNPIN -> safely("fin de l'épinglage") { activity.stopLockTask() }
            KioskPolicy.PinAction.NONE -> {}
        }
    }

    /** `startLockTask()` sans Device Owner : Android demande « Épingler l'application ? », la garde touche « OK ». */
    private fun startPin(activity: Activity) {
        val now = SystemClock.elapsedRealtime()
        if (!KioskPolicy.mayRetryPin(pendingPinAt, now)) return
        pinRequestedAt = now
        pendingPinAt = now
        safely("épinglage") { activity.startLockTask() }
    }

    /** Épinglage demandé par l'assistant (un appui), avant que le verrou soit voulu. */
    fun pinNow(activity: Activity) {
        pinRequestedAt = SystemClock.elapsedRealtime()
        pendingPinAt = pinRequestedAt
        activity.startLockTask()
    }

    /**
     * Ré-épinglage demandé par la garde (lecture de 200 ms) : app devant, `startLockTask()` tout de
     * suite ; sinon ramenée devant, sa reprise l'épingle (KioskPlugin.handleOnResume).
     */
    fun repin(context: Context) {
        val now = SystemClock.elapsedRealtime()
        if (!KioskPolicy.mayRetryPin(pendingPinAt, now)) return
        val activity = liveActivity()
        if (activity != null && activityResumed) {
            activity.runOnUiThread { if (KioskPolicy.partialPin(pinInputs(context)) == KioskPolicy.PinAction.PIN) startPin(activity) }
        } else {
            // Ramenée devant : sa reprise épingle aussitôt (enforce) ; pinRequestedAt n'est pas touché (aucune
            // boîte demandée), la garde ne ramène l'app qu'une fois par seconde.
            if (now - broughtAt in 0 until BRING_BACK_MS) return
            broughtAt = now
            bringToFront(context)
        }
    }

    /** Désépinglage demandé hors de l'activité (garde, appel qui sonne) : passe par elle, sur le fil principal. */
    fun unpin(context: Context) {
        val activity = liveActivity() ?: return
        activity.runOnUiThread { if (isInLockTask(context)) safely("fin de l'épinglage") { activity.stopLockTask() } }
    }

    /** Mode simple, verrou posé : un appel doit d'abord désépingler l'app (sinon ni écran d'appel ni composeur). */
    fun needsCallExit(context: Context): Boolean = isPartial(context) && isArmed(context) && !isUnlocked(context)

    private const val UNPIN_SETTLE_MS = 300L
    private const val BRING_BACK_MS = 1_000L
    /** Épinglée sans activité vivante (recréation) : l'app est ramenée, désépinglage réessayé. */
    private const val UNPIN_TRIES = 5

    /**
     * Sortie pour appel (NAR-315, règles 2 et 4) : notée d'abord (rien ne ré-épingle pendant ce temps),
     * puis désépinglage par l'activité, puis `then` sur le fil principal, 300 ms plus tard si l'app était
     * épinglée (le composeur des secours est refusé tant que l'épinglage tient). Appelable depuis un
     * service (SOS), qui n'a pas `stopLockTask()`. Hors mode simple ou sans verrou : `then` aussitôt,
     * sur le fil de l'appelant (comportement Device Owner inchangé).
     */
    fun exitForCall(context: Context, exit: KioskPolicy.Exit, then: () -> Unit) {
        if (!needsCallExit(context)) { then(); return }
        val main = Handler(Looper.getMainLooper())
        beginExit(context, exit)
        fun attempt(left: Int) {
            if (!isInLockTask(context)) { then(); return }
            val activity = liveActivity()
            if (activity != null) {
                safely("fin de l'épinglage") { activity.stopLockTask() }
                main.postDelayed(then, UNPIN_SETTLE_MS)
            } else if (left > 0) {
                // Activité en recréation, tâche encore épinglée : le composeur serait refusé sans erreur.
                bringToFront(context)
                main.postDelayed({ attempt(left - 1) }, UNPIN_SETTLE_MS)
            } else {
                Log.w("AkaikyKiosk", "Désépinglage impossible : appel lancé quand même")
                then()
            }
        }
        main.post { attempt(UNPIN_TRIES) }
    }

    /** Réglage « Épinglage d'application » ; null si illisible (clé cachée, propre au constructeur). */
    fun pinningEnabled(context: Context): Boolean? {
        for (secure in listOf(false, true)) {
            try {
                val v = if (secure) Settings.Secure.getInt(context.contentResolver, "lock_to_app_enabled")
                else Settings.System.getInt(context.contentResolver, "lock_to_app_enabled")
                return v != 0
            } catch (e: Exception) {
                // Clé absente ou refusée : essai suivant.
            }
        }
        return null
    }
}
