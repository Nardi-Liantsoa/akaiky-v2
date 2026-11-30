package mg.nosytech.akaiky

import org.json.JSONArray
import org.json.JSONObject

/**
 * Déroulé d'un SOS natif (NAR-255), gardé dans les préférences privées du SOS puis envoyé au
 * serveur par l'écran au retour du réseau (`PUT /api/device/sos-runs/:id`). Étapes : SMS
 * (envoyé, en échec), appel (décroché, pas de réponse, impossible), composeur des secours, un
 * contact qui appelle, annulation, prise en charge par un parent. Un contact est désigné par son
 * identifiant de la liste, **jamais un numéro ni une position**. Heure : secondes depuis le
 * début du SOS (jamais l'heure du téléphone, que le serveur ne croit pas).
 */
object SosJournal {
    const val MAX_STEPS = 60
    /** SOS finis en attente d'envoi : les plus anciens oubliés au-delà. */
    const val MAX_RUNS = 10

    enum class Kind(val wire: String) { SMS("sms"), CALL("call"), EMERGENCY("emergency"), INCOMING("incoming"), CANCELLED("cancelled"), HANDLED("handled") }

    /** Étape ajoutée au déroulé en cours ; 60 au plus (le serveur en refuserait davantage). */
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
    fun finish(pending: JSONArray, runId: String, startedAt: Long, outcome: String, steps: JSONArray): JSONArray {
        val out = JSONArray()
        for (i in 0 until pending.length()) pending.optJSONObject(i)?.takeIf { it.optString("runId") != runId }?.let { out.put(it) }
        out.put(JSONObject().put("runId", runId).put("startedAt", startedAt).put("outcome", outcome).put("steps", steps))
        while (out.length() > MAX_RUNS) out.remove(0)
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
