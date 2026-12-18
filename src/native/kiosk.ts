import { registerPlugin, type PluginListenerHandle } from '@capacitor/core'

// Mode appareil dédié de l'app enfant (NAR-167), android/app/src/enfant/.../KioskPlugin.kt.
// Appelé uniquement sur le téléphone de l'enfant (appKind « enfant ») ; ailleurs, le
// composable useKiosk ne l'appelle pas.
// Sortie du verrou : 15 minutes au plus (CdC §5.3), comme le natif et le serveur.
export const UNLOCK_MINUTES = 15

export interface KioskStatus {
  deviceOwner: boolean
  // Armé : téléphone appairé, verrou voulu (restrictions et lanceur posés).
  armed: boolean
  // Écran fixé (lock task) en ce moment.
  locked: boolean
  // Fin de la sortie temporaire en cours (ms), absente si verrouillé.
  unlockedUntil?: number
  // Heure (ms) de la dernière fermeture d'une sortie (NAR-257 : refermée par le natif écran
  // éteint) ; coque antérieure : absente.
  closedAt?: number
  // Garde du verrou activée dans les réglages d'accessibilité (NAR-261) ; coque antérieure : absente.
  guardEnabled?: boolean
  // Mode simple (NAR-317) : `partial` sans Device Owner (épinglage, garde étendue) ; coque antérieure : absent (= full).
  mode?: 'full' | 'partial'
  // Réglage « Épinglage d'application » du téléphone ; absent si illisible.
  pinningEnabled?: boolean
}

// État réel des étapes de l'assistant « Protéger ce téléphone » (NAR-317), relu par le natif.
export interface ProtectionState extends KioskStatus {
  sdk: number
  // Akaiky est l'écran d'accueil par défaut.
  home: boolean
  // Garde (service d'accessibilité) en marche.
  guard: boolean
  // Administrateur d'appareil actif (désinstallation directe refusée).
  admin: boolean
  // Permissions d'exécution (appels, SMS, position « toujours », notifications).
  permissions: boolean
  // « Paramètres restreints » levés (Android 13+) ; absent si sans objet ou illisible.
  restricted?: boolean
  // « Débloquer Android » (NAR-344, Android 13+). L'app ne peut pas lire l'opération d'Android : l'état vient
  // de ce qu'elle a ouvert depuis son installation. `blocked` boîte « Paramètre restreint » jamais montrée,
  // `seen` boîte montrée, `visited` Infos de l'appli ouverte ensuite (le menu « Autoriser les paramètres
  // restreints » a pu être touché : la garde le confirmera), `allowed` levés pour sûr (garde active).
  // Absent avant Android 13 ou d'une coque antérieure (ancien parcours en 3 temps).
  restrictedState?: RestrictedState
  // La protection des réglages est un réglage de « Tout configurer » (NAR-344) ; coque antérieure : absent.
  queueGuard?: boolean
  // Permissions par groupe (NAR-330 : notifications sur 13+ seulement) ; coque antérieure : absent.
  perms?: Partial<Record<PermGroup, boolean>>
  // Batterie sans restriction.
  battery: boolean
  // « Tout configurer » présent dans cette coque (NAR-335) ; antérieure : absent, bouton masqué.
  configureAll?: boolean
  // Retrait de la protection (NAR-347) présent dans cette coque ; antérieure : absent, aucun bouton.
  removable?: boolean
  // Passage interrompu par le relancement de l'app (écran d'accueil accordé : Android en lance une
  // nouvelle instance) : à reprendre par `configureAll({ resume: true })`. Heure de départ (ms), touchers.
  configureRun?: { startedAt: number, touches: number }
  // Rôles d'appel qu'Android peut accorder (`RoleManager.isRoleAvailable`), même test que la file de
  // « Tout configurer » (revue du 17/12/2026) ; coque antérieure : absent.
  filterRoles?: { screening: boolean, redirection: boolean }
}

// « Tout configurer » (NAR-335) : réglages enchaînés par le natif, dans cet ordre. `filter` seulement
// si un rôle d'appel peut être demandé (Android 10+).
// `guard` : protection des réglages, en tête de file d'une coque NAR-344 (`queueGuard`).
export type ConfigItemId = 'guard' | 'home' | 'admin' | 'perms' | 'location' | 'filter' | 'battery'
// Fenêtre ouverte : `location` la boîte de la position, `background` « toujours », `screening` et
// `redirection` les deux rôles d'appel.
export type ConfigAction = 'guard' | 'home' | 'admin' | 'perms' | 'location' | 'background' | 'screening' | 'redirection' | 'battery'
// Forme de la fenêtre ouverte quand elle diffère de la boîte habituelle : `list`, page de liste (lanceurs
// avant Android 10, batterie quand la boîte n'existe pas). Coque antérieure : absent.
export type ConfigVariant = 'list'
export interface ConfigProgress { item: ConfigItemId, action: ConfigAction, index: number, total: number, variant?: ConfigVariant }
// Bilan relu à la fin : chaque réglage de ce téléphone, fait ou non ; touchers demandés par les fenêtres
// d'Android (estimation du natif : deux par rôle, une boîte par groupe de permissions…).
export interface ConfigResult extends ProtectionState { items: { id: ConfigItemId, done: boolean }[], touches: number, startedAt: number }

// `unlock` (NAR-344) : boîte « Paramètre restreint », puis Infos de l'appli ouverte d'elle-même.
export type ProtectionStepId = 'home' | 'guard' | 'admin' | 'permissions' | 'restricted' | 'unlock' | 'battery'
export type RestrictedState = 'blocked' | 'seen' | 'visited' | 'allowed'
// Retrait (NAR-347) : `all` épinglage, administrateur et garde d'un coup ; `pin`, `admin`, `guard` sans geste ;
// `home`, `permissions`, `battery` ouvrent le réglage d'Android.
export type RemovableId = 'all' | 'pin' | 'admin' | 'guard' | 'home' | 'permissions' | 'battery'
export type PermGroup = 'calls' | 'sms' | 'location' | 'notifications'


// Application lançable du téléphone (NAR-143) : icône PNG 48 px en base64, absente si trop lourde.
// Ni l'app elle-même ni une application jamais cachée (appels, SMS, système…). Navigateur
// (vu un jour ici, ou de la liste fixe) : envoyé marqué `browser`, jamais autorisable.
export interface LaunchableApp { package: string, label: string, icon: string | null, browser?: boolean }
export interface AppliedApps { deviceOwner: boolean, armed: boolean, allowed: string[], hidden: number }

export interface AkaikyKioskPlugin {
  status(): Promise<KioskStatus>
  arm(): Promise<KioskStatus>
  disarm(): Promise<KioskStatus>
  // Code parent déjà vérifié par l'écran ; 15 minutes au plus (borné par le natif).
  unlockFor(options: { minutes: number }): Promise<KioskStatus>
  lockNow(): Promise<KioskStatus>
  openSettings(): Promise<void>
  // Réglages d'accessibilité, pour activer la garde du verrou (NAR-261) ; refusé verrou posé.
  openGuardSettings(): Promise<void>
  // Applications autorisées (NAR-143) : liste pour le parent, application de la liste reçue
  // (les autres sont cachées si le téléphone est armé), ouverture d'une application autorisée.
  listLaunchableApps(): Promise<{ apps: LaunchableApp[] }>
  applyAllowedApps(options: { packages: string[] }): Promise<AppliedApps>
  launchApp(options: { package: string }): Promise<void>
  // Plage « école » active, app derrière : liste du lock task relue (applications autorisées
  // retirées), puis l'app revient devant (le natif vérifie armé, verrouillé, plage active, pas
  // d'appel en cours) ; `brought` faux si elle n'a pas été ramenée.
  bringToFront(): Promise<{ brought: boolean }>
  // Début ou fin de plage : état du verrou réappliqué (liste du lock task), sortie intacte.
  refresh(): Promise<KioskStatus>
  // Mode simple (NAR-317) : verrou actif (voulu et épinglé), relu au démarrage.
  isActive(): Promise<KioskStatus & { active: boolean }>
  // Épinglage en un appui : `pinned` vrai si épinglée dans les 10 s (le verrou devient voulu).
  pin(): Promise<KioskStatus & { pinned: boolean }>
  // Réglage « Épinglage d'application » ; refusé verrou posé.
  openPinningSettings(): Promise<void>
  protection(): Promise<ProtectionState>
  // Ouvre le réglage d'une étape (refusé verrou posé) ; rend l'état relu au retour.
  // `group` (permissions seulement, NAR-330) : ce groupe seul ; ignoré par une coque antérieure (tout est demandé).
  openProtectionStep(options: { step: ProtectionStepId, group?: PermGroup }): Promise<ProtectionState>
  // « Tout configurer » (NAR-335) : ouvre les fenêtres d'Android l'une après l'autre, réglages faits
  // sautés, un refus passe au suivant ; `items` : ces réglages seulement (« Refaire »). Refusé verrou posé.
  // `startedAt`/`touches` (« Refaire ») : heure de départ et touchers du passage d'origine, gardés.
  // `guard` (coque `queueGuard`) : la protection des réglages en tête de file ; refusé (`restricted`) tant
  // qu'Android n'est pas débloqué (13+). Sans lui : refusé (`guard`) tant que la garde n'est pas active.
  configureAll(options?: { items?: ConfigItemId[], resume?: boolean, startedAt?: number, touches?: number, guard?: boolean }): Promise<ConfigResult>
  cancelConfigureAll(): Promise<void>
  // Retrait de la protection (NAR-347), mode simple, téléphone ouvert ; rend l'état relu. Refusé verrou posé.
  removeProtection(options: { item: RemovableId }): Promise<ProtectionState>
  // Boîte « Désinstaller » d'Android ; refusée verrou posé ou administrateur encore actif (`admin`).
  uninstallSelf(): Promise<void>
  addListener(event: 'protectionProgress', listener: (p: ConfigProgress) => void): Promise<PluginListenerHandle>
}

export const AkaikyKiosk = registerPlugin<AkaikyKioskPlugin>('AkaikyKiosk')
