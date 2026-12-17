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

    @Test
    fun identifiantOpaqueStableEtBienForme() {
        val a = SirenSound.soundId("content://media/internal/audio/media/42")
        assertEquals(16, a.length)
        assertTrue(Regex("^[0-9a-f]{16}$").matches(a))
        assertEquals(a, SirenSound.soundId("content://media/internal/audio/media/42"))
        assertTrue(a != SirenSound.soundId("content://media/internal/audio/media/43"))
        assertEquals(a, SirenSound.soundId("content://media/internal/audio/media/42?title=Argon&canonical=1"))
        assertTrue(SirenSound.validId(a))
        assertTrue(SirenSound.validId("akaiky"))
        assertTrue(SirenSound.validId("chosen"))
        assertFalse(SirenSound.validId(null))
        assertFalse(SirenSound.validId("content://media/internal/audio/media/42"))
        assertFalse(SirenSound.validId("ABCDEF0123456789"))
        assertFalse(SirenSound.validId("0123"))
    }

    @Test
    fun listeFiltreeDedoubleeEtBornee() {
        val ok = "content://media/internal/audio/media/"
        val raw = listOf(
            "${ok}1?title=Argon" to "Argon",
            "${ok}1?title=Argon" to "Argon",
            "file:///sdcard/a.mp3" to "Fichier",
            "${ok}2" to "   ",
            "${ok}3" to " Jump-Start\n",
        ) + (10..100).map { "$ok$it" to "Son $it" }
        val list = SirenSound.listed(raw)
        assertEquals(SirenSound.MAX_LIST, list.size)
        assertEquals("Argon", list[0].second)
        assertEquals("Jump-Start", list[1].second)
        assertEquals(SirenSound.soundId("${ok}1?title=Argon"), list[0].first)
        assertEquals(list.size, list.map { it.first }.toSet().size)
    }
}
