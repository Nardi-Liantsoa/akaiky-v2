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
    fun call(method: String, url: String, headers: Map<String, String>, body: String?, timeoutMs: Long): Pair<Int, String?>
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
     * Échéance unique du réveil (onMessageReceived : environ 10 s accordées par FCM) : chaque
     * requête n'a que le temps qui reste ; le reverrouillage et son rapport passent d'abord, la
     * configuration seulement s'il reste de quoi la lire (l'écran la relit au premier plan sinon).
     */
    const val DEADLINE_MS = 8_000L
    private const val MIN_CALL_MS = 1_500L
    private const val MIN_CONFIG_MS = 3_000L
    private const val MAX_CALL_MS = 3_000L

    /**
     * Le réveil, sans Android. `openedAgoS` : secondes depuis l'ouverture de la sortie ouverte EN CE
     * MOMENT sur ce téléphone (horloge monotone), null si verrouillé : le serveur ne dit « dû » que
     * pour un ordre postérieur à CETTE ouverture (jamais une sortie plus ancienne qu'il croit
     * encore ouverte). `relock(timeoutMs)` : vrai seulement si la sortie est bien refermée.
     */
    fun handle(
        base: String, token: String, http: HttpCall, openedAgoS: () -> Long?, relock: (Long) -> Boolean, apply: (Parsed) -> Unit,
        tokenRefused: () -> Unit = {}, clock: () -> Long = System::currentTimeMillis,
    ): Outcome {
        val auth = mapOf("Authorization" to "Heartbeat $token")
        val started = clock()
        val left = { DEADLINE_MS - (clock() - started) }
        val budget = { minOf(MAX_CALL_MS, left()) }
        var relocked = false
        var reported = false
        val opened = openedAgoS()
        if (opened != null) {
            try {
                val (code, body) = http.call("GET", "$base/device/lock?openedAgoS=${opened.coerceIn(0, 900)}", auth, null, budget())
                if (code == 401) { tokenRefused(); return Outcome(false, false, false) }
                if (relockDue(code, body) && left() >= MIN_CALL_MS) relocked = relock(minOf(2_000L, left())) && openedAgoS() == null
            } catch (e: IOException) { /* réseau : l'écran ou l'échéance referment */ }
        }
        if (relocked && left() >= MIN_CALL_MS) {
            reported = try {
                http.call("PUT", "$base/device/lock", auth + ("Content-Type" to "application/json"), """{"remainingS":0}""", budget()).first == 200
            } catch (e: IOException) { false }
        }
        var applied = false
        if (left() < MIN_CONFIG_MS) return Outcome(relocked, reported, false)
        try {
            val (code, body) = http.call("GET", "$base/device/config", auth, null, budget())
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
        val tokens = KeystoreTokenStore(app)
        val token = tokens.read() ?: return
        // La sortie visée : celle ouverte à la lecture de l'ordre. Une autre ouverte entre-temps
        // (code saisi pendant la requête) n'est jamais refermée par cet ordre.
        val target = if (Kiosk.isArmed(app)) Kiosk.openWindowStart(app) else null
        val out = handle(base, token, http,
            openedAgoS = { if (target != null && Kiosk.openWindowStart(app) == target) Kiosk.openedAgoS(app) else null },
            relock = { timeout ->
                onMain(timeout) {
                    check(target != null && Kiosk.openWindowStart(app) == target) { "Autre sortie ouverte entre-temps" }
                    Kiosk.closeWindow(app)
                    // Réglages interdits tout de suite (NAR-215), sans attendre la reprise de l'app.
                    try { Kiosk.enforce(app, null) } catch (e: Exception) { Log.w(TAG, "Verrou non appliqué", e) }
                    Kiosk.bringToFront(app)
                }
            },
            apply = { applyToNative(app, it) },
            // Jeton refusé : seulement s'il est toujours celui gardé (un neuf émis entre-temps reste bon).
            tokenRefused = { if (tokens.read() == token) BackgroundStatus.markNeedsToken(app) })
        Log.i(TAG, "Réveil config : reverrouillé=${out.relocked} rapporté=${out.reported} appliqué=${out.applied}")
    }

    private fun applyToNative(app: Context, p: Parsed) {
        // Filtre des appels : seulement s'il est actif (téléphone libéré : rien n'est réactivé).
        if (BackgroundStatus.isEnabled(app) && CallPlugin.saveAllowedIfFiltering(app, p.numbers, p.parents, p.country, p.schedules, p.timezone)) {
            // Comme setAllowed : permissions des filtres d'Android 8–9, puis verrou relu (plages).
            OutgoingCalls.grant(app)
            LegacyIncomingCalls.grant(app)
            Kiosk.enforceOnMain(app, null)
        }
        // Applications autorisées : seulement verrou armé, relu sur leur fil propre au moment
        // d'écrire (une libération concurrente, qui oublie la liste sur ce même fil, n'est jamais
        // défaite), puis verrou relu. Sans attendre : le budget d'onMessageReceived reste au reverrouillage.
        AllowedApps.onWorker {
            if (!Kiosk.isArmed(app) || !BackgroundStatus.isEnabled(app)) return@onWorker
            try { AllowedApps.store(app, p.packages); AllowedApps.applyHidden(app) }
            catch (e: Exception) { Log.w(TAG, "Applications autorisées non appliquées", e) }
            Kiosk.enforceOnMain(app, null)
        }
    }

    /**
     * Bloc joué sur le fil principal, attendu au plus `timeoutMs`. Pas commencé à temps : annulé
     * (il ne tournera jamais plus tard, à l'insu du rapport) ; commencé : attendu jusqu'au bout.
     */
    private fun onMain(timeoutMs: Long, block: () -> Unit): Boolean {
        val state = java.util.concurrent.atomic.AtomicInteger(0) // 0 en attente, 1 commencé, 2 annulé
        val ok = java.util.concurrent.atomic.AtomicBoolean(false)
        val done = CountDownLatch(1)
        Handler(Looper.getMainLooper()).post {
            if (!state.compareAndSet(0, 1)) return@post
            try { block(); ok.set(true) } catch (e: Exception) { Log.w(TAG, "Reverrouillage non appliqué", e) } finally { done.countDown() }
        }
        if (done.await(timeoutMs, TimeUnit.MILLISECONDS)) return ok.get()
        if (state.compareAndSet(0, 2)) return false
        // Commencé de justesse : fermeture et retour devant sont brefs ; attendus une seconde au plus.
        done.await(1, TimeUnit.SECONDS)
        return ok.get()
    }

    /** HTTPS, sans cache ni redirection, corps lu en entier jusqu'à MAX_BODY. */
    val http = HttpCall { method, url, headers, body, timeoutMs ->
        val c = URL(url).openConnection() as HttpURLConnection
        try {
            c.requestMethod = method
            c.connectTimeout = timeoutMs.coerceIn(500, MAX_CALL_MS).toInt()
            c.readTimeout = timeoutMs.coerceIn(500, MAX_CALL_MS).toInt()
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
