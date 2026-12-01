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

    /** Corps de POST /api/device/positions : âge du relevé plus l'attente avant l'envoi, 120 s au plus. */
    fun body(r: LocationFix.Result, waitedS: Long): String =
        JSONObject().put("lat", r.lat).put("lng", r.lng).put("accuracyM", r.accuracyM)
            .put("ageS", (r.ageS + waitedS.coerceAtLeast(0)).coerceAtMost(LocationFix.MAX_AGE_S)).toString()

    /** Envoi accepté (200) ; refus du serveur (409 : plus de demande, relevé dépassé) : fini aussi. */
    fun sent(code: Int): Boolean = code == 200
}

/**
 * Réveil natif `locate` (NAR-258, tranche 2 de NAR-220) : « Où est Fy ? » écran éteint ou app en
 * arrière-plan. Lancé par EnfantMessagingService (push de haute priorité : Android permet alors
 * de démarrer un service au premier plan). Service court, de type `location`, avec une
 * notification « Position envoyée à tes parents » (cohérente avec l'indicateur de l'écran,
 * NAR-204) : demande relue (jeton « signal de vie »), un relevé (OneFix, 20 s au plus), envoi,
 * fin. 30 s au plus en tout. Aucune position gardée ni écrite dans les journaux.
 */
class LocateService : Service() {
    private val handler = Handler(Looper.getMainLooper())
    private val io = Executors.newSingleThreadExecutor()
    private var fix: OneFix? = null
    private var started = false

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (!goForeground()) { stopSelf(); return START_NOT_STICKY }
        // Un réveil à la fois : un second push pendant le relevé ne relance rien.
        if (started) return START_NOT_STICKY
        started = true
        handler.postDelayed({ finish("délai") }, MAX_MS)
        val base = BackgroundStatus.apiBase(this)
        val token = KeystoreTokenStore(this).read()
        if (base == null || token == null || !Kiosk.isArmed(this)) { finish("pas de jeton"); return START_NOT_STICKY }
        val auth = mapOf("Authorization" to "Heartbeat $token")
        io.execute {
            val due = try {
                val (code, body) = ConfigWake.http.call("GET", "$base/device/locate", auth, null, 3_000)
                if (code == 401 && KeystoreTokenStore(this).read() == token) BackgroundStatus.markNeedsToken(this)
                LocateWake.pending(code, body)
            } catch (e: IOException) { false }
            if (!due) { handler.post { finish("aucune demande") }; return@execute }
            handler.post {
                val f = OneFix(this, handler).also { fix = it }
                f.start(LocationFix.TIMEOUT_MS, background = true) { r, code ->
                    if (r == null) return@start finish("relevé : $code")
                    val gotAt = SystemClock.elapsedRealtime()
                    io.execute {
                        val ok = try {
                            val waited = (SystemClock.elapsedRealtime() - gotAt) / 1000
                            LocateWake.sent(ConfigWake.http.call("POST", "$base/device/positions", auth + ("Content-Type" to "application/json"), LocateWake.body(r, waited), 3_000).first)
                        } catch (e: IOException) { false }
                        handler.post { finish(if (ok) "envoyé" else "envoi refusé ou réseau") }
                    }
                }
            }
        }
        return START_NOT_STICKY
    }

    private var finished = false
    private fun finish(why: String) {
        if (finished) return
        finished = true
        Log.i(TAG, "Réveil locate : $why")
        handler.removeCallbacksAndMessages(null)
        fix?.cancel()
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onDestroy() {
        fix?.cancel()
        io.shutdown()
        super.onDestroy()
    }

    private fun goForeground(): Boolean = try {
        val p = getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val title = p.getString(K_TITLE, null) ?: "Akaiky"
        val text = p.getString(K_TEXT, null) ?: DEFAULT_TEXT
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(CHANNEL, title, NotificationManager.IMPORTANCE_LOW))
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
        private const val PREFS = "akaiky.locate"
        private const val K_TITLE = "notice_title"
        private const val K_TEXT = "notice_text"
        /** Malgache par défaut (langue première de l'app), tant que l'écran n'a pas donné le sien. */
        private const val DEFAULT_TEXT = "Nalefa any amin'ny ray aman-dreninao ny toerana misy anao"

        /** Texte traduit par l'écran (LocationPlugin.setLocateNotice) ; vide ou trop long : ignoré. */
        fun saveNotice(context: Context, title: String?, text: String?) {
            val ok = { s: String? -> s != null && s.isNotBlank() && s.length <= 120 }
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                .apply { if (ok(title)) putString(K_TITLE, title) }
                .apply { if (ok(text)) putString(K_TEXT, text) }.apply()
        }

        /** Push `locate` reçu : service au premier plan (exemption d'un push de haute priorité). */
        fun start(context: Context) {
            if (!Kiosk.isArmed(context)) return
            val granted = context.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
                context.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
            if (!granted) OneFix(context.applicationContext).grant(background = true)
            try {
                context.startForegroundService(Intent(context, LocateService::class.java))
            } catch (e: Exception) {
                // Android 12+ : démarrage refusé hors exemption (push dégradé en priorité normale).
                Log.w(TAG, "Réveil locate : service non démarré", e)
            }
        }
    }
}
