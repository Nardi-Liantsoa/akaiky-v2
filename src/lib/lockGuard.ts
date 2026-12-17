import type { ScreeningState } from '../native/akaikyCall'
import type { ConfigItemId, KioskStatus, PermGroup, ProtectionState, ProtectionStepId } from '../native/kiosk'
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

export function protectionSteps(p: ProtectionState | null | undefined, screening: ScreeningState | null | undefined): Step[] {
  const ids: [StepId, boolean][] = [
    ['home', !!p?.home],
    ['guard', !!p?.guard],
  ]
  // Faite dès que la garde a pu être activée (elle ne l'est jamais sans elle sur 13+).
  if (restrictedSdk(p?.sdk)) ids.push(['restricted', !!p?.guard || p?.restricted === true])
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

/** Garde et paramètres restreints (13+) : une carte commune, l'autre n'est pas listée à côté. */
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
    { id: 'home', done: !!p?.home },
    { id: 'admin', done: !!p?.admin },
    { id: 'perms', done: !!perms.calls && !!perms.sms && perms.notifications !== false },
    { id: 'location', done: !!perms.location }
  ]
  if (hasCallRoles(s)) items.push({ id: 'filter', done: (!s?.available || !!s.held) && (!s?.redirectionAvailable || !!s.redirectionHeld) })
  items.push({ id: 'battery', done: !!p?.battery })
  return items
}

/** Durée annoncée : une dizaine de secondes par fenêtre, arrondie à la minute (au moins une). */
export function setupMinutes(left: number): number {
  return Math.max(1, Math.round((left * 10) / 60))
}
