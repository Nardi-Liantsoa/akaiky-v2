package mg.nosytech.akaiky

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Intent
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.provider.Settings
import androidx.core.app.NotificationManagerCompat
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * Canal Android de l'alerte SOS (NAR-250), app parent seulement. Le serveur envoie la
 * notification `sos` sur ce canal (`SOS_CHANNEL` de server/src/push-texts.js).
 *
 * - Importance haute, sonnerie d'alarme réglée du téléphone (sinon celle des notifications),
 *   jouée sur le flux alarme, vibration longue. Contenu masqué sur l'écran verrouillé : par la
 *   notification (`visibility: PRIVATE` du serveur), Android ignorant la visibilité d'un canal
 *   créé par l'app.
 * - « Ne pas déranger » : une app ne peut pas s'accorder le contournement ; demandé à la
 *   création (`setBypassDnd`, retenu seulement si le système le permet), sinon la personne
 *   l'active dans le réglage du canal, ouvert par `openSosSettings`.
 * - Son et vibration figés à la création (règle d'Android) ; seuls le nom et la description
 *   suivent la langue de l'app.
 */
@CapacitorPlugin(name = "AkaikyAlerts")
class AlertsPlugin : Plugin() {

    private val manager get() = context.getSystemService(NotificationManager::class.java)

    @PluginMethod
    fun ensureSosChannel(call: PluginCall) {
        val name = call.getString("name")?.take(40)
        if (name.isNullOrBlank()) { call.reject("name"); return }
        val existing = manager.getNotificationChannel(SOS_CHANNEL)
        if (existing != null) {
            // Recréer avec le même identifiant ne change que le nom et la description.
            existing.name = name
            existing.description = call.getString("description")?.take(200)
            manager.createNotificationChannel(existing)
        } else {
            val channel = NotificationChannel(SOS_CHANNEL, name, NotificationManager.IMPORTANCE_HIGH).apply {
                description = call.getString("description")?.take(200)
                // Son figé à la création : jamais une sonnerie vide (aucune alarme réglée → muet).
                setSound(
                    RingtoneManager.getActualDefaultRingtoneUri(context, RingtoneManager.TYPE_ALARM)
                        ?: RingtoneManager.getActualDefaultRingtoneUri(context, RingtoneManager.TYPE_NOTIFICATION)
                        ?: Settings.System.DEFAULT_NOTIFICATION_URI,
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_ALARM)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build()
                )
                enableVibration(true)
                vibrationPattern = VIBRATION
                enableLights(true)
                setBypassDnd(true)
            }
            manager.createNotificationChannel(channel)
        }
        call.resolve(state())
    }

    @PluginMethod
    fun sosChannelState(call: PluginCall) {
        call.resolve(state())
    }

    /** Réglage du canal SOS (on y autorise « Ne pas déranger ») ; à défaut, ceux de l'app. */
    @PluginMethod
    fun openSosSettings(call: PluginCall) {
        val channel = manager.getNotificationChannel(SOS_CHANNEL)
        val intent = if (channel != null) {
            Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_CHANNEL_ID, SOS_CHANNEL)
        } else {
            Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
        }.putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        try {
            context.startActivity(intent)
            call.resolve()
        } catch (e: Exception) {
            call.reject("settings")
        }
    }

    /** NAR-311 : cette coque construit elle-même les notifications (ParentMessagingService). */
    @PluginMethod
    fun nativeDisplay(call: PluginCall) {
        call.resolve(JSObject().put("nativeDisplay", true))
    }

    /**
     * Bouton d'une notification construite par la coque (NAR-311) : l'app s'ouvre, la notification
     * est retirée du volet (un bouton ne le fait pas seul). Lancement à froid compris : le pont
     * passe l'intent de démarrage à chaque greffon.
     */
    override fun handleOnNewIntent(intent: Intent) {
        super.handleOnNewIntent(intent)
        val tag = intent.getStringExtra(ParentNotification.EXTRA_CANCEL_TAG) ?: return
        NotificationManagerCompat.from(context).cancel(tag, 0)
    }

    private fun state(): JSObject {
        val channel = manager.getNotificationChannel(SOS_CHANNEL)
        val result = JSObject()
        result.put("exists", channel != null)
        result.put("enabled", channel != null && channel.importance != NotificationManager.IMPORTANCE_NONE &&
            NotificationManagerCompat.from(context).areNotificationsEnabled())
        result.put("bypassDnd", channel?.canBypassDnd() == true)
        result.put("dndOn", manager.currentInterruptionFilter > NotificationManager.INTERRUPTION_FILTER_ALL)
        return result
    }

    companion object {
        const val SOS_CHANNEL = "sos"
        private val VIBRATION = longArrayOf(0, 800, 400, 800, 400, 800, 400, 800)
    }
}
