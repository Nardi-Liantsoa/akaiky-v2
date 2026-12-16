package mg.nosytech.akaiky

import android.accessibilityservice.AccessibilityService
import android.content.ComponentName
import android.content.Context
import android.os.Build
import android.provider.Settings
import android.telecom.TelecomManager
import android.os.SystemClock
import android.util.Log
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityManager

/**
 * Garde du verrou (NAR-261) : service d'accessibilité de l'app enfant, activé une fois sur le
 * téléphone par le parent (le Device Owner ne peut pas l'activer seul). Pendant le verrou, il
 * referme les écrans de réglages ouverts depuis le composeur (transfert d'appel, numéros bloqués…)
 * et ramène l'app (règle : GuardPolicy). Il ne lit aucun contenu d'écran : seuls le paquet et la
 * classe de la fenêtre qui s'ouvre, jamais écrits dans les journaux.
 */
class AkaikyGuardService : AccessibilityService() {
    // Retours arrière rapprochés : un écran qui ne se ferme pas (retour intercepté) renvoie à l'accueil.
    private var backs = 0
    private var firstBackAt = 0L

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event?.eventType != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return
        try {
            val app = applicationContext
            val locked = Kiosk.isArmed(app) && !Kiosk.isUnlocked(app)
            if (!GuardPolicy.shouldClose(event.packageName?.toString(), event.className?.toString(), locked, app.packageName, dialers(app))) return
            Log.i(TAG, "Écran de réglages refermé pendant le verrou")
            // Retour arrière : l'écran est fermé (pas seulement caché, il reviendrait au prochain
            // composeur). Chaque écran interdit qui s'ouvre ensuite (pile du composeur) est refermé à son
            // tour, jusqu'au composeur. Au-delà de 6 retours en 3 s : accueil et app ramenée.
            val now = SystemClock.elapsedRealtime()
            if (now - firstBackAt > 3_000) { firstBackAt = now; backs = 0 }
            if (++backs <= 6) performGlobalAction(GLOBAL_ACTION_BACK)
            else { performGlobalAction(GLOBAL_ACTION_HOME); Kiosk.bringToFront(app) }
        } catch (e: Exception) {
            Log.w(TAG, "Garde en échec", e)
        }
    }

    override fun onInterrupt() {}

    // Garde coupée dans les réglages d'accessibilité (NAR-319) : famille prévenue aussitôt en mode simple.
    override fun onUnbind(intent: android.content.Intent?): Boolean {
        try { EscapeReporter.report(applicationContext, "guard_off") } catch (e: Exception) { Log.w(TAG, "alerte non envoyée", e) }
        return super.onUnbind(intent)
    }

    companion object {
        private const val TAG = "AkaikyGuard"

        private fun dialers(context: Context): Set<String> {
            val telecom = context.getSystemService(Context.TELECOM_SERVICE) as? TelecomManager
            val system = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) telecom?.systemDialerPackage else null
            return setOfNotNull(telecom?.defaultDialerPackage, system)
        }

        /** Garde activée dans les réglages d'accessibilité ET liée par le système (en marche). */
        /** Garde activée dans les réglages d'accessibilité, liée ou non par le système. */
        fun isSwitchedOn(context: Context): Boolean {
            val me = ComponentName(context, AkaikyGuardService::class.java)
            val enabled = Settings.Secure.getString(context.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES).orEmpty()
            return enabled.split(':').any { it.equals(me.flattenToString(), ignoreCase = true) }
        }

        fun isEnabled(context: Context): Boolean {
            val me = ComponentName(context, AkaikyGuardService::class.java)
            if (!isSwitchedOn(context)) return false
            val am = context.getSystemService(Context.ACCESSIBILITY_SERVICE) as? AccessibilityManager ?: return false
            return am.getEnabledAccessibilityServiceList(android.accessibilityservice.AccessibilityServiceInfo.FEEDBACK_ALL_MASK)
                .any { it.resolveInfo?.serviceInfo?.let { s -> ComponentName(s.packageName, s.name) } == me }
        }
    }
}
