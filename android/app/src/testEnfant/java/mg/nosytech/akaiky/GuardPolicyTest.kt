package mg.nosytech.akaiky

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class GuardPolicyTest {
    private val own = "mg.nosytech.akaiky.enfant"
    private val dialers = setOf("com.google.android.dialer")
    private fun close(pkg: String?, cls: String?, locked: Boolean = true) = GuardPolicy.shouldClose(pkg, cls, locked, own, dialers)

    // Écrans vus le 10/12/2026 sur émulateur Android 14 (Google Dialer), verrou posé.
    @Test fun reglagesDAppelFermesPendantLeVerrou() {
        assertTrue(close("com.android.phone", "com.android.phone.CallFeaturesSetting"))
        assertTrue(close("com.android.phone", "com.android.phone.GsmUmtsCallForwardOptions"))
        assertTrue(close("com.android.phone", "com.android.phone.settings.PhoneAccountSettingsActivity"))
        assertTrue(close("com.android.phone", "com.android.phone.settings.AccessibilitySettingsActivity"))
        assertTrue(close("com.android.server.telecom", "com.android.server.telecom.settings.BlockedNumbersActivity"))
        assertTrue(close("com.google.android.dialer", "com.android.dialer.multibindingsettings.impl.DialerSettingsActivity"))
        assertTrue(close("com.google.android.dialer", "com.android.dialer.app.filterednumber.BlockedNumbersSettingsActivity"))
        assertTrue("tout écran des Réglages", close("com.android.settings", "com.android.settings.SubSettings"))
    }

    @Test fun appelsEtUrgenceJamaisFermes() {
        assertFalse(close("com.google.android.dialer", "com.android.dialer.main.impl.MainActivity"))
        assertFalse(close("com.google.android.dialer", "com.android.incallui.InCallActivity"))
        assertFalse(close("com.android.phone", "com.android.phone.EmergencyDialer"))
        assertFalse(close("com.android.phone", "com.android.phone.EmergencyCallbackModeExitDialog"))
        assertFalse("même un nom de réglages dans l'écran d'appel", close("com.google.android.dialer", "com.android.incallui.InCallSettingsActivity"))
        assertFalse(close("com.android.phone", "com.android.phone.MMIDialogActivity"))
        assertFalse("l'app elle-même", close(own, "mg.nosytech.akaiky.SettingsLikeActivity"))
    }

    @Test fun revueExemptionsEtIndicesPrecis() {
        assertTrue("écran des Réglages au nom « urgence » : fermé quand même", close("com.android.settings", "com.android.settings.Settings\$EmergencyDashboardActivity"))
        assertTrue("« ecm » dans un nom de réglages ne l'exempte pas", close("com.android.phone", "com.android.phone.settings.SecMobileNetworkSettings"))
        assertTrue("réglages d'appel de Samsung", close("com.samsung.android.app.telephonyui", "com.samsung.android.app.telephonyui.callsettings.ui.CallForwardingActivity"))
        assertFalse("lecture de la messagerie ouverte", close("com.google.android.dialer", "com.android.dialer.voicemail.VoicemailArchiveActivity"))
        assertFalse("choix de la carte SIM ouvert", close("com.android.server.telecom", "com.android.server.telecom.PhoneAccountSelectionActivity"))
    }

    @Test fun autresPaquetsNonConcernes() {
        assertFalse("réglages d'une app autorisée : son propre paquet", close("com.example.jeu", "com.example.jeu.SettingsActivity"))
        assertFalse(close(null, "com.android.phone.CallFeaturesSetting"))
        assertFalse(close("com.android.phone", null))
    }

    @Test fun sortieDuParentEtLiberationRienNEstFerme() {
        assertFalse(close("com.android.phone", "com.android.phone.GsmUmtsCallForwardOptions", locked = false))
        assertFalse(close("com.android.settings", "com.android.settings.Settings\$AccessibilitySettingsActivity", locked = false))
    }

    // --- Mode simple (NAR-317), noms relevés par l'essai NAR-315 (docs/MODE-SIMPLE.md) ------------

    private fun partial(
        pkg: String?, cls: String?, text: String? = null,
        locked: Boolean = true, pinned: Boolean = true,
        exit: KioskPolicy.Exit = KioskPolicy.Exit.NONE, sincePowerMenuMs: Long? = null, inCall: Boolean? = null,
    ) = GuardPolicy.partialAction(pkg, cls, text, GuardPolicy.Partial(locked, pinned, exit, own, dialers, sincePowerMenuMs, inCall))

    private val back = GuardPolicy.Action.BACK
    private val bring = GuardPolicy.Action.BRING_BACK
    private val none = GuardPolicy.Action.NONE

    @Test fun menuDArretFerme() {
        assertEquals("API 34", back, partial("com.android.systemui", "com.android.systemui.globalactions.GlobalActionsDialogLite\$ActionsDialogLite"))
        assertEquals("API 27", back, partial("com.android.systemui", "com.android.systemui.globalactions.GlobalActionsDialog\$ActionsDialog"))
        assertEquals("désépinglée aussi", back, partial("com.android.systemui", "com.android.systemui.globalactions.GlobalActionsDialog\$ActionsDialog", pinned = false))
        assertTrue(GuardPolicy.isPowerMenu("com.android.systemui", "com.android.systemui.globalactions.GlobalActionsDialogLite\$ActionsDialogLite"))
        assertFalse(GuardPolicy.isPowerMenu("com.android.systemui", "android.widget.FrameLayout"))
    }

    @Test fun modeSansEchecFermeSeulementApresLeMenuOuParSonTexte() {
        assertEquals(back, partial("android", "android.app.AlertDialog", sincePowerMenuMs = 1_200))
        assertEquals("texte de la boîte", back, partial("android", "android.app.AlertDialog", text = "Reboot to safe mode"))
        assertEquals("en français", back, partial("android", "android.app.AlertDialog", text = "Redémarrer en mode sans échec"))
        assertEquals("autre boîte d'Android, longtemps après le menu", none, partial("android", "android.app.AlertDialog", text = "Unfortunately, X has stopped", sincePowerMenuMs = 60_000))
        assertEquals(none, partial("android", "android.app.AlertDialog"))
        assertFalse("autre classe", GuardPolicy.isSafeModeDialog("android", "com.android.internal.app.ResolverActivity", 100, null))
    }

    @Test fun reglagesStoreEtInstallateurFermes() {
        assertEquals(back, partial("com.android.settings", "com.android.settings.Settings"))
        assertEquals(back, partial("com.android.vending", "com.google.android.finsky.activities.MainActivity"))
        assertEquals(back, partial("com.google.android.packageinstaller", "com.android.packageinstaller.UninstallerActivity"))
        assertEquals(back, partial("com.android.packageinstaller", "com.android.packageinstaller.PackageInstallerActivity"))
        assertEquals("réglages d'appel du composeur", back, partial("com.android.phone", "com.android.phone.GsmUmtsCallForwardOptions"))
        assertEquals("désépinglée pour un appel : toujours fermés", back, partial("com.android.settings", "com.android.settings.SubSettings", pinned = false, exit = KioskPolicy.Exit.CALL))
    }

    @Test fun ecranDAppelEtUrgenceJamaisTouches() {
        for (p in listOf(true, false)) for (e in KioskPolicy.Exit.values()) {
            assertEquals(none, partial("com.google.android.dialer", "com.android.incallui.LegacyInCallActivity", pinned = p, exit = e))
            assertEquals(none, partial("com.google.android.dialer", "com.android.incallui.InCallActivity", pinned = p, exit = e))
            assertEquals(none, partial("com.android.phone", "com.android.phone.EmergencyDialer", pinned = p, exit = e))
            assertEquals(none, partial("com.android.phone", "com.android.phone.EmergencyCallbackModeExitDialog", pinned = p, exit = e))
            assertEquals(none, partial("com.android.server.telecom", "com.android.server.telecom.components.UserCallActivity", pinned = p, exit = e))
            assertEquals(none, partial("com.samsung.android.incallui", "com.android.incallui.InCallActivity", pinned = p, exit = e))
        }
    }

    @Test fun desepingleTouteAutreFenetreRameneLApp() {
        assertEquals("accueil d'un autre lanceur", bring, partial("com.google.android.apps.nexuslauncher", "com.google.android.apps.nexuslauncher.NexusLauncherActivity", pinned = false))
        assertEquals("« Ajouter un appel » : composeur ordinaire", bring, partial("com.google.android.dialer", "com.android.dialer.main.impl.MainActivity", pinned = false))
        assertEquals("composeur ordinaire pendant un appel", bring, partial("com.google.android.dialer", "com.google.android.apps.dialer.extensions.GoogleDialtactsActivity", pinned = false, exit = KioskPolicy.Exit.CALL))
        assertEquals("autre app", bring, partial("com.example.jeu", "com.example.jeu.MainActivity", pinned = false))
        assertEquals("composeur des secours prérempli", none, partial("com.google.android.dialer", "com.android.dialer.main.impl.MainActivity", pinned = false, exit = KioskPolicy.Exit.EMERGENCY))
        assertEquals("épinglée : rien à ramener", none, partial("com.example.jeu", "com.example.jeu.MainActivity", pinned = true))
        assertEquals("volet et notifications", none, partial("com.android.systemui", "android.widget.FrameLayout", pinned = false))
        assertEquals("choix de la carte SIM", none, partial("com.android.server.telecom", "com.android.server.telecom.PhoneAccountSelectionActivity", pinned = false))
    }

    // Vu sur l'émulateur Android 14 : l'appel entrant s'annonce par une fenêtre FrameLayout du composeur.
    @Test fun appelEnCoursJamaisRecouvert() {
        assertEquals("sonnerie en surimpression", none, partial("com.google.android.dialer", "android.widget.FrameLayout", pinned = false, inCall = true))
        assertEquals("appel qui démarre", none, partial("com.google.android.dialer", "android.widget.FrameLayout", pinned = false, exit = KioskPolicy.Exit.CALL))
        assertEquals("« Ajouter un appel » ramène l'app", bring, partial("com.google.android.dialer", "com.android.dialer.main.impl.MainActivity", pinned = false, inCall = true))
        assertEquals("hors appel, toute fenêtre du composeur", bring, partial("com.google.android.dialer", "android.widget.FrameLayout", pinned = false, inCall = false))
        assertEquals("autre app pendant l'appel", bring, partial("com.example.jeu", "android.widget.FrameLayout", pinned = false, inCall = true))
    }

    @Test fun sosLaisseLeComposeur() {
        val p = GuardPolicy.Partial(true, false, KioskPolicy.Exit.NONE, own, dialers, null, inCall = false, sos = true)
        assertEquals("composeur des secours pendant un SOS", none, GuardPolicy.partialAction("com.google.android.dialer", "com.android.dialer.main.impl.MainActivity", null, p))
        assertEquals("autre app pendant un SOS", bring, GuardPolicy.partialAction("com.example.jeu", "com.example.jeu.MainActivity", null, p))
    }

    @Test fun sortieDuParentGardeEnPause() {
        assertEquals(none, partial("com.android.settings", "com.android.settings.Settings", locked = false))
        assertEquals(none, partial("com.android.systemui", "com.android.systemui.globalactions.GlobalActionsDialog\$ActionsDialog", locked = false))
        assertEquals(none, partial("com.example.jeu", "com.example.jeu.MainActivity", locked = false, pinned = false))
        assertEquals("l'app elle-même", none, partial(own, "mg.nosytech.akaiky.MainActivity", pinned = false))
        assertEquals(none, partial(null, "x", pinned = false))
    }

    @Test fun confirmationDEpinglage() {
        assertEquals("com.android.systemui:id/screen_pinning_ok_button", GuardPolicy.PIN_BUTTON_ID)
        assertTrue(GuardPolicy.shouldConfirmPin("com.android.systemui", 120))
        assertTrue(GuardPolicy.shouldConfirmPin("com.android.systemui", 5_000))
        assertFalse("pas demandé par l'app", GuardPolicy.shouldConfirmPin("com.android.systemui", null))
        assertFalse("trop tard", GuardPolicy.shouldConfirmPin("com.android.systemui", 5_001))
        assertFalse("autre paquet", GuardPolicy.shouldConfirmPin("com.example.jeu", 100))
        assertTrue(GuardPolicy.isPinButtonText("Got it"))
        assertTrue(GuardPolicy.isPinButtonText("GOT IT"))
        assertTrue(GuardPolicy.isPinButtonText(" J’ai compris "))
        assertFalse(GuardPolicy.isPinButtonText("No thanks"))
        assertFalse(GuardPolicy.isPinButtonText("NON MERCI"))
        assertTrue(GuardPolicy.isPinBox(listOf("App is pinned")))
        assertTrue(GuardPolicy.isPinBox(listOf(null, "Application épinglée")))
        assertFalse(GuardPolicy.isPinBox(listOf("Battery low")))
        assertFalse("code PIN de la carte SIM", GuardPolicy.isPinBox(listOf("Enter SIM PIN", "OK")))
        assertFalse(GuardPolicy.isPinBox(listOf("Typing…", "spinner")))
    }
}
