package mg.nosytech.akaiky

import org.json.JSONObject

/**
 * Relevés détaillés du téléphone (NAR-313), vocabulaire de server/src/device-status.js. Tous
 * facultatifs : null = relevé indisponible sur ce téléphone. Jamais le nom du Wi-Fi (qui exigerait
 * la permission de localisation), jamais d'usage par application ; stockage interne libre et
 * total seulement.
 */
data class PhoneDetails(
    val chargingSource: String? = null,
    val batteryFull: Boolean? = null,
    val wifiQuality: String? = null,
    val carrier: String? = null,
    val mobileGen: String? = null,
    val signalBars: Int? = null,
    val ringerMode: String? = null,
    val airplaneMode: Boolean? = null,
    val storageFreeBytes: Long? = null,
    val storageTotalBytes: Long? = null,
    val powerSaver: Boolean? = null,
    val locationEnabled: Boolean? = null,
    val appVersion: String? = null,
    val osVersion: String? = null
)

/** Règles pures (valeurs Android écrites en clair : testées sur la JVM, sans Android). */
object PhoneDetailsPolicy {
    /** Au-delà : 1 Po, rien de réel ; le serveur refuserait le signal. */
    const val STORAGE_MAX = 1L shl 50

    /** BatteryManager.EXTRA_PLUGGED (masque) → source ; station d'accueil (8) comptée secteur. */
    fun chargingSource(plugged: Int): String? = when {
        plugged <= 0 -> null
        plugged and 4 != 0 -> "wireless" // BATTERY_PLUGGED_WIRELESS
        plugged and 2 != 0 -> "usb"      // BATTERY_PLUGGED_USB
        plugged and (1 or 8) != 0 -> "ac" // BATTERY_PLUGGED_AC, BATTERY_PLUGGED_DOCK
        else -> null
    }

    /** Branché et plein : statut FULL (5) ou 100 %. Débranché : jamais « pleine » (rien à débrancher). */
    fun batteryFull(status: Int, plugged: Int, pct: Int?): Boolean? = when {
        plugged < 0 -> null
        plugged == 0 -> false
        else -> status == 5 || pct == 100
    }

    /**
     * RSSI du Wi-Fi (dBm) → qualité. ≥ -60 bon, ≥ -70 moyen, sinon faible ; valeur inconnue
     * (Integer.MIN_VALUE, -127 « invalide » de WifiInfo, ou positive) → null.
     */
    fun wifiQuality(rssi: Int): String? = when {
        rssi <= -127 || rssi >= 0 -> null
        rssi >= -60 -> "good"
        rssi >= -70 -> "fair"
        else -> "weak"
    }

    /** TelephonyManager.NETWORK_TYPE_* → génération ; IWLAN (appels par Wi-Fi) et inconnu → null. */
    fun mobileGen(type: Int): String? = when (type) {
        1, 2, 4, 7, 11, 16 -> "2G"                       // GPRS, EDGE, CDMA, 1xRTT, IDEN, GSM
        3, 5, 6, 8, 9, 10, 12, 14, 15, 17 -> "3G"        // UMTS, EVDO, HSxPA, EHRPD, HSPAP, TD-SCDMA
        13, 19 -> "4G"                                   // LTE, LTE_CA
        20 -> "5G"                                       // NR
        else -> null
    }

    /** SignalStrength.getLevel : 0 à 4. */
    fun signalBars(level: Int): Int? = level.takeIf { it in 0..4 }

    /** AudioManager.RINGER_MODE_* : 0 silencieux, 1 vibreur, 2 sonnerie. */
    fun ringerMode(mode: Int): String? = when (mode) {
        0 -> "silent"
        1 -> "vibrate"
        2 -> "normal"
        else -> null
    }

    /** Nom de l'opérateur : caractères de contrôle retirés, espaces réduits, 40 au plus ; vide → null. */
    fun carrier(name: String?): String? = name
        ?.filter { !it.isISOControl() }
        ?.replace(Regex("\\s+"), " ")
        ?.trim()
        ?.take(40)
        ?.takeIf { it.isNotEmpty() }

    /** Version (app, Android) : 40 caractères au plus ; vide → null. */
    fun version(v: String?): String? = v?.filter { !it.isISOControl() }?.trim()?.take(40)?.takeIf { it.isNotEmpty() }

    /** Stockage : libre ≤ total, total > 0 ; sinon les deux inconnus. */
    fun storage(free: Long, total: Long): Pair<Long?, Long?> =
        if (total <= 0 || total > STORAGE_MAX || free < 0 || free > total) null to null else free to total

    /** Champs détaillés ajoutés au corps de POST /api/device/heartbeat (null explicite = inconnu). */
    fun putInto(o: JSONObject, d: PhoneDetails): JSONObject = o
        .put("chargingSource", d.chargingSource ?: JSONObject.NULL)
        .put("batteryFull", d.batteryFull ?: JSONObject.NULL)
        .put("wifiQuality", d.wifiQuality ?: JSONObject.NULL)
        .put("carrier", d.carrier ?: JSONObject.NULL)
        .put("mobileGen", d.mobileGen ?: JSONObject.NULL)
        .put("signalBars", d.signalBars ?: JSONObject.NULL)
        .put("ringerMode", d.ringerMode ?: JSONObject.NULL)
        .put("airplaneMode", d.airplaneMode ?: JSONObject.NULL)
        .put("storageFreeBytes", d.storageFreeBytes ?: JSONObject.NULL)
        .put("storageTotalBytes", d.storageTotalBytes ?: JSONObject.NULL)
        .put("powerSaver", d.powerSaver ?: JSONObject.NULL)
        .put("locationEnabled", d.locationEnabled ?: JSONObject.NULL)
        .put("appVersion", d.appVersion ?: JSONObject.NULL)
        .put("osVersion", d.osVersion ?: JSONObject.NULL)

    /** Relu depuis la forme de putInto (préférences de la file d'envoi) ; tout champ illisible → null. */
    fun read(o: JSONObject?): PhoneDetails {
        if (o == null) return PhoneDetails()
        fun str(k: String) = if (o.has(k) && !o.isNull(k)) o.optString(k).takeIf { it.isNotEmpty() } else null
        fun bool(k: String) = if (o.has(k) && !o.isNull(k)) (o.opt(k) as? Boolean) else null
        fun long(k: String) = if (o.has(k) && !o.isNull(k)) (o.opt(k) as? Number)?.toLong() else null
        return PhoneDetails(
            chargingSource = str("chargingSource"), batteryFull = bool("batteryFull"), wifiQuality = str("wifiQuality"),
            carrier = str("carrier"), mobileGen = str("mobileGen"), signalBars = long("signalBars")?.toInt(),
            ringerMode = str("ringerMode"), airplaneMode = bool("airplaneMode"),
            storageFreeBytes = long("storageFreeBytes"), storageTotalBytes = long("storageTotalBytes"),
            powerSaver = bool("powerSaver"), locationEnabled = bool("locationEnabled"),
            appVersion = str("appVersion"), osVersion = str("osVersion")
        )
    }
}
