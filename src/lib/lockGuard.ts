import type { ScreeningState } from '../native/akaikyCall'
import type { ConfigAction, ConfigItemId, ConfigVariant, KioskStatus, PermGroup, ProtectionState, ProtectionStepId, RemovableId } from '../native/kiosk'
import { incomingFilterOff, outgoingFilterOff } from './callScreening'

// Garde du verrou (NAR-261) : service d'accessibilité de l'app enfant qui referme, pendant le
// verrou, les réglages d'appel ouverts depuis le composeur (transfert d'appel, numéros bloqués).
// Le Device Owner ne peut pas l'activer : le parent le fait une fois dans les réglages du téléphone.

/** Garde inactive sur un téléphone appairé en Device Owner. Coque antérieure (champ absent) : rien à dire. */
export function guardOff(status: KioskStatus | null | undefined, paired: boolean): boolean {
  return paired && !!status?.deviceOwner && status.guardEnabled === false
}

/** Activation proposée seulement quand les réglages peuvent s'ouvrir : avant l'armement ou pendant la sortie. */
export function canAskGuard(off: boolean, armed: boolean, unlocked: boolean): boolean {
  return off && (!armed || unlocked)
}

// Mode simple (NAR-317) : téléphone sans Device Owner, épinglé par l'app. L'assistant « Protéger ce
// téléphone » liste les réglages à faire, chacun coché d'après l'état réel relu sur le téléphone.

/** Sans Device Owner (coque antérieure : champ absent, jamais le mode simple). */
export function isPartial(status: KioskStatus | null | undefined): boolean {
  return status?.mode === 'partial'
}

/** Assistant proposé : mode simple, appairé, téléphone ouvert (pas encore protégé, ou sortie du parent). */
export function showProtect(status: KioskStatus | null | undefined, paired: boolean): boolean {
  return paired && isPartial(status) && (!status?.armed || status.unlockedUntil !== undefined)
}

/** Badge « Protection partielle » près du cadenas : mode simple, verrou posé. */
export function partialBadge(status: KioskStatus | null | undefined): boolean {
  return isPartial(status) && !!status?.armed && status.unlockedUntil === undefined
}

// Assistant « Protéger ce téléphone » (NAR-330, maquette du 17/12/2026). Étapes dans l'ordre de l'écran :
// accueil, protection des réglages, paramètres restreints (Android 13+ seulement), administrateur,
// permissions (rôles d'appel compris), épinglage, batterie. Android 12 et avant : 6 étapes ; 13+ : 7.
export type StepId = Exclude<ProtectionStepId, 'restricted'> | 'restricted' | 'pin'

export interface Step {
  id: StepId
  done: boolean
  // Numéro affiché (1 à N), dans l'ordre de la liste.
  n: number
}

/** Android 13+ : accessibilité bloquée pour une app installée hors Play Store tant que les « paramètres restreints » ne sont pas autorisés. */
export const restrictedSdk = (sdk: number | undefined) => (sdk ?? 0) >= 33

/** Filtre des appels (rôles sur 10+, récepteur et permission sur 8–9) réellement actif ; illisible : non. */
export function callFilterOn(s: ScreeningState | null | undefined): boolean {
  return !!s && !incomingFilterOff(s) && !outgoingFilterOff(s)
}

/** Rôles d'appel demandables par une confirmation système (Android 10+) : ligne « Filtrage des appels ». */
export function hasCallRoles(s: ScreeningState | null | undefined): boolean {
  return !!s?.available || !!s?.redirectionAvailable
}

export type PermRowId = PermGroup | 'filter'
export interface PermRow { id: PermRowId, done: boolean }

/**
 * Lignes de l'étape « Permissions » : un groupe par ligne (notifications sur 13+, selon le natif), puis
 * le filtrage des appels sur 10+. Coque antérieure (sans détail par groupe) : null, « Tout autoriser » seul.
 */
export function permRows(p: ProtectionState | null | undefined, s: ScreeningState | null | undefined): PermRow[] | null {
  if (!p?.perms) return null
  const order: PermGroup[] = ['calls', 'sms', 'location', 'notifications']
  const rows: PermRow[] = order.filter((g) => p.perms![g] !== undefined).map((g) => ({ id: g, done: !!p.perms![g] }))
  if (hasCallRoles(s)) rows.push({ id: 'filter', done: callFilterOn(s) })
  return rows
}

/**
 * « Débloquer Android » (NAR-344) : coque qui sait ouvrir la boîte « Paramètre restreint » puis Infos de
 * l'appli d'un seul geste, sur Android 13+. Sinon (coque antérieure) : l'ancien parcours en 3 temps.
 */
export function unlockFlow(p: ProtectionState | null | undefined): boolean {
  return restrictedSdk(p?.sdk) && p?.restrictedState !== undefined
}

/** Paramètres restreints levés pour sûr (13+ : garde active) ; toujours vrai avant Android 13. */
export function unlockedSure(p: ProtectionState | null | undefined): boolean {
  return !restrictedSdk(p?.sdk) || !!p?.guard || p?.restricted === true || p?.restrictedState === 'allowed'
}

/**
 * Android débloqué (13+), ou du moins page de l'app ouverte après la boîte (`visited` : le natif ne peut
 * pas lire l'opération ; la garde, premier réglage de la file, le confirme) ; toujours vrai avant 13.
 */
export function unlocked(p: ProtectionState | null | undefined): boolean {
  if (!restrictedSdk(p?.sdk) || p?.guard || p?.restricted === true) return true
  return p?.restrictedState === 'allowed' || p?.restrictedState === 'visited'
}

export function protectionSteps(p: ProtectionState | null | undefined, screening: ScreeningState | null | undefined): Step[] {
  const ids: [StepId, boolean][] = [['home', !!p?.home]]
  if (unlockFlow(p)) {
    // NAR-344 : débloquer d'abord, puis la protection des réglages comme une étape ordinaire.
    // Faite pour sûr seulement (garde active) : page de l'app ouverte sans menu touché, le bouton reste là.
    ids.push(['unlock', unlockedSure(p)], ['guard', !!p?.guard])
  } else {
    ids.push(['guard', !!p?.guard])
    // Faite dès que la garde a pu être activée (elle ne l'est jamais sans elle sur 13+).
    if (restrictedSdk(p?.sdk)) ids.push(['restricted', !!p?.guard || p?.restricted === true])
  }
  ids.push(
    ['admin', !!p?.admin],
    // Filtrage des appels compté seulement s'il peut être demandé (rôles sur 10+) ; sinon, rien à faire ici.
    ['permissions', !!p?.permissions && (!hasCallRoles(screening) || callFilterOn(screening))],
    // Épinglage voulu (verrou armé) : déjà actif pendant une sortie du parent.
    ['pin', !!p?.armed],
    ['battery', !!p?.battery]
  )
  return ids.map(([id, done], i) => ({ id, done, n: i + 1 }))
}

/**
 * Étape proposée : la première à faire dans l'ordre, l'épinglage en dernier (il referme l'assistant).
 * Android 13+ : garde et paramètres restreints forment une seule manip, proposée sous la garde.
 */
export function nextStep(steps: Step[]): StepId | null {
  const todo = steps.filter((s) => !s.done)
  return (todo.find((s) => s.id !== 'pin') ?? todo[0])?.id ?? null
}

/** Garde et paramètres restreints (13+, coque antérieure à NAR-344) : une carte commune, l'autre n'est pas listée à côté. */
export const guardPair = (id: StepId | null) => id === 'guard' || id === 'restricted'

export interface GuardPhases { tried: boolean, allowed: boolean, active: boolean, current: 1 | 2 | 3 | null }

/**
 * Les 3 temps d'Android 13+ : 1 essayer d'activer la garde (Android affiche « Paramètre restreint »),
 * 2 autoriser les paramètres restreints (infos de l'appli › ⋮), 3 l'activer pour de bon. Chaque temps
 * est coché d'après l'état relu ; l'essai (sans trace côté Android) est retenu par l'écran.
 */
export function guardPhases(p: ProtectionState | null | undefined, tried: boolean): GuardPhases {
  const active = !!p?.guard
  const allowed = active || p?.restricted === true
  const t = allowed || tried
  return { tried: t, allowed, active, current: active ? null : !t ? 1 : !allowed ? 2 : 3 }
}

/** Version d'Android affichée sous le titre (« Android 14 »). */
export function androidRelease(sdk: number | undefined): string {
  const names: Record<number, string> = { 26: '8', 27: '8.1', 28: '9', 29: '10', 30: '11', 31: '12', 32: '12L', 33: '13', 34: '14', 35: '15', 36: '16' }
  if (!sdk) return ''
  return names[sdk] ?? (sdk > 36 ? String(sdk - 20) : String(sdk))
}

/** Épinglage permis dès le code parent connu (jamais un téléphone épinglé sans sortie), étapes faites ou non. */
export function canPin(parentCodeKnown: boolean): boolean {
  return parentCodeKnown
}

/**
 * Épinglage proposé à part (« Épingler maintenant », NAR-335) dès que le code parent est connu, quelles
 * que soient les étapes restantes : pas encore épinglé (verrou non armé).
 */
export function pinOffer(steps: Step[], parentCodeKnown: boolean): boolean {
  return canPin(parentCodeKnown) && steps.some((s) => s.id === 'pin' && !s.done)
}

// « Tout configurer » (NAR-335) : les réglages que le natif enchaîne, dans son ordre (ProtectionQueue.kt).
export interface ConfigItem { id: ConfigItemId, done: boolean }

/** « Tout configurer » proposé : coque qui le sait, mode simple. */
export function quickSetup(p: ProtectionState | null | undefined): boolean {
  return !!p?.configureAll && p.mode === 'partial'
}

/**
 * Réglages de ce téléphone, faits ou non, relus avant de lancer (même règle que le natif) : filtrage
 * des appels seulement si un rôle d'appel peut être demandé, fait quand les rôles proposés sont détenus.
 */
export function configItems(p: ProtectionState | null | undefined, s: ScreeningState | null | undefined): ConfigItem[] {
  const perms = p?.perms ?? {}
  const items: ConfigItem[] = [
    // Coque NAR-344 : la protection des réglages en tête de file.
    ...(p?.queueGuard ? [{ id: 'guard' as const, done: !!p.guard }] : []),
    { id: 'home', done: !!p?.home },
    { id: 'admin', done: !!p?.admin },
    { id: 'perms', done: !!perms.calls && !!perms.sms && perms.notifications !== false },
    { id: 'location', done: !!perms.location }
  ]
  // Disponibilité des rôles relue par le natif (`RoleManager.isRoleAvailable`, la même que la file) ;
  // coque sans `filterRoles` : d'après l'état des rôles d'appel.
  const roles = p?.filterRoles ?? { screening: !!s?.available, redirection: !!s?.redirectionAvailable }
  if (roles.screening || roles.redirection) {
    items.push({ id: 'filter', done: (!roles.screening || !!s?.held) && (!roles.redirection || !!s?.redirectionHeld) })
  }
  items.push({ id: 'battery', done: !!p?.battery })
  return items
}

/** Durée annoncée : une dizaine de secondes par fenêtre, arrondie à la minute (au moins une). */
export function setupMinutes(left: number): number {
  return Math.max(1, Math.round((left * 10) / 60))
}

/**
 * Protection des réglages faite (revue du 17/12/2026) : préalable de « Tout configurer », de l'épinglage
 * qui le suit et de « Téléphone protégé ». Android 13+ : paramètres restreints levés (la garde active les
 * implique). « Épingler maintenant » n'attend, lui, que le code parent (décision du 17/12/2026).
 */
export function guardReady(p: ProtectionState | null | undefined): boolean {
  return !!p?.guard && (!restrictedSdk(p.sdk) || p.restricted !== false)
}

/**
 * « Tout configurer » possible : coque NAR-344, toujours (la garde est dans la file ; l'opération d'Android
 * est illisible, une app installée sans restriction n'a rien à débloquer, et une garde refusée renvoie au
 * déblocage depuis le bilan) ; coque antérieure, protection des réglages faite à la main (`guardReady`).
 */
export function canConfigure(p: ProtectionState | null | undefined): boolean {
  return p?.queueGuard ? true : guardReady(p)
}

/** Boutons nommés dans le bandeau (clés de `quick.buttons`), d'après la fenêtre que la version d'Android montre. */
export type TouchButton = 'guardApp' | 'guardAllow' | 'guardOk' | 'home' | 'admin' | 'perms' | 'location' | 'location29' | 'location30' | 'background' | 'screening'
  | 'redirection' | 'battery' | 'batteryList' | 'setDefault' | 'back'

/**
 * Bouton(s) à toucher dans la fenêtre ouverte (revue du 17/12/2026) :
 * - position : la première boîte n'a jamais « toujours » (10 : « seulement pendant l'utilisation »,
 *   11+ : « lorsque l'appli est utilisée ») ; « toujours » est la boîte suivante (`background`), suivie
 *   sur 11+ d'un retour depuis la page des réglages ;
 * - écran d'accueil et rôles d'appel : choisir Akaiky puis « Définir par défaut » (10+) ; avant 10, ou
 *   page de liste des lanceurs (`variant: 'list'`), un seul toucher ;
 * - batterie : la boîte d'Android, ou la page de liste (`list`) : Akaiky, puis « Ne pas optimiser ».
 */
export function touchButtons(a: ConfigAction, sdk: number, variant?: ConfigVariant): TouchButton[] {
  switch (a) {
    // Liste Accessibilité : le service (son libellé, pas le nom de l'app), puis l'interrupteur et la
    // confirmation (« Autoriser » depuis Android 12, « OK » avant).
    case 'guard': return ['guardApp', sdk >= 31 ? 'guardAllow' : 'guardOk']
    case 'home': return sdk >= 29 && variant !== 'list' ? ['home', 'setDefault'] : ['home']
    case 'screening':
    case 'redirection': return ['home', 'setDefault']
    case 'background': return sdk >= 30 ? ['background', 'back'] : ['background']
    case 'location': return [sdk >= 30 ? 'location30' : sdk === 29 ? 'location29' : 'location']
    case 'battery': return variant === 'list' ? ['home', 'batteryList'] : ['battery']
    default: return [a]
  }
}

// Retrait de la protection (NAR-347) : mode simple, téléphone ouvert (sortie du parent ou pas encore
// protégé), coque qui le sait (`removable`).
export type RemoveItem = Exclude<RemovableId, 'all'>

/** Retirés sans geste par le natif ; les autres ouvrent le réglage d'Android. */
export const AUTO_REMOVE: readonly RemoveItem[] = ['pin', 'admin', 'guard']

/** Retrait proposé : coque qui le sait, mode simple, téléphone ouvert. */
export function canRemove(p: ProtectionState | null | undefined): boolean {
  return !!p?.removable && p.mode === 'partial' && (!p.armed || p.unlockedUntil !== undefined)
}

/**
 * Protections actives qu'on peut retirer une à une, dans l'ordre de l'écran (sans geste d'abord).
 * Administrateur et protection des réglages seulement une fois l'épinglage retiré (revue du 18/12/2026) :
 * sans eux, un téléphone reverrouillé ne serait plus ni ré-épinglé ni surveillé, sans aucune alerte.
 */
export function removableItems(p: ProtectionState | null | undefined): RemoveItem[] {
  if (!canRemove(p)) return []
  const on: Record<RemoveItem, boolean> = {
    pin: !!p!.armed,
    admin: !p!.armed && !!p!.admin,
    guard: !p!.armed && !!p!.guard,
    home: !!p!.home,
    permissions: !!p!.permissions || Object.values(p!.perms ?? {}).some(Boolean),
    battery: !!p!.battery
  }
  return (['pin', 'admin', 'guard', 'home', 'permissions', 'battery'] as const).filter((id) => on[id])
}

/** « Tout retirer » utile : épinglage, administrateur ou protection des réglages encore là. */
export function canRemoveAll(p: ProtectionState | null | undefined): boolean {
  return canRemove(p) && (!!p!.armed || !!p!.admin || !!p!.guard)
}

/** Administrateur et protection des réglages retirables seulement après l'épinglage (dit à l'écran). */
export function removeAfterPin(p: ProtectionState | null | undefined): boolean {
  return canRemove(p) && !!p!.armed && (!!p!.admin || !!p!.guard)
}

/** Désinstallation possible : plus d'épinglage ni d'administrateur (Android la refuserait). */
export function canUninstall(p: ProtectionState | null | undefined): boolean {
  return canRemove(p) && !p!.armed && !p!.admin
}

/** Ce que l'écran « Retirer la protection » montre (NAR-348) : protections et leur état réel. */
export interface RemovalView {
  // Étape 1 (épinglage) et étape 2 (administrateur, protection des réglages) : encore actives ?
  pin: boolean
  admin: boolean
  guard: boolean
  // Permissions par groupe, dans l'ordre de la maquette ; coque sans détail (`perms` absent) : null.
  perms: Array<{ id: PermGroup, on: boolean }> | null
  // Au moins une permission encore accordée (détail ou, coque antérieure, le résumé `permissions`).
  permsOn: boolean
  home: boolean
  battery: boolean
  // « N sur M retirées » : épinglage, administrateur, garde, chaque groupe de permissions (ou un seul sans
  // détail), écran d'accueil, batterie.
  done: number
  total: number
}

export function removalView(p: ProtectionState | null | undefined): RemovalView | null {
  if (!canRemove(p)) return null
  const order: PermGroup[] = ['calls', 'sms', 'notifications', 'location']
  const perms = p!.perms ? order.filter((g) => p!.perms![g] !== undefined).map((id) => ({ id, on: !!p!.perms![id] })) : null
  const permsOn = perms ? perms.some((g) => g.on) : !!p!.permissions
  const flags = [!!p!.armed, !!p!.admin, !!p!.guard, ...(perms ? perms.map((g) => g.on) : [permsOn]), !!p!.home, !!p!.battery]
  return {
    pin: !!p!.armed, admin: !!p!.admin, guard: !!p!.guard, perms, permsOn, home: !!p!.home, battery: !!p!.battery,
    done: flags.filter((on) => !on).length, total: flags.length
  }
}
