package mg.nosytech.akaiky

import java.io.IOException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

// NAR-254 : le service du SOS relit l'alerte en ligne et arrête la cascade sur prise en charge.
class SosOnlineWatchTest {
    private val token = "a".repeat(43)
    private val alert = "6f1c2b1e-0000-4000-8000-0000000005a1"

    @Test fun issueSelonLaReponse() {
        assertEquals(SosOnlineStatus.Outcome.ACTIVE, SosOnlineStatus.outcome(200, """{"status":"active"}"""))
        assertEquals(SosOnlineStatus.Outcome.HANDLED, SosOnlineStatus.outcome(200, """{"status":"handled"}"""))
        assertEquals(SosOnlineStatus.Outcome.CLOSED, SosOnlineStatus.outcome(200, """{"status":"cancelled"}"""))
        assertEquals(SosOnlineStatus.Outcome.CLOSED, SosOnlineStatus.outcome(200, """{"status":"ended"}"""))
        assertEquals(SosOnlineStatus.Outcome.RETRY, SosOnlineStatus.outcome(200, "pas du json"))
        assertEquals(SosOnlineStatus.Outcome.STOP, SosOnlineStatus.outcome(401, null))
        assertEquals(SosOnlineStatus.Outcome.STOP, SosOnlineStatus.outcome(404, null))
        assertEquals(SosOnlineStatus.Outcome.RETRY, SosOnlineStatus.outcome(429, null))
        assertEquals(SosOnlineStatus.Outcome.RETRY, SosOnlineStatus.outcome(503, null))
        assertEquals(alert, SosOnlineStatus.validAlertId(alert.uppercase()))
        assertNull(SosOnlineStatus.validAlertId("../device/me"))
    }

    private fun watch(responses: MutableList<() -> Pair<Int, String?>>, tokenOf: () -> String? = { token }, seen: MutableList<Pair<String, Map<String, String>>> = mutableListOf()): Pair<SosOnlineWatch, IntArray> {
        val handled = IntArray(1)
        val w = SosOnlineWatch("https://api.test/api", alert, tokenOf, { url, headers -> seen += url to headers; responses.removeAt(0)() }, onHandled = { handled[0]++ })
        return w to handled
    }

    @Test fun priseEnChargeUneFoisPuisPlusRien() {
        val seen = mutableListOf<Pair<String, Map<String, String>>>()
        val (w, handled) = watch(mutableListOf({ 200 to """{"status":"active"}""" }, { throw IOException("réseau") }, { 200 to """{"status":"handled"}""" }), seen = seen)
        assertTrue(w.tick())
        assertTrue(w.tick())
        assertFalse(w.tick())
        assertEquals(1, handled[0])
        assertFalse(w.tick())
        assertEquals(3, seen.size)
        assertEquals("https://api.test/api/device/sos/$alert", seen[0].first)
        assertEquals("Heartbeat $token", seen[0].second["Authorization"])
    }

    @Test fun closeOuRefuseeArretSansPriseEnCharge() {
        val (w, handled) = watch(mutableListOf({ 200 to """{"status":"ended"}""" }))
        assertFalse(w.tick())
        assertEquals(0, handled[0])
        val (w2, handled2) = watch(mutableListOf({ 401 to null }))
        assertFalse(w2.tick())
        assertEquals(0, handled2[0])
    }

    @Test fun sansJetonRienNePart() {
        val seen = mutableListOf<Pair<String, Map<String, String>>>()
        val (w, _) = watch(mutableListOf(), tokenOf = { null }, seen = seen)
        assertTrue(w.tick())
        assertEquals(0, seen.size)
    }
}
