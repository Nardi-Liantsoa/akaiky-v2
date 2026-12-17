import { registerPlugin } from '@capacitor/core'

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
  // Permissions par groupe (NAR-330 : notifications sur 13+ seulement) ; coque antérieure : absent.
  perms?: Partial<Record<PermGroup, boolean>>
  // Batterie sans restriction.
  battery: boolean
}

export type ProtectionStepId = 'home' | 'guard' | 'admin' | 'permissions' | 'restricted' | 'battery'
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
}

export const AkaikyKiosk = registerPlugin<AkaikyKioskPlugin>('AkaikyKiosk')
