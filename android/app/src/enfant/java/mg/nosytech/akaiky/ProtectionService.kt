package mg.nosytech.akaiky

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.BatteryManager
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/** POST avec délai choisi, réponse réduite à son code. */
fun interface TimedPost {
    @Throws(IOException::class)
    fun post(url: String, headers: Map<String, String>, body: String, timeoutMs: Int): Int
}

/** Mode de protection du téléphone (NAR-316, NAR-319) : `full` en Device Owner, `partial` sinon. */
object Protection {
    const val FULL = "full"
    const val PARTIAL = "partial"

    fun mode(deviceOwner: Boolean): String = if (deviceOwner) FULL else PARTIAL

    /** Mode de NAR-317 (`Kiosk.mode`), en nom du serveur. */
    fun mode(context: Context): String = if (Kiosk.isPartial(context)) PARTIAL else FULL

    fun isPartial(context: Context): Boolean = try { mode(context) == PARTIAL } catch (e: Exception) { false }
}

/**
 * Ping du mode simple (NAR-319) : POST /api/device/ping, corps `{}`, jeton « signal de vie ». Une
 * seule requête par tour, aucune file : en échec, seul le suivant compte. Connexion gardée ouverte
 * entre deux pings (jamais `disconnect()`, réponse lue jusqu'au bout) : la poignée de main TLS ne se
 * refait pas toutes les 30 s, l'essentiel des données d'un ping.
 */
object Ping {
    /** Transport réel : HttpURLConnection, aucun cookie, corps de réponse lu puis rendu à la réserve. */
    val http = TimedPost { url, headers, body, timeoutMs ->
        val c = URL(url).openConnection() as HttpURLConnection
        c.requestMethod = "POST"
        c.connectTimeout = timeoutMs
        c.readTimeout = timeoutMs
        c.useCaches = false
        c.instanceFollowRedirects = false
        c.doOutput = true
        headers.forEach { (k, v) -> c.setRequestProperty(k, v) }
        try {
            c.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
            val code = c.responseCode
            (if (code >= 400) c.errorStream else c.inputStream)?.use { it.readBytes() }
            code
        } catch (e: IOException) {
            // Connexion abîmée : fermée, la suivante repart d'une neuve.
            c.disconnect()
            throw e
        }
    }

    fun send(base: String, token: String, timeoutMs: Int): SendOutcome = try {
        HeartbeatClient.outcomeOf(http.post("$base/device/ping", mapOf("Content-Type" to "application/json", "Authorization" to "Heartbeat $token"), "{}", timeoutMs))
    } catch (e: Exception) {
        SendOutcome.RETRY
    }
}

/**
 * Service permanent du mode simple (NAR-319) : protection partielle seulement (jamais en Device Owner).
 * Au premier plan, notification fixe et discrète « Akaiky protège ce téléphone » (canal « protection »,
 * importance basse, textes traduits par l'écran, ni prénom ni numéro ni position) : il garde le
 * processus en vie (garde, récepteurs) et pingue le serveur toutes les 30 s (réseau requis), qui
 * alerte la famille au bout de 2 min sans ping. À chaque tour, relevé de protection (permissions, rôles,
 * accueil, garde, administrateur) et reprise des alertes de contournement restées en échec réseau.
 * Écoute ACTION_SHUTDOWN (arrêt ou redémarrage normal) : alerte `shutdown`, attendue 4 s au plus.
 * Verrou de veille partiel tenu : sans lui, en veille profonde (Doze), le minuteur ne tourne plus ; un
 * service au premier plan garde ses verrous et son réseau en Doze.
 */
class ProtectionService : Service() {
    private var loop: ScheduledExecutorService? = null
    private var wake: PowerManager.WakeLock? = null
    private var shutdown: BroadcastReceiver? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        // L'app tourne : ce démarrage est vu ; un démarrage sans elle (mode sans échec) est signalé.
        EscapeReporter.checkBoots(this)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // Toujours au premier plan dans les 5 s d'un startForegroundService, même pour s'arrêter aussitôt.
        if (!goForeground()) { stopSelf(); return START_NOT_STICKY }
        if (!shouldRun(this)) { Log.i(TAG, "protection complète ou téléphone non surveillé : arrêt"); stopSelf(); return START_NOT_STICKY }
        if (loop == null) start()
        // Tué par le système : relancé, la notification et le ping reprennent.
        return START_STICKY
    }

    private fun battery(c: Context): Intent? = try { c.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED)) } catch (e: Exception) { null }

    private fun batteryPct(c: Context): Int? = battery(c)?.let { b ->
        val level = b.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
        val scale = b.getIntExtra(BatteryManager.EXTRA_SCALE, -1)
        if (level < 0 || scale <= 0) null else level * 100 / scale
    }

    private fun charging(c: Context): Boolean? = battery(c)?.let { b ->
        val plugged = b.getIntExtra(BatteryManager.EXTRA_PLUGGED, -1)
        if (plugged < 0) null else plugged != 0
    }

    private fun start() {
        wake = getSystemService(PowerManager::class.java)?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "akaiky:protection")
            ?.apply { setReferenceCounted(false) }
        if (shutdown == null) {
            val r = object : BroadcastReceiver() {
                override fun onReceive(c: Context, i: Intent) {
                    if (i.action != Intent.ACTION_SHUTDOWN) return
                    if (!EscapePolicy.shutdownIsEscape(batteryPct(c), charging(c))) { Log.i(TAG, "arrêt sur batterie vide : non signalé"); return }
                    val pending = goAsync()
                    Thread {
                        try { EscapeReporter.reportAndWait(c, "shutdown", SHUTDOWN_WAIT_MS) } finally { pending.finish() }
                    }.start()
                }
            }
            // Diffusion du système seulement (protégée) : non exportée suffit.
            ContextCompat.registerReceiver(this, r, IntentFilter(Intent.ACTION_SHUTDOWN), ContextCompat.RECEIVER_NOT_EXPORTED)
            shutdown = r
        }
        loop = Executors.newSingleThreadScheduledExecutor().also {
            it.scheduleAtFixedRate({ tick() }, 0, BackgroundStatusPolicy.PING_EVERY_MS, TimeUnit.MILLISECONDS)
        }
    }

    private fun tick() {
        try {
            if (!shouldRun(this)) { stopSelf(); return }
            // Tenu jusqu'au tour suivant (marge) : renouvelé à chaque tour, relâché si le service meurt.
            wake?.acquire(BackgroundStatusPolicy.PING_EVERY_MS + WAKE_MARGIN_MS)
            EscapeReporter.checkLosses(this)
            if (!online()) return
            val base = BackgroundStatus.apiBase(this) ?: return
            val token = KeystoreTokenStore(this).read() ?: run { BackgroundStatus.markNeedsToken(this); return }
            val outcome = Ping.send(base, token, PING_TIMEOUT_MS)
            if (outcome == SendOutcome.NEEDS_TOKEN && KeystoreTokenStore(this).read() == token) BackgroundStatus.markNeedsToken(this)
            if (outcome != SendOutcome.SENT) Log.i(TAG, "ping : $outcome")
            EscapeReporter.flush(this)
        } catch (e: Exception) {
            // Jamais d'exception hors du tour : elle arrêterait le minuteur pour de bon.
            Log.w(TAG, "tour en échec", e)
        }
    }

    private fun online(): Boolean = try {
        val cm = getSystemService(ConnectivityManager::class.java)
        cm?.getNetworkCapabilities(cm.activeNetwork)?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true
    } catch (e: Exception) { true }

    override fun onDestroy() {
        loop?.shutdownNow()
        loop = null
        shutdown?.let { try { unregisterReceiver(it) } catch (e: Exception) { } }
        shutdown = null
        try { if (wake?.isHeld == true) wake?.release() } catch (e: Exception) { }
        wake = null
        super.onDestroy()
    }

    private fun goForeground(): Boolean = try {
        val n = notification(this)
        val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE else 0
        ServiceCompat.startForeground(this, NOTIFICATION_ID, n, type)
        true
    } catch (e: Exception) {
        Log.w(TAG, "Premier plan refusé", e)
        false
    }

    companion object {
        private const val TAG = "AkaikyProtection"
        private const val CHANNEL = "protection"
        private const val NOTIFICATION_ID = 4319
        private const val PING_TIMEOUT_MS = 10_000
        private const val WAKE_MARGIN_MS = 30_000L
        private const val SHUTDOWN_WAIT_MS = 4_000L
        private const val ACTION_RENOTIFY = "mg.nosytech.akaiky.PROTECTION_RENOTIFY"
        private const val PREFS = "akaiky.protection"
        private const val K_TITLE = "notice_title"
        private const val K_TEXT = "notice_text"
        private const val K_CHANNEL = "notice_channel"
        /** Malgache par défaut (langue première de l'app), tant que l'écran n'a pas donné les siens. */
        private const val DEFAULT_TITLE = "Akaiky miaro ity finday ity"
        private const val DEFAULT_TEXT = "Afaka miantso ny ray aman-dreninao sy manao SOS foana ianao."
        private const val DEFAULT_CHANNEL = "Fiarovana"

        /** Service voulu : téléphone surveillé (appairé, adresse valable) et protection partielle. */
        fun shouldRun(context: Context): Boolean =
            BackgroundStatus.apiBase(context) != null && BackgroundStatusPolicy.pingEveryMs(Protection.mode(context)) != null

        /**
         * Démarré ou arrêté selon l'état : appairage, redémarrage, mise à jour, ouverture de l'app.
         * Démarrage refusé par le système (Android 12+, hors exemption) : relancé au prochain appel.
         */
        fun sync(context: Context) {
            val app = context.applicationContext
            try {
                if (shouldRun(app)) app.startForegroundService(Intent(app, ProtectionService::class.java))
                else app.stopService(Intent(app, ProtectionService::class.java))
            } catch (e: Exception) {
                Log.w(TAG, "service non (re)lancé", e)
            }
        }

        fun stop(context: Context) {
            try { context.applicationContext.stopService(Intent(context.applicationContext, ProtectionService::class.java)) } catch (e: Exception) { }
        }

        /** Textes traduits par l'écran (AkaikyBackground.setProtectionNotice) ; vide ou trop long : ignoré. Notification mise à jour. */
        fun saveNotice(context: Context, title: String?, text: String?, channel: String?) {
            val ok = { s: String? -> s != null && s.isNotBlank() && s.length <= 120 }
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                .apply { if (ok(title)) putString(K_TITLE, title) }
                .apply { if (ok(text)) putString(K_TEXT, text) }
                .apply { if (ok(channel)) putString(K_CHANNEL, channel) }.commit()
            renotify(context)
        }

        /** Notification remise (textes changés, ou balayée par l'enfant sur Android 14+). */
        private fun renotify(context: Context) {
            try {
                val nm = context.getSystemService(NotificationManager::class.java) ?: return
                if (nm.activeNotifications.none { it.id == NOTIFICATION_ID } && !running(context)) return
                nm.notify(NOTIFICATION_ID, notification(context))
            } catch (e: Exception) { }
        }

        private fun running(context: Context): Boolean = try {
            @Suppress("DEPRECATION")
            (context.getSystemService(Context.ACTIVITY_SERVICE) as android.app.ActivityManager).getRunningServices(Int.MAX_VALUE)
                .any { it.service.className == ProtectionService::class.java.name && it.foreground }
        } catch (e: Exception) { false }

        fun notification(context: Context): android.app.Notification {
            val p = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val nm = context.getSystemService(NotificationManager::class.java)
            nm.createNotificationChannel(NotificationChannel(CHANNEL, p.getString(K_CHANNEL, null) ?: DEFAULT_CHANNEL, NotificationManager.IMPORTANCE_LOW).apply {
                setShowBadge(false)
            })
            val open = context.packageManager.getLaunchIntentForPackage(context.packageName)?.let {
                PendingIntent.getActivity(context, 0, it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            }
            // Balayée par l'enfant (Android 14+ le permet pour un service au premier plan) : remise aussitôt.
            val again = PendingIntent.getBroadcast(context, 0,
                Intent(ACTION_RENOTIFY).setPackage(context.packageName).setClass(context, RenotifyReceiver::class.java),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            return NotificationCompat.Builder(context, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_protection)
                .setContentTitle(p.getString(K_TITLE, null) ?: DEFAULT_TITLE)
                .setContentText(p.getString(K_TEXT, null) ?: DEFAULT_TEXT)
                .setStyle(NotificationCompat.BigTextStyle().bigText(p.getString(K_TEXT, null) ?: DEFAULT_TEXT))
                .setOngoing(true)
                .setShowWhen(false)
                .setCategory(NotificationCompat.CATEGORY_SERVICE)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
                .apply { open?.let { setContentIntent(it) } }
                .setDeleteIntent(again)
                .build()
        }
    }

    /** Notification balayée : remise tant que le service tourne. */
    class RenotifyReceiver : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (intent.action == ACTION_RENOTIFY && running(context)) renotify(context)
        }
    }
}
