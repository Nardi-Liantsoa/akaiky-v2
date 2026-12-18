import { DeviceError, type DeviceInfoBody, type DeviceMe, type DeviceSession } from './deviceSession'

// Démarrage de l'app enfant (NAR-164) : session existante, sinon jeton reçu au
// provisionnement (QR), sinon attente (d'où l'enfant peut scanner le code du parent, pairScanned). Dépendances injectées : testable sans natif.
// Le jeton n'est effacé que lorsque le serveur l'a définitivement refusé (401) ou
// accepté : tout autre échec le garde, pour un nouvel essai sans réinitialiser.
export type ChildState =
  | { kind: 'paired', firstName: string, childId: string }   // aussi hors ligne, depuis le cache
  | { kind: 'waiting' }
  | { kind: 'expired' }      // jeton expiré ou déjà utilisé : nouveau QR, donc réinitialisation
  | { kind: 'tooMany' }      // plafond atteint : un parent retire un téléphone, puis on réessaie
  | { kind: 'revoked' }      // session refusée (401) : téléphone retiré par un parent
  | { kind: 'offline' }      // réseau ou serveur indisponible (5xx, 429) : réessayer
  | { kind: 'failed' }       // autre refus (4xx) : réessayer, puis assistance

// Issue d'un appairage par code ou QR montré par le parent : un état ordinaire, ou trop d'essais de code
// (serveur : 10 par 15 min et par réseau) ; jamais pour le jeton du provisionnement.
export type PairOutcome = ChildState | { kind: 'rateLimited' }
export type PairCredential = string | { code: string }

export interface ChildIdentity { childId: string, firstName: string }

export interface ChildDeps {
  session: DeviceSession
  provisioning: { token(): Promise<string | null>, clear(): Promise<void> }
  info(): Promise<DeviceInfoBody>
  // Enfant du téléphone, gardé (Keystore) pour ouvrir l'accueil sans Internet.
  identity: { get(): Promise<ChildIdentity | null>, set(v: ChildIdentity): Promise<void> }
}

const refused = (e: unknown) => e instanceof DeviceError && e.status === 401
// Réseau coupé (pas de DeviceError) ou serveur momentanément indisponible.
const transient = (e: unknown) => !(e instanceof DeviceError) || e.status >= 500 || e.status === 429

async function me(deps: ChildDeps): Promise<ChildState> {
  const r = await deps.session.get<DeviceMe>('/device/me')
  await deps.identity.set({ childId: r.child.id, firstName: r.child.firstName }).catch(() => {})
  return { kind: 'paired', firstName: r.child.firstName, childId: r.child.id }
}

// Réseau ou serveur indisponible avec une session : l'accueil s'ouvre depuis le cache
// (les appels passent par la carte SIM, sans Internet).
async function offline(deps: ChildDeps): Promise<ChildState> {
  const known = await deps.identity.get().catch(() => null)
  return known ? { kind: 'paired', ...known } : { kind: 'offline' }
}

export async function startChild(deps: ChildDeps): Promise<ChildState> {
  try {
    const hadSession = await deps.session.hasSession()
    if (hadSession) {
      try {
        return await me(deps)
      } catch (e) {
        // Seul un 401 dit que le téléphone a été retiré ; un jeton récent peut encore servir.
        if (!refused(e)) return transient(e) ? offline(deps) : { kind: 'failed' }
      }
    }
    // Jeton lu seulement sans session valable : une session saine ne dépend pas du greffon.
    const token = await deps.provisioning.token()
    // Session refusée et aucun jeton : le téléphone a été retiré par un parent.
    if (!token) return hadSession ? { kind: 'revoked' } : { kind: 'waiting' }
    const r = await exchange(deps, token, true)
    return r.kind === 'rateLimited' ? { kind: 'offline' } : r
  } catch (e) {
    if (refused(e)) return { kind: 'revoked' }
    return transient(e) ? { kind: 'offline' } : { kind: 'failed' }
  }
}

// fromProvisioning : seul le jeton du provisionnement efface le stockage quand il est refusé ; un code
// scanné refusé ne touche jamais un jeton de provisionnement encore en attente.
async function exchange(deps: ChildDeps, credential: PairCredential, fromProvisioning: boolean): Promise<PairOutcome> {
  try {
    await deps.session.pair(credential, await deps.info())
  } catch (e) {
    // Code tapé : tout 429 (limite des codes ou celle de l'échange) est un « trop d'essais », jamais « pas d'Internet ».
    if (e instanceof DeviceError && e.status === 429 && (typeof credential !== 'string' || e.code === 'pair_code_rate_limited')) return { kind: 'rateLimited' }
    if (refused(e)) { if (fromProvisioning) await deps.provisioning.clear().catch(() => {}); return { kind: 'expired' } }
    // Refus de place : la transaction serveur est annulée, le jeton reste valable.
    if (e instanceof DeviceError && e.code === 'too_many_devices') return { kind: 'tooMany' }
    return transient(e) ? { kind: 'offline' } : { kind: 'failed' }
  }
  // Jeton consommé : l'effacer ne doit pas masquer un appairage réussi.
  await deps.provisioning.clear().catch(() => {})
  return await me(deps)
}

// Jeton lu dans le QR du parent par l'app enfant (NAR-326, sans réinitialisation) : même
// échange que celui du provisionnement. Il n'est jamais gardé : refusé ou en échec réseau,
// l'enfant scanne à nouveau (le parent peut en afficher un nouveau). Le jeton de
// provisionnement éventuel est effacé au succès, comme au démarrage.
// Code tapé (mode simple) : même échange, `{ code }` à la place du jeton ; jamais gardé non plus.
export async function pairScanned(deps: ChildDeps, credential: PairCredential): Promise<PairOutcome> {
  try {
    return await exchange(deps, credential, false)
  } catch (e) {
    if (refused(e)) return { kind: 'revoked' }
    return transient(e) ? { kind: 'offline' } : { kind: 'failed' }
  }
}
