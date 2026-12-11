package mg.nosytech.akaiky

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

// NAR-311 : notification construite par la coque parent (boutons, écran verrouillé neutre).
class ParentNotificationTest {
    private val sos = "6f1c2b1e-0000-4000-8000-0000000005a1"
    private val msg = "6f1c2b1e-0000-4000-8000-0000000000aa"
    private val kid = "6f1c2b1e-0000-4000-8000-0000000000bb"

    private fun sosData() = mapOf(
        "type" to "sos", "id" to sos, "title" to "SOS : Rasoa a besoin d’aide", "body" to "Ouvrez Akaiky maintenant.",
        "channel" to "sos", "tag" to "sos-$sos", "lock_title" to "Alerte importante", "lock_body" to "Déverrouillez pour voir.",
        "a_call" to "Appeler Rasoa", "a_coming" to "J’arrive",
    )

    @Test fun sosAvecBoutonsEtVersionPubliqueNeutre() {
        val s = ParentNotification.from(sosData(), "m-1")!!
        assertEquals("sos", s.channel)
        assertEquals("sos-$sos", s.tag)
        assertEquals("Alerte importante", s.lockTitle)
        assertEquals("Déverrouillez pour voir.", s.lockBody)
        assertEquals(listOf("call" to "Appeler Rasoa", "coming" to "J’arrive"), s.actions)
        assertEquals(mapOf("google.message_id" to "m-1", "type" to "sos", "id" to sos), s.extras)
        // Bouton : l'action et l'étiquette à retirer s'ajoutent ; toucher : rien de plus.
        assertEquals("coming", s.extrasFor("coming")["action"])
        assertEquals("sos-$sos", s.extrasFor("coming")["akaiky.cancel_tag"])
        assertNull(s.extrasFor(null)["action"])
    }

    @Test fun messageMarquerCommeVuEtAppelerSeulementAvecSonEnfant() {
        val data = mapOf("type" to "message", "id" to msg, "child" to kid, "title" to "Rasoa a envoyé un message",
            "a_read" to "Marquer comme vu", "a_call" to "Appeler", "channel" to "alertes")
        val s = ParentNotification.from(data, null)!!
        assertEquals(listOf("read" to "Marquer comme vu", "call" to "Appeler"), s.actions)
        assertEquals(kid, s.extras["child"])
        assertEquals("akaiky-message-$msg", s.tag)
        assertEquals(s.tag, s.extras["google.message_id"])
        val noChild = ParentNotification.from(data - "child", null)!!
        assertEquals(listOf("read" to "Marquer comme vu"), noChild.actions)
        // Enfant mal formé (numéro, URL) : jamais dans l'intent.
        assertNull(ParentNotification.from(data + ("child" to "tel:+261340000000"), null)!!.extras["child"])
    }

    @Test fun listeFermee() {
        // Bouton d'un autre type ou inconnu : ignoré ; libellé vide : ignoré, borné à 40.
        val s = ParentNotification.from(sosData() + mapOf("a_read" to "Vu", "a_delete" to "X", "a_coming" to " "), null)!!
        assertEquals(listOf("call"), s.actions.map { it.first })
        assertEquals(40, ParentNotification.from(sosData() + ("a_call" to "A".repeat(90)), null)!!.actions[0].second.length)
        // Type inconnu ou silencieux, sans titre : pas une notification de la coque.
        assertNull(ParentNotification.from(sosData() + ("type" to "locate"), null))
        assertNull(ParentNotification.from(sosData() + ("type" to "inconnu"), null))
        assertNull(ParentNotification.from(sosData() - "title", null))
        // Canal inconnu → alertes ; étiquette étrangère → étiquette calculée ; identifiant mal formé → aucun bouton.
        assertEquals("alertes", ParentNotification.from(sosData() + ("channel" to "autre"), null)!!.channel)
        assertEquals("akaiky-sos-$sos", ParentNotification.from(sosData() + ("tag" to "autre"), null)!!.tag)
        val bad = ParentNotification.from(sosData() + ("id" to "../journal"), null)!!
        assertEquals(emptyList<Pair<String, String>>(), bad.actions)
        assertNull(bad.extras["id"])
    }

    @Test fun batterieSansBoutonEtEcranVerrouilleParDefaut() {
        val s = ParentNotification.from(mapOf("type" to "battery_low", "id" to kid, "title" to "Batterie faible chez Rasoa", "body" to "Ouvrez Akaiky pour voir son état."), null)!!
        assertEquals(emptyList<Pair<String, String>>(), s.actions)
        assertEquals("alertes", s.channel)
        assertEquals("akaiky-battery_low-$kid", s.tag)
        assertEquals("Akaiky", s.lockTitle)
        // Caractères de contrôle remplacés : une ligne.
        assertEquals("A B", ParentNotification.from(mapOf("type" to "test", "title" to "A\nB"), null)!!.title)
    }
}
