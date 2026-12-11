package mg.nosytech.akaiky

import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.location.LocationManager
import android.media.AudioManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.wifi.WifiManager
import android.os.BatteryManager
import android.os.Build
import android.os.Environment
import android.os.PowerManager
import android.os.StatFs
import android.provider.Settings
import android.telephony.TelephonyManager

/**
 * Relevés du téléphone (batterie, réseau, carte SIM), partagés par l'écran
 * (AkaikyDevicePlugin.getStatus) et la surveillance native en arrière-plan (NAR-180).
 * Aucune permission : batterie par l'intention collante, réseau par ConnectivityManager
 * (ACCESS_NETWORK_STATE), carte SIM par TelephonyManager.getSimState.
 * Relevés détaillés (NAR-313, `details`) : chacun lu à part, toute erreur (permission absente,
 * service indisponible) le laisse inconnu (null) sans gêner les autres. Jamais le nom du Wi-Fi
 * (aucune permission de localisation demandée pour lui), jamais d'usage par application.
 */
object DeviceSignals {
    data class Battery(val pct: Int?, val charging: Boolean?)

    fun battery(context: Context): Battery {
        val intent = context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
            ?: return Battery(null, null)
        val status = intent.getIntExtra(BatteryManager.EXTRA_STATUS, -1)
        return Battery(
            batteryPct(intent.getIntExtra(BatteryManager.EXTRA_LEVEL, -1), intent.getIntExtra(BatteryManager.EXTRA_SCALE, -1)),
            if (status < 0) null else status == BatteryManager.BATTERY_STATUS_CHARGING || status == BatteryManager.BATTERY_STATUS_FULL
        )
    }

    /** Pourcentage entier 0–100, ou null si le relevé est inexploitable. */
    fun batteryPct(level: Int, scale: Int): Int? =
        if (level < 0 || scale <= 0) null else (level * 100 / scale).coerceIn(0, 100)

    /** « wifi », « cellular », « other » (Ethernet, VPN…) ou « none » : vocabulaire de l'écran. */
    fun network(context: Context): String {
        val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
        val caps = cm?.getNetworkCapabilities(cm.activeNetwork)
        return when {
            caps == null -> "none"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "wifi"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "cellular"
            else -> "other"
        }
    }

    fun simState(context: Context): String = try {
        val tm = context.getSystemService(Context.TELEPHONY_SERVICE) as? TelephonyManager
        if (tm == null) "unknown" else simStateName(tm.simState)
    } catch (e: Exception) {
        "unknown"
    }

    /**
     * TelephonyManager.SIM_STATE_* → vocabulaire du serveur (ready, absent, locked, unknown).
     * Valeurs écrites en clair : la règle se teste sur la JVM, sans Android.
     * Carte illisible (CARD_IO_ERROR) comptée absente : le téléphone ne peut plus appeler,
     * les parents doivent le savoir. Pas encore prête (NOT_READY, au démarrage) : inconnue.
     */
    fun simStateName(state: Int): String = when (state) {
        1 -> "absent"          // SIM_STATE_ABSENT
        2, 3, 4, 7, 9 -> "locked" // PIN, PUK, réseau verrouillé, désactivée, restreinte
        5 -> "ready"           // SIM_STATE_READY
        8 -> "absent"          // SIM_STATE_CARD_IO_ERROR
        else -> "unknown"      // UNKNOWN (0), NOT_READY (6), et toute valeur future
    }
    private inline fun <T> safe(block: () -> T?): T? = try { block() } catch (e: Exception) { null }

    fun details(context: Context): PhoneDetails {
        val app = context.applicationContext
        val battery = safe { app.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED)) }
        val plugged = battery?.getIntExtra(BatteryManager.EXTRA_PLUGGED, -1) ?: -1
        val status = battery?.getIntExtra(BatteryManager.EXTRA_STATUS, -1) ?: -1
        val pct = battery?.let { batteryPct(it.getIntExtra(BatteryManager.EXTRA_LEVEL, -1), it.getIntExtra(BatteryManager.EXTRA_SCALE, -1)) }
        val tm = safe { app.getSystemService(Context.TELEPHONY_SERVICE) as? TelephonyManager }
        val storage = safe {
            val fs = StatFs(Environment.getDataDirectory().path)
            PhoneDetailsPolicy.storage(fs.availableBytes, fs.totalBytes)
        } ?: (null to null)
        return PhoneDetails(
            chargingSource = PhoneDetailsPolicy.chargingSource(plugged),
            batteryFull = if (battery == null) null else PhoneDetailsPolicy.batteryFull(status, plugged, pct),
            wifiQuality = safe { wifiRssi(app) }?.let { PhoneDetailsPolicy.wifiQuality(it) },
            carrier = safe { PhoneDetailsPolicy.carrier(tm?.simOperatorName) ?: PhoneDetailsPolicy.carrier(tm?.networkOperatorName) },
            mobileGen = safe { mobileGen(tm) },
            signalBars = safe { if (Build.VERSION.SDK_INT >= 28) tm?.signalStrength?.level?.let { PhoneDetailsPolicy.signalBars(it) } else null },
            ringerMode = safe { (app.getSystemService(Context.AUDIO_SERVICE) as? AudioManager)?.ringerMode?.let { PhoneDetailsPolicy.ringerMode(it) } },
            airplaneMode = safe { Settings.Global.getInt(app.contentResolver, Settings.Global.AIRPLANE_MODE_ON, 0) == 1 },
            storageFreeBytes = storage.first,
            storageTotalBytes = storage.second,
            powerSaver = safe { (app.getSystemService(Context.POWER_SERVICE) as? PowerManager)?.isPowerSaveMode },
            locationEnabled = safe { locationEnabled(app) },
            appVersion = safe { PhoneDetailsPolicy.version(app.packageManager.getPackageInfo(app.packageName, 0).versionName) },
            osVersion = PhoneDetailsPolicy.version(Build.VERSION.RELEASE)
        )
    }

    /** RSSI du Wi-Fi actif, sans permission de localisation (seuls le nom et l'adresse du réseau en exigent une). */
    private fun wifiRssi(context: Context): Int? {
        val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return null
        val caps = cm.getNetworkCapabilities(cm.activeNetwork) ?: return null
        if (!caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) return null
        if (Build.VERSION.SDK_INT >= 29 && caps.signalStrength != NetworkCapabilities.SIGNAL_STRENGTH_UNSPECIFIED) return caps.signalStrength
        // Android 8–9 : WifiInfo (ACCESS_WIFI_STATE) ; seul le RSSI est lu.
        @Suppress("DEPRECATION")
        return (context.getSystemService(Context.WIFI_SERVICE) as? WifiManager)?.connectionInfo?.rssi
    }

    /** Génération du réseau mobile (READ_PHONE_STATE, accordée en Device Owner) : données, sinon voix. */
    private fun mobileGen(tm: TelephonyManager?): String? {
        if (tm == null) return null
        return PhoneDetailsPolicy.mobileGen(tm.dataNetworkType) ?: PhoneDetailsPolicy.mobileGen(tm.voiceNetworkType)
    }

    private fun locationEnabled(context: Context): Boolean? {
        if (Build.VERSION.SDK_INT >= 28) return (context.getSystemService(Context.LOCATION_SERVICE) as? LocationManager)?.isLocationEnabled
        @Suppress("DEPRECATION")
        return Settings.Secure.getInt(context.contentResolver, Settings.Secure.LOCATION_MODE, 0) != 0
    }
}
