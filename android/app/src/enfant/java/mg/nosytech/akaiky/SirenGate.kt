package mg.nosytech.akaiky

/**
 * Sirène du SOS pendant la cascade d'appels (règle pure, testée sur la JVM) : jamais pendant
 * qu'un appel sonne, est en ligne ou se compose, et pas de rafale entre deux appels de la
 * cascade (raccroché, journal lu, appel suivant : quelques secondes). Elle ne revient que si
 * la cascade attend vraiment (BETWEEN_CALLS_MS sans appel), ou après SETTLE_MS quand plus aucun
 * appel n'est prévu (composeur des secours, fin de liste).
 */
object SirenGate {
    enum class Line { IDLE, RINGING, OFFHOOK }

    const val BETWEEN_CALLS_MS = 8_000L
    const val SETTLE_MS = 2_000L

    /**
     * null : muette (aucune reprise prévue) ; sinon délai avant de la faire sonner (0 : tout de
     * suite). `line` : état des appels (null : illisible) ; `callPending` : appel de la cascade
     * lancé et pas encore fini, attente de ligne libre ou appel repris en cours ; `moreCalls` :
     * la cascade appelle encore ; `quietForMs` : temps depuis la dernière fois qu'elle s'est tue
     * pour un appel (Long.MAX_VALUE si jamais).
     */
    fun wait(line: Line?, callPending: Boolean, moreCalls: Boolean, quietForMs: Long): Long? {
        if (line == Line.RINGING || line == Line.OFFHOOK || callPending) return null
        val hold = if (moreCalls) BETWEEN_CALLS_MS else SETTLE_MS
        return (hold - quietForMs).coerceAtLeast(0L)
    }

    /**
     * Volume du flux alarme à rendre à la fin : celui gardé au premier lancement de ce SOS
     * (processus tué puis repris : le volume lu serait déjà celui poussé au maximum).
     */
    fun volumeToRestore(saved: Int?, current: Int): Int = saved ?: current
}
