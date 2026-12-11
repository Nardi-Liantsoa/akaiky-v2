import { reactive, watch } from 'vue'
import { children, loadChildren } from './children'

// « Réglage appliqué » (canvas, animation 5, NAR-310) : après un enregistrement réussi dans
// Réglages, la pastille suit les étapes réelles, jamais une minuterie :
// 1 « Enregistré » : le serveur a répondu ;
// 2 « Envoyé » : le serveur a mis en file le réveil `config` du téléphone dans la même
//   transaction (NAR-218) — seulement si l'enfant a un téléphone relié ;
// 3 « Appliqué » : seulement si c'est observable, c'est-à-dire si le dernier passage du
//   téléphone (`phoneLastSeenAt`, heure du serveur) a changé depuis l'enregistrement ET est
//   postérieur à lui. Une seule relecture de la liste des enfants, quelques secondes après ;
//   sinon la pastille s'arrête à « Envoyé ». Horloge du serveur et du parent comparées : un
//   parent en avance ne voit jamais « Appliqué » (sens prudent).
export type AppliedStep = 0 | 1 | 2 | 3

export const appliedSteps = reactive({ childId: null as string | null, step: 0 as AppliedStep, seq: 0 })

const RELOAD_AFTER_MS = 6000
const HIDE_AFTER_MS = 3500
let reloadTimer: ReturnType<typeof setTimeout> | undefined
let hideTimer: ReturnType<typeof setTimeout> | undefined
let savedAt = 0
let baseline: string | null = null

function hideLater(ms = HIDE_AFTER_MS) {
  clearTimeout(hideTimer)
  hideTimer = setTimeout(() => { appliedSteps.step = 0; appliedSteps.childId = null }, ms)
}

function seenSince(childId: string): boolean {
  const seen = children.items.find((c) => c.id === childId)?.phoneLastSeenAt ?? null
  if (!seen || seen === baseline) return false
  const at = Date.parse(seen)
  return Number.isFinite(at) && at > savedAt
}

// Appelé par chaque section après la réponse du serveur à un enregistrement qui change ce que
// le téléphone applique (contacts, messages, plages, applications, code, sirène).
export function markSaved(childId: string) {
  clearTimeout(reloadTimer)
  savedAt = Date.now()
  const child = children.items.find((c) => c.id === childId)
  baseline = child?.phoneLastSeenAt ?? null
  appliedSteps.childId = childId
  appliedSteps.seq++
  if (!child?.phoneLastSeenAt) {
    // Aucun téléphone relié : rien n'est envoyé, l'étape s'arrête à « Enregistré ».
    appliedSteps.step = 1
    hideLater()
    return
  }
  appliedSteps.step = 2
  const seq = appliedSteps.seq
  hideLater(RELOAD_AFTER_MS + HIDE_AFTER_MS)
  reloadTimer = setTimeout(() => {
    if (seq !== appliedSteps.seq) return
    void loadChildren(true)
  }, RELOAD_AFTER_MS)
}

watch(() => appliedSteps.childId && appliedSteps.step === 2 && seenSince(appliedSteps.childId), (seen) => {
  if (!seen) return
  appliedSteps.step = 3
  hideLater()
})
