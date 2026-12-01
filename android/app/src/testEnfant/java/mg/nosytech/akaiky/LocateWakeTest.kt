package mg.nosytech.akaiky

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

// NAR-258 : réveil natif `locate`, écran éteint.
class LocateWakeTest {
    @Test fun demandeLueSeulementSurUn200QuiLeDit() {
        assertTrue(LocateWake.pending(200, """{"pending":true}"""))
        assertFalse(LocateWake.pending(200, """{"pending":false}"""))
        assertFalse(LocateWake.pending(401, """{"pending":true}"""))
        assertFalse(LocateWake.pending(200, "illisible"))
        assertFalse(LocateWake.pending(200, null))
    }

    @Test fun corpsEnvoyeAgeDuReleveEtAttenteBornes() {
        val r = LocationFix.Result(-18.914561, 47.531234, 12, 3)
        val o = JSONObject(LocateWake.body(r, 2))
        assertEquals(setOf("lat", "lng", "accuracyM", "ageS"), o.keys().asSequence().toSet())
        assertEquals(5, o.getInt("ageS"))
        assertEquals(12, o.getInt("accuracyM"))
        // Jamais plus vieux que ce que le serveur accepte ; attente négative (horloge) ignorée.
        assertEquals(LocationFix.MAX_AGE_S, JSONObject(LocateWake.body(r, 10_000)).getLong("ageS"))
        assertEquals(3, JSONObject(LocateWake.body(r, -5)).getInt("ageS"))
    }

    @Test fun envoiAccepteSeulementSur200() {
        assertTrue(LocateWake.sent(200))
        assertFalse(LocateWake.sent(409))
        assertFalse(LocateWake.sent(401))
    }
}
