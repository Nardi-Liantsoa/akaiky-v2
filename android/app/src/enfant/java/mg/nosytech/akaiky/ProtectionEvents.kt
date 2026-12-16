package mg.nosytech.akaiky

import android.content.Context
import android.util.Log

/**
 * Contournements vus par le téléphone en mode simple (NAR-317), un seul point de passage. Les noms
 * sont ceux de la liste fermée du serveur (`ESCAPE_KINDS`, `POST /api/device/escape`, NAR-316).
 *
 * Notés dans le journal du téléphone (type seul, rien de l'écran) et envoyés au serveur par
 * [listener] (NAR-319).
 */
object ProtectionEvents {
    enum class Kind(val wire: String) {
        UNPINNED("unpinned"),
        GUARD_OFF("guard_off"),
        ADMIN_OFF("admin_off"),
        POWER_MENU("power_menu"),
        SAFE_MODE_ATTEMPT("safe_mode_attempt"),
    }

    /**
     * Abonné unique, appelé sur le fil de l'appelant, ne doit jamais bloquer. Par défaut (NAR-319) :
     * envoi au serveur par [EscapeReporter] (fil à part, filtré par mode, armement et sortie du parent),
     * posé dès le chargement de l'objet, donc dans tout processus (garde, récepteurs, app).
     */
    @Volatile var listener: ((Context, Kind) -> Unit)? = { ctx, kind -> EscapeReporter.report(ctx, kind.wire) }

    fun report(context: Context, kind: Kind) {
        Log.i("AkaikyProtection", "Contournement vu : ${kind.wire}")
        try { listener?.invoke(context.applicationContext, kind) } catch (e: Exception) { Log.w("AkaikyProtection", "Abonné en échec", e) }
    }
}
