package mg.nosytech.akaiky

import android.content.Context
import android.media.RingtoneManager
import android.net.Uri
import android.util.Log
import java.io.File

/**
 * Son de la sirène SOS choisi par un parent sur le téléphone, en mode parent (NAR-331). Le son est
 * **copié** dans le stockage privé de l'app au moment du choix : un SOS ne dépend jamais d'une adresse
 * (son supprimé, téléchargé par le sélecteur de Google dans le stockage partagé, permission retirée).
 * Absent : la sirène Akaiky synthétisée (Siren). Rien ne part vers le serveur.
 */
object SirenSound {
    private const val PREFS = "akaiky_siren_sound"
    private const val KEY_TITLE = "title"
    private const val FILE = "siren-sound"
    /** Au-delà, ce n'est plus un son d'alarme (musique, enregistrement) : refusé. */
    const val MAX_BYTES = 3L * 1024 * 1024

    /**
     * Adresse acceptée : un son du système ou de la médiathèque (sons d'alarme livrés, ou téléchargés
     * par le sélecteur), un réglage du système, une ressource d'un paquet. Jamais `file://` ni un autre
     * fournisseur : le sélecteur n'en rend pas, et rien d'autre n'a à passer par là.
     */
    fun acceptable(uri: String?): Boolean {
        if (uri.isNullOrBlank() || uri.length > 512) return false
        if (uri.any { it.isWhitespace() || it.code < 0x20 }) return false
        return Regex("^content://media/(internal|external|external_primary)/audio/media/[0-9]+(\\?.*)?$").matches(uri) ||
            uri.startsWith("content://settings/system/") ||
            uri.startsWith("android.resource://")
    }

    /** Nom affiché : texte nettoyé, 80 caractères au plus. */
    fun cleanTitle(title: String?): String? =
        title?.filter { !it.isISOControl() }?.trim()?.take(80)?.takeIf { it.isNotEmpty() }

    private fun prefs(context: Context) = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    private fun file(context: Context) = File(context.applicationContext.filesDir, FILE)

    /** Son choisi (copie privée), ou null : sirène Akaiky. */
    fun get(context: Context): File? = file(context).takeIf { it.isFile && it.length() > 0 }

    fun title(context: Context): String? = if (get(context) != null) prefs(context).getString(KEY_TITLE, null) else null

    /**
     * Copie le son choisi (fichier temporaire puis renommage : jamais une copie à moitié écrite).
     * Faux : adresse refusée, illisible ou trop lourde ; le son précédent reste.
     */
    fun adopt(context: Context, uri: String): Boolean {
        if (!acceptable(uri)) return false
        val app = context.applicationContext
        val tmp = File(app.filesDir, "$FILE.tmp")
        return try {
            val parsed = Uri.parse(uri)
            val title = try { RingtoneManager.getRingtone(app, parsed)?.getTitle(app) } catch (e: Exception) { null }
            var total = 0L
            app.contentResolver.openInputStream(parsed).use { input ->
                if (input == null) return false
                tmp.outputStream().use { out ->
                    val buf = ByteArray(16 * 1024)
                    while (true) {
                        val n = input.read(buf)
                        if (n < 0) break
                        total += n
                        if (total > MAX_BYTES) return false
                        out.write(buf, 0, n)
                    }
                }
            }
            if (total == 0L || !tmp.renameTo(file(app))) return false
            prefs(app).edit().putString(KEY_TITLE, cleanTitle(title)).commit()
            true
        } catch (e: Exception) {
            Log.w("AkaikySos", "Son de la sirène illisible", e)
            false
        } finally {
            tmp.delete()
        }
    }

    fun clear(context: Context) {
        file(context).delete()
        prefs(context).edit().clear().commit()
    }
}
