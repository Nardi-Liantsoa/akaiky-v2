import { api } from './http'

// SOS en ligne (NAR-248, NAR-249). La position n'est jamais dans une URL ni un journal.
export type SosStatus = 'active' | 'cancelled' | 'handled' | 'ended'
export interface SosSummary {
  id: string
  childId: string
  startedAt: string
  endsAt: string
  cancelledAt: string | null
  handledAt: string | null
  status: SosStatus
  // Premier membre qui a dit « J'arrive » (GET /families/me/sos seulement ; serveur antérieur : absent).
  coming?: { name: string, isMe: boolean } | null
}
export interface SosEvent { kind: 'seen' | 'coming' | 'handled', at: string, name: string, isMe: boolean }
// Déroulé du SOS natif sur le téléphone de l'enfant (NAR-255) : jamais de numéro ni de position ;
// contact = prénom actuel dans la liste (retiré depuis : null).
export interface SosRunStep {
  atS: number
  kind: 'sms' | 'call' | 'emergency' | 'incoming' | 'cancelled' | 'handled'
  contact?: string | null
  result?: 'sent' | 'failed' | 'pending' | 'answered' | 'noAnswer'
}
// Issue d'un SOS natif : répondu, secours, annulé, pris en charge par un parent, interrompu.
export type SosRunOutcome = 'answered' | 'cancelled' | 'emergency' | 'handled' | 'interrupted'
export interface SosRun { startedAt: string, outcome: SosRunOutcome, steps: SosRunStep[] }
// Un SOS natif lu seul (NAR-256) : alertId null = resté hors ligne.
export interface SosRunDetails extends SosRun { id: string, childId: string, alertId: string | null }
export interface SosDetails extends SosSummary {
  handledBy: { name: string | null, isMe: boolean } | null
  position: { lat: number, lng: number, accuracyM: number, recordedAt: string } | null
  events: SosEvent[]
  runs?: SosRun[]
}

const one = (id: string) => `/sos/${encodeURIComponent(id)}`
export const activeSos = () => api.get<{ alerts: SosSummary[] }>('/families/me/sos')
export const getSos = (id: string) => api.get<SosDetails>(one(id))
export const getSosRun = (id: string) => api.get<SosRunDetails>(`/sos-runs/${encodeURIComponent(id)}`)
export const markSos = (id: string, kind: 'seen' | 'coming' | 'handle') => api.post<SosDetails>(`${one(id)}/${kind}`, {})
