package mg.nosytech.akaiky

import com.google.firebase.messaging.RemoteMessage
import io.capawesome.capacitorjs.plugins.firebase.messaging.MessagingService

/**
 * Réception FCM de l'app enfant (NAR-257) : remplace le service du greffon dans la variante
 * `enfant` (manifeste), le prolonge sans rien lui retirer (jeton, messages transmis à l'écran
 * comme avant), et traite en plus les réveils `config` (NAR-257), `locate` (NAR-258) et
 * `status` (état demandé par un parent, 02/12/2026) en natif, WebView endormie comprise.
 * onMessageReceived tourne sur un fil de travail de Firebase : le réveil y est fait d'une traite.
 */
class EnfantMessagingService : MessagingService() {
    override fun onMessageReceived(remoteMessage: RemoteMessage) {
        super.onMessageReceived(remoteMessage)
        when (remoteMessage.data["type"]) {
            "config" -> try { ConfigWake.run(applicationContext) } catch (e: Exception) { android.util.Log.w("AkaikyConfigWake", "Réveil config en échec", e) }
            // Position demandée par un parent (NAR-258) : relevé fait par un service court.
            "locate" -> try { LocateService.start(applicationContext) } catch (e: Exception) { android.util.Log.w("AkaikyLocate", "Réveil locate en échec", e) }
            // État demandé par un parent : signal envoyé tout de suite (batterie, réseau, carte SIM).
            "status" -> try { BackgroundStatus.requestNow(applicationContext) } catch (e: Exception) { android.util.Log.w("AkaikyStatus", "Réveil status en échec", e) }
        }
    }
}
