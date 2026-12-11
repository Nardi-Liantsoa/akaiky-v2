import UIKit
import Capacitor

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
        window?.rootViewController = AppViewController()
        window?.makeKeyAndVisible()

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}

/// Pont de l'app : enregistre les greffons locaux (pas des paquets npm), comme MainActivity sur Android.
class AppViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(AlertsPlugin())
    }
}

/// Greffon `AkaikyAlerts` côté iOS (NAR-311) : textes des catégories de notification (boutons,
/// écran verrouillé) dans la langue de l'app. Les méthodes Android du même greffon (canal SOS,
/// `nativeDisplay`) n'existent pas ici : l'écran les appelle sur Android seulement.
@objc(AlertsPlugin)
public class AlertsPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "AlertsPlugin"
    public let jsName = "AkaikyAlerts"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "setNotificationTexts", returnType: CAPPluginReturnPromise)
    ]

    @objc func setNotificationTexts(_ call: CAPPluginCall) {
        var texts: [String: String] = [:]
        for key in NotificationCategories.keys {
            if let value = call.getString(key), !value.isEmpty { texts[key] = String(value.prefix(40)) }
        }
        NotificationCategories.register(texts)
        call.resolve()
    }
}
