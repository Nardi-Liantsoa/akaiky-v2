import { reactive, readonly, watch } from 'vue'
import { ApiError } from '../api/http'
import { auth } from '../store/auth'

// Réglage enregistré sans Internet (NAR-354, canvas « Akaiky · Pas d'Internet », pages 4 et 5) : un seul
// enregistrement gardé, renvoyé seul au retour du réseau (événement `online`) ou par « Réessayer », annulable.
// **En mémoire seulement**, jamais dans localStorage : un nom et un numéro de contact d'un mineur ne s'écrivent
// pas en clair sur le téléphone. App fermée avant le retour du réseau : l'enregistrement est perdu (la pastille
// le dit). État de module : la pastille (SyncSteps, coquille parent) le suit d'écran en écran.
export interface PendingWrite {
  childId: string
  // Ce qui est gardé, nommé pour la pastille (« Contact « Papa » »).
  label: string
  // Renvoie l'enregistrement et lance le suivi (afterSave) s'il réussit ; rejette comme l'API.
  send: () => Promise<void>
  // Refus du serveur au renvoi, traduit par l'écran qui a gardé l'enregistrement.
  errorText: (e: unknown) => string
}

const state = reactive({
  pending: null as PendingWrite | null,
  sending: false,
  // Refus du serveur au renvoi (409, 400…) : message traduit, rien de rejoué.
  failed: null as { childId: string, label: string, message: string } | null
})

// Échec sans réponse du serveur (réseau coupé) : seul cas gardé pour plus tard.
export const isNetworkFailure = (e: unknown): boolean => e instanceof ApiError && e.status === 0

// Garde l'enregistrement si rien n'attend déjà ; false sinon (l'écran montre alors son erreur habituelle).
export function keepForLater(write: PendingWrite): boolean {
  if (state.pending) return false
  state.pending = write
  state.failed = null
  startTimer()
  return true
}

// Réseau présent mais serveur injoignable (Wi-Fi sans Internet, portail) : aucun événement `online` ne viendra.
// Nouvel essai toutes les 30 s et au retour de l'app au premier plan, tant qu'un enregistrement attend.
export const RETRY_MS = 30_000
let timer: ReturnType<typeof setInterval> | null = null
function startTimer() {
  if (!timer) timer = setInterval(() => { void sendPending() }, RETRY_MS)
}
function stopTimer() {
  if (timer) { clearInterval(timer); timer = null }
}

// Réseau revenu pendant un envoi parti hors ligne : un nouvel essai dès la fin de celui-ci, sans attendre un geste.
let again = false

export async function sendPending(): Promise<void> {
  const write = state.pending
  if (!write) return
  if (state.sending) { again = true; return }
  state.sending = true
  again = false
  let retry = false
  try {
    await write.send()
    if (state.pending === write) { state.pending = null; stopTimer() }
  } catch (e) {
    if (state.pending !== write) return
    if (isNetworkFailure(e)) { retry = again; return }
    state.pending = null
    stopTimer()
    state.failed = { childId: write.childId, label: write.label, message: write.errorText(e) }
  } finally {
    state.sending = false
    again = false
    if (retry) void sendPending()
  }
}

export function cancelPending(): void {
  state.pending = null
  stopTimer()
}

export function dismissFailed(): void {
  state.failed = null
}

if (typeof window !== 'undefined') window.addEventListener('online', () => { void sendPending() })
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void sendPending() })
// Autre compte (déconnexion, connexion d'un autre parent) : rien de l'ancien n'est rejoué ni montré.
watch(() => auth.user?.id ?? null, () => resetPendingWrite())

export function usePendingWrite() {
  return { pendingWrite: readonly(state) }
}

// Tests : état remis à zéro.
export function resetPendingWrite(): void {
  again = false
  stopTimer()
  Object.assign(state, { pending: null, sending: false, failed: null })
}
