package mg.nosytech.akaiky

/**
 * « Débloquer Android » (NAR-344) : paramètres restreints d'Android 13+, règle pure (testée sur la JVM).
 *
 * Une app installée depuis un fichier APK (navigateur, « Mes fichiers » : `packageSource` 3) a l'opération
 * `android:access_restricted_settings` refusée (`deny` sur Android 14, `default` sur Android 16) :
 * accessibilité (la garde) et, sur Android 15+, SEND_SMS sont refusés. Android ne propose « Autoriser les
 * paramètres restreints » (Infos de l'appli › ⋮) qu'une fois la boîte « Paramètre restreint » montrée :
 * l'opération passe alors à `ignore`, puis à `allow` au toucher du menu. Vu sur Android 14 et 16
 * (émulateurs, APK installé depuis Fichiers) : la boîte s'ouvre directement
 * (`android.settings.SHOW_RESTRICTED_SETTING_DIALOG`, activité exportée de Réglages), son seul affichage
 * fait proposer le menu, et ce seul déblocage lève aussi le refus de SEND_SMS.
 *
 * **L'app ne peut pas lire cette opération** (lecture réservée : `SecurityException`, MANAGE_APPOPS, vu
 * sur Android 14). L'état vient donc de ce que l'app a fait elle-même, gardé jusqu'à la prochaine
 * installation ou mise à jour (qui remet l'opération à zéro) : `blocked` boîte jamais montrée, `seen`
 * boîte montrée, `visited` page de l'app ouverte ensuite (le menu a pu être touché : la garde le
 * confirmera), `allowed` levés pour sûr (garde active, ou opération lisible et autorisée). Null avant
 * Android 13.
 */
object RestrictedUnlock {
    // Valeur d'AppOpsManager.MODE_ALLOWED : la règle reste sans dépendance Android.
    const val MODE_ALLOWED = 0

    fun state(sdk: Int, mode: Int?, guard: Boolean, dialogSeen: Boolean, visited: Boolean): String? = when {
        sdk < 33 -> null
        guard || mode == MODE_ALLOWED -> "allowed"
        visited -> "visited"
        dialogSeen -> "seen"
        else -> "blocked"
    }

    /** Fenêtre à ouvrir au toucher de « Débloquer Android » : la boîte, sinon la page de l'app ; rien si levés. */
    fun first(state: String?): String? = when (state) {
        "blocked" -> "dialog"
        "seen", "visited" -> "appInfo"
        else -> null
    }

    /** Retour de la boîte (ou de son repli) : la page de l'app s'ouvre d'elle-même, sauf paramètres déjà levés. */
    fun afterDialog(state: String?): String? = if (state == "seen" || state == "visited") "appInfo" else null

    /** Marques gardées valables seulement pour l'installation où elles ont été posées. */
    fun marksValid(markedFor: Long, installedAt: Long): Boolean = markedFor != 0L && markedFor == installedAt
}
