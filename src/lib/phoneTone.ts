import type { AlertKind } from '../api/devices'

// État du téléphone de l'enfant, une seule règle pour la carte de l'accueil et « Son téléphone » (décision
// utilisateur du 12/12/2026) : SOS en cours → rouge ; parent sans Internet, état pas encore lu ou « ne répond
// plus » → gris ; batterie faible ou carte SIM absente (alertes du serveur) → orange ; vu depuis moins de
// 20 min → vert ; sinon gris.
export type PhoneTone = 'sos' | 'warn' | 'on' | 'off'
export const ONLINE_MS = 20 * 60_000

export function phoneTone(o: { sos: boolean, parentOffline: boolean, alerts: readonly AlertKind[] | null, lastSeenAt: number | null, now: number }): PhoneTone {
  if (o.sos) return 'sos'
  if (o.parentOffline || !o.alerts || !o.lastSeenAt) return 'off'
  if (o.alerts.includes('silent')) return 'off'
  if (o.alerts.includes('battery_low') || o.alerts.includes('sim_absent')) return 'warn'
  return o.now - o.lastSeenAt < ONLINE_MS ? 'on' : 'off'
}
