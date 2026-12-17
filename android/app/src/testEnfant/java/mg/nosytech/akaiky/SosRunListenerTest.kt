package mg.nosytech.akaiky

import org.junit.After
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.json.JSONObject

/**
 * Revue du 17/12/2026 : l'ancienne instance de l'app détruite après le chargement de la nouvelle ne doit
 * pas effacer l'écoute « sosUpdate » que la nouvelle vient de poser.
 */
class SosRunListenerTest {
    @After fun reset() { SosRun.listener = null }

    @Test
    fun seuleLEcouteEnPlaceEstRetiree() {
        val old: (JSONObject) -> Unit = { }
        val fresh: (JSONObject) -> Unit = { }
        SosRun.listener = fresh
        assertFalse(SosRun.detach(old))
        assertSame(fresh, SosRun.listener)
        assertTrue(SosRun.detach(fresh))
        assertNull(SosRun.listener)
    }
}
