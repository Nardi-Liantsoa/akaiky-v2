package mg.nosytech.akaiky

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** « Débloquer Android » (NAR-344) : état des paramètres restreints et fenêtres enchaînées. */
class RestrictedUnlockTest {
    private fun state(sdk: Int = 34, mode: Int? = null, guard: Boolean = false, seen: Boolean = false, visited: Boolean = false) =
        RestrictedUnlock.state(sdk, mode, guard, seen, visited)

    @Test
    fun sansObjetAvantAndroid13() {
        assertNull(state(sdk = 32))
        assertNull(RestrictedUnlock.first(state(sdk = 31, seen = true)))
    }

    @Test
    fun etatTireDeCeQueLAppAFait() {
        // Opération illisible (MANAGE_APPOPS) : l'app compte sur ses propres marques.
        assertEquals("blocked", state())
        assertEquals("seen", state(seen = true))
        assertEquals("visited", state(seen = true, visited = true))
        // Garde active : levés pour sûr (elle ne s'active jamais sans).
        assertEquals("allowed", state(guard = true))
        // Opération lisible (autre version) et autorisée : levés.
        assertEquals("allowed", state(mode = RestrictedUnlock.MODE_ALLOWED))
        // Android 16 : « default » (3) avant toute boîte, rien de levé.
        assertEquals("blocked", state(sdk = 36, mode = 3))
    }

    @Test
    fun boitePuisPageDeLApp() {
        assertEquals("dialog", RestrictedUnlock.first("blocked"))
        assertEquals("appInfo", RestrictedUnlock.first("seen"))
        assertEquals("appInfo", RestrictedUnlock.first("visited"))
        assertNull(RestrictedUnlock.first("allowed"))
        // Retour de la boîte : la page de l'app s'ouvre d'elle-même ; déjà levés : arrêt.
        assertEquals("appInfo", RestrictedUnlock.afterDialog("seen"))
        assertNull(RestrictedUnlock.afterDialog("allowed"))
        assertNull(RestrictedUnlock.afterDialog("blocked"))
    }

    @Test
    fun marquesOublieesALaMiseAJour() {
        // Une mise à jour (ou réinstallation) remet l'opération à zéro : les marques d'avant ne valent plus.
        assertTrue(RestrictedUnlock.marksValid(1_700L, 1_700L))
        assertFalse(RestrictedUnlock.marksValid(1_700L, 1_800L))
        assertFalse(RestrictedUnlock.marksValid(0L, 0L))
    }
}
