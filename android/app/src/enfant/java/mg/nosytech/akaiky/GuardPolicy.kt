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
    /** Paquets de la téléphonie : seuls leurs écrans de réglages sont fermés. */
    val TELEPHONY = setOf("com.android.phone", "com.android.server.telecom")

    /** Réglages du téléphone : tout écran fermé pendant le verrou. */
    const val SETTINGS = "com.android.settings"

    // Écrans de réglages, reconnus à leur nom de classe (AOSP et Google : CallFeaturesSetting,
    // GsmUmtsCallForwardOptions, PhoneAccountSettingsActivity, BlockedNumbersActivity,
    // DialerSettingsActivity, FdnSetting, CallBarring…).
    private val SETTINGS_HINTS = listOf("setting", "callforward", "blockednumber", "phoneaccount", "fdn", "callbarring", "voicemail")

    // Jamais fermés : appel en cours, urgence (composeur d'urgence, sortie du rappel d'urgence).
    private val NEVER = listOf("incall", "emergency", "ecm")

    fun shouldClose(pkg: String?, cls: String?, locked: Boolean, own: String, dialers: Set<String>): Boolean {
        if (!locked || pkg.isNullOrBlank() || pkg == own) return false
        val c = cls.orEmpty().lowercase()
        if (NEVER.any { it in c }) return false
        if (pkg == SETTINGS) return true
        val settingsScreen = SETTINGS_HINTS.any { it in c }
        return settingsScreen && (pkg in TELEPHONY || pkg in dialers)
    }
}
