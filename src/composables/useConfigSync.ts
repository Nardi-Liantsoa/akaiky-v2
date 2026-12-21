import { reactive, readonly } from 'vue'
import { configSync, saveStep, type SaveStep } from '../lib/configSync'
import { listChildren } from '../api/children'
import { children, upsertChild } from '../store/children'
import { dismissFailed } from './usePendingWrite'

// Suivi d'un enregistrement de réglage jusqu'au téléphone de l'enfant (NAR-311, board B) : après chaque
// enregistrement (contacts, messages, plages, applications, code parent, sirène), GET /api/children relu
// toutes les 2 s, 30 s au plus, jusqu'à ce que le téléphone ait relu la version qui suit l'enregistrement.
// État de module : la pastille (SyncSteps, dans la coquille parent) survit au changement d'écran
// (fiche contact → section Contacts). Rien n'est stocké.
export const POLL_MS = 2_000
export const WATCH_MS = 30_000
// Pastille gardée un instant une fois l'issue connue, puis rangée ; « Appliqué » se ferme vite (retour du 12/12/2026).
export const DONE_MS = 1_200
export const RESENT_DONE_MS = 4_000
export const LATE_MS = 8_000
// Ligne modifiée (liseré vert, « Nom modifié à l'instant ») : 2 minutes.
export const ROW_MS = 120_000

export type RowChange = 'name' | 'phone' | 'added' | 'other'

const state = reactive({
  childId: null as string | null,
  // Version relue juste après l'enregistrement : celle que le téléphone doit atteindre.
  target: null as number | null,
  step: 0 as 0 | SaveStep,
  // Pas appliqué au bout de 30 s : il s'appliquera dès que le téléphone se rallume.
  late: false,
  // Ligne modifiée, pour le liseré vert des contacts.
  row: null as { childId: string, id: string, change: RowChange, at: number } | null,
  // Enregistrement gardé sans Internet puis parti au retour du réseau (NAR-354) : nommé sur la pastille.
  resent: null as string | null
})
// Enregistrements faits ici et pas encore appliqués, par enfant (« 1 changement en attente »).
const saves = reactive<Record<string, number>>({})
// Réglages appliqués sur le téléphone, comptés par enfant une fois la pastille « Appliqué » rangée : le cercle des
// contacts rejoue alors son animation (retour du 12/12/2026).
const applied = reactive<Record<string, number>>({})

let run = 0
let timer: ReturnType<typeof setTimeout> | null = null
const clear = () => { if (timer) { clearTimeout(timer); timer = null } }

function hide(mine: number, after: number, then?: () => void) {
  clear()
  timer = setTimeout(() => {
    if (mine !== run) return
    Object.assign(state, { childId: null, target: null, step: 0, late: false, resent: null })
    then?.()
  }, after)
}

async function tick(mine: number, childId: string, until: number) {
  if (mine !== run) return
  // Relecture de la liste, mais seuls les champs de synchro sont repris dans l'enfant affiché : une
  // modification locale encore en vol (sirène, code parent) n'est jamais défaite par ce suivi.
  const fresh = await listChildren().catch(() => null)
  if (mine !== run) return
  const read = fresh?.find((c) => c.id === childId)
  const known = children.items.find((c) => c.id === childId)
  if (read && known) {
    const { configVersion, configSentVersion, configAppliedVersion, configAppliedAt, phoneLastSeenAt } = read
    upsertChild({ ...known, configVersion, configSentVersion, configAppliedVersion, configAppliedAt, phoneLastSeenAt })
  }
  // Réseau en échec : nouvel essai au tour suivant, jusqu'à l'échéance.
  if (!fresh) {
    if (Date.now() >= until) { state.late = true; hide(mine, LATE_MS); return }
    clear()
    timer = setTimeout(() => { void tick(mine, childId, until) }, POLL_MS)
    return
  }
  const child = read
  // Enfant retiré, serveur antérieur ou enfant sans téléphone : rien à suivre.
  if (!child || typeof child.configVersion !== 'number' || !child.phoneLastSeenAt) {
    Object.assign(state, { childId: null, target: null, step: 0, late: false, resent: null })
    saves[childId] = 0
    return
  }
  if (state.target === null) state.target = child.configVersion
  const step = saveStep(child, state.target)
  state.step = step
  if (step === 3) {
    saves[childId] = 0
    // Parti au retour du réseau : la pastille le dit un peu plus longtemps.
    hide(mine, state.resent ? RESENT_DONE_MS : DONE_MS, () => { applied[childId] = (applied[childId] ?? 0) + 1 })
    return
  }
  if (Date.now() >= until) {
    state.late = true
    hide(mine, LATE_MS)
    return
  }
  clear()
  timer = setTimeout(() => { void tick(mine, childId, until) }, POLL_MS)
}

// Appelée après chaque enregistrement réussi d'un réglage de l'enfant. row : la ligne modifiée (contacts) ;
// resent : ce qui vient de partir au retour du réseau (« Contact « Papa » »).
export function afterSave(childId: string, row?: { id: string, change: RowChange }, resent?: string): void {
  const mine = ++run
  clear()
  // Un refus ancien (renvoi au retour du réseau) ne cache jamais la progression de ce nouvel enregistrement.
  dismissFailed()
  // Téléphone à jour avant cet enregistrement : le compte repart de zéro.
  const known = children.items.find((c) => c.id === childId)
  if (known && configSync(known).state === 'synced') saves[childId] = 0
  saves[childId] = (saves[childId] ?? 0) + 1
  Object.assign(state, { childId, target: null, step: 1, late: false, resent: resent ?? null })
  if (row) state.row = { childId, ...row, at: Date.now() }
  void tick(mine, childId, Date.now() + WATCH_MS)
}

// Pastille fermée à la main : le suivi s'arrête (l'état global de Réglages reste juste).
export function dismissSync(): void {
  run++
  clear()
  Object.assign(state, { childId: null, target: null, step: 0, late: false, resent: null })
}

export function useConfigSync() {
  return {
    sync: readonly(state),
    // Suivi en cours pour cet enfant (« en cours d'envoi » dans l'état global de Réglages).
    watching: (childId: string) => state.childId === childId && state.step > 0 && state.step < 3 && !state.late,
    savesOf: (childId: string) => saves[childId] ?? 0,
    appliedCount: (childId: string) => applied[childId] ?? 0,
    // Ligne modifiée il y a moins de 2 minutes.
    rowChange: (childId: string, id: string, now = Date.now()): RowChange | null =>
      (state.row && state.row.childId === childId && state.row.id === id && now - state.row.at < ROW_MS ? state.row.change : null)
  }
}

// Tests : état remis à zéro.
export function resetConfigSync(): void {
  dismissSync()
  state.row = null
  for (const k of Object.keys(saves)) delete saves[k]
  for (const k of Object.keys(applied)) delete applied[k]
}
