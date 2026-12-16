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

    // --- Mode simple (NAR-317) : app épinglée sans Device Owner ----------------------------------
    // Noms relevés par l'essai NAR-315 (docs/MODE-SIMPLE.md) sur Android 14 et 8.1 ; Samsung et
    // Xiaomi : non relevés (appareils absents), voir HANDOFF.md.

    const val SYSTEM_UI = "com.android.systemui"

    /** Bouton « Got it » de la boîte « Épingler l'application ? » (AOSP, Android 8 à 14). */
    const val PIN_BUTTON_ID = "com.android.systemui:id/screen_pinning_ok_button"

    /** Repli sur le texte du bouton, seulement dans une boîte de l'interface système qui parle d'épinglage. */
    private val PIN_BUTTON_TEXTS = setOf("got it", "ok", "compris", "j'ai compris")
    // Phrases entières (jamais « pin » seul : « SIM PIN », « spinner »).
    private val PIN_BOX_HINTS = listOf("app is pinned", "screen is pinned", "pin app", "pin this app", "épingl", "epingl")

    /** Boîte touchée par la garde seulement dans les 5 s qui suivent un épinglage demandé par l'app. */
    const val PIN_CONFIRM_WINDOW_MS = 5_000L

    fun shouldConfirmPin(pkg: String?, pinRequestedAgoMs: Long?): Boolean =
        pkg == SYSTEM_UI && pinRequestedAgoMs != null && pinRequestedAgoMs in 0..PIN_CONFIRM_WINDOW_MS

    private fun norm(t: String?): String = t.orEmpty().trim().lowercase().replace('\u2019', '\'')

    /** Texte d'un bouton de confirmation, quand l'identifiant du bouton est introuvable. */
    fun isPinButtonText(text: String?): Boolean = norm(text) in PIN_BUTTON_TEXTS

    /** La boîte parle d'épinglage (« App is pinned », « Screen is pinned », « Application épinglée »). */
    fun isPinBox(texts: List<String?>): Boolean = texts.any { t -> val n = norm(t); PIN_BOX_HINTS.any { it in n } }

    /** Paquets refermés en entier pendant le verrou du mode simple : Réglages, Play Store, installateurs (et désinstallation). */
    val PARTIAL_CLOSED = setOf(
        SETTINGS,
        "com.android.vending",
        "com.android.packageinstaller",
        "com.google.android.packageinstaller",
        "com.samsung.android.packageinstaller",
        "com.miui.packageinstaller",
    )

    /** La boîte « Redémarrer en mode sans échec » suit le menu d'arrêt de moins de 5 s. */
    const val SAFE_MODE_AFTER_POWER_MS = 5_000L
    private val SAFE_MODE_HINTS = listOf("safe mode", "sans échec", "sans echec")

    /** Menu d'arrêt : `…globalactions.GlobalActionsDialog…` (AOSP) ou tout nom de classe « globalactions ». */
    fun isPowerMenu(pkg: String?, cls: String?): Boolean =
        !pkg.isNullOrBlank() && "globalactions" in cls.orEmpty().lowercase()

    /**
     * « Redémarrer en mode sans échec » : `android.app.AlertDialog` du paquet `android`, sans classe
     * propre. Classe générique : seulement juste après un menu d'arrêt, ou si son texte le dit.
     */
    fun isSafeModeDialog(pkg: String?, cls: String?, sincePowerMenuMs: Long?, text: String?): Boolean {
        if (pkg != "android" || cls != "android.app.AlertDialog") return false
        if (sincePowerMenuMs != null && sincePowerMenuMs in 0..SAFE_MODE_AFTER_POWER_MS) return true
        val n = norm(text)
        return SAFE_MODE_HINTS.any { it in n }
    }

    enum class Action { NONE, BACK, BRING_BACK }

    data class Partial(
        /** Verrou voulu et pas de sortie du parent (garde en pause pendant la sortie). */
        val locked: Boolean,
        /** App épinglée en ce moment. */
        val pinned: Boolean,
        /** Sortie pour appel en cours : composeur permis pour les secours seulement. */
        val exit: KioskPolicy.Exit,
        val own: String,
        val dialers: Set<String>,
        /** Temps depuis le dernier menu d'arrêt refermé, null si aucun. */
        val sincePowerMenuMs: Long?,
        /** Appel en cours (sonnerie comprise) ; null si illisible. */
        val inCall: Boolean? = null,
        /** SOS en cours : le composeur (secours prérempli, appels de la cascade) n'est jamais recouvert. */
        val sos: Boolean = false,
    )

    /**
     * Décision de la garde en mode simple, pour une fenêtre qui s'ouvre. Jamais fermés : l'app,
     * l'écran d'appel, le composeur d'urgence et le rappel d'urgence (noms exacts, comme [shouldClose]).
     * Refermés (retour arrière) : menu d'arrêt, « mode sans échec », Réglages, Play Store, installateur
     * et désinstallation, réglages d'appel du composeur. Désépinglée (appel, SOS, contournement) : tout
     * autre écran (accueil d'un autre lanceur, composeur ordinaire, « Ajouter un appel », autre app)
     * ramène l'app ; seul le composeur reste permis pendant la sortie des secours.
     */
    fun partialAction(pkg: String?, cls: String?, text: String?, ctx: Partial): Action {
        if (!ctx.locked || pkg.isNullOrBlank() || pkg == ctx.own) return Action.NONE
        val name = cls.orEmpty()
        if (exempt(name)) return Action.NONE
        if (isPowerMenu(pkg, name)) return Action.BACK
        if (isSafeModeDialog(pkg, name, ctx.sincePowerMenuMs, text)) return Action.BACK
        if (pkg in PARTIAL_CLOSED) return Action.BACK
        if (shouldClose(pkg, name, true, ctx.own, ctx.dialers)) return Action.BACK
        // Interface système (volet, écran d'appel en notification, boîtes), Android, téléphonie et
        // Telecom (choix de la carte SIM, codes MMI) : laissés, jamais ramenés par-dessus un appel.
        if (pkg == SYSTEM_UI || pkg == "android" || pkg in TELEPHONY) return Action.NONE
        if (ctx.pinned) return Action.NONE
        if ((ctx.exit == KioskPolicy.Exit.EMERGENCY || ctx.sos) && pkg in ctx.dialers) return Action.NONE
        // Appel en cours ou qui démarre (sortie pour appel) : seules les activités du composeur (clavier,
        // « Ajouter un appel ») ramènent l'app ; ses autres fenêtres (sonnerie en surimpression, boîtes,
        // vues sans activité) restent, jamais l'app ramenée par-dessus un appel (émulateur Android 14 :
        // l'appel entrant s'annonce par une fenêtre `android.widget.FrameLayout` du composeur).
        if ((ctx.inCall == true || ctx.exit != KioskPolicy.Exit.NONE) && pkg in ctx.dialers && !name.endsWith("Activity")) return Action.NONE
        return Action.BRING_BACK
    }
}
