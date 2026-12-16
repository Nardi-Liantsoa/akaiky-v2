package mg.nosytech.akaiky

import android.content.Context
import android.util.Log

/**
 * Contournements vus par le téléphone en mode simple (NAR-317), un seul point de passage. Les noms
 * sont ceux de la liste fermée du serveur (`ESCAPE_KINDS`, `POST /api/device/escape`, NAR-316).
 *
 * Cette coque les note seulement dans le journal du téléphone (type seul, rien de l'écran) ; leur
 * envoi au serveur est le travail de NAR-319, qui s'abonne par [listener] sans toucher aux appelants.
 */
object ProtectionEvents {
    enum class Kind(val wire: String) {
        UNPINNED("unpinned"),
        GUARD_OFF("guard_off"),
        ADMIN_OFF("admin_off"),
        POWER_MENU("power_menu"),
        SAFE_MODE_ATTEMPT("safe_mode_attempt"),
    }

    /** Abonné unique (NAR-319) ; appelé sur le fil de l'appelant, ne doit jamais bloquer. */
    @Volatile var listener: ((Context, Kind) -> Unit)? = null

    fun report(context: Context, kind: Kind) {
        Log.i("AkaikyProtection", "Contournement vu : ${kind.wire}")
        try { listener?.invoke(context.applicationContext, kind) } catch (e: Exception) { Log.w("AkaikyProtection", "Abonné en échec", e) }
    }
}
