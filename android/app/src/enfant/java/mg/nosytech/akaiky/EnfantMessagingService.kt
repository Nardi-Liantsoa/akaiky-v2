package mg.nosytech.akaiky

import com.google.firebase.messaging.RemoteMessage
import io.capawesome.capacitorjs.plugins.firebase.messaging.MessagingService

/**
 * Réception FCM de l'app enfant (NAR-257) : remplace le service du greffon dans la variante
 * `enfant` (manifeste), le prolonge sans rien lui retirer (jeton, messages transmis à l'écran
 * comme avant), et traite en plus le réveil `config` en natif, WebView endormie comprise.
 * onMessageReceived tourne sur un fil de travail de Firebase : le réveil y est fait d'une traite.
 */
class EnfantMessagingService : MessagingService() {
    override fun onMessageReceived(remoteMessage: RemoteMessage) {
        super.onMessageReceived(remoteMessage)
        if (remoteMessage.data["type"] == "config") {
            try { ConfigWake.run(applicationContext) } catch (e: Exception) { android.util.Log.w("AkaikyConfigWake", "Réveil config en échec", e) }
        }
    }
}
