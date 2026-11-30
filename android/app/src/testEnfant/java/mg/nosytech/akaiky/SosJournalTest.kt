package mg.nosytech.akaiky

import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

// NAR-255 : déroulé du SOS natif, sans numéro ni position, envoyé au retour du réseau.
class SosJournalTest {
    @Test fun etapesEnSecondesDepuisLeDebutSansNumeroNiPosition() {
        var steps = JSONArray()
        steps = SosJournal.add(steps, 1_000, 5_500, SosJournal.Kind.SMS, "c1", "sent")
        steps = SosJournal.add(steps, 1_000, 31_000, SosJournal.Kind.CALL, "c1", "noAnswer")
        steps = SosJournal.add(steps, 1_000, 60_000, SosJournal.Kind.EMERGENCY)
        val seen = (0 until steps.length()).map { i -> steps.getJSONObject(i).let { o -> listOf(o.getInt("atS"), o.getString("kind"), o.optString("contactId"), o.optString("result"), o.length()) } }
        assertEquals(listOf(listOf(4, "sms", "c1", "sent", 4), listOf(30, "call", "c1", "noAnswer", 4), listOf(59, "emergency", "", "", 2)), seen)
        assertFalse(steps.toString().contains("+261"))
        // Horloge revenue en arrière : jamais négatif.
        assertEquals(0, SosJournal.add(JSONArray(), 10_000, 5_000, SosJournal.Kind.HANDLED).getJSONObject(0).getInt("atS"))
    }

    @Test fun soixanteEtapesAuPlus() {
        var steps = JSONArray()
        repeat(80) { steps = SosJournal.add(steps, 0, 0, SosJournal.Kind.EMERGENCY) }
        assertEquals(SosJournal.MAX_STEPS, steps.length())
    }

    @Test fun issueEtFileDEnvoi() {
        assertEquals("handled", SosJournal.outcome(SosCascade.Status.HANDLED))
        assertEquals("interrupted", SosJournal.outcome(SosCascade.Status.CALLING))
        assertEquals("interrupted", SosJournal.outcome(null))
        var pending = JSONArray()
        repeat(12) { pending = SosJournal.finish(pending, "r$it", 0, "answered", JSONArray()) }
        assertEquals(SosJournal.MAX_RUNS, pending.length())
        assertEquals("r2", pending.getJSONObject(0).getString("runId"))
        // Même SOS rangé deux fois : une seule entrée.
        pending = SosJournal.finish(pending, "r11", 0, "cancelled", JSONArray())
        assertEquals(SosJournal.MAX_RUNS, pending.length())
        assertEquals("cancelled", pending.getJSONObject(pending.length() - 1).getString("outcome"))
        assertEquals(9, SosJournal.drop(pending, "r5").length())
        assertEquals(0, SosJournal.parse("pas du json").length())
    }

    @Test fun ageSurLHorlogeMonotoneBorne() {
        // Même démarrage : horloge monotone, même si l'heure murale a sauté de 10 jours.
        assertEquals(120, SosJournal.ageS(10L * 86_400_000 + 1_000_000, 1_000_000, 500_000, 380_000, true))
        // Redémarré : écart d'heure murale.
        assertEquals(60, SosJournal.ageS(61_000, 1_000, 5_000, 380_000, false))
        // Horloge murale revenue en arrière, ou trop loin : borné.
        assertEquals(0, SosJournal.ageS(1_000, 61_000, 0, 0, false))
        assertEquals(SosJournal.MAX_AGE_S, SosJournal.ageS(Long.MAX_VALUE / 2, 0, 0, 0, false))
    }
}
