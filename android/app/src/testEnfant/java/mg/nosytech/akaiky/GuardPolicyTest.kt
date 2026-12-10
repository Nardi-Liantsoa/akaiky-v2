package mg.nosytech.akaiky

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
}
