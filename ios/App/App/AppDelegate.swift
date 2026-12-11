import UIKit
import Capacitor
import UserNotifications

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        // Catégories des notifications (NAR-311) : boutons et texte de l'écran verrouillé, posés
        // avant toute notification (textes de la dernière langue de l'app, sinon le malgache).
        NotificationCategories.register()
        return true
    }

    func applicationWillResignActive(_ application: UIApplication) {
        // Sent when the application is about to move from active to inactive state. This can occur for certain types of temporary interruptions (such as an incoming phone call or SMS message) or when the user quits the application and it begins the transition to the background state.
        // Use this method to pause ongoing tasks, disable timers, and invalidate graphics rendering callbacks. Games should use this method to pause the game.
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
        // Use this method to release shared resources, save user data, invalidate timers, and store enough application state information to restore your application to its current state in case it is terminated later.
        // If your application supports background execution, this method is called instead of applicationWillTerminate: when the user quits.
    }

    func applicationWillEnterForeground(_ application: UIApplication) {
        // Called as part of the transition from the background to the active state; here you can undo many of the changes made on entering the background.
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        // Restart any tasks that were paused (or not yet started) while the application was inactive. If the application was previously in the background, optionally refresh the user interface.
    }

    func applicationWillTerminate(_ application: UIApplication) {
        // Called when the application is about to terminate. Save data if appropriate. See also applicationDidEnterBackground:.
    }

    // Notifications push (NAR-179) : jeton APNs transmis au greffon Firebase Messaging, qui
    // le donne à Firebase pour obtenir le jeton FCM. Reste dans l'AppDelegate avec les scènes.
    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        NotificationCenter.default.post(name: .capacitorDidRegisterForRemoteNotifications, object: deviceToken)
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        NotificationCenter.default.post(name: .capacitorDidFailToRegisterForRemoteNotifications, object: error)
    }

    func application(_ application: UIApplication,
                     configurationForConnecting connectingSceneSession: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let config = UISceneConfiguration(name: "Default Configuration",
                                          sessionRole: connectingSceneSession.role)
        config.delegateClass = SceneDelegate.self
        return config
    }
}

/// Catégories des notifications de l'app parent (NAR-311), nommées par le serveur
/// (`aps.category`, server/src/push-texts.js) :
/// - `AKAIKY_SOS` : boutons « Appeler » et « J'arrive » ;
/// - `AKAIKY_MESSAGE` : « Marquer comme vu » et « Appeler » ;
/// - `AKAIKY_ALERT` : le reste, sans bouton.
/// Toutes : « Alerte importante » à la place du contenu quand les aperçus sont masqués (écran
/// verrouillé, réglage par défaut d'iOS), titre compris (ni prénom ni position).
/// Les boutons ouvrent l'app (`.foreground`) : l'écran fait l'appel ou l'écriture avec sa session ;
/// le greffon Firebase transmet `actionId` (notificationActionPerformed). Aucun numéro dans la
/// notification. Textes dans la langue de l'app, donnés par l'écran (AkaikyAlerts), gardés pour
/// le lancement suivant ; libellés fixes par catégorie (iOS ne permet pas « Appeler Rasoa »).
enum NotificationCategories {
    static let sos = "AKAIKY_SOS"
    static let message = "AKAIKY_MESSAGE"
    static let alert = "AKAIKY_ALERT"
    static let keys = ["lock", "call", "coming", "read"]
    private static let storeKey = "akaiky.notificationTexts"
    // Malgache, langue par défaut de l'app (src/i18n/messages.ts, push).
    private static let defaults = ["lock": "Fampandrenesana manan-danja", "call": "Antsoy", "coming": "Ho avy aho", "read": "Mariho fa hita"]

    static func register(_ texts: [String: String]? = nil) {
        if let texts = texts { UserDefaults.standard.set(texts, forKey: storeKey) }
        let stored = UserDefaults.standard.dictionary(forKey: storeKey) as? [String: String] ?? [:]
        func text(_ key: String) -> String {
            let value = stored[key]?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            return value.isEmpty ? defaults[key] ?? "" : String(value.prefix(40))
        }
        let call = UNNotificationAction(identifier: "call", title: text("call"), options: [.foreground])
        let coming = UNNotificationAction(identifier: "coming", title: text("coming"), options: [.foreground])
        let read = UNNotificationAction(identifier: "read", title: text("read"), options: [.foreground])
        let lock = text("lock")
        UNUserNotificationCenter.current().setNotificationCategories([
            UNNotificationCategory(identifier: sos, actions: [call, coming], intentIdentifiers: [], hiddenPreviewsBodyPlaceholder: lock, options: []),
            UNNotificationCategory(identifier: message, actions: [read, call], intentIdentifiers: [], hiddenPreviewsBodyPlaceholder: lock, options: []),
            UNNotificationCategory(identifier: alert, actions: [], intentIdentifiers: [], hiddenPreviewsBodyPlaceholder: lock, options: [])
        ])
    }
}
