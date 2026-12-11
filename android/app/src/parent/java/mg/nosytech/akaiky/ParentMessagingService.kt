package mg.nosytech.akaiky

import android.Manifest
import android.app.ActivityManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.google.firebase.messaging.RemoteMessage
import io.capawesome.capacitorjs.plugins.firebase.messaging.MessagingService

/**
 * Réception FCM de l'app parent (NAR-311) : remplace le service du greffon dans la variante
 * `parent` (manifeste), le prolonge sans rien lui retirer (jeton, messages transmis à l'écran),
 * et construit lui-même les notifications « data » que le serveur envoie aux coques qui l'ont
 * déclaré (`nativeDisplay`). Android affiche seul une notification FCM ordinaire, sans boutons
 * ni version publique ; ici :
 * - écran verrouillé : notification privée, version publique « Alerte importante / Déverrouillez
 *   pour voir » (ni prénom ni position) ;
 * - boutons « Appeler … » et « J'arrive » (SOS), « Marquer comme vu » et « Appeler » (message) :
 *   ils ouvrent l'app (MainActivity) avec `action` ; l'écran fait l'appel ou l'écriture avec sa
 *   session (jamais en arrière-plan : le jeton d'accès ne vit que dans l'app, et un
 *   renouvellement natif croisé avec celui de l'écran ferait voir un rejeu au serveur) ;
 * - app au premier plan : rien d'affiché ici, l'écran montre sa bannière (comme avant).
 * Une notification ordinaire (partie `notification`) reste affichée par Android.
 */
class ParentMessagingService : MessagingService() {
    override fun onMessageReceived(remoteMessage: RemoteMessage) {
        super.onMessageReceived(remoteMessage)
        if (remoteMessage.notification != null) return
        val spec = ParentNotification.from(remoteMessage.data, remoteMessage.messageId) ?: return
        if (inForeground()) return
        try { show(applicationContext, spec) } catch (e: Exception) { Log.w(TAG, "Notification non affichée", e) }
    }

    private fun inForeground(): Boolean {
        val state = ActivityManager.RunningAppProcessInfo()
        ActivityManager.getMyMemoryState(state)
        return state.importance <= ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND
    }

    companion object {
        private const val TAG = "AkaikyNotify"

        fun show(context: Context, spec: ParentNotificationSpec) {
            if (Build.VERSION.SDK_INT >= 33 &&
                ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
            val channel = channelFor(context, spec.channel)
            val public = NotificationCompat.Builder(context, channel)
                .setSmallIcon(R.drawable.ic_stat_notification)
                .setContentTitle(spec.lockTitle)
                .setContentText(spec.lockBody)
                .build()
            val builder = NotificationCompat.Builder(context, channel)
                .setSmallIcon(R.drawable.ic_stat_notification)
                .setContentTitle(spec.title)
                .setContentText(spec.body)
                .setPriority(if (spec.urgent) NotificationCompat.PRIORITY_MAX else NotificationCompat.PRIORITY_HIGH)
                .setCategory(when (spec.type) {
                    "sos" -> NotificationCompat.CATEGORY_ALARM
                    "message" -> NotificationCompat.CATEGORY_MESSAGE
                    else -> NotificationCompat.CATEGORY_STATUS
                })
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .setPublicVersion(public)
                .setAutoCancel(true)
                .setContentIntent(open(context, spec, null))
            for ((action, label) in spec.actions) builder.addAction(0, label, open(context, spec, action))
            NotificationManagerCompat.from(context).notify(spec.tag, 0, builder.build())
        }

        /** Ouvre l'app ; le greffon Firebase transmet les extras à l'écran (notificationActionPerformed). */
        private fun open(context: Context, spec: ParentNotificationSpec, action: String?): PendingIntent {
            val intent = Intent(context, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            for ((k, v) in spec.extrasFor(action)) intent.putExtra(k, v)
            return PendingIntent.getActivity(context, "${spec.tag}|${action ?: "tap"}".hashCode(), intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        }

        /**
         * Canal demandé s'il existe (créé par l'app : `sos` par AlertsPlugin, `alertes` par l'écran) ;
         * sinon `alertes`, créé ici au besoin (notification reçue avant le premier lancement).
         */
        private fun channelFor(context: Context, wanted: String): String {
            val manager = context.getSystemService(NotificationManager::class.java)
            if (manager.getNotificationChannel(wanted) != null) return wanted
            if (manager.getNotificationChannel(ParentNotification.DEFAULT_CHANNEL) == null) {
                manager.createNotificationChannel(NotificationChannel(ParentNotification.DEFAULT_CHANNEL,
                    context.getString(R.string.app_name), NotificationManager.IMPORTANCE_HIGH))
            }
            return ParentNotification.DEFAULT_CHANNEL
        }
    }
}
