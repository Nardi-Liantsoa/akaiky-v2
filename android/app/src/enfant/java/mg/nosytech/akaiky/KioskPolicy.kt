package mg.nosytech.akaiky

import android.os.UserManager

/**
 * Règles du verrou de l'app enfant (NAR-167), testées sur la JVM par KioskPolicyTest. Seule
 * dépendance Android : les noms de restrictions de UserManager, constantes compilées dans le code
 * (aucune autre méthode ni champ d'Android ici, sans quoi les tests JVM ne tournent plus). Le
 * plugin (KioskPlugin) les applique avec DevicePolicyManager.
 */
object KioskPolicy {
    /** Sortie temporaire bornée : 15 minutes au plus (CdC §5.3). */
    const val MAX_UNLOCK_MINUTES = 15

    fun clampMinutes(minutes: Int): Int = minutes.coerceIn(1, MAX_UNLOCK_MINUTES)

    /**
     * Fenêtre de sortie, mesurée sur l'horloge depuis le démarrage (elapsedRealtime) :
     * changer l'heure du téléphone ne la prolonge pas, et un redémarrage la ferme
     * (numéro de démarrage différent, ou horloge repartie de zéro).
     */
    data class Window(val startElapsed: Long, val untilElapsed: Long, val boot: Int)

    fun open(nowElapsed: Long, boot: Int, minutes: Int): Window =
        Window(nowElapsed, nowElapsed + clampMinutes(minutes) * 60_000L, boot)

    fun isOpen(window: Window?, nowElapsed: Long, boot: Int): Boolean =
        window != null &&
            window.boot == boot &&
            nowElapsed >= window.startElapsed &&
            nowElapsed < window.untilElapsed &&
            // Une fenêtre plus longue que permis (préférences modifiées) ne vaut rien.
            window.untilElapsed - window.startElapsed <= MAX_UNLOCK_MINUTES * 60_000L

    /** État du téléphone vu par les restrictions (NAR-215). */
    enum class State { LOCKED, PARENT_WINDOW, RELEASED }

    data class Restrictions(val add: List<String>, val clear: List<String>)

    /**
     * Toujours posées tant que le téléphone est armé, sortie du parent comprise : la sortie ouvre
     * les réglages au parent, jamais la réinitialisation, l'installation ni la désinstallation.
     */
    fun alwaysRestrictions(sdk: Int, debug: Boolean): List<String> = buildList {
        add(UserManager.DISALLOW_FACTORY_RESET)
        add(UserManager.DISALLOW_SAFE_BOOT)
        add(UserManager.DISALLOW_ADD_USER)
        add(UserManager.DISALLOW_INSTALL_APPS)
        add(UserManager.DISALLOW_INSTALL_UNKNOWN_SOURCES)
        add(UserManager.DISALLOW_UNINSTALL_APPS)
        add(UserManager.DISALLOW_USB_FILE_TRANSFER)
        add(UserManager.DISALLOW_MOUNT_PHYSICAL_MEDIA)
        // L'heure ne recule pas : le délai entre deux essais de code en dépend.
        add(UserManager.DISALLOW_CONFIG_DATE_TIME)
        if (sdk >= 28) add(UserManager.DISALLOW_AIRPLANE_MODE)
        // Position : jamais coupable, même pendant la sortie (SOS, « Où est … ? »), à partir
        // d'Android 11, où Kiosk.enforce la rallume (setLocationEnabled). Sur 9 et 10, la
        // restriction figerait une position coupée : posée pendant le verrou seulement.
        if (sdk >= 30) add(UserManager.DISALLOW_CONFIG_LOCATION)
        // Débogage USB : coupé dans l'APK distribué seulement ; une version de
        // développement garde adb, sans quoi un émulateur verrouillé est perdu.
        if (!debug) add(UserManager.DISALLOW_DEBUGGING_FEATURES)
    }

    /**
     * Posées pendant le verrou, levées pendant la sortie du parent (NAR-215) : l'enfant ne change
     * aucun réglage du téléphone, le parent règle le Wi-Fi, les comptes, la langue… avec le code.
     * Jamais une restriction qui couperait le SOS (SMS, appels, volume de la sirène, micro) :
     * voir [SOS_CRITICAL].
     */
    fun lockedRestrictions(sdk: Int): List<String> = buildList {
        add(UserManager.DISALLOW_CONFIG_WIFI)
        add(UserManager.DISALLOW_CONFIG_MOBILE_NETWORKS)
        add(UserManager.DISALLOW_CONFIG_BLUETOOTH)
        add(UserManager.DISALLOW_CONFIG_TETHERING)
        add(UserManager.DISALLOW_CONFIG_VPN)
        add(UserManager.DISALLOW_NETWORK_RESET)
        add(UserManager.DISALLOW_MODIFY_ACCOUNTS)
        add(UserManager.DISALLOW_CONFIG_CREDENTIALS)
        add(UserManager.DISALLOW_SET_WALLPAPER)
        add(UserManager.DISALLOW_SET_USER_ICON)
        add(UserManager.DISALLOW_FUN)
        add(UserManager.DISALLOW_BLUETOOTH_SHARING)
        add(UserManager.DISALLOW_AUTOFILL)
        if (sdk >= 28) {
            add(UserManager.DISALLOW_CONFIG_LOCALE)
            add(UserManager.DISALLOW_CONFIG_SCREEN_TIMEOUT)
            add(UserManager.DISALLOW_CONFIG_BRIGHTNESS)
            add(UserManager.DISALLOW_USER_SWITCH)
            add(UserManager.DISALLOW_PRINTING)
        }
        if (sdk >= 29) add(UserManager.DISALLOW_CONFIG_PRIVATE_DNS)
        // Position sur Android 9 et 10 (voir alwaysRestrictions) : le parent peut la rallumer.
        if (sdk in 28..29) add(UserManager.DISALLOW_CONFIG_LOCATION)
        // Pas DISALLOW_DATA_ROAMING : Android coupe alors l'itinérance des données, et un enfant à
        // l'étranger perdrait SOS en ligne et réveils ; DISALLOW_CONFIG_MOBILE_NETWORKS fige le réglage.
    }

    /** Restrictions qui couperaient une fonction de sécurité : jamais posées par le verrou. */
    val SOS_CRITICAL = setOf(
        UserManager.DISALLOW_SMS,
        UserManager.DISALLOW_OUTGOING_CALLS,
        UserManager.DISALLOW_ADJUST_VOLUME,
        UserManager.DISALLOW_UNMUTE_MICROPHONE,
        UserManager.DISALLOW_SHARE_LOCATION,
    )

    /**
     * Restrictions à poser et à lever selon l'état : verrouillé, tout ; sortie du parent, les
     * permanentes seulement ; libéré, plus rien (débogage compris, posé par une release).
     */
    fun restrictions(state: State, sdk: Int, debug: Boolean): Restrictions {
        val always = alwaysRestrictions(sdk, debug)
        val locked = lockedRestrictions(sdk)
        return when (state) {
            State.LOCKED -> Restrictions(add = always + locked, clear = emptyList())
            State.PARENT_WINDOW -> Restrictions(add = always, clear = locked)
            State.RELEASED -> Restrictions(add = emptyList(), clear = (always + locked + UserManager.DISALLOW_DEBUGGING_FEATURES).distinct())
        }
    }

    /**
     * Paquets autorisés pendant le verrou : l'app, puis le composeur et Telecom, sans
     * lesquels l'écran d'appel (décrocher, raccrocher) et le composeur d'urgence ne
     * s'affichent pas en lock task. Pas de contrôle « installé » : depuis Android 11, la
     * visibilité des paquets le ferait échouer en silence (vu sur émulateur), et un nom
     * absent ne donne rien (installer une app est interdit par le verrou).
     */
    fun lockTaskPackages(own: String, callPackages: List<String?>): Array<String> =
        (listOf(own) + callPackages.filterNotNull().map { it.trim() }.filter { it.isNotEmpty() && it != own })
            .distinct()
            .toTypedArray()

    // --- Mode simple (NAR-317) : verrou sans Device Owner ---------------------------------------

    /**
     * `FULL` : Device Owner (lock task, restrictions, lanceur imposé) ; `PARTIAL` : app installée à la
     * main, épinglée par `startLockTask()` (confirmation touchée par la garde), aucune restriction
     * `UserManager`, aucune liste d'applications autorisées. Les règles de `FULL` ne changent pas.
     */
    enum class Mode { FULL, PARTIAL }

    fun mode(deviceOwner: Boolean): Mode = if (deviceOwner) Mode.FULL else Mode.PARTIAL

    /**
     * Sortie de l'épinglage demandée par l'app elle-même pour un appel (essai NAR-315 : épinglée,
     * elle ne montre ni l'écran d'appel ni le composeur). `CALL` : appel sortant vers un contact, le
     * temps qu'il démarre ; `EMERGENCY` : composeur des secours prérempli, le temps que l'enfant
     * appuie sur « Appeler ». Un appel vu en cours prend le relais ([nextExit]).
     */
    enum class Exit { NONE, CALL, EMERGENCY }

    const val CALL_EXIT_MS = 30_000L
    const val EMERGENCY_EXIT_MS = 120_000L

    fun exitDuration(exit: Exit): Long = when (exit) {
        Exit.NONE -> 0L
        Exit.CALL -> CALL_EXIT_MS
        Exit.EMERGENCY -> EMERGENCY_EXIT_MS
    }

    /**
     * Sortie pour appel encore valable : même démarrage, horloge monotone, durée de sa raison au
     * plus (une échéance plus lointaine, préférences modifiées, ne vaut rien).
     */
    fun activeExit(exit: Exit, startElapsed: Long, boot: Int, nowElapsed: Long, nowBoot: Int): Exit =
        if (exit != Exit.NONE && boot == nowBoot && nowElapsed >= startElapsed && nowElapsed - startElapsed < exitDuration(exit)) exit
        else Exit.NONE

    /** Appel vu en cours : la sortie pour appel a servi, l'appel la tient ; sa fin ré-épingle. */
    fun nextExit(exit: Exit, inCall: Boolean?): Exit = if (inCall == true && exit == Exit.CALL) Exit.NONE else exit

    /**
     * Lecture toutes les 200 ms (le désépinglage n'envoie pas toujours d'événement) ; essais espacés de
     * 4 s : chaque `startLockTask()` recrée la boîte « Épingler l'application ? », qui met 1 à 3 s à
     * s'afficher (émulateur Android 14) ; un essai plus tôt la remplace avant que la garde la touche.
     * Moins que la fenêtre de confirmation de la garde (GuardPolicy.PIN_CONFIRM_WINDOW_MS, 5 s).
     */
    const val PIN_POLL_MS = 200L
    const val PIN_RETRY_MS = 4_000L

    data class PinInputs(
        /** Verrou voulu (téléphone protégé par l'assistant). */
        val armed: Boolean,
        /** Sortie du parent ouverte (code parent, 15 min). */
        val parentWindow: Boolean,
        /** Épinglée en ce moment (`lockTaskModeState` différent de NONE). */
        val pinned: Boolean,
        /** Appel en cours (sonnerie comprise) ; null si illisible. */
        val inCall: Boolean?,
        /** SOS natif en cours (cascade d'appels, composeur des secours). */
        val sos: Boolean,
        /** Sortie pour appel en cours ([activeExit]). */
        val exit: Exit,
    )

    enum class PinAction { NONE, PIN, UNPIN }

    /**
     * Décision du mode simple. Sortie du parent ou appel (sonnerie comprise) : désépinglée. SOS : rien
     * n'est imposé, le service demande lui-même le désépinglage avant chaque appel et le composeur des
     * secours ; jamais ré-épinglée avant sa fin. Sinon, verrou voulu : épinglée. Un appel illisible
     * (permission manquante) ne bloque pas le ré-épinglage : seules les sorties demandées par l'app le
     * retiennent.
     */
    fun partialPin(i: PinInputs): PinAction = when {
        !i.armed -> PinAction.NONE
        i.parentWindow || i.inCall == true || i.exit != Exit.NONE -> if (i.pinned) PinAction.UNPIN else PinAction.NONE
        i.sos -> PinAction.NONE
        i.pinned -> PinAction.NONE
        else -> PinAction.PIN
    }

    /** Nouvel essai d'épinglage permis : le premier, ou 4 s après le précédent (boîte de confirmation). */
    fun mayRetryPin(lastAttemptElapsed: Long, nowElapsed: Long): Boolean =
        lastAttemptElapsed <= 0L || nowElapsed < lastAttemptElapsed || nowElapsed - lastAttemptElapsed >= PIN_RETRY_MS
}
