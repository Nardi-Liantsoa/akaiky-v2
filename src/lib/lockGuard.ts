import type { KioskStatus } from '../native/kiosk'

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
