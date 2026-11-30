package mg.nosytech.akaiky

import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit
import org.json.JSONObject

/** Lecture HTTP réduite à son code et à son corps (court). */
fun interface HttpGet {
    @Throws(IOException::class)
    fun get(url: String, headers: Map<String, String>): Pair<Int, String?>
}

/**
 * État de l'alerte SOS en ligne relu par le service natif pendant la cascade (NAR-254) : la
 * WebView est suspendue derrière l'écran d'appel, l'écran ne peut pas le faire. Lu avec le
 * jeton « signal de vie » (`Authorization: Heartbeat`, sans origine), qui n'ouvre que le signal
 * et cette lecture (`GET /api/device/sos/:id`, statut seul de l'alerte de CE téléphone).
 */
object SosOnlineStatus {
    const val EVERY_MS = 5_000L
    /** Au-delà de la durée d'une alerte (15 min), plus rien à relire. */
    const val MAX_MS = 16 * 60_000L

    enum class Outcome { ACTIVE, HANDLED, CLOSED, RETRY, STOP }

    private val UUID = Regex("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", RegexOption.IGNORE_CASE)
    fun validAlertId(id: String?): String? = id?.takeIf { UUID.matches(it) }?.lowercase()

    /**
     * 200 : selon le statut ; annulée ou échue : fini. 401 (jeton refusé), 404 (alerte d'un autre
     * téléphone ou purgée) : arrêt. Réseau, 429, 5xx, corps illisible : nouvel essai au tour suivant.
     */
    fun outcome(code: Int, body: String?): Outcome = when (code) {
        200 -> when (try { JSONObject(body ?: "").optString("status") } catch (e: Exception) { "" }) {
            "active" -> Outcome.ACTIVE
            "handled" -> Outcome.HANDLED
            "cancelled", "ended" -> Outcome.CLOSED
            else -> Outcome.RETRY
        }
        401, 404 -> Outcome.STOP
        else -> Outcome.RETRY
    }

    /** Transport réel : délais de 4 s (un tour toutes les 5 s), aucun cookie, corps lu (≤ 1 Ko). */
    val urlConnection = HttpGet { url, headers ->
        val c = URL(url).openConnection() as HttpURLConnection
        try {
            c.requestMethod = "GET"
            c.connectTimeout = 4_000
            c.readTimeout = 4_000
            c.useCaches = false
            c.instanceFollowRedirects = false
            headers.forEach { (k, v) -> c.setRequestProperty(k, v) }
            val code = c.responseCode
            val body = (if (code >= 400) c.errorStream else c.inputStream)?.bufferedReader(Charsets.UTF_8)?.use { r -> CharArray(1024).let { buf -> String(buf, 0, maxOf(0, r.read(buf))) } }
            code to body
        } finally {
            c.disconnect()
        }
    }
}

/**
 * Relecture toutes les 5 s sur un fil à part (jamais celui du service), arrêtée dès que l'alerte
 * est prise en charge (onHandled, une fois), close, refusée, ou par stop(). Jeton absent : rien
 * n'est envoyé à ce tour.
 */
class SosOnlineWatch(
    private val base: String,
    private val alertId: String,
    private val token: () -> String?,
    private val http: HttpGet,
    private val onHandled: () -> Unit,
    private val log: (String) -> Unit = {}
) {
    private val exec: ScheduledExecutorService = Executors.newSingleThreadScheduledExecutor()
    private val startedAt = System.currentTimeMillis()
    @Volatile private var stopped = false

    fun start() {
        exec.scheduleWithFixedDelay({ tick() }, 0, SosOnlineStatus.EVERY_MS, TimeUnit.MILLISECONDS)
    }

    fun stop() {
        stopped = true
        exec.shutdownNow()
    }

    /** Un tour ; vrai s'il faut continuer (accessible aux tests). */
    fun tick(): Boolean {
        if (stopped) return false
        if (System.currentTimeMillis() - startedAt > SosOnlineStatus.MAX_MS) { stop(); return false }
        val t = HeartbeatClient.validToken(token()) ?: return true
        val outcome = try {
            val (code, body) = http.get("$base/device/sos/$alertId", mapOf("Authorization" to "Heartbeat $t"))
            SosOnlineStatus.outcome(code, body)
        } catch (e: Exception) {
            SosOnlineStatus.Outcome.RETRY
        }
        if (stopped) return false
        return when (outcome) {
            SosOnlineStatus.Outcome.ACTIVE, SosOnlineStatus.Outcome.RETRY -> true
            SosOnlineStatus.Outcome.HANDLED -> { log("alerte prise en charge par un parent"); stop(); onHandled(); false }
            SosOnlineStatus.Outcome.CLOSED, SosOnlineStatus.Outcome.STOP -> { stop(); false }
        }
    }
}
