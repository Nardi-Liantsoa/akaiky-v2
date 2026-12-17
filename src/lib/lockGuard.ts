import type { ScreeningState } from '../native/akaikyCall'
import type { KioskStatus, ProtectionState, ProtectionStepId } from '../native/kiosk'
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

export type StepId = ProtectionStepId | 'roles'

export interface Step {
  id: StepId
  done: boolean
  // Conseillée avant l'épinglage : sans elle, le verrou est plus facile à contourner ou les appels mal
  // filtrés. Elle ne bloque plus l'épinglage (décision utilisateur du 17/12/2026) : elle est signalée.
  required: boolean
}

/**
 * Étapes dans l'ordre de l'écran (maquette « Protéger ce téléphone »). « Paramètres restreints » :
 * Android 13+ seulement, juste après la garde (Android ne montre ce choix qu'après un essai d'activer
 * la garde), faite dès que la garde a pu être activée. Batterie et paramètres restreints ne sont pas
 * conseillés au même titre (le second est sous-entendu par la garde).
 */
export function protectionSteps(p: ProtectionState | null | undefined, screening: ScreeningState | null | undefined): Step[] {
  const steps: Step[] = [
    { id: 'home', done: !!p?.home, required: true },
    { id: 'guard', done: !!p?.guard, required: true },
  ]
  if ((p?.sdk ?? 0) >= 33) steps.push({ id: 'restricted', done: !!p?.guard || p?.restricted === true, required: false })
  steps.push({ id: 'admin', done: !!p?.admin, required: true }, { id: 'permissions', done: !!p?.permissions, required: true })
  steps.push({ id: 'battery', done: !!p?.battery, required: false })
  steps.push({ id: 'roles', done: !!screening && !incomingFilterOff(screening) && !outgoingFilterOff(screening), required: true })
  return steps
}

/**
 * Étape à faire d'abord, dans l'ordre de la liste. Garde déjà essayée et toujours inactive (Android 13+ :
 * interrupteur grisé tant que les paramètres restreints ne sont pas autorisés) : « Paramètres restreints »,
 * qu'Android ne propose qu'après cet essai.
 */
export function nextStep(steps: Step[], guardTried = false): StepId | null {
  const todo = steps.filter((s) => !s.done)
  if (guardTried && todo.some((s) => s.id === 'guard') && todo.some((s) => s.id === 'restricted')) return 'restricted'
  return todo[0]?.id ?? null
}

/** Étapes conseillées encore à faire (signalées, jamais bloquantes). */
export function requiredLeft(steps: Step[]): number {
  return steps.filter((s) => s.required && !s.done).length
}

/** Épinglage permis dès le code parent connu (jamais un téléphone épinglé sans sortie), étapes faites ou non. */
export function canPin(parentCodeKnown: boolean): boolean {
  return parentCodeKnown
}
