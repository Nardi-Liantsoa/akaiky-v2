package mg.nosytech.akaiky

import android.accessibilityservice.AccessibilityService
import android.content.ComponentName
import android.content.Context
import android.os.Build
import android.provider.Settings
import android.telecom.TelecomManager
import android.util.Log
import android.view.accessibility.AccessibilityEvent

/**
 * Garde du verrou (NAR-261) : service d'accessibilité de l'app enfant, activé une fois sur le
 * téléphone par le parent (le Device Owner ne peut pas l'activer seul). Pendant le verrou, il
 * referme les écrans de réglages ouverts depuis le composeur (transfert d'appel, numéros bloqués…)
 * et ramène l'app (règle : GuardPolicy). Il ne lit aucun contenu d'écran : seuls le paquet et la
 * classe de la fenêtre qui s'ouvre, jamais écrits dans les journaux.
 */
class AkaikyGuardService : AccessibilityService() {
    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event?.eventType != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return
        try {
            val app = applicationContext
            val locked = Kiosk.isArmed(app) && !Kiosk.isUnlocked(app)
            if (!GuardPolicy.shouldClose(event.packageName?.toString(), event.className?.toString(), locked, app.packageName, dialers(app))) return
            Log.i(TAG, "Écran de réglages refermé pendant le verrou")
            performGlobalAction(GLOBAL_ACTION_HOME)
            Kiosk.bringToFront(app)
        } catch (e: Exception) {
            Log.w(TAG, "Garde en échec", e)
        }
    }

    override fun onInterrupt() {}

    companion object {
        private const val TAG = "AkaikyGuard"

        private fun dialers(context: Context): Set<String> {
            val telecom = context.getSystemService(Context.TELECOM_SERVICE) as? TelecomManager
            val system = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) telecom?.systemDialerPackage else null
            return setOfNotNull(telecom?.defaultDialerPackage, system)
        }

        /** Garde activée dans les réglages d'accessibilité du téléphone. */
        fun isEnabled(context: Context): Boolean {
            val me = ComponentName(context, AkaikyGuardService::class.java).flattenToString()
            val enabled = Settings.Secure.getString(context.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES).orEmpty()
            return enabled.split(':').any { it.equals(me, ignoreCase = true) }
        }
    }
}
