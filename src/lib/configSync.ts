// « Arrivé sur son téléphone » (NAR-311, canvas « Encore plus loin », board B) : état des réglages d'un
// enfant sur son téléphone, tiré des versions rendues par GET /api/children (jamais de l'horloge du téléphone).
// configVersion avance d'un cran par ligne écrite (déclencheurs) : l'écart des versions n'est pas un nombre de
// changements. Le nombre affiché est celui des enregistrements faits ici et pas encore appliqués (`saves`).
export interface SyncFields {
  configVersion?: number
  configSentVersion?: number | null
  configAppliedVersion?: number | null
  configAppliedAt?: string | null
  phoneLastSeenAt: string | null
}

export type ConfigSyncState =
  // Rien à dire : serveur antérieur, enfant sans téléphone, ou téléphone qui n'a encore rien relu.
  | { state: 'unknown' }
  | { state: 'synced', appliedAt: string | null }
  // Enregistrement fait ici et suivi en ce moment (relecture toutes les 2 s).
  | { state: 'sending', saves: number }
  // En retard sur le serveur : il s'appliquera dès que le téléphone se rallume.
  | { state: 'pending', saves: number }

export function configSync(child: SyncFields, { watching = false, saves = 0 }: { watching?: boolean, saves?: number } = {}): ConfigSyncState {
  const { configVersion, configAppliedVersion } = child
  if (typeof configVersion !== 'number' || !child.phoneLastSeenAt || typeof configAppliedVersion !== 'number') return { state: 'unknown' }
  if (configAppliedVersion >= configVersion) return { state: 'synced', appliedAt: child.configAppliedAt ?? null }
  return { state: watching ? 'sending' : 'pending', saves: Math.max(0, saves) }
}

// Étapes d'un enregistrement (« Enregistré · Envoyé · Appliqué ») vers la version `target`, celle relue juste
// après l'enregistrement : 2 dès que le réveil du téléphone est parti (NAR-218), 3 dès qu'il l'a relue.
export type SaveStep = 1 | 2 | 3
export function saveStep(child: SyncFields, target: number): SaveStep {
  if (typeof child.configAppliedVersion === 'number' && child.configAppliedVersion >= target) return 3
  if (typeof child.configSentVersion === 'number' && child.configSentVersion >= target) return 2
  return 1
}
