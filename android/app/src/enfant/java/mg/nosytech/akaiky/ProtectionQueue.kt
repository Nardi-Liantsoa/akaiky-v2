package mg.nosytech.akaiky

/**
 * « Tout configurer » (NAR-335) : enchaînement des fenêtres Android de l'assistant du mode simple,
 * une fois Android débloqué (paramètres restreints levés sur 13+, NAR-344 ; avant : garde faite à la main). Règle pure (testée sur la JVM) : quels réglages,
 * dans quel ordre, lesquels sont faits, et quelle fenêtre ouvrir ensuite. Le plugin ne fait qu'ouvrir
 * la fenêtre nommée et relire l'état au retour.
 *
 * Réglages, dans l'ordre : `guard` (protection des réglages, service d'accessibilité, NAR-344), `home` (écran d'accueil), `admin` (administrateur), `perms` (appels, SMS,
 * notifications sur 13+, appels sortants sur 8–9), `location` (position, puis « toujours » sur 10+),
 * `filter` (rôles de filtrage et de redirection des appels, 10+ seulement), `battery`.
 * Chaque fenêtre n'est ouverte qu'une fois par passage : un refus passe au réglage suivant.
 */
object ProtectionQueue {
    val ORDER = listOf("guard", "home", "admin", "perms", "location", "filter", "battery")

    data class State(
        // Garde (service d'accessibilité) en marche.
        val guard: Boolean,
        val home: Boolean,
        val admin: Boolean,
        // Appels, SMS (et notifications sur 13+, appels sortants sur 8–9) accordés.
        val perms: Boolean,
        val fine: Boolean,
        // « Toujours » accordée, ou sans objet (Android 8–9).
        val background: Boolean,
        val screeningAvailable: Boolean,
        val screeningHeld: Boolean,
        val redirectionAvailable: Boolean,
        val redirectionHeld: Boolean,
        val battery: Boolean,
    )

    /** Réglages de ce téléphone : le filtrage n'existe que si un rôle d'appel peut être demandé (10+). */
    fun items(s: State): List<String> = ORDER.filter { it != "filter" || s.screeningAvailable || s.redirectionAvailable }

    fun done(item: String, s: State): Boolean = when (item) {
        "guard" -> s.guard
        "home" -> s.home
        "admin" -> s.admin
        "perms" -> s.perms
        "location" -> s.fine && s.background
        "filter" -> (!s.screeningAvailable || s.screeningHeld) && (!s.redirectionAvailable || s.redirectionHeld)
        "battery" -> s.battery
        else -> true
    }

    /** Réglages à faire dans ce passage (tous, ou seulement ceux demandés : « Refaire »), déjà faits exclus. */
    fun todo(s: State, only: Set<String>?): List<String> = items(s).filter { (only == null || it in only) && !done(it, s) }

    /**
     * Prochaine fenêtre à ouvrir pour ce réglage, ou null s'il est fait ou si toutes ses fenêtres ont déjà
     * été ouvertes (`asked`) dans ce passage. Position : la boîte « pendant l'utilisation », puis
     * « toujours » seulement si la première est accordée. Filtrage : le rôle de filtrage, puis celui de
     * redirection.
     */
    fun nextAction(item: String, s: State, asked: Set<String>): String? {
        fun once(action: String, needed: Boolean) = if (needed && action !in asked) action else null
        return when (item) {
            "guard" -> once("guard", !s.guard)
            "home" -> once("home", !s.home)
            "admin" -> once("admin", !s.admin)
            "perms" -> once("perms", !s.perms)
            "battery" -> once("battery", !s.battery)
            "location" -> once("location", !s.fine) ?: if (s.fine) once("background", !s.background) else null
            "filter" -> once("screening", s.screeningAvailable && !s.screeningHeld)
                ?: once("redirection", s.redirectionAvailable && !s.redirectionHeld)
            else -> null
        }
    }

    /** Fenêtres que la file peut ouvrir (noms d'action), pour relire celles déjà ouvertes avant un relancement. */
    val ACTIONS = setOf("guard", "home", "admin", "perms", "location", "background", "screening", "redirection", "battery", "backgroundPage")

    fun parseAsked(raw: String?): Set<String> = raw?.split(",")?.filter { it in ACTIONS }?.toSet() ?: emptySet()
    fun formatAsked(asked: Set<String>): String = asked.filter { it in ACTIONS }.joinToString(",")

    /**
     * Seconde instance de l'app au chargement (revue du 17/12/2026) : `other` ferme l'ancienne, `self` ferme la nouvelle,
     * null rien. Pendant un SOS, l'ancienne (qui le porte : alerte en ligne, positions) est toujours gardée. Sinon,
     * l'ancienne n'est fermée que pour l'écran d'accueil : relance marquée pendant « Tout configurer », ou lancement
     * par la catégorie HOME (Akaiky devenu écran d'accueil). Tout autre lancement (un toucher de notification) ne
     * ferme jamais l'instance en cours : la nouvelle se ferme, jamais deux écrans de l'app à la fois.
     */
    fun onLoad(otherLive: Boolean, relaunchMarked: Boolean, homeLaunch: Boolean, sosActive: Boolean): String? = when {
        !otherLive -> null
        sosActive -> "self"
        relaunchMarked || homeLaunch -> "other"
        else -> "self"
    }
}

