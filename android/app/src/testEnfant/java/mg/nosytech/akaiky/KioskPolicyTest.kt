package mg.nosytech.akaiky

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import android.os.UserManager
import org.junit.Test

class KioskPolicyTest {
    @Test fun dureeBornee() {
        assertEquals(15, KioskPolicy.clampMinutes(60))
        assertEquals(1, KioskPolicy.clampMinutes(0))
        assertEquals(1, KioskPolicy.clampMinutes(-5))
        assertEquals(10, KioskPolicy.clampMinutes(10))
    }

    @Test fun fenetreOuverteQuinzeMinutesPuisFermee() {
        val w = KioskPolicy.open(nowElapsed = 1_000, boot = 7, minutes = 15)
        assertTrue(KioskPolicy.isOpen(w, 1_000, 7))
        assertTrue(KioskPolicy.isOpen(w, 1_000 + 15 * 60_000 - 1, 7))
        assertFalse(KioskPolicy.isOpen(w, 1_000 + 15 * 60_000, 7))
    }

    @Test fun redemarrageFermeLaFenetre() {
        val w = KioskPolicy.open(nowElapsed = 500_000, boot = 7, minutes = 15)
        assertFalse("autre démarrage", KioskPolicy.isOpen(w, 500_001, 8))
        assertFalse("horloge repartie de zéro", KioskPolicy.isOpen(w, 10_000, 7))
        assertFalse(KioskPolicy.isOpen(null, 0, 7))
    }

    @Test fun fenetreTropLongueRefusee() {
        val forged = KioskPolicy.Window(startElapsed = 0, untilElapsed = 16 * 60_000L, boot = 1)
        assertFalse(KioskPolicy.isOpen(forged, 1, 1))
    }

    @Test fun paquetsDuVerrou() {
        assertArrayEquals(
            arrayOf("mg.nosytech.akaiky.enfant", "com.google.android.dialer", "com.android.server.telecom"),
            KioskPolicy.lockTaskPackages(
                "mg.nosytech.akaiky.enfant",
                listOf("com.google.android.dialer", null, "com.google.android.dialer", " ", "com.android.server.telecom", "mg.nosytech.akaiky.enfant")
            )
        )
    }

    // NAR-215 : restrictions selon l'état.
    private val sdks = listOf(26, 27, 28, 29, 34, 36)

    @Test fun verrouilleToutEstPose() {
        for (sdk in sdks) {
            val r = KioskPolicy.restrictions(KioskPolicy.State.LOCKED, sdk, debug = false)
            assertTrue(r.clear.isEmpty())
            for (x in listOf(UserManager.DISALLOW_CONFIG_WIFI, UserManager.DISALLOW_MODIFY_ACCOUNTS, UserManager.DISALLOW_SET_WALLPAPER,
                UserManager.DISALLOW_CONFIG_BLUETOOTH, UserManager.DISALLOW_FACTORY_RESET, UserManager.DISALLOW_INSTALL_APPS,
                UserManager.DISALLOW_DEBUGGING_FEATURES)) assertTrue("$x sur $sdk", x in r.add)
            assertEquals("aucun doublon", r.add.size, r.add.toSet().size)
        }
        val p = KioskPolicy.restrictions(KioskPolicy.State.LOCKED, 28, debug = false).add
        assertTrue(UserManager.DISALLOW_CONFIG_LOCALE in p)
        assertTrue(UserManager.DISALLOW_CONFIG_LOCATION in p)
        assertFalse("itinérance des données jamais coupée", sdks.any { UserManager.DISALLOW_DATA_ROAMING in KioskPolicy.restrictions(KioskPolicy.State.LOCKED, it, false).add })
        assertFalse("Android 8 : restriction absente de l'API", UserManager.DISALLOW_CONFIG_LOCALE in KioskPolicy.restrictions(KioskPolicy.State.LOCKED, 27, false).add)
        assertFalse(UserManager.DISALLOW_CONFIG_PRIVATE_DNS in KioskPolicy.restrictions(KioskPolicy.State.LOCKED, 28, false).add)
        assertTrue(UserManager.DISALLOW_CONFIG_PRIVATE_DNS in KioskPolicy.restrictions(KioskPolicy.State.LOCKED, 29, false).add)
    }

    @Test fun sortieDuParentReglagesRendusReinitialisationGardee() {
        for (sdk in sdks) {
            val r = KioskPolicy.restrictions(KioskPolicy.State.PARENT_WINDOW, sdk, debug = false)
            assertTrue(UserManager.DISALLOW_CONFIG_WIFI in r.clear)
            assertTrue(UserManager.DISALLOW_MODIFY_ACCOUNTS in r.clear)
            assertFalse(UserManager.DISALLOW_CONFIG_WIFI in r.add)
            for (x in listOf(UserManager.DISALLOW_FACTORY_RESET, UserManager.DISALLOW_INSTALL_APPS, UserManager.DISALLOW_UNINSTALL_APPS,
                UserManager.DISALLOW_SAFE_BOOT, UserManager.DISALLOW_DEBUGGING_FEATURES)) assertTrue("$x gardée", x in r.add)
            // Android 11+ : la position, rallumée par le verrou, reste figée ; 9 et 10 : rendue au parent,
            // qui peut la rallumer (sans setLocationEnabled, une position coupée resterait coupée).
            if (sdk >= 30) assertTrue("position jamais coupable", UserManager.DISALLOW_CONFIG_LOCATION in r.add)
            if (sdk in 28..29) assertTrue("position rendue au parent", UserManager.DISALLOW_CONFIG_LOCATION in r.clear)
            assertTrue("jamais posée et levée à la fois", r.add.intersect(r.clear.toSet()).isEmpty())
        }
    }

    @Test fun libereToutEstLeve() {
        for (sdk in sdks) {
            val r = KioskPolicy.restrictions(KioskPolicy.State.RELEASED, sdk, debug = true)
            assertTrue(r.add.isEmpty())
            val locked = KioskPolicy.restrictions(KioskPolicy.State.LOCKED, sdk, debug = false).add
            assertTrue("tout ce que le verrou pose est levé", r.clear.containsAll(locked))
            assertTrue("débogage aussi, même posé par une release", UserManager.DISALLOW_DEBUGGING_FEATURES in r.clear)
        }
    }

    @Test fun jamaisUneRestrictionQuiCouperaitLeSos() {
        for (sdk in sdks) for (state in KioskPolicy.State.values()) for (debug in listOf(true, false)) {
            val r = KioskPolicy.restrictions(state, sdk, debug)
            assertTrue("$state $sdk", r.add.none { it in KioskPolicy.SOS_CRITICAL })
        }
        assertTrue(UserManager.DISALLOW_SMS in KioskPolicy.SOS_CRITICAL)
        assertTrue(UserManager.DISALLOW_OUTGOING_CALLS in KioskPolicy.SOS_CRITICAL)
    }

    @Test fun debogageGardeEnDeveloppement() {
        assertFalse(UserManager.DISALLOW_DEBUGGING_FEATURES in KioskPolicy.restrictions(KioskPolicy.State.LOCKED, 34, debug = true).add)
    }
}
