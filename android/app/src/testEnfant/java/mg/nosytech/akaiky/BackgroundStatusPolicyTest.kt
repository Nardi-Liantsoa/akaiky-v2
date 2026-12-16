package mg.nosytech.akaiky

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.json.JSONObject
import org.junit.Test

class BackgroundStatusPolicyTest {
    private val ok = StatusSnapshot(80, false, "wifi", "ready")
    private val min = 60_000L

    @Test fun premierSignalToujoursDu() {
        assertTrue(BackgroundStatusPolicy.due(null, ok, 0))
    }

    @Test fun unSignalParPeriodeAvecMargeDeDeuxMinutes() {
        val last = SentStatus(1_000_000, ok)
        assertFalse(BackgroundStatusPolicy.due(last, ok.copy(batteryPct = 70), 1_000_000 + 12 * min))
        assertFalse(BackgroundStatusPolicy.due(last, ok.copy(network = "mobile"), 1_000_000 + 13 * min - 1))
        // Tâche périodique avancée par WorkManager (14 min 50 s) : envoyée quand même.
        assertTrue(BackgroundStatusPolicy.due(last, ok, 1_000_000 + 13 * min))
        assertTrue(BackgroundStatusPolicy.due(last, ok, 1_000_000 + 14 * min + 50_000))
        assertTrue("horloge reculée", BackgroundStatusPolicy.due(last, ok, 999_999))
    }

    @Test fun batterieQuiPasseSous15EstUnEvenement() {
        val last = SentStatus(0, ok.copy(batteryPct = 15))
        assertTrue(BackgroundStatusPolicy.due(last, ok.copy(batteryPct = 14), 1 * min))
        assertFalse("déjà basse", BackgroundStatusPolicy.isBatteryEvent(ok.copy(batteryPct = 14), ok.copy(batteryPct = 10)))
        assertFalse("remonte", BackgroundStatusPolicy.isBatteryEvent(ok.copy(batteryPct = 10), ok.copy(batteryPct = 20)))
        assertFalse("relevé inconnu", BackgroundStatusPolicy.isBatteryEvent(ok, ok.copy(batteryPct = null)))
        assertTrue("depuis inconnu", BackgroundStatusPolicy.isBatteryEvent(ok.copy(batteryPct = null), ok.copy(batteryPct = 5)))
        assertFalse("rien de connu avant", BackgroundStatusPolicy.isBatteryEvent(null, ok.copy(batteryPct = 5)))
        assertFalse("la carte SIM n'est pas la batterie", BackgroundStatusPolicy.isBatteryEvent(ok, ok.copy(simState = "absent")))
    }

    private fun sim(memory: SimMemory, next: String, now: Long) = BackgroundStatusPolicy.simEvent(memory, next, now)

    @Test fun changementDeCarteSimEstUnEvenement() {
        val (event, after) = sim(SimMemory("ready"), "absent", 0)
        assertTrue(event)
        assertEquals("absent", after.known)
        assertTrue("retour", sim(after, "ready", 10 * 1000).first)
        assertFalse("rien ne change", sim(SimMemory("ready"), "ready", 0).first)
        assertFalse("rien de connu avant", sim(SimMemory(null), "absent", 0).first)
        assertEquals("premier état connu retenu", "absent", sim(SimMemory(null), "absent", 0).second.known)
    }

    @Test fun carteSimInconnueJamaisComparee() {
        // ready → unknown (modem qui redémarre) → ready : aucun événement, état connu gardé.
        val (toUnknown, kept) = sim(SimMemory("ready"), "unknown", 0)
        assertFalse(toUnknown)
        assertEquals("ready", kept.known)
        assertFalse(sim(kept, "ready", 1).first)
        // ready → unknown → absent : comparé au dernier état connu (ready), donc événement.
        assertTrue(sim(kept, "absent", 2).first)
        assertFalse("état hors vocabulaire", sim(SimMemory("ready"), "bogus", 0).first)
    }

    @Test fun memeChangementDeCarteSimRepeteEnRafaleNEstPasRenvoye() {
        var m = SimMemory("ready")
        val events = mutableListOf<Boolean>()
        // Contact de la carte qui flanche : ready/absent/ready/absent en 40 s.
        for ((i, state) in listOf("absent", "ready", "absent", "ready").withIndex()) {
            val (e, next) = sim(m, state, i * 10_000L)
            events += e
            m = next
        }
        assertEquals(listOf(true, true, false, false), events)
        assertEquals("état connu suivi même sans événement", "ready", m.known)
        // Passé 2 minutes, le même changement est de nouveau un événement.
        assertTrue(sim(m, "absent", 30_000L + 2 * min).first)
    }

    @Test fun evenementNoteForceLEnvoi() {
        val last = SentStatus(0, ok)
        assertTrue(BackgroundStatusPolicy.shouldSend(last, PendingStatus(1, ok, event = true), 1 * min))
        assertFalse(BackgroundStatusPolicy.shouldSend(last, PendingStatus(1, ok, event = false), 1 * min))
    }

    @Test fun corpsDuSignal() {
        val p = BackgroundStatusPolicy.payload(StatusSnapshot(14, null, "mobile", "absent"))
        assertEquals(setOf("batteryPct", "charging", "network", "simState", "background") + DETAIL_KEYS, p.keys().asSequence().toSet())
        // Relevés détaillés inconnus (NAR-313) : null explicite, jamais un nom de Wi-Fi.
        assertTrue(DETAIL_KEYS.all { p.isNull(it) })
        assertFalse(p.has("ssid"))
        assertEquals(14, p.getInt("batteryPct"))
        assertTrue(p.isNull("charging"))
        assertEquals("mobile", p.getString("network"))
        assertEquals("absent", p.getString("simState"))
        assertTrue(p.getBoolean("background"))
        val unknown = JSONObject(BackgroundStatusPolicy.payload(StatusSnapshot(null, null, "x", "y")).toString())
        assertTrue(unknown.isNull("batteryPct"))
        assertEquals("unknown", unknown.getString("network"))
        assertEquals("unknown", unknown.getString("simState"))
    }

    @Test fun releveNatifVersVocabulaireDuServeur() {
        assertEquals("mobile", BackgroundStatusPolicy.snapshot(50, true, "cellular", "ready").network)
        assertEquals("wifi", BackgroundStatusPolicy.snapshot(50, true, "other", "ready").network)
        assertEquals("none", BackgroundStatusPolicy.snapshot(50, true, "none", "ready").network)
        assertNull(BackgroundStatusPolicy.snapshot(101, true, "wifi", "ready").batteryPct)
        assertEquals("unknown", BackgroundStatusPolicy.snapshot(50, true, "wifi", "bogus").simState)
    }

    @Test fun memoireDeLaCarteSimAllerRetour() {
        val m = SimMemory("absent", listOf(SimTransition("ready", "absent", 42)))
        assertEquals(m, BackgroundStatusPolicy.decodeSim(BackgroundStatusPolicy.encodeSim(m)))
        assertEquals(SimMemory(null), BackgroundStatusPolicy.decodeSim(BackgroundStatusPolicy.encodeSim(SimMemory(null))))
        assertEquals(SimMemory(null), BackgroundStatusPolicy.decodeSim("{"))
        assertEquals(SimMemory(null), BackgroundStatusPolicy.decodeSim(null))
    }

    @Test fun encodageAllerRetour() {
        val s = StatusSnapshot(null, true, "none", "locked")
        assertEquals(s, BackgroundStatusPolicy.decode(BackgroundStatusPolicy.encode(s)))
        val full = StatusSnapshot(40, true, "wifi", "ready", DETAILS)
        assertEquals(full, BackgroundStatusPolicy.decode(BackgroundStatusPolicy.encode(full)))
        // Relevé gardé par la version antérieure (sans « x ») : relu sans détails.
        assertEquals(StatusSnapshot(40, true, "wifi", "ready"), BackgroundStatusPolicy.decode("{\"b\":40,\"c\":true,\"n\":\"wifi\",\"s\":\"ready\"}"))
        assertNull(BackgroundStatusPolicy.decode("pas du json"))
        assertNull(BackgroundStatusPolicy.decode(null))
    }

    @Test fun etatDeLaCarteSim() {
        assertEquals("absent", DeviceSignals.simStateName(1))
        assertEquals("ready", DeviceSignals.simStateName(5))
        assertEquals("locked", DeviceSignals.simStateName(2))
        assertEquals("locked", DeviceSignals.simStateName(3))
        assertEquals("locked", DeviceSignals.simStateName(4))
        assertEquals("unknown", DeviceSignals.simStateName(0))
        assertEquals("unknown", DeviceSignals.simStateName(6))
        assertEquals("absent", DeviceSignals.simStateName(8))
        assertEquals("unknown", DeviceSignals.simStateName(42))
        assertEquals(50, DeviceSignals.batteryPct(50, 100))
        assertEquals(100, DeviceSignals.batteryPct(255, 255))
        assertNull(DeviceSignals.batteryPct(-1, 100))
        assertNull(DeviceSignals.batteryPct(10, 0))
    }

    @Test fun corpsDuSignalAvecDetails() {
        val p = JSONObject(BackgroundStatusPolicy.payload(StatusSnapshot(40, true, "wifi", "ready", DETAILS)).toString())
        assertEquals("ac", p.getString("chargingSource"))
        assertEquals("good", p.getString("wifiQuality"))
        assertEquals("Telma", p.getString("carrier"))
        assertEquals(3, p.getInt("signalBars"))
        assertEquals(3_000_000_000L, p.getLong("storageFreeBytes"))
        assertFalse(p.getBoolean("airplaneMode"))
        assertTrue(p.getBoolean("background"))
    }

    private fun states(s: StatusSnapshot) = BackgroundStatusPolicy.watchedStates(s)
    private val base = StatusSnapshot(80, false, "wifi", "ready", DETAILS.copy(ringerMode = "normal"))

    @Test fun changementDEtatSurveilleEstUnEvenement() {
        val (first, mem) = BackgroundStatusPolicy.stateEvent(StateMemory(), states(base), 0)
        assertFalse("rien de connu avant", first)
        for (next in listOf(
            base.copy(details = base.details.copy(ringerMode = "silent")),
            base.copy(details = base.details.copy(airplaneMode = true)),
            base.copy(network = "mobile"),
            base.copy(charging = true),
            base.copy(details = base.details.copy(powerSaver = true)),
            base.copy(details = base.details.copy(locationEnabled = false))
        )) {
            assertTrue(next.toString(), BackgroundStatusPolicy.stateEvent(mem, states(next), 1000).first)
        }
        // Qualité du Wi-Fi, barres, stockage, opérateur : jamais d'envoi immédiat.
        val noisy = base.copy(batteryPct = 79, details = base.details.copy(wifiQuality = "weak", signalBars = 1, storageFreeBytes = 1L, carrier = "Orange MG"))
        assertFalse(BackgroundStatusPolicy.stateEvent(mem, states(noisy), 1000).first)
    }

    @Test fun etatInconnuJamaisCompareEtRafaleRetenue() {
        val (_, mem) = BackgroundStatusPolicy.stateEvent(StateMemory(), states(base), 0)
        // Inconnu (null, réseau « unknown ») : pas un changement ; l'état connu reste.
        val unknown = base.copy(network = "unknown", details = base.details.copy(ringerMode = null, airplaneMode = null))
        val (none, kept) = BackgroundStatusPolicy.stateEvent(mem, states(unknown), 10)
        assertFalse(none)
        assertEquals("normal", kept.known["ringer"])
        // Sonnerie coupée, remise, recoupée en moins de 2 min : deux envois (un par sens), pas trois.
        val silent = states(base.copy(details = base.details.copy(ringerMode = "silent")))
        val sound = states(base)
        val (a, m1) = BackgroundStatusPolicy.stateEvent(kept, silent, 20_000)
        val (b, m2) = BackgroundStatusPolicy.stateEvent(m1, sound, 30_000)
        val (c, m3) = BackgroundStatusPolicy.stateEvent(m2, silent, 40_000)
        assertTrue(a)
        assertTrue(b)
        assertFalse("même changement en moins de 2 min", c)
        assertEquals("silent", m3.known["ringer"])
        // Après 2 minutes, de nouveau un événement.
        val (_, m4) = BackgroundStatusPolicy.stateEvent(m3, sound, 50_000)
        assertTrue(BackgroundStatusPolicy.stateEvent(m4, silent, 20_000 + 2 * min).first)
        // Mémoire gardée dans les préférences : aller-retour, illisible → vide.
        assertEquals(m3, BackgroundStatusPolicy.decodeState(BackgroundStatusPolicy.encodeState(m3)))
        assertEquals(StateMemory(), BackgroundStatusPolicy.decodeState("{"))
        assertEquals(StateMemory(), BackgroundStatusPolicy.decodeState(null))
    }

    @Test fun pingDeTrenteSecondesSeulementEnProtectionPartielle() {
        assertEquals(30_000L, BackgroundStatusPolicy.pingEveryMs("partial"))
        assertNull("Device Owner : ni ping ni service permanent", BackgroundStatusPolicy.pingEveryMs("full"))
        assertNull("inconnu", BackgroundStatusPolicy.pingEveryMs(null))
        assertNull(BackgroundStatusPolicy.pingEveryMs("autre"))
        // Le signal complet garde son rythme de 15 min dans les deux modes.
        assertEquals(15 * min, BackgroundStatusPolicy.EVERY_MS)
    }

    @Test fun protectionEnvoyeeDansLeSignalEtGardee() {
        val partial = BackgroundStatusPolicy.snapshot(80, false, "wifi", "ready", protection = "partial")
        assertEquals("partial", BackgroundStatusPolicy.payload(partial).getString("protection"))
        assertEquals("full", BackgroundStatusPolicy.payload(partial.copy(protection = "full")).getString("protection"))
        assertFalse("inconnue : absente (le serveur garde la sienne)", BackgroundStatusPolicy.payload(ok).has("protection"))
        assertNull("hors vocabulaire", BackgroundStatusPolicy.snapshot(80, false, "wifi", "ready", protection = "x").protection)
        assertEquals(partial, BackgroundStatusPolicy.decode(BackgroundStatusPolicy.encode(partial)))
        assertNull("relevé gardé avant NAR-319", BackgroundStatusPolicy.decode(BackgroundStatusPolicy.encode(ok))!!.protection)
    }

    @Test fun changementDeProtectionPartToutDeSuite() {
        val states = { s: StatusSnapshot -> BackgroundStatusPolicy.watchedStates(s) }
        val (_, known) = BackgroundStatusPolicy.stateEvent(StateMemory(), states(ok.copy(protection = "full")), 0)
        assertTrue(BackgroundStatusPolicy.stateEvent(known, states(ok.copy(protection = "partial")), 10_000).first)
        assertFalse("inconnue : jamais un changement", BackgroundStatusPolicy.stateEvent(known, states(ok), 10_000).first)
    }

    private companion object {
        val DETAIL_KEYS = setOf("chargingSource", "batteryFull", "wifiQuality", "carrier", "mobileGen", "signalBars", "ringerMode",
            "airplaneMode", "storageFreeBytes", "storageTotalBytes", "powerSaver", "locationEnabled", "appVersion", "osVersion")
        val DETAILS = PhoneDetails(
            chargingSource = "ac", batteryFull = false, wifiQuality = "good", carrier = "Telma", mobileGen = "4G", signalBars = 3,
            ringerMode = "vibrate", airplaneMode = false, storageFreeBytes = 3_000_000_000L, storageTotalBytes = 32_000_000_000L,
            powerSaver = false, locationEnabled = true, appVersion = "1.4.2", osVersion = "14"
        )
    }
}
