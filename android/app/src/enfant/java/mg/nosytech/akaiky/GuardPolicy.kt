package mg.nosytech.akaiky

/**
 * Garde du verrou (NAR-261), sans dépendance Android : testée par GuardPolicyTest.
 *
 * Le lock task n'autorise que des paquets entiers, et laisse une app autorisée ouvrir l'écran
 * d'un autre paquet dans sa propre tâche. Depuis le composeur, l'enfant atteint ainsi le transfert
 * d'appel (`com.android.phone`), les numéros bloqués (Telecom) ou les réglages du composeur, qu'aucune
 * restriction Android ne ferme. La garde (AkaikyGuardService, service d'accessibilité) referme ces
 * écrans pendant le verrou et ramène l'app.
 *
 * Jamais fermés : écran d'appel, composeur d'urgence et rappel d'urgence, l'app elle-même.
 */
object GuardPolicy {
    /**
     * Paquets de la téléphonie : seuls leurs écrans de réglages sont fermés. Constructeurs : réglages
     * d'appel de Samsung ; les autres (Tecno, Itel, Xiaomi…) restent à relever sur leurs téléphones.
     */
    val TELEPHONY = setOf("com.android.phone", "com.android.server.telecom", "com.samsung.android.app.telephonyui")

    /** Réglages du téléphone : tout écran fermé pendant le verrou. */
    const val SETTINGS = "com.android.settings"

    // Écrans de réglages, reconnus à leur nom de classe (AOSP et Google : CallFeaturesSetting,
    // GsmUmtsCallForwardOptions, PhoneAccountSettingsActivity, BlockedNumbersActivity,
    // DialerSettingsActivity, FdnSetting, CallBarring…). Pas « voicemail » ni « phoneaccount » seuls :
    // lecture de la messagerie et choix de la carte SIM restent ouverts.
    private val SETTINGS_HINTS = listOf("setting", "callforward", "blockednumber", "fdn", "callbarring")

    // Jamais fermés dans la téléphonie et le composeur : écran d'appel (paquet `incallui`), composeur
    // d'urgence et sortie du rappel d'urgence, reconnus à leur nom exact (jamais une sous-chaîne, qui
    // exempterait « …SecMobileNetworkSettings » ou un écran des Réglages).
    private val NEVER_CLASSES = setOf("EmergencyDialer", "EmergencyCallbackModeExitDialog")

    private fun exempt(cls: String): Boolean =
        ".incallui." in cls || cls.endsWith("InCallActivity") || cls.substringAfterLast('.') in NEVER_CLASSES

    fun shouldClose(pkg: String?, cls: String?, locked: Boolean, own: String, dialers: Set<String>): Boolean {
        if (!locked || pkg.isNullOrBlank() || pkg == own) return false
        // Réglages du téléphone : tout écran, sans exception, pendant le verrou.
        if (pkg == SETTINGS) return true
        if (pkg !in TELEPHONY && pkg !in dialers) return false
        val name = cls.orEmpty()
        if (exempt(name)) return false
        val c = name.lowercase()
        return SETTINGS_HINTS.any { it in c }
    }
}
