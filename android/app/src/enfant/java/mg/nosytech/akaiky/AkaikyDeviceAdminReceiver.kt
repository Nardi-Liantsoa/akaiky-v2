package mg.nosytech.akaiky

import android.app.admin.DeviceAdminReceiver
import android.app.admin.DevicePolicyManager
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.PersistableBundle

/**
 * Receveur Device Admin de l'app enfant, désigné Device Owner par le QR de
 * provisionnement (nom fixé dans server/src/routes/devices.js, DEVICE_ADMIN_COMPONENT).
 * Il retient le jeton d'appairage ; le verrou est posé ensuite par l'app (Kiosk, NAR-167).
 */
class AkaikyDeviceAdminReceiver : DeviceAdminReceiver() {

    // Mode simple (NAR-319) : l'administrateur d'appareil (sans Device Owner) peut être retiré dans les
    // réglages. Dès la demande, la famille est prévenue (une fois en 5 min, même si la demande aboutit).
    override fun onDisableRequested(context: Context, intent: Intent): CharSequence? {
        try { EscapeReporter.report(context, "admin_off") } catch (e: Exception) { android.util.Log.w("AkaikyEscape", "alerte non envoyée", e) }
        return super.onDisableRequested(context, intent)
    }

    override fun onDisabled(context: Context, intent: Intent) {
        try { EscapeReporter.report(context, "admin_off") } catch (e: Exception) { android.util.Log.w("AkaikyEscape", "alerte non envoyée", e) }
        super.onDisabled(context, intent)
    }

    override fun onProfileProvisioningComplete(context: Context, intent: Intent) {
        @Suppress("DEPRECATION")
        val extras = intent.getParcelableExtra<PersistableBundle>(DevicePolicyManager.EXTRA_PROVISIONING_ADMIN_EXTRAS_BUNDLE)
        ProvisioningStore.saveFrom(context, extras)
        // Android 8 et 9 : rien d'autre ne termine le provisionnement, on ouvre l'app.
        // Android 10 et plus : PolicyComplianceActivity clôt le parcours et l'assistant
        // de configuration ouvre l'app ensuite ; l'ouvrir ici la poserait par-dessus.
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            context.packageManager.getLaunchIntentForPackage(context.packageName)?.let {
                it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                context.startActivity(it)
            }
        }
    }
}
