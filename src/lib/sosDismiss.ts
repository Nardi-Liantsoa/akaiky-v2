import type { SosStatus, SosSummary } from '../api/sos'

// Bandeau SOS masqué par le parent (NAR-251), sur ce téléphone seulement. Une alerte est
// masquée dans l'état où on l'a vue : si son état change (prise en charge par un autre…), elle
// réapparaît ; une nouvelle alerte apparaît toujours. Rien n'est envoyé au serveur.
// Stocké avec le compte qui a masqué : un autre compte sur le même téléphone part de zéro.
export const DISMISS_KEY = 'akaiky-v2.sos-dismissed'
export const MAX_DISMISSED = 20
export interface Dismissed { id: string, status: SosStatus }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const STATUSES: readonly SosStatus[] = ['active', 'cancelled', 'handled', 'ended']

export const serializeDismissed = (user: string, alerts: Dismissed[]) => JSON.stringify({ user, alerts })

// Valeur stockée = entrée non fiable : toute entrée mal formée est écartée, 20 au plus ;
// masquages d'un autre compte ignorés.
export function parseDismissed(raw: string | null, user: string): Dismissed[] {
  if (!raw) return []
  let v: unknown
  try { v = JSON.parse(raw) } catch { return [] }
  if (!v || typeof v !== 'object') return []
  const { user: owner, alerts } = v as Record<string, unknown>
  if (owner !== user || !Array.isArray(alerts)) return []
  const out: Dismissed[] = []
  for (const e of alerts) {
    if (!e || typeof e !== 'object') continue
    const { id, status } = e as Record<string, unknown>
    if (typeof id !== 'string' || !UUID.test(id) || !STATUSES.includes(status as SosStatus)) continue
    if (out.some((d) => d.id === id.toLowerCase())) continue
    out.push({ id: id.toLowerCase(), status: status as SosStatus })
  }
  return out.slice(-MAX_DISMISSED)
}

const same = (d: Dismissed, a: SosSummary) => d.id === a.id.toLowerCase() && d.status === a.status

export function visibleAlerts(alerts: SosSummary[], dismissed: Dismissed[]): SosSummary[] {
  return alerts.filter((a) => !dismissed.some((d) => same(d, a)))
}

export function dismiss(dismissed: Dismissed[], a: SosSummary): Dismissed[] {
  const id = a.id.toLowerCase()
  return [...dismissed.filter((d) => d.id !== id), { id, status: a.status }].slice(-MAX_DISMISSED)
}

// Après une lecture réussie : on n'oublie que les alertes que le serveur ne renvoie plus
// (finies) ou dont l'état a changé (elles réapparaissent, un nouveau masquage les reprendra).
export function prune(dismissed: Dismissed[], alerts: SosSummary[]): Dismissed[] {
  return dismissed.filter((d) => alerts.some((a) => same(d, a)))
}
