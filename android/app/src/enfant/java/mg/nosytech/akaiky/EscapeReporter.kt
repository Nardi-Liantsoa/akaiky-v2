package mg.nosytech.akaiky

import android.Manifest
import android.app.admin.DevicePolicyManager
import android.app.role.RoleManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Settings
import android.util.Log
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import org.json.JSONObject

/**
 * Ce que le téléphone sait de sa protection à un instant (NAR-319), pour voir ce qui a été perdu
 * depuis le relevé précédent. null : inconnu (illisible, ou sans objet sur cette version d'Android),
 * jamais comparé.
 */
data class ProtectionSnapshot(
    /** Permissions d'exécution accordées parmi celles dont l'app a besoin. */
    val permissions: Set<String>? = null,
    /** Rôles d'appel détenus (filtre des appels entrants, des appels sortants ; Android 10+). */
    val roles: Set<String>? = null,
    /** L'app est l'écran d'accueil par défaut. */
    val launcher: Boolean? = null,
    /** Garde d'accessibilité en marche. */
    val guard: Boolean? = null,
    /** Administrateur d'appareil actif. */
    val admin: Boolean? = null
)

/** Mémoire des envois : dernier envoi accepté par type, et contournements en attente (heure du constat). */
data class EscapeMemory(val sent: Map<String, Long> = emptyMap(), val pending: Map<String, Long> = emptyMap())

/** Issue d'un envoi de contournement. */
enum class EscapeOutcome { SENT, DROPPED, RETRY, NEEDS_TOKEN }

/**
 * Règles pures des alertes de contournement (NAR-319), sans Android : testées par EscapeReporterTest.
 *
 * Le serveur (POST /api/device/escape, NAR-316) prévient la famille une fois par type et par téléphone
 * en 5 minutes, et accepte 30 envois par heure. Le téléphone n'envoie donc pas deux fois le même type
 * en 5 minutes après un envoi accepté : un enfant qui ouvre le menu d'arrêt en boucle n'épuise jamais
 * le plafond, et un autre contournement (arrêt, démarrage non vu) passe toujours.
 */
object EscapePolicy {
    /** Liste fermée du serveur (ESCAPE_KINDS de server/src/device-status.js). */
    val KINDS = setOf(
        "unpinned", "launcher_changed", "guard_off", "admin_off", "power_menu",
        "safe_mode_attempt", "shutdown", "unseen_boot", "permission_lost", "role_lost"
    )
    /** Même type déjà accepté par le serveur depuis moins de 5 min : pas de nouvel envoi. */
    const val DEDUP_MS = 5 * 60_000L
    /** Envoi en échec réseau : repris au ping suivant, 10 min au plus après le constat. */
    const val PENDING_MAX_MS = 10 * 60_000L

    /**
     * Contournement à signaler : protection partielle seulement (en Device Owner, le système interdit
     * ces sorties), téléphone surveillé (appairé), verrou armé et pas de sortie ouverte par le parent
     * (code ou à distance) : pendant une sortie, rien de ce que l'enfant fait n'est un contournement.
     */
    fun active(enabled: Boolean, partial: Boolean, armed: Boolean, unlocked: Boolean): Boolean =
        enabled && partial && armed && !unlocked

    /** Envoi à tenter maintenant : type connu, pas déjà accepté depuis moins de 5 min (horloge reculée : on envoie). */
    fun shouldSend(memory: EscapeMemory, kind: String, now: Long): Boolean {
        if (kind !in KINDS) return false
        val last = memory.sent[kind] ?: return true
        return now < last || now - last >= DEDUP_MS
    }

    /** Contournements encore à reprendre : constatés depuis moins de 10 min (horloge reculée : abandonnés). */
    fun retryable(memory: EscapeMemory, now: Long): List<String> =
        memory.pending.filter { (_, at) -> now >= at && now - at < PENDING_MAX_MS }.keys.sorted()

    /** Mémoire après une tentative. */
    fun after(memory: EscapeMemory, kind: String, outcome: EscapeOutcome, now: Long): EscapeMemory = when (outcome) {
        EscapeOutcome.SENT -> EscapeMemory(memory.sent + (kind to now), memory.pending - kind)
        // Refus du serveur (contenu, plafond, jeton) : jamais renvoyé tel quel.
        EscapeOutcome.DROPPED, EscapeOutcome.NEEDS_TOKEN -> memory.copy(pending = memory.pending - kind)
        // Réseau : gardé à l'heure du premier constat (jamais rajeuni par une nouvelle tentative).
        EscapeOutcome.RETRY -> memory.copy(pending = memory.pending + (kind to (memory.pending[kind] ?: now)))
    }

    /** Code HTTP → issue. 2xx accepté, 401 jeton refusé, autre 4xx (dont 429) abandonné, le reste repris. */
    fun outcomeOf(code: Int): EscapeOutcome = when {
        code in 200..299 -> EscapeOutcome.SENT
        code == 401 -> EscapeOutcome.NEEDS_TOKEN
        code in 400..499 -> EscapeOutcome.DROPPED
        else -> EscapeOutcome.RETRY
    }

    /** Batterie à ce niveau ou moins : un arrêt est celui du système, jamais signalé comme un contournement. */
    const val SHUTDOWN_BATTERY_PCT = 3

    /**
     * Arrêt signalé (`shutdown`) sauf batterie vide hors charge : Android diffuse le même `ACTION_SHUTDOWN`
     * pour l'arrêt du système, et le serveur alerte déjà « batterie vide probable » (`unreachable_battery`).
     * Batterie inconnue : signalé.
     */
    fun shutdownIsEscape(batteryPct: Int?, charging: Boolean?): Boolean =
        !(batteryPct != null && batteryPct in 0..SHUTDOWN_BATTERY_PCT && charging != true)

    /**
     * Démarrages que l'app n'a pas vus (NAR-319) : `Settings.Global.BOOT_COUNT` compte chaque démarrage ;
     * l'app note le numéro du démarrage en cours chaque fois qu'elle tourne. Un démarrage en mode sans
     * échec (applications tierces jamais lancées) ou arrêté avant tout lancement laisse un trou entre le
     * numéro noté et l'actuel. Inconnu, rien de noté (première fois), compteur reculé : 0.
     */
    fun unseenBoots(noted: Int?, current: Int): Int {
        if (noted == null || noted < 0 || current < 0) return 0
        return (current - noted - 1).coerceAtLeast(0)
    }

    /**
     * Ce qui a été perdu depuis le relevé précédent : une permission ou un rôle détenus qui ne le sont
     * plus, l'écran d'accueil, la garde ou l'administrateur. Un gain n'est jamais signalé ; inconnu
     * d'un côté ou de l'autre : pas de comparaison.
     */
    fun losses(previous: ProtectionSnapshot?, current: ProtectionSnapshot): List<String> {
        if (previous == null) return emptyList()
        val out = mutableListOf<String>()
        fun lostSet(a: Set<String>?, b: Set<String>?) = a != null && b != null && (a - b).isNotEmpty()
        fun lost(a: Boolean?, b: Boolean?) = a == true && b == false
        if (lostSet(previous.permissions, current.permissions)) out += "permission_lost"
        if (lostSet(previous.roles, current.roles)) out += "role_lost"
        if (lost(previous.launcher, current.launcher)) out += "launcher_changed"
        if (lost(previous.guard, current.guard)) out += "guard_off"
        if (lost(previous.admin, current.admin)) out += "admin_off"
        return out
    }

    /** Relevé suivant gardé : une valeur inconnue ne remplace jamais la dernière connue. */
    fun merge(previous: ProtectionSnapshot?, current: ProtectionSnapshot) = ProtectionSnapshot(
        current.permissions ?: previous?.permissions,
        current.roles ?: previous?.roles,
        current.launcher ?: previous?.launcher,
        current.guard ?: previous?.guard,
        current.admin ?: previous?.admin
    )

    fun encode(m: EscapeMemory): String = JSONObject()
        .put("s", JSONObject(m.sent as Map<*, *>))
        .put("p", JSONObject(m.pending as Map<*, *>))
        .toString()

    fun decode(raw: String?): EscapeMemory = try {
        if (raw == null) EscapeMemory() else JSONObject(raw).let { o ->
            fun map(j: JSONObject) = j.keys().asSequence().filter { it in KINDS }.associateWith { j.getLong(it) }
            EscapeMemory(map(o.getJSONObject("s")), map(o.getJSONObject("p")))
        }
    } catch (e: Exception) {
        EscapeMemory()
    }

    fun encodeSnapshot(s: ProtectionSnapshot): String = JSONObject().apply {
        s.permissions?.let { put("p", org.json.JSONArray(it.sorted())) }
        s.roles?.let { put("r", org.json.JSONArray(it.sorted())) }
        s.launcher?.let { put("l", it) }
        s.guard?.let { put("g", it) }
        s.admin?.let { put("a", it) }
    }.toString()

    fun decodeSnapshot(raw: String?): ProtectionSnapshot? = try {
        if (raw == null) null else JSONObject(raw).let { o ->
            fun set(k: String) = o.optJSONArray(k)?.let { a -> (0 until a.length()).map { a.getString(it) }.toSet() }
            fun bool(k: String) = if (o.has(k)) o.getBoolean(k) else null
            ProtectionSnapshot(set("p"), set("r"), bool("l"), bool("g"), bool("a"))
        }
    } catch (e: Exception) {
        null
    }
}

/**
 * Cœur des envois de contournement (NAR-319), sans Android : mémoire dans un KeyValueStore, envoi
 * injecté. Une tentative par constat ; en échec réseau, gardé et repris par `flush` (ping suivant).
 * Méthodes sérialisées : EscapeReporter les appelle sur un seul fil.
 */
class EscapeCore(
    private val store: KeyValueStore,
    private val send: (kind: String) -> EscapeOutcome,
    private val clock: () -> Long = System::currentTimeMillis
) {
    private fun memory() = EscapePolicy.decode(store.get(K_MEMORY))
    private fun save(m: EscapeMemory) = store.put(K_MEMORY, EscapePolicy.encode(m))

    /** Constat d'un contournement : envoyé tout de suite s'il n'a pas déjà été accepté il y a moins de 5 min. */
    @Synchronized
    fun report(kind: String): EscapeOutcome? {
        val now = clock()
        val m = memory()
        if (!EscapePolicy.shouldSend(m, kind, now)) return null
        return attempt(m, kind, now)
    }

    /** Reprise des contournements restés en échec réseau (10 min au plus) ; les plus vieux oubliés. */
    @Synchronized
    fun flush(): Int {
        val now = clock()
        var m = memory()
        val due = EscapePolicy.retryable(m, now)
        val expired = m.pending.keys - due.toSet()
        if (expired.isNotEmpty()) { m = m.copy(pending = m.pending - expired); save(m) }
        var sent = 0
        for (kind in due) {
            m = memory()
            if (!EscapePolicy.shouldSend(m, kind, now)) { save(m.copy(pending = m.pending - kind)); continue }
            if (attempt(m, kind, now) == EscapeOutcome.SENT) sent++
        }
        return sent
    }

    private fun attempt(m: EscapeMemory, kind: String, now: Long): EscapeOutcome {
        val outcome = try { send(kind) } catch (e: Exception) { EscapeOutcome.RETRY }
        save(EscapePolicy.after(m, kind, outcome, now))
        return outcome
    }

    /** Téléphone libéré ou retiré : rien ne reste en attente. */
    @Synchronized
    fun clear() { store.remove(K_MEMORY); store.remove(K_SNAPSHOT) }

    /** Numéro du démarrage noté ; vrai démarrage non vu entre lui et `current`. Noté ensuite. */
    @Synchronized
    fun noteBoot(current: Int): Int {
        if (current < 0) return 0
        val noted = store.get(K_BOOT)?.toIntOrNull()
        if (noted == current) return 0
        store.put(K_BOOT, current.toString())
        return EscapePolicy.unseenBoots(noted, current)
    }

    /** Relevé de protection comparé au précédent ; rend ce qui a été perdu, garde le nouveau. */
    @Synchronized
    fun observe(current: ProtectionSnapshot): List<String> {
        val previous = EscapePolicy.decodeSnapshot(store.get(K_SNAPSHOT))
        val next = EscapePolicy.merge(previous, current)
        if (next != previous) store.put(K_SNAPSHOT, EscapePolicy.encodeSnapshot(next))
        return EscapePolicy.losses(previous, current)
    }

    companion object {
        const val K_MEMORY = "escape_memory"
        const val K_BOOT = "boot_count"
        const val K_SNAPSHOT = "protection_snapshot"
    }
}

/**
 * Alertes de contournement du mode simple (NAR-319) : POST /api/device/escape `{ kind }` avec le jeton
 * « signal de vie », aussitôt, sur un fil à part (jamais sur celui de l'appelant : garde, récepteurs).
 * Une tentative par constat, délais courts ; en échec réseau, reprise au ping suivant (10 min au plus :
 * au démarrage, le réseau n'est pas encore là). Jamais rien d'envoyé en Device Owner, hors verrou armé
 * ou pendant une sortie ouverte par le parent (EscapePolicy.active).
 */
object EscapeReporter {
    private const val TAG = "AkaikyEscape"
    private const val PREFS = "akaiky_escape"
    private const val TIMEOUT_MS = 4_000

    private val io: ExecutorService = Executors.newSingleThreadExecutor()
    @Volatile private var shared: EscapeCore? = null

    private fun core(context: Context): EscapeCore = shared ?: synchronized(this) {
        shared ?: run {
            val app = context.applicationContext
            val p = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val store = object : KeyValueStore {
                override fun get(key: String) = p.getString(key, null)
                override fun put(key: String, value: String) { p.edit().putString(key, value).commit() }
                override fun remove(key: String) { p.edit().remove(key).commit() }
            }
            EscapeCore(store, send = { kind -> post(app, kind) }).also { shared = it }
        }
    }

    fun active(context: Context): Boolean = EscapePolicy.active(
        BackgroundStatus.isEnabled(context), Protection.isPartial(context), Kiosk.isArmed(context), Kiosk.isUnlocked(context)
    )

    /** Contournement vu : envoyé sur le fil des alertes, rend la main tout de suite. */
    fun report(context: Context, kind: String) {
        val app = context.applicationContext
        if (!active(app)) return
        Log.i(TAG, "contournement : $kind")
        onIo { core(app).report(kind) }
    }

    /**
     * Arrêt du téléphone (ACTION_SHUTDOWN) : envoi attendu `waitMs` au plus (le système n'attend les
     * récepteurs que quelques secondes, et le réseau tombe ensuite). Faux si pas parti à temps.
     */
    fun reportAndWait(context: Context, kind: String, waitMs: Long): Boolean {
        val app = context.applicationContext
        if (!active(app)) return false
        Log.i(TAG, "contournement : $kind")
        return try {
            io.submit<EscapeOutcome?> { core(app).report(kind) }.get(waitMs, TimeUnit.MILLISECONDS) == EscapeOutcome.SENT
        } catch (e: Exception) {
            false
        }
    }

    /** Au ping (30 s) : contournements restés en échec réseau repris. */
    fun flush(context: Context) {
        val app = context.applicationContext
        if (!active(app)) return
        onIo { core(app).flush() }
    }

    /** Téléphone libéré, retiré : rien ne reste en attente (le numéro de démarrage et le relevé restent notés). */
    fun clear(context: Context) {
        val app = context.applicationContext
        onIo { core(app).clear() }
    }

    /**
     * Démarrage en cours noté (l'app tourne : ce démarrage est vu). Un trou depuis le numéro noté =
     * démarrage(s) sans Akaiky (mode sans échec, arrêt avant tout lancement) : `unseen_boot`. Toujours
     * noté, même hors protection partielle : un téléphone protégé plus tard ne signale pas un démarrage
     * d'avant.
     */
    fun checkBoots(context: Context) {
        val app = context.applicationContext
        onIo {
            val current = Settings.Global.getInt(app.contentResolver, Settings.Global.BOOT_COUNT, -1)
            val unseen = core(app).noteBoot(current)
            if (unseen > 0 && active(app)) {
                Log.i(TAG, "démarrage(s) non vu(s) : $unseen")
                core(app).report("unseen_boot")
            }
        }
    }

    /**
     * Relevé de protection (au ping de 30 s) : permission, rôle d'appel, écran d'accueil, garde ou
     * administrateur perdus depuis le relevé précédent. Toujours relevé (une perte pendant une sortie
     * ouverte par le parent n'est pas signalée ensuite) ; signalé seulement si `active`.
     */
    fun checkLosses(context: Context) {
        val app = context.applicationContext
        onIo {
            val lost = core(app).observe(snapshot(app))
            if (lost.isNotEmpty() && active(app)) for (kind in lost) { Log.i(TAG, "perdu : $kind"); core(app).report(kind) }
        }
    }

    private fun onIo(block: () -> Unit) {
        io.execute { try { block() } catch (e: Exception) { Log.w(TAG, "alerte en échec", e) } }
    }

    /** Permissions d'exécution dont dépendent appels, filtre, SOS et position. */
    private val PERMISSIONS = listOf(
        Manifest.permission.CALL_PHONE, Manifest.permission.READ_PHONE_STATE, Manifest.permission.ANSWER_PHONE_CALLS,
        Manifest.permission.READ_CALL_LOG, Manifest.permission.SEND_SMS, Manifest.permission.ACCESS_FINE_LOCATION
    )

    fun snapshot(context: Context): ProtectionSnapshot {
        val permissions = try {
            PERMISSIONS.filter { context.checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED }.toSet()
        } catch (e: Exception) { null }
        val roles = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) try {
            val rm = context.getSystemService(RoleManager::class.java)
            listOf(RoleManager.ROLE_CALL_SCREENING, RoleManager.ROLE_CALL_REDIRECTION).filter { rm?.isRoleHeld(it) == true }.toSet()
        } catch (e: Exception) { null } else null
        val launcher = try {
            val home = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
            context.packageManager.resolveActivity(home, PackageManager.MATCH_DEFAULT_ONLY)?.activityInfo?.packageName == context.packageName
        } catch (e: Exception) { null }
        // Réglage seul, jamais la liaison du service : au démarrage, le système ne l'a pas encore liée
        // et la garde paraîtrait perdue à chaque redémarrage.
        val guard = try { AkaikyGuardService.isSwitchedOn(context) } catch (e: Exception) { null }
        val admin = try {
            (context.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager)
                .isAdminActive(ComponentName(context, AkaikyDeviceAdminReceiver::class.java))
        } catch (e: Exception) { null }
        return ProtectionSnapshot(permissions, roles, launcher, guard, admin)
    }

    /** Envoi réel : une requête, délais de 4 s, jeton « signal de vie ». */
    private fun post(context: Context, kind: String): EscapeOutcome {
        val base = BackgroundStatus.apiBase(context) ?: return EscapeOutcome.DROPPED
        val token = KeystoreTokenStore(context).read() ?: run { BackgroundStatus.markNeedsToken(context); return EscapeOutcome.DROPPED }
        val code = try {
            Ping.http.post(
                "$base/device/escape",
                mapOf("Content-Type" to "application/json", "Authorization" to "Heartbeat $token"),
                JSONObject().put("kind", kind).toString(),
                TIMEOUT_MS
            )
        } catch (e: Exception) {
            Log.i(TAG, "envoi impossible : ${e.javaClass.simpleName}")
            return EscapeOutcome.RETRY
        }
        val outcome = EscapePolicy.outcomeOf(code)
        if (outcome == EscapeOutcome.NEEDS_TOKEN && KeystoreTokenStore(context).read() == token) BackgroundStatus.markNeedsToken(context)
        Log.i(TAG, "envoi $kind : $outcome")
        return outcome
    }
}
