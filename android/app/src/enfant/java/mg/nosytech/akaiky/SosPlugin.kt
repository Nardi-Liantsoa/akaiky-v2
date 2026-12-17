package mg.nosytech.akaiky

import android.Manifest
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import androidx.activity.result.ActivityResult
import androidx.core.content.ContextCompat
import com.getcapacitor.JSObject
import com.getcapacitor.JSArray
import com.getcapacitor.Logger
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/**
 * SOS hors ligne (NAR-151), pont vers l'écran (src/native/akaikySos.ts) : lancement du
 * service (SosService.kt), annulation, état, et événements « sosUpdate » quand la WebView
 * est éveillée (sinon l'état se relit par state() à la reprise).
 */
@CapacitorPlugin(name = "AkaikySos")
class SosPlugin : Plugin() {
    companion object {
        // Écoute en cours (fil principal seulement). Arrêtée avant la sirène d'un SOS : jamais deux sons,
        // et le volume d'avant l'écoute est rendu avant que le SOS ne relève le sien.
        private var preview: Siren? = null

        fun stopPreview() {
            preview?.stop()
            preview = null
        }
    }

    // Écoute posée par CETTE instance : une instance plus récente de l'app pose la sienne (revue du 17/12/2026).
    private var sosListener: ((org.json.JSONObject) -> Unit)? = null

    override fun load() {
        val l: (org.json.JSONObject) -> Unit = { state -> notifyListeners("sosUpdate", JSObject.fromJSONObject(state)) }
        sosListener = l
        SosRun.listener = l
    }

    // Instance revenue devant (une autre a pu poser puis retirer la sienne entre-temps) : son écoute reprend.
    override fun handleOnResume() {
        super.handleOnResume()
        sosListener?.let { SosRun.listener = it }
    }

    override fun handleOnDestroy() {
        // Instance remplacée par une plus récente : son écoute et son écoute du son restent en place.
        if (SosRun.detach(sosListener)) Handler(Looper.getMainLooper()).post { stopPreview() }
        sosListener = null
    }

    /**
     * { contacts: [{ id, name, phone, position }], emergency, siren, smsWith, smsWithout,
     *   notifyTitle, notifyText, timezone }. Seuls les numéros de la liste reçue par setAllowed
     * sont gardés ; « parent » (SMS, plage « école ») et la plage elle-même sont relus ici
     * (IncomingCalls.parents, SchoolSchedule), jamais reçus de l'écran.
     *
     * Un SOS encore en cours (position, SMS, appels, secours), un lancement pas encore confirmé
     * par le service, ou un SOS gardé qui va être repris refusent un nouveau départ (`already`,
     * avec son état) : jamais deux SOS à la fois. Fini (répondu, annulé, terminé), ou gardé sans
     * signe de vie depuis 2 min (interrompu, effacé), un nouveau SOS repart de zéro.
     * `started: true` ne promet que le lancement demandé : l'écran attend l'état du service
     * (le provisoire porte `pending`) et passe à l'ancien SOS s'il ne vient pas.
     */
    @PluginMethod
    fun start(call: PluginCall) = synchronized(SosRun) { startLocked(call) }

    private fun startLocked(call: PluginCall) {
        val now = System.currentTimeMillis()
        val running = SosService.running
        var saved = SosService.persistedRun(context)
        if (saved != null && SosCascade.staleRun(saved, running != null, now)) {
            SosService.interruptPersisted(context, saved.runId)
            saved = null
        }
        val persistedLive = saved != null && running == null
        val snap = SosRun.snapshot()
        val snapInProgress = snap != null && SosCascade.snapshotInProgress(snap.optBoolean("active"), snap.optBoolean("pending"), snap.optString("status", null))
        if (SosCascade.startBlocked(running?.inProgress() == true, snapInProgress, SosRun.pendingSince, persistedLive, now)) {
            val res = JSObject().put("started", false).put("already", true)
            val state = snap ?: if (persistedLive) resumedState(saved!!.runId) else null
            state?.let { res.put("state", JSObject.fromJSONObject(it)) }
            call.resolve(res)
            return
        }
        val smsWith = call.getString("smsWith")?.take(300)
        val smsWithout = call.getString("smsWithout")?.take(300)
        if (smsWith == null || smsWithout == null) { call.reject("Textes du SMS manquants.", "invalid"); return }
        val allowed = IncomingCalls.allowed(context)
        val parents = IncomingCalls.parents(context)
        val input = call.getArray("contacts") ?: com.getcapacitor.JSArray()
        val contacts = JSONArray()
        for (i in 0 until input.length()) {
            val c = input.optJSONObject(i) ?: continue
            val phone = CallPolicy.normalize(c.optString("phone")) ?: continue
            if (!CallPolicy.isAllowed(phone, allowed)) continue
            contacts.put(JSONObject().put("id", c.optString("id")).put("name", c.optString("name").take(40))
                .put("phone", phone).put("position", c.optInt("position", i)).put("parent", CallPolicy.isAllowed(phone, parents)))
        }
        val emergency = CallPolicy.normalize(call.getString("emergency"))?.takeIf { CallPolicy.isEmergency(it) } ?: "112"
        grantAll()
        val runId = UUID.randomUUID().toString()
        val config = JSONObject()
            .put("runId", runId)
            // Heure de la demande : le service refuse un lancement reçu après le repli de l'écran.
            .put("requestedAt", now)
            .put("contacts", contacts)
            .put("emergency", emergency)
            .put("inSchool", IncomingCalls.inSchool(context))
            .put("siren", call.getBoolean("siren", false) == true)
            .put("smsWith", smsWith).put("smsWithout", smsWithout)
            .put("notifyTitle", call.getString("notifyTitle") ?: "SOS")
            .put("notifyText", call.getString("notifyText") ?: "")
            .put("timezone", call.getString("timezone") ?: "")
        // État du SOS précédent effacé ; lancement marqué en attente AVANT de démarrer le service
        // (un second départ est refusé d'ici sa confirmation) ; état provisoire tout de suite.
        SosRun.clear()
        SosRun.markPending(runId, now)
        SosRun.publish(JSONObject().put("active", true).put("status", "starting").put("pending", true)
            .put("runId", runId).put("startedAt", now))
        try {
            ContextCompat.startForegroundService(context, Intent(context, SosService::class.java).putExtra(SosService.EXTRA_CONFIG, config.toString()))
            call.resolve(JSObject().put("started", true).put("runId", runId))
        } catch (e: Exception) {
            // Service refusé : SMS sans position quand même, l'écran passe à l'appel direct.
            Logger.error("AkaikySos", "SOS non lancé", e)
            val n = SosService.sendSmsBestEffort(context, config)
            SosRun.publish(JSONObject().put("active", false).put("status", "failed").put("runId", runId).put("smsBestEffort", n))
            call.resolve(JSObject().put("started", false).put("failed", true))
        }
    }

    /**
     * « Annuler » de l'enfant ({}), ou repli de l'écran passé à l'appel direct
     * ({ runId, fallback: true }) : ce SOS-là est annulé s'il tourne, et ne sera jamais lancé
     * s'il n'est pas encore arrivé au service (jamais deux SOS à la fois).
     */
    @PluginMethod
    fun cancel(call: PluginCall) {
        val runId = call.getString("runId")
        if (call.getBoolean("fallback", false) == true && runId != null) {
            synchronized(SosRun) {
                SosService.markFallback(context, runId)
                SosRun.dropPending(runId)
            }
        }
        Handler(Looper.getMainLooper()).post {
            val service = SosService.running
            if (service != null && (runId == null || service.runId == runId)) service.onEvent(SosCascade.Event.Cancel)
        }
        call.resolve()
    }

    /**
     * Un parent a pris en charge l'alerte en ligne (NAR-254, lu par l'écran) : cascade arrêtée sans
     * couper l'appel en cours, sirène arrêtée. { runId } : ce SOS seulement ; pas encore tenu par
     * le service, la prise en charge est gardée et appliquée à son départ. Résolu après l'événement.
     */
    @PluginMethod
    fun handled(call: PluginCall) {
        val runId = call.getString("runId")
        if (runId.isNullOrEmpty()) { call.reject("runId"); return }
        SosService.markHandled(context, runId)
        Handler(Looper.getMainLooper()).post {
            val service = SosService.running
            val applies = service != null && service.runId == runId
            if (applies) service!!.onEvent(SosCascade.Event.Handled)
            call.resolve(JSObject().put("handled", applies))
        }
    }

    /**
     * Alerte en ligne de ce SOS (NAR-254) : { runId, alertId, apiBase }. Le service la relit toutes
     * les 5 s avec le jeton « signal de vie » (écran d'appel devant compris) ; gardée s'il n'a pas
     * encore démarré.
     */
    @PluginMethod
    fun watchOnline(call: PluginCall) {
        val runId = call.getString("runId")
        val alertId = SosOnlineStatus.validAlertId(call.getString("alertId"))
        val base = HeartbeatClient.validBase(call.getString("apiBase"))
        if (runId.isNullOrEmpty() || alertId == null || base == null) { call.reject("invalid"); return }
        SosService.setOnline(context, runId, alertId, base)
        Handler(Looper.getMainLooper()).post {
            val service = SosService.running
            if (service != null && service.runId == runId) service.watchOnline(base, alertId)
            call.resolve()
        }
    }

    /**
     * SOS finis dont le déroulé attend l'envoi au serveur (NAR-255) : { runs: [{ runId, ageS,
     * outcome, steps }] }. ageS : secondes écoulées depuis le début (jamais l'heure du téléphone).
     */
    @PluginMethod
    fun journal(call: PluginCall) {
        val now = System.currentTimeMillis()
        val elapsed = android.os.SystemClock.elapsedRealtime()
        val boot = SosService.bootCount(context)
        val runs = SosService.pendingRuns(context)
        val out = JSArray()
        for (i in 0 until runs.length()) {
            val r = runs.optJSONObject(i) ?: continue
            val runId = r.optString("runId")
            val sameBoot = boot >= 0 && r.optInt("boot", -1) == boot
            // Alerte ouverte après la fin du SOS (réseau revenu ensuite) : rattachée à l'envoi.
            val alertId = r.optString("alertId").takeIf { it.isNotEmpty() } ?: SosService.onlineAlertFor(context, runId)
            out.put(JSObject().put("runId", runId)
                .put("ageS", SosJournal.ageS(now, r.optLong("startedAt"), elapsed, r.optLong("startedElapsed"), sameBoot))
                .put("outcome", r.optString("outcome")).put("steps", r.optJSONArray("steps") ?: JSONArray())
                .apply { alertId?.let { put("alertId", it) } })
        }
        call.resolve(JSObject().put("runs", out))
    }

    /** Déroulé envoyé (ou refusé pour de bon) : retiré du téléphone. */
    @PluginMethod
    fun journalSent(call: PluginCall) {
        val runId = call.getString("runId")
        if (runId.isNullOrEmpty()) { call.reject("runId"); return }
        SosService.dropRun(context, runId)
        call.resolve()
    }

    // Son de la sirène (NAR-331) : choisi en mode parent seulement (téléphone ouvert), jamais
    // pendant le verrou ; l'adresse ne part jamais vers l'écran, seulement le nom du son.
    private fun phoneLocked() = Kiosk.isArmed(context) && !Kiosk.isUnlocked(context)

    private fun soundState(): JSObject =
        JSObject().put("custom", SirenSound.get(context) != null).put("title", SirenSound.title(context))
            .put("id", SirenSound.chosenId(context))

    /** Sons d'alarme du téléphone (NAR-336) : (identifiant, titre, adresse) ; l'adresse reste ici. */
    private fun alarmSounds(): List<Triple<String, String, String>> {
        val raw = ArrayList<Pair<String, String?>>()
        try {
            val rm = RingtoneManager(context)
            rm.setType(RingtoneManager.TYPE_ALARM)
            val c = rm.cursor
            try {
                while (c.moveToNext() && raw.size < SirenSound.MAX_LIST * 2) {
                    val uri = rm.getRingtoneUri(c.position)?.toString() ?: continue
                    raw.add(uri to c.getString(RingtoneManager.TITLE_COLUMN_INDEX))
                }
            } finally { c.close() }
        } catch (e: Exception) {
            Logger.warn("AkaikySos", "Sons d'alarme illisibles : ${e.javaClass.simpleName}")
        }
        return SirenSound.listed(raw)
    }

    /** Liste de l'écran « Son de la sirène SOS » : sons d'alarme (identifiant et titre) et son choisi. */
    @PluginMethod
    fun sirenSounds(call: PluginCall) {
        if (phoneLocked()) { call.reject("Téléphone verrouillé.", "locked"); return }
        val list = JSArray()
        alarmSounds().forEach { (id, title, _) -> list.put(JSObject().put("id", id).put("title", title)) }
        call.resolve(soundState().put("sounds", list))
    }

    /** Choix d'un son de la liste (copié dans le stockage privé), ou `akaiky` : la sirène d'origine. */
    @PluginMethod
    fun selectSirenSound(call: PluginCall) {
        if (phoneLocked()) { call.reject("Téléphone verrouillé.", "locked"); return }
        val id = call.getString("id")
        if (!SirenSound.validId(id) || id == SirenSound.ID_CHOSEN) { call.reject("Son inconnu.", "unknown"); return }
        if (id == SirenSound.ID_AKAIKY) { SirenSound.clear(context); call.resolve(soundState()); return }
        val found = alarmSounds().firstOrNull { it.first == id }
        if (found == null) { call.reject("Son inconnu.", "unknown"); return }
        Thread {
            val ok = SirenSound.adopt(context, found.third, found.second)
            // Verrou revenu pendant la copie : le choix reste (il ne change rien au verrou), l'écran se ferme.
            call.resolve(soundState().put("rejected", !ok))
        }.start()
    }

    /** Écoute (3 s) d'un son de la liste, de la sirène Akaiky (`akaiky`) ou du son déjà choisi (`chosen`). */
    @PluginMethod
    fun previewSirenSound(call: PluginCall) {
        if (phoneLocked()) { call.reject("Téléphone verrouillé.", "locked"); return }
        if (SosService.running != null) { call.reject("SOS en cours.", "busy"); return }
        val id = call.getString("id")
        if (!SirenSound.validId(id)) { call.reject("Son inconnu.", "unknown"); return }
        val uri = when (id) {
            SirenSound.ID_AKAIKY, SirenSound.ID_CHOSEN -> null
            else -> alarmSounds().firstOrNull { it.first == id }?.third
                ?: run { call.reject("Son inconnu.", "unknown"); return }
        }
        playPreview(call) {
            when {
                uri != null -> Siren(context, null, Uri.parse(uri))
                id == SirenSound.ID_AKAIKY -> Siren(context, null)
                else -> Siren(context)
            }
        }
    }

    @PluginMethod
    fun stopSirenPreview(call: PluginCall) {
        Handler(Looper.getMainLooper()).post { stopPreview(); call.resolve() }
    }

    private fun playPreview(call: PluginCall, make: () -> Siren) {
        val main = Handler(Looper.getMainLooper())
        main.post {
            if (SosService.running != null) { call.reject("SOS en cours.", "busy"); return@post }
            stopPreview()
            val s = make().also { it.start() }
            preview = s
            main.postDelayed({ if (preview === s) stopPreview() }, 3_000)
            call.resolve(JSObject().put("source", s.source))
        }
    }

    @PluginMethod
    fun sirenSound(call: PluginCall) = call.resolve(soundState())

    /**
     * Sélecteur de sons d'Android (sons d'alarme, avec écoute), sans « Silencieux » ni « Par défaut ».
     * Un seul type : le sélecteur de Google (Android 14) plante sur un masque (ALARM | RINGTONE).
     */
    @PluginMethod
    fun pickSirenSound(call: PluginCall) {
        if (phoneLocked()) { call.reject("Téléphone verrouillé.", "locked"); return }
        val intent = Intent(RingtoneManager.ACTION_RINGTONE_PICKER)
            .putExtra(RingtoneManager.EXTRA_RINGTONE_TYPE, RingtoneManager.TYPE_ALARM)
            .putExtra(RingtoneManager.EXTRA_RINGTONE_SHOW_SILENT, false)
            .putExtra(RingtoneManager.EXTRA_RINGTONE_SHOW_DEFAULT, false)
        try { startActivityForResult(call, intent, "onSirenPicked") }
        catch (e: Exception) { call.reject("Sélecteur de sons indisponible.", "no_picker") }
    }

    @ActivityCallback
    private fun onSirenPicked(call: PluginCall, result: ActivityResult) {
        @Suppress("DEPRECATION")
        val picked = result.data?.getParcelableExtra<Uri>(RingtoneManager.EXTRA_RINGTONE_PICKED_URI)?.toString()
        // Son refusé (adresse inattendue, illisible, trop lourd) : rien ne change, l'écran le dit.
        // Copie hors du fil principal (un son de quelques Mo).
        if (result.resultCode != android.app.Activity.RESULT_OK || picked == null) { call.resolve(soundState()); return }
        // Verrou revenu pendant le sélecteur (échéance de la sortie, reverrouillage à distance) : rien n'est retenu.
        if (phoneLocked()) { call.reject("Téléphone verrouillé.", "locked"); return }
        Thread {
            val ok = SirenSound.adopt(context, picked)
            call.resolve(soundState().put("rejected", !ok))
        }.start()
    }

    @PluginMethod
    fun resetSirenSound(call: PluginCall) {
        if (phoneLocked()) { call.reject("Téléphone verrouillé.", "locked"); return }
        SirenSound.clear(context)
        call.resolve(soundState())
    }

    // « Écouter » : 3 s de la sirène telle qu'un SOS la jouerait (volume de l'alarme au maximum, puis
    // rendu), téléphone ouvert et sans SOS en cours. Rend la source jouée (`sound` ou `synth`).
    @PluginMethod
    fun previewSiren(call: PluginCall) {
        if (phoneLocked()) { call.reject("Téléphone verrouillé.", "locked"); return }
        if (SosService.running != null) { call.reject("SOS en cours.", "busy"); return }
        playPreview(call) { Siren(context) }
    }

    /** « Appeler les secours » pendant le SOS : cascade arrêtée, composeur ouvert par le service. */
    @PluginMethod
    fun emergency(call: PluginCall) {
        val service = SosService.running
        if (service != null) Handler(Looper.getMainLooper()).post { service.onEvent(SosCascade.Event.Emergency) }
        call.resolve(JSObject().put("handled", service != null))
    }

    /**
     * Jamais un SOS montré « en cours » qui ne tourne pas : lancement jamais confirmé → « failed » ;
     * SOS gardé sans service ni signe de vie depuis 2 min, ou perdu au redémarrage → « interrupted ».
     */
    @PluginMethod
    fun state(call: PluginCall) {
        val state = synchronized(SosRun) { stateLocked(System.currentTimeMillis()) }
        call.resolve(JSObject.fromJSONObject(state))
    }

    private fun stateLocked(now: Long): JSONObject {
        val s = SosRun.snapshot()
        if (s != null) {
            if (s.optBoolean("pending") && !SosCascade.pendingLive(SosRun.pendingSince, now)) SosRun.dropPending(s.optString("runId"))
            return SosRun.snapshot() ?: s
        }
        val saved = SosService.persistedRun(context)
        if (saved != null) {
            if (SosCascade.staleRun(saved, SosService.running != null, now)) return SosService.interruptPersisted(context, saved.runId)
            // Processus tué en plein SOS, service pas encore relancé : l'écran le montre en cours.
            return resumedState(saved.runId)
        }
        SosService.takeInterrupted(context)?.let { id -> return SosService.interruptedState(id).also { SosRun.publish(it) } }
        return JSONObject().put("active", false)
    }

    private fun resumedState(runId: String): JSONObject =
        JSONObject().put("active", true).put("status", "starting").put("resumed", true).put("runId", runId)

    /**
     * Device Owner : SMS, position, état et fin d'appel, journal d'appels et notification
     * accordés d'office (même voie que CALL_PHONE dans CallPlugin), sans demande à l'enfant.
     */
    private fun grantAll() {
        val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager ?: return
        if (!dpm.isDeviceOwnerApp(context.packageName)) return
        val admin = ComponentName(context.packageName, "mg.nosytech.akaiky.AkaikyDeviceAdminReceiver")
        val permissions = buildList {
            add(Manifest.permission.SEND_SMS)
            add(Manifest.permission.ACCESS_FINE_LOCATION)
            add(Manifest.permission.ACCESS_COARSE_LOCATION)
            add(Manifest.permission.CALL_PHONE)
            add(Manifest.permission.READ_PHONE_STATE)
            add(Manifest.permission.READ_CALL_LOG)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) add(Manifest.permission.ANSWER_PHONE_CALLS)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) add(Manifest.permission.POST_NOTIFICATIONS)
        }
        for (p in permissions) {
            try {
                dpm.setPermissionGrantState(admin, context.packageName, p, DevicePolicyManager.PERMISSION_GRANT_STATE_GRANTED)
            } catch (e: Exception) {
                Logger.error("AkaikySos", "Permission non accordée : $p", e)
            }
        }
    }
}
