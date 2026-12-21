package mg.nosytech.akaiky

import android.app.admin.DevicePolicyManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Settings
import android.webkit.WebView
import androidx.activity.result.ActivityResult
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * Greffon de l'app enfant (NAR-164) : jeton d'appairage reçu au provisionnement,
 * description du téléphone, version du WebView et statut Device Owner.
 * Présent dans les deux variantes ; seule l'app enfant reçoit un jeton.
 */
@CapacitorPlugin(name = "AkaikyDevice")
class AkaikyDevicePlugin : Plugin() {

    @PluginMethod
    fun getProvisioning(call: PluginCall) {
        val result = JSObject()
        ProvisioningStore.token(context)?.let { result.put("pairingToken", it) }
        call.resolve(result)
    }

    @PluginMethod
    fun clearProvisioning(call: PluginCall) {
        ProvisioningStore.clear(context)
        call.resolve()
    }

    /** Batterie, réseau, carte SIM et relevés détaillés (NAR-313) : barre d'état de l'écran (NAR-142) et signal de vie (NAR-147, NAR-180). */
    @PluginMethod
    fun getStatus(call: PluginCall) {
        val result = JSObject()
        val battery = DeviceSignals.battery(context)
        battery.pct?.let { result.put("battery", it) }
        battery.charging?.let { result.put("charging", it) }
        result.put("network", DeviceSignals.network(context))
        result.put("simState", DeviceSignals.simState(context))
        // Relevés détaillés (NAR-313) : clé absente = coque antérieure ; null = indisponible.
        PhoneDetailsPolicy.putInto(result, DeviceSignals.details(context))
        call.resolve(result)
    }

    /**
     * Carte « Pas d'Internet » (NAR-352), les deux apps : panneau « Connexion Internet » sur Android 10+
     * (Wi-Fi et données mobiles, sans quitter l'app), sinon les réglages Wi-Fi, sinon ceux du réseau.
     * Le panneau s'ouvre pour un résultat : PanelSettingsActivity se referme aussitôt sans appelant
     * (getCallingPackage nul après un simple startActivity). Rendu à sa fermeture.
     */
    @PluginMethod
    fun openNetworkSettings(call: PluginCall) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            try {
                startActivityForResult(call, Intent(Settings.Panel.ACTION_INTERNET_CONNECTIVITY), "networkPanelClosed")
                return
            } catch (ignored: Exception) {
                // Panneau absent sur ce téléphone : les réglages Wi-Fi.
            }
        }
        for (action in listOf(Settings.ACTION_WIFI_SETTINGS, Settings.ACTION_WIRELESS_SETTINGS)) {
            try {
                val act = activity
                if (act != null) act.startActivity(Intent(action))
                else context.startActivity(Intent(action).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                call.resolve()
                return
            } catch (ignored: Exception) {
                // Écran absent sur ce téléphone : le suivant.
            }
        }
        call.reject("settings")
    }

    @ActivityCallback
    private fun networkPanelClosed(call: PluginCall?, result: ActivityResult) {
        call?.resolve()
    }

    @PluginMethod
    fun getInfo(call: PluginCall) {
        val result = JSObject()
        result.put("model", "${Build.MANUFACTURER} ${Build.MODEL}")
        result.put("osVersion", Build.VERSION.RELEASE)
        try {
            result.put("appVersion", context.packageManager.getPackageInfo(context.packageName, 0).versionName)
        } catch (ignored: PackageManager.NameNotFoundException) {
            // Impossible pour notre propre paquet ; la version reste absente.
        }
        WebView.getCurrentWebViewPackage()?.let {
            result.put("webViewPackage", it.packageName)
            result.put("webViewVersion", it.versionName)
            result.put("webViewMajor", WebViewVersion.major(it.versionName))
        }
        val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager
        result.put("deviceOwner", dpm?.isDeviceOwnerApp(context.packageName) == true)
        call.resolve(result)
    }
}
