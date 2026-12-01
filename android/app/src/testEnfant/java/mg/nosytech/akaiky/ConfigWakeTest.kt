package mg.nosytech.akaiky

import java.io.IOException
import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

// NAR-257 : réveil natif `config`, WebView endormie.
class ConfigWakeTest {
    private val base = "https://api.test/api"
    private val token = "a".repeat(43)
    // Numéros déjà en E.164 dans la configuration du serveur ; le reste est refusé.
    private val e164 = { s: String -> s.takeIf { it.startsWith("+261") } }

    private val config = """{
      "contacts": [
        {"id": "c1", "phone": "+261341234567", "parent": true, "position": 1},
        {"id": "c2", "phone": "+261331234567", "parent": false, "position": 2},
        {"id": "c3", "phone": "pas un numéro", "parent": true, "position": 3}
      ],
      "country": "mg",
      "schedules": [{"days": 31, "startMin": 480, "endMin": 720, "label": "École", "id": "s1"}],
      "timezone": "Indian/Antananarivo",
      "allowedApps": [{"package": "b.app", "position": 2}, {"package": "a.app", "position": 1}],
      "relockRequestedAt": "2026-12-01T10:00:00Z"
    }"""

    @Test fun configLueCommeLEcran() {
        val p = ConfigWake.parse(config, e164)!!
        assertEquals(setOf("+261341234567", "+261331234567"), p.numbers)
        assertEquals(setOf("+261341234567"), p.parents)
        assertEquals("MG", p.country)
        // Plages : jours et minutes seulement (ni nom ni identifiant vers le natif).
        val s = JSONArray(p.schedules).getJSONObject(0)
        assertEquals(setOf("days", "startMin", "endMin"), s.keys().asSequence().toSet())
        assertEquals("Indian/Antananarivo", p.timezone)
        assertEquals(listOf("a.app", "b.app"), p.packages)
    }

    @Test fun configIllisibleOuSansContactsRienDApplique() {
        assertNull(ConfigWake.parse("pas du json", e164))
        assertNull(ConfigWake.parse("""{"country":"MG"}""", e164))
        assertNull(ConfigWake.parse(null, e164))
        // Fuseau inconnu : ignoré (comme safeTimeZone de l'écran), le reste appliqué.
        assertNull(ConfigWake.parse("""{"contacts":[],"timezone":"Mars/Olympus"}""", e164)!!.timezone)
    }

    @Test fun ordreDeReverrouillage() {
        assertTrue(ConfigWake.relockDue(200, """{"relockDue":true}"""))
        assertFalse(ConfigWake.relockDue(200, """{"relockDue":false}"""))
        assertFalse(ConfigWake.relockDue(401, """{"relockDue":true}"""))
        assertFalse(ConfigWake.relockDue(200, "illisible"))
    }

    private class Fake(val replies: Map<String, Pair<Int, String?>>, val down: Set<String> = emptySet()) : HttpCall {
        val seen = mutableListOf<Triple<String, String, Map<String, String>>>()
        val bodies = mutableListOf<String?>()
        override fun call(method: String, url: String, headers: Map<String, String>, body: String?): Pair<Int, String?> {
            seen += Triple(method, url, headers)
            bodies += body
            if ("$method $url" in down) throw IOException("réseau")
            return replies["$method $url"] ?: (404 to null)
        }
    }

    @Test fun reverrouilleRapporteEtApplique() {
        val http = Fake(mapOf(
            "GET $base/device/lock" to (200 to """{"relockDue":true}"""),
            "PUT $base/device/lock" to (200 to """{"unlockStartedAt":null}"""),
            "GET $base/device/config" to (200 to config),
        ))
        var relocks = 0
        var open = true
        var applied: ConfigWake.Parsed? = null
        val out = ConfigWake.handle(base, token, http, unlocked = { open }, relock = { relocks++; open = false; true }, apply = { applied = it })
        assertEquals(ConfigWake.Outcome(relocked = true, reported = true, applied = true), out)
        assertEquals(1, relocks)
        // Jeton « signal de vie » sur chaque requête ; rapport « verrouillé » seulement.
        assertTrue(http.seen.all { it.third["Authorization"] == "Heartbeat $token" })
        assertEquals("""{"remainingS":0}""", http.bodies[1])
        // Le natif reçoit les numéros normalisés par CallPolicy (ici déjà en E.164).
        assertTrue(applied != null)
    }

    @Test fun pasDOrdreOuDejaVerrouilleRienNEstReferme() {
        val http = Fake(mapOf("GET $base/device/lock" to (200 to """{"relockDue":true}"""), "GET $base/device/config" to (200 to config)))
        var relocks = 0
        val out = ConfigWake.handle(base, token, http, unlocked = { false }, relock = { relocks++; true }, apply = {})
        assertEquals(0, relocks)
        assertFalse(out.reported)
        assertFalse(http.seen.any { it.first == "PUT" })
        val none = Fake(mapOf("GET $base/device/lock" to (200 to """{"relockDue":false}"""), "GET $base/device/config" to (200 to config)))
        assertFalse(ConfigWake.handle(base, token, none, unlocked = { true }, relock = { relocks++; true }, apply = {}).relocked)
    }

    @Test fun reseauOuRefusAucuneConfigurationAppliquee() {
        val http = Fake(mapOf("GET $base/device/config" to (401 to null)), down = setOf("GET $base/device/lock"))
        var applied = 0
        val out = ConfigWake.handle(base, token, http, unlocked = { true }, relock = { true }, apply = { applied++ })
        assertEquals(ConfigWake.Outcome(relocked = false, reported = false, applied = false), out)
        assertEquals(0, applied)
    }

    @Test fun fermetureNonAppliqueeJamaisRapporteeVerrouillee() {
        val http = Fake(mapOf("GET $base/device/lock" to (200 to """{"relockDue":true}"""), "GET $base/device/config" to (200 to config)))
        // Fil principal occupé (bloc pas joué) ou sortie toujours ouverte : rien n'est rapporté.
        for (relock in listOf({ false }, { true })) {
            val out = ConfigWake.handle(base, token, http, unlocked = { true }, relock = relock, apply = {})
            assertFalse(out.relocked)
            assertFalse(out.reported)
        }
        assertFalse(http.seen.any { it.first == "PUT" })
    }

    @Test fun jetonRefuseSignaleALEcran() {
        var refused = 0
        val http = Fake(mapOf("GET $base/device/lock" to (401 to null)))
        val out = ConfigWake.handle(base, token, http, unlocked = { true }, relock = { true }, apply = {}, tokenRefused = { refused++ })
        assertEquals(1, refused)
        assertFalse(out.applied)
        assertEquals(1, http.seen.size)
    }

    @Test fun budgetDepasseConfigurationLaisseeALEcran() {
        val http = Fake(mapOf("GET $base/device/lock" to (200 to """{"relockDue":false}"""), "GET $base/device/config" to (200 to config)))
        var t = 0L
        val out = ConfigWake.handle(base, token, http, unlocked = { false }, relock = { true }, apply = {}, clock = { t.also { t += ConfigWake.CONFIG_BUDGET_MS + 1 } })
        assertFalse(out.applied)
        assertFalse(http.seen.any { it.second.endsWith("/device/config") })
    }
}
