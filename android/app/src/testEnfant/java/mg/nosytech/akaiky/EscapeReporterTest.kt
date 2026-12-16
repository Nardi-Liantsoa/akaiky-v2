package mg.nosytech.akaiky

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class EscapeReporterTest {
    private val min = 60_000L

    private class MemoryStore : KeyValueStore {
        val map = mutableMapOf<String, String>()
        override fun get(key: String) = map[key]
        override fun put(key: String, value: String) { map[key] = value }
        override fun remove(key: String) { map.remove(key) }
    }

    private class Harness {
        val store = MemoryStore()
        var now = 1_000_000L
        val sent = mutableListOf<String>()
        var next: (String) -> EscapeOutcome = { EscapeOutcome.SENT }
        val core = EscapeCore(store, send = { kind -> sent += kind; next(kind) }, clock = { now })
    }

    @Test fun signaleSeulementEnProtectionPartielleVerrouArme() {
        assertTrue(EscapePolicy.active(enabled = true, partial = true, armed = true, unlocked = false))
        assertFalse("Device Owner : rien", EscapePolicy.active(enabled = true, partial = false, armed = true, unlocked = false))
        assertFalse("sortie ouverte par le parent", EscapePolicy.active(enabled = true, partial = true, armed = true, unlocked = true))
        assertFalse("verrou non armé", EscapePolicy.active(enabled = true, partial = true, armed = false, unlocked = false))
        assertFalse("téléphone non surveillé", EscapePolicy.active(enabled = false, partial = true, armed = true, unlocked = false))
    }

    @Test fun antiDoublonCinqMinutesApresUnEnvoiAccepte() {
        val h = Harness()
        assertEquals(EscapeOutcome.SENT, h.core.report("power_menu"))
        h.now += 4 * min
        assertNull("même type en moins de 5 min", h.core.report("power_menu"))
        assertEquals("un autre type passe", EscapeOutcome.SENT, h.core.report("shutdown"))
        h.now += 1 * min
        assertEquals("5 min passées", EscapeOutcome.SENT, h.core.report("power_menu"))
        assertEquals(listOf("power_menu", "shutdown", "power_menu"), h.sent)
    }

    @Test fun horlogeReculeeOnRenvoie() {
        val m = EscapeMemory(sent = mapOf("unpinned" to 10 * min))
        assertTrue(EscapePolicy.shouldSend(m, "unpinned", 9 * min))
        assertFalse(EscapePolicy.shouldSend(m, "unpinned", 11 * min))
    }

    @Test fun typeInconnuJamaisEnvoye() {
        val h = Harness()
        assertNull(h.core.report("reboot"))
        assertTrue(h.sent.isEmpty())
    }

    @Test fun echecReseauRepriseAuPingSuivantDixMinutesAuPlus() {
        val h = Harness()
        h.next = { EscapeOutcome.RETRY }
        assertEquals(EscapeOutcome.RETRY, h.core.report("unseen_boot"))
        h.now += 30_000
        assertEquals(0, h.core.flush())
        h.next = { EscapeOutcome.SENT }
        h.now += 30_000
        assertEquals(1, h.core.flush())
        assertEquals(0, h.core.flush())
        assertEquals(3, h.sent.size)

        // Constat de plus de 10 min : oublié, jamais envoyé.
        h.next = { EscapeOutcome.RETRY }
        h.now += 10 * min
        h.core.report("shutdown")
        h.next = { EscapeOutcome.SENT }
        h.now += 10 * min
        assertEquals(0, h.core.flush())
        assertEquals(4, h.sent.size)
    }

    @Test fun refusDuServeurJamaisRenvoye() {
        val h = Harness()
        h.next = { EscapeOutcome.DROPPED }
        h.core.report("role_lost")
        h.now += 30_000
        assertEquals(0, h.core.flush())
        assertEquals(1, h.sent.size)
        assertEquals("pas d'anti-doublon sans envoi accepté", EscapeOutcome.DROPPED, h.core.report("role_lost"))
    }

    @Test fun codesHttp() {
        assertEquals(EscapeOutcome.SENT, EscapePolicy.outcomeOf(200))
        assertEquals(EscapeOutcome.NEEDS_TOKEN, EscapePolicy.outcomeOf(401))
        assertEquals(EscapeOutcome.DROPPED, EscapePolicy.outcomeOf(400))
        assertEquals("plafond du serveur", EscapeOutcome.DROPPED, EscapePolicy.outcomeOf(429))
        assertEquals(EscapeOutcome.RETRY, EscapePolicy.outcomeOf(503))
    }

    @Test fun demarrageNonVu() {
        assertEquals("rien de noté", 0, EscapePolicy.unseenBoots(null, 12))
        assertEquals("démarrage suivant", 0, EscapePolicy.unseenBoots(11, 12))
        assertEquals("un démarrage sans l'app (mode sans échec)", 1, EscapePolicy.unseenBoots(10, 12))
        assertEquals(3, EscapePolicy.unseenBoots(5, 9))
        assertEquals("compteur inconnu", 0, EscapePolicy.unseenBoots(10, -1))
        assertEquals("compteur reculé", 0, EscapePolicy.unseenBoots(10, 3))
    }

    @Test fun demarrageNoteUneFoisParDemarrage() {
        val h = Harness()
        assertEquals("première fois : noté seulement", 0, h.core.noteBoot(7))
        assertEquals("même démarrage revu (service relancé)", 0, h.core.noteBoot(7))
        assertEquals(0, h.core.noteBoot(8))
        // Démarrage 9 en mode sans échec : l'app ne tourne pas, rien de noté. Démarrage 10 : signalé.
        assertEquals(1, h.core.noteBoot(10))
        assertEquals("déjà signalé", 0, h.core.noteBoot(10))
        assertEquals("compteur illisible : rien", 0, h.core.noteBoot(-1))
        assertEquals("noté gardé", 0, h.core.noteBoot(11))
    }

    @Test fun pertesVuesAuReleve() {
        val all = ProtectionSnapshot(setOf("a", "b"), setOf("screening"), launcher = true, guard = true, admin = true)
        assertEquals(emptyList<String>(), EscapePolicy.losses(null, all))
        assertEquals(emptyList<String>(), EscapePolicy.losses(all, all))
        assertEquals(listOf("permission_lost"), EscapePolicy.losses(all, all.copy(permissions = setOf("a"))))
        assertEquals("gain jamais signalé", emptyList<String>(), EscapePolicy.losses(all, all.copy(permissions = setOf("a", "b", "c"))))
        assertEquals(listOf("role_lost"), EscapePolicy.losses(all, all.copy(roles = emptySet())))
        assertEquals(listOf("launcher_changed", "guard_off", "admin_off"),
            EscapePolicy.losses(all, all.copy(launcher = false, guard = false, admin = false)))
        assertEquals("inconnu jamais comparé", emptyList<String>(),
            EscapePolicy.losses(all, ProtectionSnapshot(null, null, null, null, null)))
        assertEquals("jamais détenu", emptyList<String>(),
            EscapePolicy.losses(all.copy(launcher = false), all.copy(launcher = false)))
    }

    @Test fun releveGardeSansOublierLeConnu() {
        val h = Harness()
        val all = ProtectionSnapshot(setOf("a"), setOf("screening"), launcher = true, guard = true, admin = true)
        assertEquals(emptyList<String>(), h.core.observe(all))
        // Relevé illisible : la dernière valeur connue reste la référence.
        assertEquals(emptyList<String>(), h.core.observe(ProtectionSnapshot()))
        assertEquals(listOf("guard_off"), h.core.observe(all.copy(guard = false)))
        assertEquals("perte signalée une fois", emptyList<String>(), h.core.observe(all.copy(guard = false)))
        assertEquals(emptyList<String>(), h.core.observe(all))
    }

    @Test fun memoireLueEtEcrite() {
        val m = EscapeMemory(mapOf("shutdown" to 5L), mapOf("unseen_boot" to 7L))
        assertEquals(m, EscapePolicy.decode(EscapePolicy.encode(m)))
        assertEquals(EscapeMemory(), EscapePolicy.decode("{abîmé"))
        val s = ProtectionSnapshot(setOf("x"), null, true, false, null)
        assertEquals(s, EscapePolicy.decodeSnapshot(EscapePolicy.encodeSnapshot(s)))
        assertNull(EscapePolicy.decodeSnapshot("pas du json"))
    }

    @Test fun listeFermeeDuServeur() {
        // Même liste que ESCAPE_KINDS de server/src/device-status.js.
        val server = java.io.File("../../server/src/device-status.js").readText()
        val list = Regex("ESCAPE_KINDS = \\[([^\\]]*)]").find(server)!!.groupValues[1]
        val kinds = Regex("'([a-z_]+)'").findAll(list).map { it.groupValues[1] }.toSet()
        assertEquals(kinds, EscapePolicy.KINDS)
    }

    @Test fun arretSurBatterieVideJamaisSignale() {
        assertFalse("batterie vide hors charge", EscapePolicy.shutdownIsEscape(2, false))
        assertFalse("charge inconnue", EscapePolicy.shutdownIsEscape(0, null))
        assertTrue("branché", EscapePolicy.shutdownIsEscape(1, true))
        assertTrue("batterie correcte", EscapePolicy.shutdownIsEscape(40, false))
        assertTrue("batterie inconnue", EscapePolicy.shutdownIsEscape(null, false))
    }

    @Test fun effacerOublieAussiLeReleveDeProtection() {
        val h = Harness()
        h.core.observe(ProtectionSnapshot(setOf("a"), setOf("screening"), launcher = true, guard = true, admin = true))
        h.core.clear()
        assertEquals("nouvel appairage : rien de perdu par rapport à l'ancien", emptyList<String>(),
            h.core.observe(ProtectionSnapshot(emptySet(), emptySet(), launcher = false, guard = false, admin = false)))
    }
}
