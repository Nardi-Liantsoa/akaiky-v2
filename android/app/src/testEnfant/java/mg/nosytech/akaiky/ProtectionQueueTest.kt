package mg.nosytech.akaiky

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** « Tout configurer » (NAR-335) : ordre, réglages faits sautés, une fenêtre par passage, refus non bloquant. */
class ProtectionQueueTest {
    private val none = ProtectionQueue.State(
        guard = false, home = false, admin = false, perms = false, fine = false, background = false,
        screeningAvailable = true, screeningHeld = false, redirectionAvailable = true, redirectionHeld = false, battery = false,
    )
    private val all = none.copy(guard = true, home = true, admin = true, perms = true, fine = true, background = true, screeningHeld = true, redirectionHeld = true, battery = true)

    @Test
    fun ordreDesReglages() {
        // NAR-344 : la protection des réglages (garde) en premier, une fois Android débloqué.
        assertEquals(listOf("guard", "home", "admin", "perms", "location", "filter", "battery"), ProtectionQueue.todo(none, null))
    }

    @Test
    fun sansRoleDAppelPasDeFiltrage() {
        // Android 8–9 : pas de rôle ; le contrôle des appels sortants est dans « perms ».
        val old = none.copy(screeningAvailable = false, redirectionAvailable = false, background = true)
        assertEquals(listOf("guard", "home", "admin", "perms", "location", "battery"), ProtectionQueue.items(old))
        assertTrue(ProtectionQueue.done("filter", old))
    }

    @Test
    fun reglagesFaitsSautes() {
        val s = none.copy(guard = true, home = true, perms = true, battery = true)
        assertEquals(listOf("admin", "location", "filter"), ProtectionQueue.todo(s, null))
        assertEquals(emptyList<String>(), ProtectionQueue.todo(all, null))
    }

    @Test
    fun refaireUnSeulReglage() {
        assertEquals(listOf("location"), ProtectionQueue.todo(none, setOf("location")))
        assertEquals(emptyList<String>(), ProtectionQueue.todo(all, setOf("location")))
    }

    @Test
    fun uneFenetreParPassage() {
        assertEquals("home", ProtectionQueue.nextAction("home", none, emptySet()))
        // Refusée : jamais rouverte dans ce passage, le réglage suivant prend la main.
        assertNull(ProtectionQueue.nextAction("home", none, setOf("home")))
        assertNull(ProtectionQueue.nextAction("battery", all, emptySet()))
    }

    @Test
    fun gardeUneFoisParPassage() {
        assertEquals("guard", ProtectionQueue.nextAction("guard", none, emptySet()))
        assertNull(ProtectionQueue.nextAction("guard", none, setOf("guard")))
        assertTrue(ProtectionQueue.done("guard", all))
        assertEquals(setOf("guard"), ProtectionQueue.parseAsked("guard"))
    }

    @Test
    fun positionPuisToujours() {
        assertEquals("location", ProtectionQueue.nextAction("location", none, emptySet()))
        // Refusée : « toujours » n'est pas demandée.
        assertNull(ProtectionQueue.nextAction("location", none, setOf("location")))
        val fine = none.copy(fine = true)
        assertEquals("background", ProtectionQueue.nextAction("location", fine, setOf("location")))
        assertNull(ProtectionQueue.nextAction("location", fine, setOf("location", "background")))
        assertFalse(ProtectionQueue.done("location", fine))
        assertTrue(ProtectionQueue.done("location", fine.copy(background = true)))
    }

    @Test
    fun filtragePuisRedirection() {
        assertEquals("screening", ProtectionQueue.nextAction("filter", none, emptySet()))
        assertEquals("redirection", ProtectionQueue.nextAction("filter", none, setOf("screening")))
        assertEquals("redirection", ProtectionQueue.nextAction("filter", none.copy(screeningHeld = true), emptySet()))
        assertNull(ProtectionQueue.nextAction("filter", none, setOf("screening", "redirection")))
        // Redirection absente (constructeur) : le filtrage seul suffit.
        assertTrue(ProtectionQueue.done("filter", none.copy(screeningHeld = true, redirectionAvailable = false)))
    }

    @Test
    fun secondeInstanceAuChargement() {
        // Revue du 17/12/2026 : l'ancienne n'est fermée que pour l'écran d'accueil, jamais pendant un SOS.
        assertEquals("other", ProtectionQueue.onLoad(otherLive = true, relaunchMarked = true, homeLaunch = false, sosActive = false))
        assertEquals("other", ProtectionQueue.onLoad(otherLive = true, relaunchMarked = false, homeLaunch = true, sosActive = false))
        // Toucher de notification : l'instance en cours reste, la nouvelle se ferme.
        assertEquals("self", ProtectionQueue.onLoad(otherLive = true, relaunchMarked = false, homeLaunch = false, sosActive = false))
        assertEquals("self", ProtectionQueue.onLoad(otherLive = true, relaunchMarked = true, homeLaunch = true, sosActive = true))
        assertNull(ProtectionQueue.onLoad(otherLive = false, relaunchMarked = true, homeLaunch = true, sosActive = false))
    }

    @Test
    fun repriseGardeLesFenetresDejaOuvertes() {
        // Fenêtre refusée avant le relancement : jamais rouverte par la reprise.
        val asked = ProtectionQueue.parseAsked("home,location,inconnue")
        assertEquals(setOf("home", "location"), asked)
        assertNull(ProtectionQueue.nextAction("location", none, asked))
        assertEquals("", ProtectionQueue.formatAsked(emptySet()))
    }
}
