import { DeviceError } from './deviceSession'

// Déroulé des SOS natifs (NAR-255) : le service le garde sur le téléphone (SosJournal.kt), l'écran
// l'envoie au serveur dès qu'il le peut (`PUT /api/device/sos-runs/:id`, idempotent), puis le fait
// oublier au natif. Jamais de numéro ni de position (le natif n'en met aucun). Réseau ou session
// en échec : on s'arrête là, tout repart au prochain essai (retour au premier plan, minuteur).
// Refus définitif (corps refusé, identifiant d'un autre téléphone) : oublié, jamais renvoyé en boucle.
export interface PendingSosRun {
  runId: string
  ageS: number
  outcome: string
  steps: unknown[]
  alertId?: string
}

export function createSosJournalSync({ journal, sent, put, hold = () => false }: {
  journal(): Promise<{ runs: PendingSosRun[] }>
  // Déroulé retenu pour l'instant : son alerte en ligne est en train de s'ouvrir (il y sera rattaché).
  hold?(runId: string): boolean
  sent(runId: string): Promise<unknown>
  put(path: string, body: unknown): Promise<unknown>
}) {
  let busy = false
  return {
    async flush(): Promise<void> {
      if (busy) return
      busy = true
      try {
        const { runs } = await journal()
        for (const r of runs ?? []) {
          if (hold(r.runId)) continue
          try {
            await put(`/device/sos-runs/${encodeURIComponent(r.runId)}`, { alertId: r.alertId ?? null, ageS: r.ageS, outcome: r.outcome, steps: r.steps })
          } catch (e) {
            if (e instanceof DeviceError && [400, 404, 409].includes(e.status)) { await sent(r.runId); continue }
            return
          }
          await sent(r.runId)
        }
      } catch {
        // Coque sans journal (antérieure) : rien à envoyer.
      } finally {
        busy = false
      }
    }
  }
}
