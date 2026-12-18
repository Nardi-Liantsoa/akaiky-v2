package mg.nosytech.akaiky

import android.Manifest
import android.app.AppOpsManager
import android.app.admin.DevicePolicyManager
import android.app.role.RoleManager
import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import android.telephony.PhoneStateListener
import android.telephony.TelephonyCallback
import android.telephony.TelephonyManager
import androidx.activity.result.ActivityResult
import androidx.core.content.ContextCompat
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Logger
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * Pont du mode appareil dédié (NAR-167) vers l'écran de l'enfant (src/native/kiosk.ts).
 * Le code parent est vérifié par l'écran (WebCrypto, hors ligne) ; le natif ne fait
 * qu'ouvrir une fenêtre bornée à 15 minutes et la refermer.
 */
@CapacitorPlugin(
    name = "AkaikyKiosk",
    // Étape « Permissions » de l'assistant du mode simple (NAR-317) : en Device Owner, elles sont
    // accordées d'office et rien n'est demandé.
    permissions = [
        Permission(alias = "phone", strings = [Manifest.permission.CALL_PHONE, Manifest.permission.READ_PHONE_STATE, Manifest.permission.ANSWER_PHONE_CALLS, Manifest.permission.READ_CALL_LOG]),
        Permission(alias = "sms", strings = [Manifest.permission.SEND_SMS]),
        Permission(alias = "location", strings = [Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION]),
        Permission(alias = "background", strings = [Manifest.permission.ACCESS_BACKGROUND_LOCATION]),
        Permission(alias = "notifications", strings = [Manifest.permission.POST_NOTIFICATIONS]),
        Permission(alias = "outgoing", strings = [Manifest.permission.PROCESS_OUTGOING_CALLS]),
    ]
)
class KioskPlugin : Plugin() {
    /** Écoute des appels du mode simple : sonnerie → désépinglée, fin → ré-épinglée (sans la garde). */
    private var callWatch: Any? = null

    override fun load() {
        // Écran d'accueil accordé pendant « Tout configurer » alors que l'app tournait comme une app ordinaire :
        // Android en lance une seconde instance dans la tâche d'accueil (NAR-335, vu sur Android 14). L'ancienne
        // est fermée et le passage reprend ici (`configureRun`). Seulement dans ce cas (marqueur posé avant
        // d'ouvrir la fenêtre), jamais pendant un SOS ni sur un toucher de notification (revue du 17/12/2026).
        val other = Kiosk.otherLiveActivity(activity)
        val sosActive = SosService.running != null || SosRun.snapshot()?.optBoolean("active") == true
        val homeLaunch = activity?.intent?.hasCategory(Intent.CATEGORY_HOME) == true
        // Marqueur lu une fois : la reprise du passage est proposée à cette instance seulement.
        val marked = QueueStore.consumeRelaunch(context)
        when (ProtectionQueue.onLoad(other != null, marked, homeLaunch, sosActive)) {
            "other" -> runCatching { other?.finishAndRemoveTask() }
            "self" -> {
                if (marked) QueueStore.dropResume(context)
                runCatching { activity?.finish() }
                return
            }
        }
        Kiosk.attach(activity)
        watchCalls()
    }

    // Chaque reprise de l'app (retour d'un appel, bouton d'accueil, fin de sortie,
    // démarrage) remet l'état voulu : verrou, ou sortie encore ouverte.
    override fun handleOnResume() {
        super.handleOnResume()
        Kiosk.attach(activity)
        Kiosk.onActivityResumed(true)
        // Écoute des appels refusée au chargement (Android 12+ avant l'étape « Permissions ») : réessayée.
        if (callWatch == null) watchCalls()
        // Jamais de plantage ici : l'app est le lanceur, un plantage en boucle laisserait
        // le téléphone sans écran. Une politique refusée par le constructeur est ignorée.
        try {
            Kiosk.enforce(context, activity)
        } catch (e: Exception) {
            Logger.error("AkaikyKiosk", "Verrou non appliqué", e)
        }
        // Fenêtre recréée ou rendue par une autre app : état des barres réappliqué.
        barsHidden = null
        barsHandler.removeCallbacks(barsTick)
        barsHandler.post(barsTick)
    }

    override fun handleOnPause() {
        super.handleOnPause()
        Kiosk.onActivityResumed(false)
        barsHandler.removeCallbacks(barsTick)
    }

    // Barre d'état masquée tant que l'app est épinglée (mode simple) ou en lock task (Device Owner) :
    // elle n'est d'aucune utilité à l'enfant (volet fermé par Android pendant l'épinglage) et prend de
    // la place. Un glissement du haut la montre un instant. Android ne signale pas le début ni la fin
    // de l'épinglage : relu toutes les 500 ms, app devant seulement.
    private val barsHandler = android.os.Handler(android.os.Looper.getMainLooper())
    private var barsHidden: Boolean? = null
    private val barsTick = object : Runnable {
        override fun run() {
            syncBars()
            barsHandler.postDelayed(this, 500)
        }
    }

    private fun syncBars() {
        val act = activity ?: return
        val hide = try { Kiosk.isInLockTask(context) } catch (e: Exception) { false }
        if (hide == barsHidden) return
        barsHidden = hide
        try {
            val controller = androidx.core.view.WindowCompat.getInsetsController(act.window, act.window.decorView)
            controller.systemBarsBehavior = androidx.core.view.WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            val bars = androidx.core.view.WindowInsetsCompat.Type.statusBars()
            if (hide) controller.hide(bars) else controller.show(bars)
        } catch (e: Exception) {
            Logger.error("AkaikyKiosk", "Barre d'état non appliquée", e)
        }
    }

    override fun handleOnDestroy() {
        barsHandler.removeCallbacks(barsTick)
        Kiosk.detach(activity)
        unwatchCalls()
        queue = null
        super.handleOnDestroy()
    }

    /**
     * Mode simple (NAR-317, essai NAR-315 règles 3 et 5) : dès qu'un appel sonne, l'app se désépingle
     * (sinon l'écran de sonnerie est refusé) ; à la fin, elle se ré-épingle. Même règle que la garde
     * (KioskPolicy.partialPin), qui relit aussi toutes les 200 ms ; ici sans attendre et sans elle.
     */
    private fun watchCalls() {
        val tm = context.getSystemService(TelephonyManager::class.java) ?: return
        val onChange = {
            if (Kiosk.isPartial(context) && Kiosk.isArmed(context)) Kiosk.enforceOnMain(context, activity)
        }
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val cb = object : TelephonyCallback(), TelephonyCallback.CallStateListener {
                    override fun onCallStateChanged(state: Int) = onChange()
                }
                tm.registerTelephonyCallback(ContextCompat.getMainExecutor(context), cb)
                callWatch = cb
            } else {
                @Suppress("DEPRECATION")
                val l = object : PhoneStateListener() {
                    @Deprecated("API 31") override fun onCallStateChanged(state: Int, phoneNumber: String?) = onChange()
                }
                @Suppress("DEPRECATION") tm.listen(l, PhoneStateListener.LISTEN_CALL_STATE)
                callWatch = l
            }
        } catch (e: SecurityException) {
            // Android 12+ sans READ_PHONE_STATE : la garde relit l'état des appels toutes les 200 ms.
            callWatch = null
        }
    }

    private fun unwatchCalls() {
        val w = callWatch ?: return
        callWatch = null
        val tm = context.getSystemService(TelephonyManager::class.java) ?: return
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && w is TelephonyCallback) tm.unregisterTelephonyCallback(w)
            else if (w is PhoneStateListener) @Suppress("DEPRECATION") tm.listen(w, PhoneStateListener.LISTEN_NONE)
        } catch (e: Exception) {
            Logger.error("AkaikyKiosk", "Écoute des appels non retirée", e)
        }
    }

    private fun status(): JSObject = JSObject().apply {
        put("deviceOwner", Kiosk.isDeviceOwner(context))
        // Mode simple (NAR-317) : `partial` sans Device Owner ; réglage d'épinglage, null si illisible.
        put("mode", if (Kiosk.isPartial(context)) "partial" else "full")
        Kiosk.pinningEnabled(context)?.let { put("pinningEnabled", it) }
        put("armed", Kiosk.isArmed(context))
        put("locked", Kiosk.isInLockTask(context))
        // Garde du verrou (NAR-261) : activée par le parent dans les réglages d'accessibilité.
        put("guardEnabled", AkaikyGuardService.isEnabled(context))
        Kiosk.unlockedUntil(context)?.let { put("unlockedUntil", it) } ?: Kiosk.closedAt(context)?.let { put("closedAt", it) }
    }

    /** Applique sur le fil principal (lock task), puis répond avec l'état. */
    private fun onMain(call: PluginCall, action: () -> Unit) {
        activity.runOnUiThread {
            try {
                action()
                call.resolve(status())
            } catch (e: SecurityException) {
                call.reject("Action refusée par le système.", "not_allowed")
            } catch (e: Exception) {
                Logger.error("AkaikyKiosk", "Action du verrou en échec", e)
                call.reject("Action impossible sur ce téléphone.", "failed")
            }
        }
    }

    @PluginMethod
    fun status(call: PluginCall) = call.resolve(status())

    /** Téléphone appairé : le verrou s'applique, et à chaque reprise ensuite. */
    @PluginMethod
    fun arm(call: PluginCall) {
        // Mode simple : seul l'épinglage de l'assistant (pin) arme le verrou, une fois les étapes faites.
        if (Kiosk.isPartial(context)) {
            call.resolve(status())
            return
        }
        Kiosk.arm(context)
        // Apps non autorisées cachées dès l'armement (NAR-143), sur le fil des applications
        // (jamais le fil partagé des plugins), puis verrou et réponse depuis le fil principal.
        AllowedApps.onWorker {
            try { AllowedApps.applyHidden(context) } catch (e: Exception) { Logger.error("AkaikyKiosk", "Apps non cachées", e) }
            onMain(call) { Kiosk.enforce(context, activity) }
        }
    }

    /** Téléphone retiré par le parent : plus de verrou ni de restriction. */
    @PluginMethod
    fun disarm(call: PluginCall) = onMain(call) { Kiosk.disarm(context, activity) }

    /** Code parent vérifié par l'écran : sortie de `minutes` (15 au plus). */
    @PluginMethod
    fun unlockFor(call: PluginCall) {
        if (!Kiosk.isArmed(context)) {
            call.reject("Téléphone non verrouillé.", "not_armed")
            return
        }
        val minutes = call.getInt("minutes", KioskPolicy.MAX_UNLOCK_MINUTES) ?: KioskPolicy.MAX_UNLOCK_MINUTES
        onMain(call) {
            Kiosk.openWindow(context, minutes)
            Kiosk.enforce(context, activity)
        }
    }

    @PluginMethod
    fun lockNow(call: PluginCall) = onMain(call) {
        Kiosk.closeWindow(context)
        Kiosk.enforce(context, activity)
    }

    /**
     * Début ou fin d'une plage « école » vus par le minuteur de l'écran : l'état voulu est
     * réappliqué (liste du lock task sans, puis avec, les apps autorisées), fenêtre de sortie intacte.
     */
    @PluginMethod
    fun refresh(call: PluginCall) = onMain(call) { Kiosk.enforce(context, activity) }

    /** Réglages du téléphone, pendant une sortie seulement (sinon le lock task les bloque). */
    @PluginMethod
    fun openSettings(call: PluginCall) {
        if (Kiosk.isArmed(context) && !Kiosk.isUnlocked(context)) {
            call.reject("Téléphone verrouillé.", "locked")
            return
        }
        try {
            activity.startActivity(Intent(Settings.ACTION_SETTINGS))
            call.resolve()
        } catch (e: Exception) {
            call.reject("Réglages indisponibles.", "no_settings")
        }
    }

    @PluginMethod
    fun openGuardSettings(call: PluginCall) {
        // Réglages d'accessibilité, pour activer la garde (NAR-261) : téléphone ouvert seulement.
        if (Kiosk.isArmed(context) && !Kiosk.isUnlocked(context)) {
            call.reject("Téléphone verrouillé.", "locked")
            return
        }
        try {
            activity.startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
            call.resolve()
        } catch (e: Exception) {
            call.reject("Réglages indisponibles.", "no_settings")
        }
    }

    // --- Mode simple (NAR-317) ------------------------------------------------------------------

    /** Verrou actif (voulu et épinglé) relu au démarrage : il survit au redémarrage de l'app. */
    @PluginMethod
    fun isActive(call: PluginCall) = call.resolve(status().apply {
        put("active", Kiosk.isArmed(context) && Kiosk.isInLockTask(context))
    })

    /**
     * Épinglage en un appui (dernière étape de l'assistant) : `startLockTask()`, la garde touche « OK »
     * dans la boîte d'Android (sinon l'enfant ou le parent). Épinglée dans les 10 s : le verrou devient
     * voulu (armé) ; sinon `pinned: false`, rien n'est armé et l'écran propose le réglage et le guide.
     */
    @PluginMethod
    fun pin(call: PluginCall) {
        if (!Kiosk.isPartial(context)) {
            call.reject("Réservé au mode simple.", "not_partial")
            return
        }
        activity.runOnUiThread {
            try {
                // Depuis la sortie du parent (« Protéger ce téléphone ») : épingler vaut reverrouiller,
                // sinon la règle désépinglerait aussitôt (sortie encore ouverte).
                if (Kiosk.isUnlocked(context)) Kiosk.closeWindow(context)
                Kiosk.clearExit(context)
                Kiosk.pinNow(activity)
            } catch (e: Exception) {
                Logger.error("AkaikyKiosk", "Épinglage refusé", e)
                call.resolve(status().put("pinned", false))
                return@runOnUiThread
            }
            val handler = android.os.Handler(android.os.Looper.getMainLooper())
            val started = android.os.SystemClock.elapsedRealtime()
            val check = object : Runnable {
                override fun run() {
                    if (Kiosk.isInLockTask(context)) {
                        Kiosk.arm(context)
                        call.resolve(status().put("pinned", true))
                    } else if (android.os.SystemClock.elapsedRealtime() - started >= PIN_WAIT_MS) {
                        // Rien n'est armé ; un « OK » touché plus tard est défait par la garde (épinglée non voulue).
                        call.resolve(status().put("pinned", false))
                    } else handler.postDelayed(this, KioskPolicy.PIN_POLL_MS)
                }
            }
            handler.postDelayed(check, KioskPolicy.PIN_POLL_MS)
        }
    }

    /** Réglage « Épinglage d'application » (sinon Sécurité, sinon Réglages) : téléphone ouvert seulement. */
    @PluginMethod
    fun openPinningSettings(call: PluginCall) {
        if (Kiosk.isArmed(context) && !Kiosk.isUnlocked(context)) {
            call.reject("Téléphone verrouillé.", "locked")
            return
        }
        val tries = listOf(
            Intent().setClassName("com.android.settings", "com.android.settings.Settings\$ScreenPinningSettingsActivity"),
            Intent(Settings.ACTION_SECURITY_SETTINGS),
            Intent(Settings.ACTION_SETTINGS),
        )
        for (intent in tries) {
            try {
                activity.startActivity(intent)
                call.resolve()
                return
            } catch (e: Exception) {
                // Écran absent chez ce constructeur : essai suivant.
            }
        }
        call.reject("Réglages indisponibles.", "no_settings")
    }

    private fun granted(p: String) = ContextCompat.checkSelfPermission(context, p) == PackageManager.PERMISSION_GRANTED

    /** Permissions d'exécution du mode simple, par alias, selon la version d'Android. */
    private fun permissionAliases(): List<Pair<String, List<String>>> = buildList {
        add("phone" to listOf(Manifest.permission.CALL_PHONE, Manifest.permission.READ_PHONE_STATE, Manifest.permission.ANSWER_PHONE_CALLS, Manifest.permission.READ_CALL_LOG))
        add("sms" to listOf(Manifest.permission.SEND_SMS))
        add("location" to listOf(Manifest.permission.ACCESS_FINE_LOCATION))
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) add("notifications" to listOf(Manifest.permission.POST_NOTIFICATIONS))
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) add("outgoing" to listOf(Manifest.permission.PROCESS_OUTGOING_CALLS))
    }

    private fun backgroundLocationNeeded() = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q

    /**
     * Groupes de l'étape « Permissions » montrés ligne par ligne (NAR-330) : `calls` (appels, et sur
     * Android 8–9 le contrôle des appels sortants), `sms`, `location` (position, et « toujours » sur 10+),
     * `notifications` (13+ seulement).
     */
    private fun groupAliases(group: String): List<String> = when (group) {
        "calls" -> if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) listOf("phone", "outgoing") else listOf("phone")
        "sms" -> listOf("sms")
        "location" -> listOf("location")
        "notifications" -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) listOf("notifications") else emptyList()
        else -> emptyList()
    }

    private fun aliasGranted(alias: String): Boolean = permissionAliases().firstOrNull { it.first == alias }?.second?.all { granted(it) } ?: true

    private fun groupGranted(group: String): Boolean {
        val base = groupAliases(group).all { aliasGranted(it) }
        return if (group == "location") base && (!backgroundLocationNeeded() || granted(Manifest.permission.ACCESS_BACKGROUND_LOCATION)) else base
    }

    private fun permGroups(): List<String> = buildList {
        add("calls"); add("sms"); add("location")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) add("notifications")
    }

    private fun isDefaultHome(): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val roles = context.getSystemService(RoleManager::class.java)
            if (roles != null && roles.isRoleAvailable(RoleManager.ROLE_HOME)) return roles.isRoleHeld(RoleManager.ROLE_HOME)
        }
        val home = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
        return context.packageManager.resolveActivity(home, PackageManager.MATCH_DEFAULT_ONLY)?.activityInfo?.packageName == context.packageName
    }

    /** Android 10+ : confirmation système « Akaiky comme appli d'accueil » (rôle HOME), un appui. */
    private fun homeRoleIntent(): Intent? {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return null
        val roles = context.getSystemService(RoleManager::class.java) ?: return null
        if (!roles.isRoleAvailable(RoleManager.ROLE_HOME) || roles.isRoleHeld(RoleManager.ROLE_HOME)) return null
        return roles.createRequestRoleIntent(RoleManager.ROLE_HOME)
    }

    private fun adminActive(): Boolean {
        val dpm = context.getSystemService(DevicePolicyManager::class.java) ?: return false
        return dpm.isAdminActive(ComponentName(context, AkaikyDeviceAdminReceiver::class.java))
    }

    /**
     * « Paramètres restreints » (Android 13+, app installée hors store) : levés si la garde a pu être
     * activée, ou si l'opération d'Android les autorise ; null si illisible ou sans objet.
     */
    private fun restrictedAllowed(guard: Boolean): Boolean? {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return null
        if (guard) return true
        return restrictedMode()?.let { it == AppOpsManager.MODE_ALLOWED }
    }

    /** Mode de l'opération `access_restricted_settings` (Android 13+) ; null si illisible ou sans objet. */
    private fun restrictedMode(): Int? {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return null
        return try {
            context.getSystemService(AppOpsManager::class.java)
                ?.unsafeCheckOpNoThrow("android:access_restricted_settings", android.os.Process.myUid(), context.packageName)
        } catch (e: Exception) { null } // Lecture réservée (MANAGE_APPOPS) : le cas courant, vu sur Android 14.
    }

    /**
     * « Débloquer Android » (NAR-344) : `blocked`, `seen` (boîte montrée), `visited` (page de l'app ouverte
     * ensuite), `allowed` ; null avant Android 13. L'opération étant illisible, l'état vient des marques de
     * l'app, valables pour cette installation seulement (une mise à jour remet l'opération à zéro).
     */
    private fun restrictedState(guard: Boolean = AkaikyGuardService.isEnabled(context)): String? {
        val p = unlockPrefs()
        val valid = RestrictedUnlock.marksValid(p.getLong("installedAt", 0L), installedAt())
        return RestrictedUnlock.state(Build.VERSION.SDK_INT, restrictedMode(), guard,
            valid && p.getBoolean("dialogSeen", false), valid && p.getBoolean("visited", false))
    }

    private fun unlockPrefs() = context.applicationContext.getSharedPreferences("akaiky.unlock", android.content.Context.MODE_PRIVATE)

    // Illisible (rare) : une valeur fixe, pour que les marques comptent quand même.
    private fun installedAt(): Long = try {
        context.packageManager.getPackageInfo(context.packageName, 0).lastUpdateTime
    } catch (e: Exception) { 1L }

    /** Marque « boîte montrée » ou « page de l'app ouverte » pour cette installation. */
    private fun markUnlock(key: String) {
        val p = unlockPrefs()
        val now = installedAt()
        val e = p.edit()
        if (!RestrictedUnlock.marksValid(p.getLong("installedAt", 0L), now)) e.clear().putLong("installedAt", now)
        e.putBoolean(key, true).commit()
    }

    /**
     * Boîte « Paramètre restreint » de Réglages (activité exportée, Android 13+) : la montrer suffit à
     * faire proposer « Autoriser les paramètres restreints » dans Infos de l'appli (vu sur Android 14).
     */
    private fun restrictedDialogIntent(): Intent =
        Intent("android.settings.SHOW_RESTRICTED_SETTING_DIALOG")
            .putExtra(Intent.EXTRA_PACKAGE_NAME, context.packageName)
            .putExtra(Intent.EXTRA_UID, android.os.Process.myUid())

    private fun batteryExempt(): Boolean =
        context.getSystemService(PowerManager::class.java)?.isIgnoringBatteryOptimizations(context.packageName) == true

    /** État réel de chaque étape de l'assistant « Protéger ce téléphone », relu à chaque appel. */
    private fun protectionState(): JSObject {
        val guard = AkaikyGuardService.isEnabled(context)
        val permissions = permissionAliases().all { (_, list) -> list.all { granted(it) } } &&
            (!backgroundLocationNeeded() || granted(Manifest.permission.ACCESS_BACKGROUND_LOCATION))
        return status().apply {
            put("sdk", Build.VERSION.SDK_INT)
            put("home", isDefaultHome())
            put("guard", guard)
            put("admin", adminActive())
            put("permissions", permissions)
            restrictedAllowed(guard)?.let { put("restricted", it) }
            // « Débloquer Android » (NAR-344) : présent dans cette coque ; antérieure : absent, ancien parcours.
            restrictedState(guard)?.let { put("restrictedState", it) }
            // La protection des réglages est un réglage de « Tout configurer » (`configureAll({ guard: true })`).
            put("queueGuard", true)
            put("battery", batteryExempt())
            // Une case par groupe (NAR-330) ; coque antérieure : absent, l'écran ne montre que « Tout autoriser ».
            put("perms", JSObject().apply { permGroups().forEach { put(it, groupGranted(it)) } })
            // « Tout configurer » (NAR-335) présent dans cette coque ; antérieure : absent, bouton masqué.
            put("configureAll", true)
            // Retrait de la protection (NAR-347) présent dans cette coque ; antérieure : absent, aucun bouton.
            put("removable", true)
            // Passage interrompu par le relancement de l'app (écran d'accueil accordé) : à reprendre. Un passage
            // interrompu autrement (processus tué) n'est jamais repris seul (revue du 17/12/2026).
            if (QueueStore.resumable(context)) QueueStore.pending(context)?.let { (startedAt, touches) ->
                put("configureRun", JSObject().put("startedAt", startedAt).put("touches", touches))
            }
            // Rôles d'appel que la file proposera (même test qu'elle).
            val s = queueState()
            put("filterRoles", JSObject().put("screening", s.screeningAvailable).put("redirection", s.redirectionAvailable))
        }
    }

    @PluginMethod
    fun protection(call: PluginCall) = call.resolve(protectionState())

    /**
     * Ouvre le réglage d'une étape (téléphone ouvert seulement : pendant le verrou, la garde referme les
     * Réglages). Rend l'état relu au retour. `permissions` : demande système des permissions manquantes,
     * puis la page de l'app pour la position « toujours » (Android 11+ ne la demande plus en boîte).
     */
    @PluginMethod
    fun openProtectionStep(call: PluginCall) {
        if (Kiosk.isArmed(context) && !Kiosk.isUnlocked(context)) {
            call.reject("Téléphone verrouillé.", "locked")
            return
        }
        val step = call.getString("step")
        val appDetails = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null))
        val intent: Intent = when (step) {
            "home" -> homeRoleIntent() ?: Intent(Settings.ACTION_HOME_SETTINGS)
            "guard" -> Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)
            "admin" -> Intent(DevicePolicyManager.ACTION_ADD_DEVICE_ADMIN)
                .putExtra(DevicePolicyManager.EXTRA_DEVICE_ADMIN, ComponentName(context, AkaikyDeviceAdminReceiver::class.java))
                .putExtra(DevicePolicyManager.EXTRA_ADD_EXPLANATION, context.getString(R.string.device_admin_explanation))
            "restricted" -> appDetails
            // « Débloquer Android » (NAR-344) : la boîte d'abord (jamais vue), puis la page de l'app.
            "unlock" -> when (RestrictedUnlock.first(restrictedState())) {
                "dialog" -> {
                    try { startActivityForResult(call, restrictedDialogIntent(), "onUnlockDialog") }
                    catch (e: Exception) {
                        // Boîte absente chez ce constructeur : la tentative refusée par la liste Accessibilité. Rien
                        // n'y prouve que la boîte a été vue : aucune marque, l'état reste `blocked` (revue du 18/12/2026).
                        try { startActivityForResult(call, Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS), "onUnlockFallback") }
                        catch (e2: Exception) { call.reject("Réglages indisponibles.", "no_settings") }
                    }
                    return
                }
                "appInfo" -> {
                    try { startActivityForResult(call, appDetails, "onUnlockAppInfo") }
                    catch (e: Exception) { call.reject("Réglages indisponibles.", "no_settings") }
                    return
                }
                else -> { call.resolve(protectionState()); return }
            }
            "battery" -> @Suppress("BatteryLife") Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.fromParts("package", context.packageName, null))
            "permissions" -> {
                // Un seul groupe (ligne « Autoriser ») ou tous (« Tout autoriser »).
                val group = call.getString("group")
                val scope = if (group != null) groupAliases(group).toSet() else null
                if (group != null && group !in permGroups()) { call.reject("Groupe inconnu.", "invalid"); return }
                val wantsBackground = scope == null || group == "location"
                val missing = permissionAliases().filter { (alias, list) -> (scope == null || alias in scope) && list.any { !granted(it) } }.map { it.first }
                when {
                    missing.isNotEmpty() -> {
                        // Position accordée « pendant l'utilisation » : « toujours » demandé aussitôt après (NAR-330).
                        chainBackground = wantsBackground && "location" in missing
                        requestPermissionForAliases(missing.toTypedArray(), call, "onProtectionPermissions"); return
                    }
                    // Android 10 : la boîte « Toujours autoriser » ; 11+ : Android ouvre directement la page
                    // Position de l'app (« Autoriser tout le temps »), plus simple que la page générale.
                    wantsBackground && backgroundLocationNeeded() && !granted(Manifest.permission.ACCESS_BACKGROUND_LOCATION) -> {
                        backgroundAskedAt = android.os.SystemClock.elapsedRealtime()
                        requestPermissionForAliases(arrayOf("background"), call, "onProtectionPermissions"); return
                    }
                    // Groupe déjà accordé : rien à demander, état relu.
                    group != null -> { call.resolve(protectionState()); return }
                    else -> appDetails
                }
            }
            else -> {
                call.reject("Étape inconnue.", "invalid")
                return
            }
        }
        try {
            startActivityForResult(call, intent, "onProtectionStep")
        } catch (e: Exception) {
            // Écran absent chez ce constructeur : page de l'app, puis Réglages.
            try { startActivityForResult(call, if (step == "battery") Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS) else appDetails, "onProtectionStep") }
            catch (e2: Exception) { call.reject("Réglages indisponibles.", "no_settings") }
        }
    }

    @ActivityCallback
    private fun onProtectionStep(call: PluginCall, result: ActivityResult) = call.resolve(protectionState())

    /** Retour de la boîte (ou de son repli) : le menu est proposé, la page de l'app s'ouvre d'elle-même. */
    @ActivityCallback
    private fun onUnlockDialog(call: PluginCall, result: ActivityResult) {
        markUnlock("dialogSeen")
        if (RestrictedUnlock.afterDialog(restrictedState()) == "appInfo") {
            try {
                startActivityForResult(call, Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null)), "onUnlockAppInfo")
                return
            } catch (e: Exception) { /* page absente : état relu tel quel */ }
        }
        call.resolve(protectionState())
    }

    /** Retour du repli (liste Accessibilité) : la page de l'app, sans marque (rien ne dit que la boîte a été vue). */
    @ActivityCallback
    private fun onUnlockFallback(call: PluginCall, result: ActivityResult) {
        if (restrictedState() == "allowed") { call.resolve(protectionState()); return }
        try {
            startActivityForResult(call, Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null)), "onProtectionStep")
        } catch (e: Exception) { call.resolve(protectionState()) }
    }

    /** Retour de la page de l'app : le menu a pu être touché (la garde le confirmera en s'activant). */
    @ActivityCallback
    private fun onUnlockAppInfo(call: PluginCall, result: ActivityResult) {
        markUnlock("visited")
        call.resolve(protectionState())
    }

    // Demande « position toujours » refusée deux fois : Android répond aussitôt, sans rien montrer.
    // Réponse en moins d'une seconde et toujours refusée : la page de l'app, où l'enfant la règle à la main.
    private var backgroundAskedAt = 0L
    private var chainBackground = false

    @PermissionCallback
    private fun onProtectionPermissions(call: PluginCall) {
        if (chainBackground) {
            chainBackground = false
            if (backgroundLocationNeeded() && granted(Manifest.permission.ACCESS_FINE_LOCATION) && !granted(Manifest.permission.ACCESS_BACKGROUND_LOCATION)) {
                backgroundAskedAt = android.os.SystemClock.elapsedRealtime()
                requestPermissionForAliases(arrayOf("background"), call, "onProtectionPermissions")
                return
            }
        }
        val asked = backgroundAskedAt
        backgroundAskedAt = 0L
        val silent = asked > 0 && android.os.SystemClock.elapsedRealtime() - asked < 1_000
        if (silent && !granted(Manifest.permission.ACCESS_BACKGROUND_LOCATION)) {
            try {
                startActivityForResult(call, Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null)), "onProtectionStep")
                return
            } catch (e: Exception) { /* page absente : état relu tel quel */ }
        }
        call.resolve(protectionState())
    }


    // « Tout configurer » (NAR-335) : les fenêtres d'Android s'ouvrent l'une après l'autre depuis le natif
    // (la WebView est en pause derrière elles), une fois chacune par passage ; un refus passe au réglage
    // suivant. Règle : ProtectionQueue. Rend le bilan relu (`items`), et une estimation des touchers
    // demandés par Android (`touches`) : deux par rôle (choisir Akaiky, « Définir par défaut »), une boîte
    // par groupe de permissions manquant, deux pour « toujours » sur 11+ (choix, retour).
    private class QueueRun(val items: List<String>, val withGuard: Boolean) {
        var index = 0
        val asked = mutableSetOf<String>()
        var touches = 0
        var startedAt = 0L
        var cancelled = false
        // Fenêtre ouverte en ce moment ; gardée comme « déjà ouverte » pour une reprise seulement à son retour
        // (une fenêtre fermée par la relance de l'app, jamais revenue, est rouverte par la reprise).
        var current: String? = null
    }

    /**
     * Passage en cours gardé hors de l'activité (préférences privées) : l'écran d'accueil accordé relance
     * l'app (instance neuve) ; la nouvelle le reprend. Effacé à la fin du passage ; ignoré après 10 min.
     */
    private object QueueStore {
        private const val PREFS = "akaiky.configure"
        private const val MAX_AGE_MS = 10 * 60_000L
        private fun prefs(context: android.content.Context) = context.applicationContext.getSharedPreferences(PREFS, android.content.Context.MODE_PRIVATE)
        /** Nouveau passage ; « Refaire » garde l'heure de départ et les touchers du passage d'origine. */
        fun begin(context: android.content.Context, only: Set<String>?, startedAt: Long, touches: Int, withGuard: Boolean) {
            prefs(context).edit().clear().putLong("beganAt", System.currentTimeMillis()).putLong("startedAt", startedAt).putInt("touches", touches)
                .putString("only", only?.joinToString(",")).putBoolean("guard", withGuard).commit()
        }
        /** Passage qui comprend la protection des réglages (écran NAR-344) ; antérieur : jamais. */
        fun withGuard(context: android.content.Context): Boolean = prefs(context).getBoolean("guard", false)
        /** Fenêtres déjà ouvertes dans ce passage : la reprise ne rouvre pas une fenêtre refusée. */
        fun asked(context: android.content.Context, asked: Set<String>) { prefs(context).edit().putString("asked", ProtectionQueue.formatAsked(asked)).commit() }
        fun asked(context: android.content.Context): Set<String> = ProtectionQueue.parseAsked(prefs(context).getString("asked", null))
        /**
         * Marqueur posé juste avant d'ouvrir la fenêtre de l'écran d'accueil (qui relance l'app), levé à son
         * retour dans la même instance ou à la reprise : seule cette relance ferme l'ancienne instance et
         * reprend le passage tout seul.
         */
        fun markRelaunch(context: android.content.Context, on: Boolean) {
            prefs(context).edit().putBoolean("relaunch", on).remove("relaunchUntil").commit()
        }
        /** Écran d'accueil accordé : la relance d'Android peut suivre le retour de la fenêtre ; 10 s pour arriver. */
        fun relaunchGranted(context: android.content.Context) {
            prefs(context).edit().putLong("relaunchUntil", System.currentTimeMillis() + 10_000L).commit()
        }
        private fun relaunchMarked(context: android.content.Context): Boolean {
            val p = prefs(context)
            if (pending(context) == null || !p.getBoolean("relaunch", false)) return false
            val until = p.getLong("relaunchUntil", 0L)
            return until == 0L || System.currentTimeMillis() <= until
        }
        /** Lu au chargement d'une instance : le marqueur devient « reprise à proposer » et n'agit plus ensuite. */
        fun consumeRelaunch(context: android.content.Context): Boolean {
            val marked = relaunchMarked(context)
            prefs(context).edit().remove("relaunch").remove("relaunchUntil").putBoolean("resume", marked).commit()
            return marked
        }
        fun dropResume(context: android.content.Context) { prefs(context).edit().remove("resume").commit() }
        fun resumable(context: android.content.Context): Boolean = pending(context) != null && prefs(context).getBoolean("resume", false)
        fun touches(context: android.content.Context, touches: Int) { prefs(context).edit().putInt("touches", touches).commit() }
        fun only(context: android.content.Context): Set<String>? = prefs(context).getString("only", null)?.split(",")?.filter { it in ProtectionQueue.ORDER }?.toSet()
        fun pending(context: android.content.Context): Pair<Long, Int>? {
            val p = prefs(context)
            val at = p.getLong("startedAt", 0L)
            // Âge compté depuis ce passage (« Refaire » garde l'heure de départ d'origine, plus ancienne).
            val began = p.getLong("beganAt", at)
            if (at == 0L) return null
            if (System.currentTimeMillis() - began !in 0..MAX_AGE_MS) { clear(context); return null }
            return at to p.getInt("touches", 0)
        }
        fun clear(context: android.content.Context) { prefs(context).edit().clear().commit() }
    }
    private var queue: QueueRun? = null

    private fun queueState(): ProtectionQueue.State {
        val roles = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) context.getSystemService(RoleManager::class.java) else null
        val screening = roles?.isRoleAvailable(RoleManager.ROLE_CALL_SCREENING) == true
        val redirection = roles?.isRoleAvailable(RoleManager.ROLE_CALL_REDIRECTION) == true
        return ProtectionQueue.State(
            guard = AkaikyGuardService.isEnabled(context),
            home = isDefaultHome(),
            admin = adminActive(),
            perms = listOf("calls", "sms", "notifications").all { groupGranted(it) },
            fine = granted(Manifest.permission.ACCESS_FINE_LOCATION),
            background = !backgroundLocationNeeded() || granted(Manifest.permission.ACCESS_BACKGROUND_LOCATION),
            screeningAvailable = screening,
            screeningHeld = screening && roles?.isRoleHeld(RoleManager.ROLE_CALL_SCREENING) == true,
            redirectionAvailable = redirection,
            redirectionHeld = redirection && roles?.isRoleHeld(RoleManager.ROLE_CALL_REDIRECTION) == true,
            battery = batteryExempt(),
        )
    }

    @PluginMethod
    fun configureAll(call: PluginCall) {
        if (Kiosk.isArmed(context) && !Kiosk.isUnlocked(context)) {
            call.reject("Téléphone verrouillé.", "locked")
            return
        }
        if (queue != null) {
            call.reject("Configuration déjà en cours.", "busy")
            return
        }
        // Reprise après le relancement de l'app par l'écran d'accueil accordé (marqueur) : mêmes réglages,
        // fenêtres déjà ouvertes, touchers et heure de départ gardés.
        val wantsResume = call.getBoolean("resume") == true
        val resumed = if (wantsResume && QueueStore.resumable(context)) QueueStore.pending(context) else null
        // Reprise demandée mais plus proposée : rien n'est relancé (jamais un passage neuf qui rouvrirait tout).
        if (wantsResume && resumed == null) {
            call.reject("Aucun passage à reprendre.", "no_resume")
            return
        }
        // « Refaire » : seulement les réglages nommés (liste fermée, le reste ignoré).
        val only = if (resumed != null) QueueStore.only(context) else try {
            call.getArray("items")?.toList<Any?>()?.mapNotNull { it as? String }?.filter { it in ProtectionQueue.ORDER }?.toSet()
        } catch (e: Exception) { null }
        // Écran NAR-344 (`guard: true`) : la protection des réglages est le premier réglage de la file, une fois
        // Android débloqué (13+). Écran antérieur : garde faite à la main d'abord, jamais dans la file.
        val withGuard = if (resumed != null) QueueStore.withGuard(context) else call.getBoolean("guard") == true
        // Avec la garde dans la file, rien n'est exigé : l'opération d'Android est illisible (une app installée sans
        // restriction n'a rien à débloquer) ; une garde refusée se voit au bilan, qui renvoie au déblocage.
        // Revue du 17/12/2026 : sans protection des réglages, rien n'est enchaîné.
        if (!withGuard && !AkaikyGuardService.isEnabled(context)) {
            call.reject("Protection des réglages à faire d'abord.", "guard")
            return
        }
        val run = QueueRun(ProtectionQueue.todo(queueState(), only).filter { withGuard || it != "guard" }, withGuard)
        if (resumed != null) {
            run.touches = resumed.second
            run.startedAt = resumed.first
            run.asked += QueueStore.asked(context)
            QueueStore.dropResume(context)
        } else {
            // « Refaire » : heure de départ et touchers du passage d'origine (bornés à un jour), sinon un nouveau
            // départ à zéro (les deux ensemble : jamais des touchers gardés avec une heure neuve).
            val now = System.currentTimeMillis()
            val kept = call.getLong("startedAt")?.takeIf { it in (now - 24 * 3_600_000L)..now }
            val from = kept ?: now
            run.startedAt = from
            run.touches = if (kept != null) (call.getInt("touches") ?: 0).coerceIn(0, 500) else 0
            QueueStore.begin(context, only, from, run.touches, withGuard)
        }
        queue = run
        queueStep(call)
    }

    /** Arrêt demandé par l'écran : la fenêtre ouverte finit, aucune autre ne s'ouvre. */
    @PluginMethod
    fun cancelConfigureAll(call: PluginCall) {
        queue?.cancelled = true
        call.resolve()
    }

    private fun queueStep(call: PluginCall) {
        val run = queue
        if (run == null) {
            call.resolve(queueSummary(0, false))
            return
        }
        while (!run.cancelled && run.index < run.items.size) {
            val item = run.items[run.index]
            val action = ProtectionQueue.nextAction(item, queueState(), run.asked)
            if (action == null) {
                run.index++
                continue
            }
            run.asked += action
            run.current = action
            notifyListeners("protectionProgress", JSObject().apply {
                put("item", item)
                put("action", action)
                put("index", run.index + 1)
                put("total", run.items.size)
                queueVariant(action)?.let { put("variant", it) }
            })
            val touches = queueTouches(action)
            // Écran d'accueil : Android peut relancer l'app ; la nouvelle instance reprendra le passage.
            if (action == "home") QueueStore.markRelaunch(context, true)
            if (queueLaunch(call, action)) {
                run.touches += touches
                QueueStore.touches(context, run.touches)
                return
            }
            if (action == "home") QueueStore.markRelaunch(context, false)
            // Fenêtre absente chez ce constructeur : la suite continue.
        }
        queue = null
        QueueStore.clear(context)
        call.resolve(queueSummary(run.touches, run.withGuard).put("startedAt", run.startedAt))
    }

    /**
     * Forme de la fenêtre qui va s'ouvrir quand elle n'est pas la boîte habituelle (bandeau) : `list`, liste des
     * lanceurs (avant Android 10) ou page de liste de la batterie (boîte absente chez ce constructeur).
     */
    private fun queueVariant(action: String): String? = when (action) {
        "home" -> if (homeRoleIntent() == null) "list" else null
        "battery" -> {
            val ask = @Suppress("BatteryLife") Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.fromParts("package", context.packageName, null))
            if (ask.resolveActivity(context.packageManager) == null) "list" else null
        }
        else -> null
    }

    /** Touchers qu'Android demandera pour cette fenêtre (estimation affichée à la fin). */
    private fun queueTouches(action: String): Int = when (action) {
        "home" -> if (homeRoleIntent() == null) 1 else 2
        // Akaiky dans la liste, l'interrupteur, « Autoriser », deux retours (vu sur Android 14).
        "guard" -> 5
        "screening", "redirection" -> 2
        "background" -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) 2 else 1
        "perms" -> listOf("calls", "sms", "notifications").flatMap { groupAliases(it) }
            .flatMap { alias -> permissionAliases().firstOrNull { it.first == alias }?.second?.toList() ?: emptyList() }
            .filter { !granted(it) }
            .map { PERMISSION_DIALOG[it] ?: it }
            .distinct().size.coerceAtLeast(1)
        else -> 1
    }

    private fun queueSummary(touches: Int, withGuard: Boolean): JSObject {
        val s = queueState()
        return protectionState().apply {
            put("touches", touches)
            put("items", JSArray().apply {
                ProtectionQueue.items(s).filter { withGuard || it != "guard" }.forEach { put(JSObject().put("id", it).put("done", ProtectionQueue.done(it, s))) }
            })
        }
    }

    /** Ouvre la fenêtre d'une action ; faux si elle n'existe pas sur ce téléphone. */
    private fun queueLaunch(call: PluginCall, action: String): Boolean {
        fun start(vararg intents: Intent?): Boolean {
            for (intent in intents) {
                if (intent == null) continue
                try {
                    startActivityForResult(call, intent, "onQueueStep")
                    return true
                } catch (e: Exception) { /* essai suivant */ }
            }
            return false
        }
        val roles = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) context.getSystemService(RoleManager::class.java) else null
        return when (action) {
            "home" -> start(homeRoleIntent(), Intent(Settings.ACTION_HOME_SETTINGS))
            "guard" -> start(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
            "admin" -> start(Intent(DevicePolicyManager.ACTION_ADD_DEVICE_ADMIN)
                .putExtra(DevicePolicyManager.EXTRA_DEVICE_ADMIN, ComponentName(context, AkaikyDeviceAdminReceiver::class.java))
                .putExtra(DevicePolicyManager.EXTRA_ADD_EXPLANATION, context.getString(R.string.device_admin_explanation)))
            "battery" -> start(
                @Suppress("BatteryLife") Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.fromParts("package", context.packageName, null)),
                Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS),
            )
            "screening" -> start(roles?.createRequestRoleIntent(RoleManager.ROLE_CALL_SCREENING))
            "redirection" -> start(roles?.createRequestRoleIntent(RoleManager.ROLE_CALL_REDIRECTION))
            "perms" -> {
                val missing = listOf("calls", "sms", "notifications").flatMap { groupAliases(it) }.filter { !aliasGranted(it) }
                if (missing.isEmpty()) false
                else { requestPermissionForAliases(missing.toTypedArray(), call, "onQueuePermissions"); true }
            }
            "location" -> { requestPermissionForAliases(arrayOf("location"), call, "onQueuePermissions"); true }
            "background" -> {
                backgroundAskedAt = android.os.SystemClock.elapsedRealtime()
                requestPermissionForAliases(arrayOf("background"), call, "onQueuePermissions")
                true
            }
            else -> false
        }
    }

    @ActivityCallback
    private fun onQueueStep(call: PluginCall, result: ActivityResult) {
        queueReturned()
        queueStep(call)
    }

    /**
     * Retour d'une fenêtre : notée « déjà ouverte » pour une reprise. Écran d'accueil accordé : la relance d'Android
     * peut encore suivre (marqueur gardé 10 s) ; refusé ou autre fenêtre : plus de relance attendue.
     */
    private fun queueReturned() {
        val run = queue ?: return
        QueueStore.asked(context, run.asked)
        if (run.current == "home" && isDefaultHome()) QueueStore.relaunchGranted(context)
        else QueueStore.markRelaunch(context, false)
        run.current = null
    }

    @PermissionCallback
    private fun onQueuePermissions(call: PluginCall) {
        queueReturned()
        // « Toujours » refusée deux fois déjà : Android répond aussitôt sans rien montrer ; la page de
        // l'app, une fois, pour la régler à la main (comme l'étape « Permissions »).
        val asked = backgroundAskedAt
        backgroundAskedAt = 0L
        val run = queue
        val silent = asked > 0 && android.os.SystemClock.elapsedRealtime() - asked < 1_000
        if (run != null && silent && !granted(Manifest.permission.ACCESS_BACKGROUND_LOCATION) && "backgroundPage" !in run.asked) {
            run.asked += "backgroundPage"
            try {
                startActivityForResult(call, Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null)), "onQueueStep")
                // Autorisations › Position › « Toujours autoriser » › retour.
                run.touches += 4
                QueueStore.touches(context, run.touches)
                return
            } catch (e: Exception) { /* page absente : suite */ }
        }
        queueStep(call)
    }

    // --- Retrait de la protection (NAR-347) -----------------------------------------------------

    /**
     * Mode simple, téléphone ouvert (sortie du parent ou pas encore protégé) : retire une protection, ou
     * tout (`all`). Sans geste : épinglage (`pin`), administrateur d'appareil (`admin`), protection des
     * réglages (`guard`, qui se coupe elle-même). Avec un geste dans Android : écran d'accueil (`home`, choix
     * d'un autre), autorisations (`permissions`, page de l'app ; les rôles d'appel partent avec l'app), batterie (`battery`, liste
     * des optimisations). `all` : épinglage, administrateur et garde, sans geste ; le reste part avec la
     * désinstallation. Le relevé des pertes (EscapeReporter) est refait aussitôt, verrou levé ou ouvert :
     * aucune alerte de contournement n'en sort, ni maintenant ni au reverrouillage.
     */
    @PluginMethod
    fun removeProtection(call: PluginCall) {
        if (!Kiosk.isPartial(context)) { call.reject("Réservé au mode simple.", "not_partial"); return }
        if (Kiosk.isArmed(context) && !Kiosk.isUnlocked(context)) { call.reject("Téléphone verrouillé.", "locked"); return }
        val item = call.getString("item")
        val appDetails = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null))
        val settings: List<Intent> = when (item) {
            "all", "pin", "admin", "guard" -> {
                activity.runOnUiThread {
                    var guardAsked = false
                    try {
                        when (item) {
                            "all" -> { Kiosk.disarm(context, activity); guardAsked = AkaikyGuardService.disable() }
                            "pin" -> Kiosk.unarmPartial(context, activity)
                            "admin" -> Kiosk.removeAdmin(context)
                            "guard" -> guardAsked = AkaikyGuardService.disable()
                        }
                    } catch (e: Exception) {
                        Logger.error("AkaikyKiosk", "Retrait en échec", e)
                    }
                    EscapeReporter.checkLosses(context)
                    // `removeActiveAdmin` et `disableSelf` aboutissent un peu plus tard (diffusion traitée sur ce fil) :
                    // état relu toutes les 100 ms jusqu'à ce qu'ils soient faits, 3 s au plus.
                    val wantAdminOff = item == "all" || item == "admin"
                    val handler = android.os.Handler(android.os.Looper.getMainLooper())
                    val started = android.os.SystemClock.elapsedRealtime()
                    val check = object : Runnable {
                        override fun run() {
                            val pending = (wantAdminOff && adminActive()) || (guardAsked && AkaikyGuardService.isSwitchedOn(context))
                            if (pending && android.os.SystemClock.elapsedRealtime() - started < REMOVE_WAIT_MS) {
                                handler.postDelayed(this, REMOVE_POLL_MS); return
                            }
                            EscapeReporter.checkLosses(context)
                            call.resolve(protectionState())
                        }
                    }
                    handler.postDelayed(check, REMOVE_POLL_MS)
                }
                return
            }
            "home" -> listOf(Intent(Settings.ACTION_HOME_SETTINGS), Intent(Settings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS), Intent(Settings.ACTION_SETTINGS))
            "permissions" -> listOf(appDetails)
            "battery" -> listOf(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS), appDetails)
            else -> { call.reject("Élément inconnu.", "invalid"); return }
        }
        for (intent in settings) {
            try {
                startActivityForResult(call, intent, "onRemoveStep")
                return
            } catch (e: Exception) {
                // Écran absent chez ce constructeur : essai suivant.
            }
        }
        call.reject("Réglages indisponibles.", "no_settings")
    }

    @ActivityCallback
    private fun onRemoveStep(call: PluginCall, result: ActivityResult) {
        EscapeReporter.checkLosses(context)
        call.resolve(protectionState())
    }

    /**
     * Désinstallation d'Akaiky (NAR-347), après « Tout retirer » : boîte d'Android. Refusée verrou posé ou
     * administrateur encore actif (Android la refuserait) ; repli sur la page de l'app.
     */
    @PluginMethod
    fun uninstallSelf(call: PluginCall) {
        if (Kiosk.isArmed(context) && !Kiosk.isUnlocked(context)) { call.reject("Téléphone verrouillé.", "locked"); return }
        // Administrateur retiré à l'instant : son retrait aboutit un peu plus tard, attendu 3 s au plus.
        val handler = android.os.Handler(android.os.Looper.getMainLooper())
        val started = android.os.SystemClock.elapsedRealtime()
        handler.post(object : Runnable {
            override fun run() {
                if (!adminActive()) { openUninstall(call); return }
                if (android.os.SystemClock.elapsedRealtime() - started >= REMOVE_WAIT_MS) { call.reject("Administrateur encore actif.", "admin"); return }
                handler.postDelayed(this, REMOVE_POLL_MS)
            }
        })
    }

    private fun openUninstall(call: PluginCall) {
        val tries = listOf(
            Intent(Intent.ACTION_DELETE, Uri.fromParts("package", context.packageName, null)),
            Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null)),
        )
        for (intent in tries) {
            try {
                activity.startActivity(intent)
                call.resolve()
                return
            } catch (e: Exception) { /* essai suivant */ }
        }
        call.reject("Réglages indisponibles.", "no_settings")
    }

    // Applications autorisées (NAR-143). Lecture des paquets et des icônes sur le fil des
    // applications (AllowedApps.onWorker), réponse donnée depuis ce fil : le fil partagé des
    // plugins (SOS, appels) n'est jamais bloqué.

    /** Apps lançables proposées au parent : ni l'app, ni composeur, réglages, navigateurs… */
    @PluginMethod
    fun listLaunchableApps(call: PluginCall) = AllowedApps.onWorker {
        try {
            val apps = JSArray()
            for (a in AllowedApps.list(context)) {
                apps.put(JSObject().apply {
                    put("package", a.pkg)
                    put("label", a.label)
                    put("icon", a.icon ?: JSObject.NULL)
                    if (a.browser) put("browser", true)
                })
            }
            call.resolve(JSObject().apply { put("apps", apps) })
        } catch (e: Exception) {
            Logger.error("AkaikyKiosk", "Liste des apps en échec", e)
            call.reject("Liste des applications indisponible.", "failed")
        }
    }

    /** Liste autorisée par le parent : gardée, appliquée (apps cachées, lock task) si armé. */
    @PluginMethod
    fun applyAllowedApps(call: PluginCall) {
        val requested = try {
            call.getArray("packages")?.toList<Any?>()?.map { it as? String } ?: emptyList()
        } catch (e: Exception) {
            call.reject("Liste invalide.", "invalid")
            return
        }
        AllowedApps.onWorker { applyAllowed(call, requested) }
    }

    private fun applyAllowed(call: PluginCall, requested: List<String?>) {
        val kept: List<String>
        val hidden: Int
        try {
            kept = AllowedApps.store(context, requested)
            hidden = AllowedApps.applyHidden(context)
        } catch (e: Exception) {
            Logger.error("AkaikyKiosk", "Apps autorisées non appliquées", e)
            call.reject("Action impossible sur ce téléphone.", "failed")
            return
        }
        activity.runOnUiThread {
            // Liste du lock task relue (base + autorisées) ; jamais d'échec visible pour ça.
            try { Kiosk.enforce(context, activity) } catch (e: Exception) { Logger.error("AkaikyKiosk", "Verrou non appliqué", e) }
            call.resolve(JSObject().apply {
                put("deviceOwner", Kiosk.isDeviceOwner(context))
                put("armed", Kiosk.isArmed(context))
                put("allowed", JSArray(kept))
                put("hidden", hidden)
            })
        }
    }

    /**
     * Ouvre une app autorisée ; toute autre est refusée, quoi que demande l'écran. Pendant une
     * plage « école » (plages et fuseau reçus par AkaikyCall.setAllowed), refusée aussi.
     */
    @PluginMethod
    fun launchApp(call: PluginCall) {
        val pkg = call.getString("package")
        // Mode simple (NAR-317) : épinglée sans liste d'applications autorisées, aucune ne s'ouvre.
        if (Kiosk.isPartial(context) && Kiosk.isArmed(context)) {
            call.reject("Pas d'application en mode simple.", "partial")
            return
        }
        if (pkg != null && IncomingCalls.inSchool(context)) {
            // Plage vue ici avant l'écran : liste du lock task relue (apps autorisées retirées).
            Kiosk.enforceOnMain(context, activity)
            call.reject("Pas d'application pendant l'école.", "school")
            return
        }
        if (pkg == null || !AllowedApps.canLaunch(context, pkg)) {
            call.reject("Application non autorisée.", "not_allowed")
            return
        }
        val intent = context.packageManager.getLaunchIntentForPackage(pkg)
        if (intent == null) {
            call.reject("Application introuvable.", "not_found")
            return
        }
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        try {
            activity.startActivity(intent)
            call.resolve()
        } catch (e: Exception) {
            Logger.error("AkaikyKiosk", "Lancement refusé", e)
            call.reject("Application introuvable.", "not_found")
        }
    }

    /**
     * Plage « école » active vue par l'écran (minuteur de 60 s, à chaque tour tant que l'app
     * n'est pas devant) : liste du lock task relue (apps autorisées retirées), puis l'app revient
     * au premier plan, devant une app autorisée encore ouverte. Seulement armé, verrouillé (pas
     * pendant une sortie), plage active selon le natif, et jamais pendant un appel en cours.
     */
    @PluginMethod
    fun bringToFront(call: PluginCall) {
        val telecom = context.getSystemService(android.content.Context.TELECOM_SERVICE) as? android.telecom.TelecomManager
        val inCall = try { telecom?.isInCall == true } catch (e: SecurityException) { false }
        val school = IncomingCalls.inSchool(context)
        val bring = Kiosk.isArmed(context) && !Kiosk.isUnlocked(context) && school && !inCall
        activity.runOnUiThread {
            try { Kiosk.enforce(context, activity) } catch (e: Exception) { Logger.error("AkaikyKiosk", "Verrou non appliqué", e) }
            if (bring) Kiosk.bringToFront(context)
            call.resolve(JSObject().apply { put("brought", bring) })
        }
    }

    private companion object {
        /** Attente de l'épinglage après l'appui (boîte d'Android touchée par la garde, sinon à la main). */
        const val PIN_WAIT_MS = 10_000L
        /** Retrait (NAR-347) : relecture de l'état jusqu'à l'administrateur retiré et la garde coupée, bornée. */
        const val REMOVE_POLL_MS = 100L
        const val REMOVE_WAIT_MS = 3_000L

        /** Boîte d'Android de chaque permission (une boîte par groupe) ; les autres ont la leur. */
        val PERMISSION_DIALOG = mapOf(
            Manifest.permission.CALL_PHONE to "phone",
            Manifest.permission.READ_PHONE_STATE to "phone",
            Manifest.permission.ANSWER_PHONE_CALLS to "phone",
            Manifest.permission.PROCESS_OUTGOING_CALLS to "phone",
        )
    }
}
