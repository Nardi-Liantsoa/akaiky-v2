package mg.nosytech.akaiky

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Log
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.time.ZoneId
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import org.json.JSONArray
import org.json.JSONObject

/** Requête HTTP du natif : code et corps (null si illisible). */
fun interface HttpCall {
    @Throws(IOException::class)
    fun call(method: String, url: String, headers: Map<String, String>, body: String?): Pair<Int, String?>
}

/**
 * Réveil natif `config` (NAR-257, tranche 1 de NAR-220) : un push `config` arrive alors que la
 * WebView dort (app en arrière-plan, écran éteint). Le natif, avec le jeton « signal de vie »
 * (décision utilisateur du 01/12/2026, mêmes limites que NAR-180 et NAR-254) :
 *  1. lit l'ordre de reverrouillage de CE téléphone (`GET /api/device/lock`) et, s'il est dû,
 *     referme la sortie comme l'alarme de fin (fenêtre fermée, app ramenée devant), puis
 *     rapporte « verrouillé » (`PUT /api/device/lock`) : la carte du parent bascule ;
 *  2. relit la configuration (`GET /api/device/config`) et applique au natif la même chose que
 *     l'écran : numéros autorisés, parents, pays, plages (filtre des appels, seulement si le
 *     filtre est actif), applications autorisées (seulement si le verrou est armé).
 * L'écran refait tout cela au premier plan comme avant : chaque application est idempotente.
 * Jamais de numéro ni de position dans les journaux.
 */
object ConfigWake {
    private const val TAG = "AkaikyConfigWake"
    /** Corps lu au plus (configuration : contacts, plages, textes, icônes absentes). */
    private const val MAX_BODY = 512 * 1024
    /** Au-delà, la configuration n'est pas relue à ce réveil (budget d'onMessageReceived). */
    const val CONFIG_BUDGET_MS = 6_000L

    /** Configuration utile au natif, déjà nettoyée comme le fait l'écran. */
    data class Parsed(
        val numbers: Set<String>,
        val parents: Set<String>,
        val country: String?,
        val schedules: String,
        val timezone: String?,
        val packages: List<String>,
    )

    /**
     * Configuration du serveur → ce que l'écran transmet à AkaikyCall.setAllowed et
     * AkaikyKiosk.applyAllowedApps. Null si illisible (rien n'est appliqué : une liste vide
     * envoyée par erreur bloquerait tous les appels entrants).
     */
    fun parse(body: String?, normalize: (String) -> String? = { CallPolicy.normalize(it) }): Parsed? {
        val o = try { JSONObject(body ?: return null) } catch (e: Exception) { return null }
        val contacts = o.optJSONArray("contacts") ?: return null
        val numbers = mutableSetOf<String>()
        val parents = mutableSetOf<String>()
        for (i in 0 until contacts.length()) {
            val c = contacts.optJSONObject(i) ?: continue
            val e164 = normalize(c.optString("phone"))?.takeIf { it.startsWith("+") } ?: continue
            numbers += e164
            if (c.optBoolean("parent", false)) parents += e164
        }
        val country = o.optString("country", "").uppercase().takeIf { Regex("^[A-Z]{2}$").matches(it) }
        val schedules = JSONArray()
        val raw = o.optJSONArray("schedules") ?: JSONArray()
        for (i in 0 until raw.length()) {
            val s = raw.optJSONObject(i) ?: continue
            schedules.put(JSONObject().put("days", s.optInt("days")).put("startMin", s.optInt("startMin")).put("endMin", s.optInt("endMin")))
        }
        val timezone = o.optString("timezone", "").takeIf { it.isNotEmpty() && runCatching { ZoneId.of(it) }.isSuccess }
        val apps = o.optJSONArray("allowedApps") ?: JSONArray()
        val packages = (0 until apps.length()).mapNotNull { apps.optJSONObject(it) }
            .filter { it.optString("package").isNotEmpty() }
            .sortedBy { it.optInt("position", Int.MAX_VALUE) }
            .map { it.optString("package") }
        return Parsed(numbers, parents, country, schedules.toString(), timezone, packages)
    }

    /** Ordre de reverrouillage lu : vrai seulement sur un 200 qui le dit. */
    fun relockDue(code: Int, body: String?): Boolean =
        code == 200 && (try { JSONObject(body ?: "").optBoolean("relockDue", false) } catch (e: Exception) { false })

    /** Ce que le réveil a fait (tests, journal). */
    data class Outcome(val relocked: Boolean, val reported: Boolean, val applied: Boolean)

    /**
     * Le réveil, sans Android : lit, décide, appelle les effets. `unlocked` : sortie ouverte sur
     * ce téléphone ; `relock` referme ; `apply` applique la configuration lue.
     */
    fun handle(
        base: String, token: String, http: HttpCall, unlocked: () -> Boolean, relock: () -> Boolean, apply: (Parsed) -> Unit,
        tokenRefused: () -> Unit = {}, clock: () -> Long = System::currentTimeMillis,
    ): Outcome {
        val auth = mapOf("Authorization" to "Heartbeat $token")
        val started = clock()
        var relocked = false
        var reported = false
        try {
            val (code, body) = http.call("GET", "$base/device/lock", auth, null)
            if (code == 401) { tokenRefused(); return Outcome(false, false, false) }
            // relock() vrai seulement si la sortie est bien refermée : jamais « verrouillé » rapporté
            // pour un téléphone encore ouvert.
            if (relockDue(code, body) && unlocked()) relocked = relock() && !unlocked()
        } catch (e: IOException) { /* réseau : l'écran ou l'échéance referment */ }
        if (relocked) {
            reported = try {
                http.call("PUT", "$base/device/lock", auth + ("Content-Type" to "application/json"), """{"remainingS":0}""").first == 200
            } catch (e: IOException) { false }
        }
        var applied = false
        // Temps de FCM compté (environ 10 s pour onMessageReceived) : le reverrouillage et son rapport
        // d'abord ; la configuration seulement s'il en reste (l'écran la relit au premier plan sinon).
        if (clock() - started > CONFIG_BUDGET_MS) return Outcome(relocked, reported, false)
        try {
            val (code, body) = http.call("GET", "$base/device/config", auth, null)
            if (code == 401) tokenRefused()
            val parsed = if (code == 200) parse(body) else null
            if (parsed != null) { apply(parsed); applied = true }
        } catch (e: IOException) { /* réseau : l'écran relit au premier plan */ }
        return Outcome(relocked, reported, applied)
    }

    /** Réveil reçu (fil du service de messagerie) : rien sans adresse ni jeton. */
    fun run(context: Context) {
        val app = context.applicationContext
        val base = BackgroundStatus.apiBase(app) ?: return
        val token = KeystoreTokenStore(app).read() ?: return
        val out = handle(base, token, http,
            unlocked = { Kiosk.isArmed(app) && Kiosk.isUnlocked(app) },
            relock = { onMain { Kiosk.closeWindow(app); Kiosk.bringToFront(app) } },
            apply = { applyToNative(app, it) },
            tokenRefused = { BackgroundStatus.markNeedsToken(app) })
        Log.i(TAG, "Réveil config : reverrouillé=${out.relocked} rapporté=${out.reported} appliqué=${out.applied}")
    }

    private fun applyToNative(app: Context, p: Parsed) {
        // Filtre des appels : seulement s'il est actif (téléphone libéré : rien n'est réactivé).
        if (CallPlugin.isFiltering(app)) CallPlugin.saveAllowed(app, p.numbers, p.parents, p.country, p.schedules, p.timezone)
        // Applications autorisées : liste toujours gardée (comme l'écran), cachées seulement verrou
        // armé (applyHidden le vérifie), sur leur fil propre, puis verrou relu. Sans attendre : le
        // budget d'onMessageReceived reste au reverrouillage.
        AllowedApps.onWorker {
            try { AllowedApps.store(app, p.packages); AllowedApps.applyHidden(app) }
            catch (e: Exception) { Log.w(TAG, "Applications autorisées non appliquées", e) }
            Kiosk.enforceOnMain(app, null)
        }
    }

    /** Vrai si le bloc a tourné sans erreur sur le fil principal dans les 3 s. */
    private fun onMain(block: () -> Unit): Boolean {
        val done = CountDownLatch(1)
        val ok = java.util.concurrent.atomic.AtomicBoolean(false)
        Handler(Looper.getMainLooper()).post {
            try { block(); ok.set(true) } catch (e: Exception) { Log.w(TAG, "Reverrouillage non appliqué", e) } finally { done.countDown() }
        }
        return done.await(3, TimeUnit.SECONDS) && ok.get()
    }

    /** HTTPS, sans cache ni redirection, corps lu en entier jusqu'à MAX_BODY. */
    val http = HttpCall { method, url, headers, body ->
        val c = URL(url).openConnection() as HttpURLConnection
        try {
            c.requestMethod = method
            c.connectTimeout = 3_000
            c.readTimeout = 3_000
            c.useCaches = false
            c.instanceFollowRedirects = false
            headers.forEach { (k, v) -> c.setRequestProperty(k, v) }
            if (body != null) {
                c.doOutput = true
                c.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
            }
            val code = c.responseCode
            val text = (if (code >= 400) c.errorStream else c.inputStream)?.use { s ->
                val bytes = s.readNBytesCompat(MAX_BODY + 1)
                if (bytes.size > MAX_BODY) null else String(bytes, Charsets.UTF_8)
            }
            code to text
        } finally {
            c.disconnect()
        }
    }

    private fun java.io.InputStream.readNBytesCompat(max: Int): ByteArray {
        val out = java.io.ByteArrayOutputStream()
        val buf = ByteArray(8192)
        while (out.size() < max) {
            val n = read(buf, 0, minOf(buf.size, max - out.size()))
            if (n < 0) break
            out.write(buf, 0, n)
        }
        return out.toByteArray()
    }
}
