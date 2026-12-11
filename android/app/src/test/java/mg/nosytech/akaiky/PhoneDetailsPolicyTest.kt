package mg.nosytech.akaiky

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.json.JSONObject
import org.junit.Test

/** Relevés détaillés du téléphone (NAR-313) : valeurs Android → vocabulaire du serveur. */
class PhoneDetailsPolicyTest {
    @Test fun sourceDeCharge() {
        assertNull(PhoneDetailsPolicy.chargingSource(0))
        assertNull(PhoneDetailsPolicy.chargingSource(-1))
        assertEquals("ac", PhoneDetailsPolicy.chargingSource(1))
        assertEquals("usb", PhoneDetailsPolicy.chargingSource(2))
        assertEquals("wireless", PhoneDetailsPolicy.chargingSource(4))
        assertEquals("ac", PhoneDetailsPolicy.chargingSource(8))
        assertNull(PhoneDetailsPolicy.chargingSource(16))
    }

    @Test fun batteriePleine() {
        assertEquals(true, PhoneDetailsPolicy.batteryFull(5, 1, 99))
        assertEquals(true, PhoneDetailsPolicy.batteryFull(2, 2, 100))
        assertEquals(false, PhoneDetailsPolicy.batteryFull(2, 1, 80))
        assertEquals("débranché : rien à débrancher", false, PhoneDetailsPolicy.batteryFull(5, 0, 100))
        assertNull(PhoneDetailsPolicy.batteryFull(-1, -1, null))
    }

    @Test fun qualiteDuWifiSansSonNom() {
        assertEquals("good", PhoneDetailsPolicy.wifiQuality(-45))
        assertEquals("good", PhoneDetailsPolicy.wifiQuality(-60))
        assertEquals("fair", PhoneDetailsPolicy.wifiQuality(-61))
        assertEquals("fair", PhoneDetailsPolicy.wifiQuality(-70))
        assertEquals("weak", PhoneDetailsPolicy.wifiQuality(-85))
        assertNull(PhoneDetailsPolicy.wifiQuality(-127))
        assertNull(PhoneDetailsPolicy.wifiQuality(Int.MIN_VALUE))
        assertNull(PhoneDetailsPolicy.wifiQuality(0))
    }

    @Test fun generationDuReseauEtBarres() {
        assertEquals("2G", PhoneDetailsPolicy.mobileGen(2))
        assertEquals("2G", PhoneDetailsPolicy.mobileGen(16))
        assertEquals("3G", PhoneDetailsPolicy.mobileGen(3))
        assertEquals("3G", PhoneDetailsPolicy.mobileGen(15))
        assertEquals("4G", PhoneDetailsPolicy.mobileGen(13))
        assertEquals("5G", PhoneDetailsPolicy.mobileGen(20))
        assertNull("appels par Wi-Fi", PhoneDetailsPolicy.mobileGen(18))
        assertNull(PhoneDetailsPolicy.mobileGen(0))
        assertEquals(3, PhoneDetailsPolicy.signalBars(3))
        assertNull(PhoneDetailsPolicy.signalBars(5))
        assertNull(PhoneDetailsPolicy.signalBars(-1))
    }

    @Test fun sonnerieOperateurStockage() {
        assertEquals("silent", PhoneDetailsPolicy.ringerMode(0))
        assertEquals("vibrate", PhoneDetailsPolicy.ringerMode(1))
        assertEquals("normal", PhoneDetailsPolicy.ringerMode(2))
        assertNull(PhoneDetailsPolicy.ringerMode(7))
        assertEquals("Orange MG", PhoneDetailsPolicy.carrier("  Orange\u0000   MG "))
        assertNull(PhoneDetailsPolicy.carrier("   "))
        assertNull(PhoneDetailsPolicy.carrier(null))
        assertEquals(40, PhoneDetailsPolicy.carrier("x".repeat(80))!!.length)
        assertEquals(1L to 2L, PhoneDetailsPolicy.storage(1, 2))
        assertEquals(null to null, PhoneDetailsPolicy.storage(3, 2))
        assertEquals(null to null, PhoneDetailsPolicy.storage(0, 0))
        assertEquals(null to null, PhoneDetailsPolicy.storage(1, PhoneDetailsPolicy.STORAGE_MAX + 1))
    }

    @Test fun allerRetourJson() {
        val d = PhoneDetails(chargingSource = "usb", batteryFull = true, signalBars = 2, storageFreeBytes = 5_000_000_000L, storageTotalBytes = 64_000_000_000L, osVersion = "9")
        val o = PhoneDetailsPolicy.putInto(JSONObject(), d)
        assertTrue(o.isNull("wifiQuality"))
        assertFalse(o.has("ssid"))
        assertEquals(d, PhoneDetailsPolicy.read(JSONObject(o.toString())))
        assertEquals(PhoneDetails(), PhoneDetailsPolicy.read(null))
        assertNull(PhoneDetailsPolicy.read(JSONObject("{\"batteryFull\":\"oui\"}")).batteryFull)
    }
}
