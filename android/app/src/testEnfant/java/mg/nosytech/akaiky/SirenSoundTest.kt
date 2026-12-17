package mg.nosytech.akaiky

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Son de la sirène (NAR-331) : seuls les sons livrés avec le téléphone sont gardés. */
class SirenSoundTest {
    @Test
    fun accepteLesSonsDuSysteme() {
        assertTrue(SirenSound.acceptable("content://media/internal/audio/media/42"))
        assertTrue(SirenSound.acceptable("content://media/internal/audio/media/42?title=Argon&canonical=1"))
        assertTrue(SirenSound.acceptable("content://settings/system/alarm_alert"))
        assertTrue(SirenSound.acceptable("android.resource://com.android.deskclock/raw/alarm"))
        // Sélecteur de Google (Android 14) : son téléchargé dans la médiathèque partagée, copié au choix.
        assertTrue(SirenSound.acceptable("content://media/external_primary/audio/media/1000000022"))
        assertTrue(SirenSound.acceptable("content://media/external/audio/media/7"))
    }

    @Test
    fun refuseFichiersStockageExterneEtValeursInvalides() {
        assertFalse(SirenSound.acceptable(null))
        assertFalse(SirenSound.acceptable(""))
        assertFalse(SirenSound.acceptable("file:///sdcard/Music/son.mp3"))
        assertFalse(SirenSound.acceptable("content://media/external/images/media/7"))
        assertFalse(SirenSound.acceptable("content://media/external/audio/media/7/../../images/1"))
        assertFalse(SirenSound.acceptable("content://com.example.provider/son"))
        assertFalse(SirenSound.acceptable("https://example.org/son.mp3"))
        assertFalse(SirenSound.acceptable("content://media/internal/audio/media/1 2"))
        assertFalse(SirenSound.acceptable("content://media/internal/" + "a".repeat(600)))
    }

    @Test
    fun nomNettoye() {
        assertEquals("Argon", SirenSound.cleanTitle("  Argon\n"))
        assertEquals(80, SirenSound.cleanTitle("x".repeat(200))?.length)
        assertNull(SirenSound.cleanTitle("  "))
        assertNull(SirenSound.cleanTitle(null))
    }
}
