package mg.nosytech.akaiky

import android.os.Handler
import android.os.Looper
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * Position à la demande (NAR-204) : un relevé unique quand l'écran le demande (un parent
 * regarde, GET /api/device/locate), jamais en continu. Relevé : OneFix (partagé avec le réveil
 * natif `locate` écran éteint, NAR-258, LocateService). Règles : LocationFix.
 * Permission accordée d'office en Device Owner, comme pour le SOS. Aucune position écrite dans
 * les journaux ni gardée sur le téléphone : elle part à l'écran, qui l'envoie au serveur.
 */
@CapacitorPlugin(name = "AkaikyLocation")
class LocationPlugin : Plugin() {
    private val handler = Handler(Looper.getMainLooper())
    private val fix by lazy { OneFix(context, handler) }
    /** Greffon détruit : un appel arrivé après est refusé, jamais laissé sans réponse. */
    private var destroyed = false

    /** Relevé en cours abandonné (écran passé en arrière-plan, session perdue) : GPS rendu tout de suite. */
    @PluginMethod
    fun cancel(call: PluginCall) {
        handler.post { fix.cancel(); call.resolve() }
    }

    /** { lat, lng, accuracyM, ageS } ; refus : `busy`, `denied`, `unavailable`, `timeout`, `cancelled`. */
    @PluginMethod
    fun currentPosition(call: PluginCall) {
        handler.post {
            if (destroyed) return@post call.reject("Relevé abandonné.", "cancelled")
            val wanted = call.getLong("timeoutMs") ?: LocationFix.TIMEOUT_MS
            fix.start(wanted) { r, code ->
                if (r != null) call.resolve(JSObject().put("lat", r.lat).put("lng", r.lng).put("accuracyM", r.accuracyM).put("ageS", r.ageS))
                else call.reject(MESSAGES[code] ?: "Position indisponible.", code ?: "unavailable")
            }
        }
    }

    /**
     * Texte de la notification du relevé fait par le natif écran éteint (NAR-258), traduit par
     * l'écran dans la langue de l'enfant ; gardé pour le prochain réveil `locate`.
     */
    @PluginMethod
    fun setLocateNotice(call: PluginCall) {
        LocateService.saveNotice(context, call.getString("title"), call.getString("text"), call.getString("channel"))
        call.resolve()
    }

    // Activité détruite pendant un relevé : GPS rendu (jamais d'écoute laissée en place). Les
    // appels déjà en file passent encore par currentPosition, qui les refuse : aucun laissé sans réponse.
    override fun handleOnDestroy() {
        destroyed = true
        handler.post { fix.cancel() }
    }

    private companion object {
        val MESSAGES = mapOf(
            "busy" to "Relevé déjà en cours.", "denied" to "Position non autorisée.", "unavailable" to "Position indisponible.",
            "timeout" to "Aucune position dans le délai.", "cancelled" to "Relevé abandonné.",
        )
    }
}
