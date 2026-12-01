package mg.nosytech.akaiky

import android.Manifest
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log

/**
 * Un relevé de position unique (NAR-204), partagé par l'écran (LocationPlugin) et le réveil natif
 * `locate` (NAR-258, LocateService) : GPS, réseau et fused, premier relevé à 25 m ou moins sinon
 * le plus précis à l'échéance, jamais la dernière position connue (règles : LocationFix). Sur le
 * fil principal. Aucune position écrite dans les journaux.
 */
class OneFix(private val context: Context, private val handler: Handler = Handler(Looper.getMainLooper())) {
    private var stopCurrent: (() -> Unit)? = null

    val running: Boolean get() = stopCurrent != null

    /** Relevé en cours abandonné : GPS rendu, `done(null, "cancelled")`. */
    fun cancel() { stopCurrent?.invoke() }

    private fun granted(p: String) = context.checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED

    /** Permissions de position accordées d'office en Device Owner (comme le SOS). */
    fun grant(background: Boolean = false) {
        val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager ?: return
        if (!dpm.isDeviceOwnerApp(context.packageName)) return
        val admin = ComponentName(context.packageName, "mg.nosytech.akaiky.AkaikyDeviceAdminReceiver")
        val perms = buildList {
            add(Manifest.permission.ACCESS_FINE_LOCATION); add(Manifest.permission.ACCESS_COARSE_LOCATION)
            if (background && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) add(Manifest.permission.ACCESS_BACKGROUND_LOCATION)
        }
        for (p in perms) {
            try {
                dpm.setPermissionGrantState(admin, context.packageName, p, DevicePolicyManager.PERMISSION_GRANT_STATE_GRANTED)
            } catch (e: Exception) {
                Log.w(TAG, "Permission non accordée : $p", e)
            }
        }
    }

    private fun sample(l: Location) = LocationFix.Sample(l.elapsedRealtimeNanos, l.latitude, l.longitude, if (l.hasAccuracy()) l.accuracy else null)

    /**
     * Lance le relevé ; `done(résultat, null)` ou `done(null, code)` une seule fois, sur le fil
     * principal. Codes : `busy`, `denied`, `unavailable`, `timeout`, `cancelled`.
     */
    fun start(timeoutMs: Long, background: Boolean = false, done: (LocationFix.Result?, String?) -> Unit) {
        if (running) return done(null, "busy")
        if (!granted(Manifest.permission.ACCESS_FINE_LOCATION) || !granted(Manifest.permission.ACCESS_COARSE_LOCATION)) grant(background)
        else if (background) grant(true)
        if (!granted(Manifest.permission.ACCESS_FINE_LOCATION)) Log.w(TAG, "Position précise non accordée : réseau seulement")
        if (!granted(Manifest.permission.ACCESS_FINE_LOCATION) && !granted(Manifest.permission.ACCESS_COARSE_LOCATION)) return done(null, "denied")
        val lm = context.getSystemService(LocationManager::class.java) ?: return done(null, "unavailable")
        val providers = buildList {
            add(LocationManager.GPS_PROVIDER); add(LocationManager.NETWORK_PROVIDER)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) add(LocationManager.FUSED_PROVIDER)
        }.filter { try { lm.isProviderEnabled(it) } catch (e: Exception) { false } }
        if (providers.isEmpty()) return done(null, "unavailable")

        val startedNs = SystemClock.elapsedRealtimeNanos()
        var best: LocationFix.Sample? = null
        var over = false
        lateinit var listener: LocationListener
        lateinit var timeout: Runnable
        val stop = { cancelled: Boolean ->
            if (!over) {
                over = true
                stopCurrent = null
                handler.removeCallbacks(timeout)
                try { lm.removeUpdates(listener) } catch (e: Exception) { }
                val r = if (cancelled) null else best?.let { LocationFix.result(it, SystemClock.elapsedRealtimeNanos()) }
                when {
                    cancelled -> done(null, "cancelled")
                    r == null -> done(null, "timeout")
                    else -> done(r, null)
                }
            }
        }
        timeout = Runnable { stop(false) }
        // Toutes les méthodes écrites : abstraites jusqu'à Android 10 (AbstractMethodError sinon).
        listener = object : LocationListener {
            override fun onLocationChanged(location: Location) {
                val s = sample(location)
                if (!LocationFix.valid(s) || !LocationFix.fresh(s, startedNs)) return
                best = LocationFix.better(best, s)
                if (LocationFix.good(s)) stop(false)
            }
            @Deprecated("API 29") override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}
            override fun onProviderEnabled(provider: String) {}
            override fun onProviderDisabled(provider: String) {}
        }
        stopCurrent = { stop(true) }
        var requested = 0
        for (p in providers) {
            try { lm.requestLocationUpdates(p, 1000L, 0f, listener, Looper.getMainLooper()); requested++ } catch (e: Exception) { }
        }
        if (requested == 0) { over = true; stopCurrent = null; return done(null, "unavailable") }
        handler.postDelayed(timeout, timeoutMs.coerceIn(1_000L, LocationFix.TIMEOUT_MS))
    }

    companion object { private const val TAG = "AkaikyLocation" }
}
