package mg.nosytech.akaiky

import org.json.JSONArray
import org.json.JSONObject

/**
 * Déroulé d'un SOS natif (NAR-255), gardé dans les préférences privées du SOS puis envoyé au
 * serveur par l'écran au retour du réseau (`PUT /api/device/sos-runs/:id`). Étapes : SMS
 * (envoyé, en échec), appel (décroché, pas de réponse, impossible), composeur des secours, un
 * contact qui appelle, annulation, prise en charge par un parent. Un contact est désigné par son
 * identifiant de la liste, **jamais un numéro ni une position**. Heure : secondes depuis le
 * début du SOS, mesurées sur l'horloge monotone (elapsedRealtime) : un changement d'heure du
 * téléphone ne les fausse pas ; après un redémarrage, repli sur l'écart d'horloge, borné.
 */
object SosJournal {
    const val MAX_STEPS = 60
    /** SOS finis en attente d'envoi : les plus anciens oubliés au-delà. */
    const val MAX_RUNS = 10
    /** Âge accepté par le serveur (90 jours, purgé ensuite), une heure de marge. */
    const val MAX_AGE_S = 90L * 86_400 - 3_600

    /**
     * Âge du début du SOS au moment de l'envoi : horloge monotone si le téléphone n'a pas
     * redémarré depuis, sinon écart d'horloge murale ; toujours dans [0, MAX_AGE_S].
     */
    fun ageS(nowWall: Long, startedWall: Long, nowElapsed: Long, startedElapsed: Long, sameBoot: Boolean): Long {
        val ms = if (sameBoot && startedElapsed > 0 && nowElapsed >= startedElapsed) nowElapsed - startedElapsed else nowWall - startedWall
        return (ms / 1000).coerceIn(0, MAX_AGE_S)
    }

    enum class Kind(val wire: String) { SMS("sms"), CALL("call"), EMERGENCY("emergency"), INCOMING("incoming"), CANCELLED("cancelled"), HANDLED("handled") }

    /**
     * Étape ajoutée au déroulé en cours ; 60 au plus (le serveur en refuserait davantage).
     * startedAt et now : horloge monotone (elapsedRealtime) du même démarrage.
     */
    fun add(steps: JSONArray, startedAt: Long, now: Long, kind: Kind, contactId: String? = null, result: String? = null): JSONArray {
        if (steps.length() >= MAX_STEPS) return steps
        val o = JSONObject().put("atS", ((now - startedAt) / 1000).coerceIn(0, 86_400)).put("kind", kind.wire)
        if (contactId != null) o.put("contactId", contactId)
        if (result != null) o.put("result", result)
        return steps.put(o)
    }

    /** Issue envoyée au serveur : celle de la cascade, sinon « interrompu ». */
    fun outcome(status: SosCascade.Status?): String = when (status) {
        SosCascade.Status.ANSWERED -> "answered"
        SosCascade.Status.CANCELLED -> "cancelled"
        SosCascade.Status.EMERGENCY -> "emergency"
        SosCascade.Status.HANDLED -> "handled"
        SosCascade.Status.CALLING, null -> "interrupted"
    }

    /** SOS fini : rangé avec les autres en attente d'envoi (10 au plus, jamais deux fois le même). */
    fun finish(pending: JSONArray, runId: String, startedAt: Long, outcome: String, steps: JSONArray, startedElapsed: Long = 0, boot: Int = -1): JSONArray {
        val out = JSONArray()
        for (i in 0 until pending.length()) pending.optJSONObject(i)?.takeIf { it.optString("runId") != runId }?.let { out.put(it) }
        out.put(JSONObject().put("runId", runId).put("startedAt", startedAt).put("startedElapsed", startedElapsed).put("boot", boot)
            .put("outcome", outcome).put("steps", steps))
        while (out.length() > MAX_RUNS) out.remove(0)
        return out
    }

    /** SMS encore sans résultat à la fin du SOS : notés « en attente » (jamais « envoyé » supposé). */
    fun pendingSms(steps: JSONArray, startedAt: Long, now: Long, pending: List<String>): JSONArray {
        var out = steps
        pending.forEach { out = add(out, startedAt, now, Kind.SMS, it, "pending") }
        return out
    }

    /** Déroulé envoyé (ou refusé pour de bon) : retiré. */
    fun drop(pending: JSONArray, runId: String): JSONArray {
        val out = JSONArray()
        for (i in 0 until pending.length()) pending.optJSONObject(i)?.takeIf { it.optString("runId") != runId }?.let { out.put(it) }
        return out
    }

    fun parse(raw: String?): JSONArray = try { JSONArray(raw ?: "[]") } catch (e: Exception) { JSONArray() }
}
