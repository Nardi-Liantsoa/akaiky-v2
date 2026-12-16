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

    // --- Mode simple (NAR-317) ---------------------------------------------------------------------

    private fun pin(
        armed: Boolean = true,
        parentWindow: Boolean = false,
        pinned: Boolean = false,
        inCall: Boolean? = false,
        sos: Boolean = false,
        exit: KioskPolicy.Exit = KioskPolicy.Exit.NONE,
    ) = KioskPolicy.partialPin(KioskPolicy.PinInputs(armed, parentWindow, pinned, inCall, sos, exit))

    @Test fun modeSelonDeviceOwner() {
        assertEquals(KioskPolicy.Mode.FULL, KioskPolicy.mode(deviceOwner = true))
        assertEquals(KioskPolicy.Mode.PARTIAL, KioskPolicy.mode(deviceOwner = false))
    }

    @Test fun verrouVouluEpingleSinonRien() {
        assertEquals(KioskPolicy.PinAction.PIN, pin())
        assertEquals("déjà épinglée", KioskPolicy.PinAction.NONE, pin(pinned = true))
        assertEquals("pas encore protégé par l'assistant", KioskPolicy.PinAction.NONE, pin(armed = false))
        assertEquals("libéré : jamais désépinglée par la règle (disarm s'en charge)", KioskPolicy.PinAction.NONE, pin(armed = false, pinned = true))
    }

    @Test fun sortieDuParentDesepingleEtNeReepinglePas() {
        assertEquals(KioskPolicy.PinAction.UNPIN, pin(parentWindow = true, pinned = true))
        assertEquals(KioskPolicy.PinAction.NONE, pin(parentWindow = true, pinned = false))
    }

    @Test fun appelSonneOuEnCoursDesepingle() {
        assertEquals("sonnerie (essai NAR-315, 3c)", KioskPolicy.PinAction.UNPIN, pin(pinned = true, inCall = true))
        assertEquals("jamais ré-épinglée pendant un appel", KioskPolicy.PinAction.NONE, pin(pinned = false, inCall = true))
        assertEquals("fin d'appel : ré-épinglée", KioskPolicy.PinAction.PIN, pin(pinned = false, inCall = false))
        assertEquals("état illisible : seules les sorties de l'app retiennent", KioskPolicy.PinAction.PIN, pin(pinned = false, inCall = null))
    }

    @Test fun sortiePourAppelEtSecours() {
        assertEquals(KioskPolicy.PinAction.UNPIN, pin(pinned = true, exit = KioskPolicy.Exit.CALL))
        assertEquals(KioskPolicy.PinAction.NONE, pin(pinned = false, exit = KioskPolicy.Exit.CALL))
        assertEquals(KioskPolicy.PinAction.NONE, pin(pinned = false, exit = KioskPolicy.Exit.EMERGENCY, inCall = null))
    }

    @Test fun sosNImposeRienEtNeReepinglePas() {
        assertEquals("SMS du SOS : reste épinglée", KioskPolicy.PinAction.NONE, pin(pinned = true, sos = true))
        assertEquals("entre deux appels de la cascade", KioskPolicy.PinAction.NONE, pin(pinned = false, sos = true))
        assertEquals("appel de la cascade en cours", KioskPolicy.PinAction.UNPIN, pin(pinned = true, sos = true, inCall = true))
    }

    @Test fun sortiePourAppelBorneeEtLieeAuDemarrage() {
        val call = KioskPolicy.Exit.CALL
        assertEquals(call, KioskPolicy.activeExit(call, 1_000, 3, 1_000 + 29_999, 3))
        assertEquals("30 s écoulées", KioskPolicy.Exit.NONE, KioskPolicy.activeExit(call, 1_000, 3, 1_000 + 30_000, 3))
        assertEquals("autre démarrage", KioskPolicy.Exit.NONE, KioskPolicy.activeExit(call, 1_000, 3, 2_000, 4))
        assertEquals("horloge repartie", KioskPolicy.Exit.NONE, KioskPolicy.activeExit(call, 50_000, 3, 1_000, 3))
        assertEquals("secours : 2 min", KioskPolicy.Exit.EMERGENCY, KioskPolicy.activeExit(KioskPolicy.Exit.EMERGENCY, 0, 3, 119_999, 3))
        assertEquals(KioskPolicy.Exit.NONE, KioskPolicy.activeExit(KioskPolicy.Exit.EMERGENCY, 0, 3, 120_000, 3))
        assertEquals(KioskPolicy.Exit.NONE, KioskPolicy.activeExit(KioskPolicy.Exit.NONE, 0, 3, 1, 3))
    }

    @Test fun appelVuConsommeLaSortie() {
        assertEquals(KioskPolicy.Exit.NONE, KioskPolicy.nextExit(KioskPolicy.Exit.CALL, inCall = true))
        // Secours : la sortie tient ses 2 min, même si un appel de la cascade est encore en ligne.
        assertEquals(KioskPolicy.Exit.EMERGENCY, KioskPolicy.nextExit(KioskPolicy.Exit.EMERGENCY, inCall = true))
        assertEquals(KioskPolicy.Exit.CALL, KioskPolicy.nextExit(KioskPolicy.Exit.CALL, inCall = false))
        assertEquals("illisible : la sortie tient jusqu'à son échéance", KioskPolicy.Exit.EMERGENCY, KioskPolicy.nextExit(KioskPolicy.Exit.EMERGENCY, inCall = null))
    }

    @Test fun essaisDEpinglageEspaces() {
        assertTrue("premier essai", KioskPolicy.mayRetryPin(0, 5_000))
        assertFalse("boîte en cours d'affichage", KioskPolicy.mayRetryPin(5_000, 8_999))
        assertTrue(KioskPolicy.mayRetryPin(5_000, 9_000))
        assertTrue("dans la fenêtre de confirmation de la garde", KioskPolicy.PIN_RETRY_MS < GuardPolicy.PIN_CONFIRM_WINDOW_MS)
        assertTrue("horloge repartie (redémarrage)", KioskPolicy.mayRetryPin(5_000, 100))
    }
}
