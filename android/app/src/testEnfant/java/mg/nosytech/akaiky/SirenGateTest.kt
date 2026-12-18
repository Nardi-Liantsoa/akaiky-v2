package mg.nosytech.akaiky

import mg.nosytech.akaiky.SirenGate.Line
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Sirène pendant les appels du SOS : jamais sur un appel, reprise sans à-coups entre deux. */
class SirenGateTest {
    @Test
    fun muettePendantQuUnAppelSonneOuEstEnLigne() {
        // Appel entrant pendant le SOS (contact ou inconnu) : la sonnerie, pas la sirène.
        assertNull(SirenGate.wait(Line.RINGING, callPending = false, moreCalls = true, quietForMs = Long.MAX_VALUE))
        assertNull(SirenGate.wait(Line.RINGING, callPending = false, moreCalls = false, quietForMs = Long.MAX_VALUE))
        assertNull(SirenGate.wait(Line.OFFHOOK, callPending = false, moreCalls = false, quietForMs = Long.MAX_VALUE))
        assertNull(SirenGate.wait(Line.OFFHOOK, callPending = true, moreCalls = true, quietForMs = 0))
    }

    @Test
    fun muettePendantLaComposition() {
        // Appel lancé, pas encore « en ligne » (ou état des appels illisible) : rien.
        assertNull(SirenGate.wait(Line.IDLE, callPending = true, moreCalls = true, quietForMs = Long.MAX_VALUE))
        assertNull(SirenGate.wait(null, callPending = true, moreCalls = true, quietForMs = Long.MAX_VALUE))
    }

    @Test
    fun entreDeuxAppelsDeLaCascadeElleAttendAvantDeReprendre() {
        // Raccroché, la cascade lit le journal puis appelle le suivant (quelques secondes) : pas de rafale.
        assertEquals(SirenGate.BETWEEN_CALLS_MS, SirenGate.wait(Line.IDLE, callPending = false, moreCalls = true, quietForMs = 0))
        assertEquals(SirenGate.BETWEEN_CALLS_MS - 3000, SirenGate.wait(Line.IDLE, callPending = false, moreCalls = true, quietForMs = 3000))
        // La cascade attend vraiment (journal d'appels lent à lire) : la sirène revient.
        assertEquals(0L, SirenGate.wait(Line.IDLE, callPending = false, moreCalls = true, quietForMs = SirenGate.BETWEEN_CALLS_MS))
        assertEquals(0L, SirenGate.wait(null, callPending = false, moreCalls = true, quietForMs = SirenGate.BETWEEN_CALLS_MS + 1))
    }

    @Test
    fun sansAutreAppelPrevuElleRevientVite() {
        // Composeur des secours, appel inconnu rejeté avant le premier appel : courte attente seulement.
        assertEquals(SirenGate.SETTLE_MS, SirenGate.wait(Line.IDLE, callPending = false, moreCalls = false, quietForMs = 0))
        assertEquals(0L, SirenGate.wait(Line.IDLE, callPending = false, moreCalls = false, quietForMs = SirenGate.SETTLE_MS))
    }

    @Test
    fun avantToutAppelElleSonneToutDeSuite() {
        // Début du SOS : aucun appel encore vu, la sirène part aussitôt.
        assertEquals(0L, SirenGate.wait(Line.IDLE, callPending = false, moreCalls = true, quietForMs = Long.MAX_VALUE))
        assertEquals(0L, SirenGate.wait(null, callPending = false, moreCalls = true, quietForMs = Long.MAX_VALUE))
    }

    @Test
    fun volumeRenduEstCeluiDAvantLeSos() {
        // Le volume d'avant le SOS, gardé au premier lancement, est celui rendu même après une reprise.
        assertEquals(4, SirenGate.volumeToRestore(saved = null, current = 4))
        assertEquals(4, SirenGate.volumeToRestore(saved = 4, current = 7))
        assertEquals(-1, SirenGate.volumeToRestore(saved = null, current = -1))
    }
}
