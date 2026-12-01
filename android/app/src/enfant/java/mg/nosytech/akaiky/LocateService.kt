package mg.nosytech.akaiky

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import java.io.IOException
import java.util.concurrent.Executors
import org.json.JSONObject

/**
 * Règles du réveil natif `locate` (NAR-258), sans Android : lecture de la demande, corps envoyé.
 * Le natif ne reçoit que `pending` (ni nom ni durée), et le serveur refuse tout relevé sans
 * demande ouverte d'un membre actuel, ou pris avant elle.
 */
object LocateWake {
    /** Relevé dû : seulement un 200 qui le dit. */
    fun pending(code: Int, body: String?): Boolean =
        code == 200 && (try { JSONObject(body ?: "").optBoolean("pending", false) } catch (e: Exception) { false })

    /**
     * Corps de POST /api/device/positions : âge du relevé plus l'attente avant l'envoi. Plus vieux
     * que ce que le serveur accepte : rien (jamais un âge rajeuni, qui le daterait faux).
     */
    fun body(r: LocationFix.Result, waitedS: Long): String? {
        val age = r.ageS + waitedS.coerceAtLeast(0)
        if (age > LocationFix.MAX_AGE_S) return null
        return JSONObject().put("lat", r.lat).put("lng", r.lng).put("accuracyM", r.accuracyM).put("ageS", age).toString()
    }

    /** Envoi accepté (200) ; refus du serveur (409 : plus de demande, relevé dépassé) : fini aussi. */
    fun sent(code: Int): Boolean = code == 200
}

/**
 * Réveil natif `locate` (NAR-258, tranche 2 de NAR-220) : « Où est Fy ? » écran éteint ou app en
 * arrière-plan. Lancé par EnfantMessagingService (push de haute priorité : Android permet alors
 * de démarrer un service au premier plan). Service court, de type `location`, avec une
 * notification « Position demandée par tes parents » (cohérente avec l'indicateur de l'écran,
 * NAR-204) : demande relue (jeton « signal de vie »), un relevé (OneFix, 20 s au plus), envoi,
 * fin. 30 s au plus en tout. Aucune position gardée ni écrite dans les journaux.
 */
class LocateService : Service() {
    private val handler = Handler(Looper.getMainLooper())
    private val io = Executors.newSingleThreadExecutor()
    private var fix: OneFix? = null
    /** Tour en cours (relu sur le fil principal seulement) ; le dernier ordre de démarrage reçu. */
    private var running = false
    private var finished = true
    private var lastStartId = 0
    /** Push reçu pendant un tour : un autre membre a pu demander après ; un tour de plus à la fin. */
    private var rerun = false
    /** Envoi du relevé parti : le plafond de durée le laisse finir (ses délais réseau le bornent). */
    private var posting = false
    /** Numéro du tour : une réponse d'un tour fini (lecture ou relevé en retard) ne touche jamais le suivant. */
    private var generation = 0
    /** Écran éteint, le processeur dort sans lui : délais et relevé n'avanceraient plus (Doze). */
    private var wake: android.os.PowerManager.WakeLock? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        lastStartId = startId
        // Toujours au premier plan dans les 5 s d'un startForegroundService (sinon Android tue l'app).
        // Refusé pendant un tour déjà au premier plan : le tour continue (jamais arrêté par ce push).
        if (!goForeground()) { if (running) rerun = true else stopSelf(startId); return START_NOT_STICKY }
        // Un tour à la fois : un push reçu pendant le relevé en demande un de plus à la fin (un autre
        // membre a pu demander après ; s'il est déjà servi, le serveur dit « pas dû »).
        if (running) { rerun = true; return START_NOT_STICKY }
        begin(intent?.getLongExtra(EXTRA_DEFER_MS, 0L) ?: 0L)
        return START_NOT_STICKY
    }

    /**
     * Un tour : demande relue, relevé, envoi. `deferMs` : app devant écran allumé au push, l'écran
     * fait d'abord le sien ; le natif ne relit qu'ensuite (déjà servi : rien ; écran éteint entre-temps : il prend le relais).
     */
    private fun begin(deferMs: Long) {
        generation++
        if (wake?.isHeld != true) {
            wake = getSystemService(android.os.PowerManager::class.java)?.newWakeLock(android.os.PowerManager.PARTIAL_WAKE_LOCK, "akaiky:locate")
                ?.apply { setReferenceCounted(false); acquire(MAX_MS + deferMs + POST_MAX_MS) }
        }
        running = true
        finished = false
        rerun = false
        posting = false
        handler.postDelayed({ if (!posting) finish("délai") }, MAX_MS + deferMs)
        if (deferMs > 0) handler.postDelayed({ if (!finished) read() }, deferMs) else read()
    }

    private fun read() {
        val gen = generation
        val current = { gen == generation && !finished }
        onIo {
            // Jeton déchiffré (Keystore) hors du fil principal.
            val base = BackgroundStatus.apiBase(this)
            val token = KeystoreTokenStore(this).read()
            if (base == null || token == null || !Kiosk.isArmed(this)) { handler.post { if (current()) finish("pas de jeton") }; return@onIo }
            val auth = mapOf("Authorization" to "Heartbeat $token")
            val due = try {
                val (code, body) = ConfigWake.http.call("GET", "$base/device/locate", auth, null, 3_000)
                if (code == 401 && KeystoreTokenStore(this).read() == token) BackgroundStatus.markNeedsToken(this)
                LocateWake.pending(code, body)
            } catch (e: IOException) { false }
            handler.post {
                // Délai passé, service arrêté ou tour suivant pendant la lecture : jamais de GPS lancé après.
                if (!current()) return@post
                if (!due) return@post finish("aucune demande")
                val f = OneFix(this, handler).also { fix = it }
                f.start(LocationFix.TIMEOUT_MS, background = true) { r, code ->
                    if (!current()) return@start
                    if (r == null) return@start finish("relevé : $code")
                    val gotAt = SystemClock.elapsedRealtime()
                    posting = true
                    // Envoi borné lui aussi (résolution DNS hors des délais de connexion).
                    handler.postDelayed({ if (gen == generation) finish("délai d'envoi") }, POST_MAX_MS)
                    onIo {
                        val body = LocateWake.body(r, (SystemClock.elapsedRealtime() - gotAt) / 1000)
                        val ok = body != null && try {
                            val code = ConfigWake.http.call("POST", "$base/device/positions", auth + ("Content-Type" to "application/json"), body, 3_000).first
                            if (code == 401 && KeystoreTokenStore(this).read() == token) BackgroundStatus.markNeedsToken(this)
                            LocateWake.sent(code)
                        } catch (e: IOException) { false }
                        handler.post { if (gen == generation) finish(if (ok) "envoyé" else "envoi refusé ou réseau") }
                    }
                }
            }
        }
    }

    /** Sur le fil réseau ; service déjà arrêté (fil fermé) : rien, sans planter le processus. */
    private fun onIo(block: () -> Unit) {
        try { io.execute(block) } catch (e: java.util.concurrent.RejectedExecutionException) { handler.post { finish("arrêté") } }
    }

    private fun finish(why: String) {
        if (finished) return
        finished = true
        running = false
        posting = false
        Log.i(TAG, "Réveil locate : $why")
        handler.removeCallbacksAndMessages(null)
        fix?.cancel()
        fix = null
        // Un autre push est arrivé pendant ce tour : la demande est relue (servie : rien).
        if (rerun) { begin(0L); return }
        releaseWake()
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        // Le dernier ordre seulement : un réveil arrivé entre-temps garde le service.
        stopSelf(lastStartId)
    }

    private fun releaseWake() {
        try { if (wake?.isHeld == true) wake?.release() } catch (e: Exception) { }
        wake = null
    }

    override fun onDestroy() {
        releaseWake()
        finished = true
        running = false
        handler.removeCallbacksAndMessages(null)
        fix?.cancel()
        io.shutdownNow()
        super.onDestroy()
    }

    private fun goForeground(): Boolean = try {
        val p = getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val title = p.getString(K_TITLE, null) ?: "Akaiky"
        val text = p.getString(K_TEXT, null) ?: DEFAULT_TEXT
        val channel = p.getString(K_CHANNEL, null) ?: DEFAULT_CHANNEL
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(CHANNEL, channel, NotificationManager.IMPORTANCE_LOW))
        val n = NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_menu_mylocation)
            .setContentTitle(title)
            .setContentText(text)
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build()
        val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION else 0
        ServiceCompat.startForeground(this, NOTIFICATION_ID, n, type)
        true
    } catch (e: Exception) {
        Log.w(TAG, "Premier plan refusé : relevé abandonné", e)
        false
    }

    companion object {
        private const val TAG = "AkaikyLocate"
        private const val CHANNEL = "position"
        private const val NOTIFICATION_ID = 4207
        const val MAX_MS = 30_000L
        private const val EXTRA_DEFER_MS = "deferMs"
        /** App devant écran allumé : l'écran a ce délai pour faire son propre relevé. */
        private const val DEFER_MS = 10_000L
        /** Envoi du relevé : au plus ce délai après son départ. */
        private const val POST_MAX_MS = 10_000L
        private const val PREFS = "akaiky.locate"
        private const val K_TITLE = "notice_title"
        private const val K_TEXT = "notice_text"
        private const val K_CHANNEL = "notice_channel"
        /** Malgache par défaut (langue première de l'app), tant que l'écran n'a pas donné le sien. */
        private const val DEFAULT_TEXT = "Angatahin\u2019ny ray aman-dreninao ny toerana misy anao"
        private const val DEFAULT_CHANNEL = "Toerana"

        /** Textes traduits par l'écran (LocationPlugin.setLocateNotice) ; vide ou trop long : ignoré. */
        fun saveNotice(context: Context, title: String?, text: String?, channel: String?) {
            val ok = { s: String? -> s != null && s.isNotBlank() && s.length <= 120 }
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                .apply { if (ok(title)) putString(K_TITLE, title) }
                .apply { if (ok(text)) putString(K_TEXT, text) }
                .apply { if (ok(channel)) putString(K_CHANNEL, channel) }.apply()
        }

        private fun locationGranted(context: Context): Boolean {
            val any = listOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
                .any { context.checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED }
            val background = Build.VERSION.SDK_INT < Build.VERSION_CODES.Q ||
                context.checkSelfPermission(Manifest.permission.ACCESS_BACKGROUND_LOCATION) == PackageManager.PERMISSION_GRANTED
            return any && background
        }

        /** Écran allumé et app devant : l'écran fait lui-même le relevé (locateWatch) ; le natif s'abstient. */
        private fun screenHandles(context: Context): Boolean {
            val power = context.getSystemService(android.os.PowerManager::class.java)
            val info = android.app.ActivityManager.RunningAppProcessInfo()
            android.app.ActivityManager.getMyMemoryState(info)
            return power?.isInteractive == true && info.importance == android.app.ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND
        }

        /** Push `locate` reçu : service au premier plan (exemption d'un push de haute priorité). */
        fun start(context: Context) {
            if (!Kiosk.isArmed(context)) return
            // Comme l'écran : rien pendant un SOS (il a ses propres relevés).
            if (SosService.running?.inProgress() == true) return
            // Position, y compris en arrière-plan, accordée AVANT le premier plan de type `location`.
            val missing = listOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION).any {
                context.checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED
            } || (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q &&
                context.checkSelfPermission(Manifest.permission.ACCESS_BACKGROUND_LOCATION) != PackageManager.PERMISSION_GRANTED)
            if (missing) OneFix(context.applicationContext).grant(background = true)
            // Toujours pas accordée : jamais de service de type `location` (son premier plan serait
            // refusé, et un service démarré sans premier plan fait tomber l'app).
            if (!locationGranted(context)) { Log.w(TAG, "Réveil locate : position non accordée"); return }
            try {
                val defer = if (screenHandles(context)) DEFER_MS else 0L
                context.startForegroundService(Intent(context, LocateService::class.java).putExtra(EXTRA_DEFER_MS, defer))
            } catch (e: Exception) {
                // Android 12+ : démarrage refusé hors exemption (push dégradé en priorité normale).
                Log.w(TAG, "Réveil locate : service non démarré", e)
            }
        }
    }
}
