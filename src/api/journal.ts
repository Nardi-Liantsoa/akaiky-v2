import { api } from './http'
import type { QuickSlot } from '../lib/quickMessages'
import type { SosRunOutcome } from './sos'

// Journal de l'enfant (NAR-152).
// Liste et type tirés l'un de l'autre : un filtre ajouté ici vaut aussi pour ?kind= (NAR-227).
export const JOURNAL_FILTERS = ['all', 'calls', 'blocked', 'messages', 'unlocks', 'sos'] as const
export type JournalFilter = (typeof JOURNAL_FILTERS)[number]
export type JournalItem =
  // emergencyWindow (NAR-196) : appel reçu laissé sonner par la fenêtre des secours.
  | { id: string, kind: 'call_out' | 'call_in' | 'call_blocked', at: string, contactId: string | null, name: string | null, phone: string | null, durationS: number | null, emergencyWindow?: boolean }
  // ongoing (NAR-253) : sortie encore ouverte, jusqu'à `until` ; sa ligne définitive (durée réelle) la remplace.
  | { id: string, kind: 'unlock', at: string, source: 'code' | 'remote', durationS: number | null, ongoing?: true, until?: string }
  | { id: string, kind: 'message', at: string, slot: QuickSlot, text?: string | null, readBy: { name: string, readAt: string }[], readByMe: boolean }
  // SOS en ligne (NAR-252) : issue seulement, jamais de position ; handledBy null = parti de la famille.
  | { id: string, kind: 'sos', at: string, status: 'active' | 'cancelled' | 'handled' | 'ended', handledBy: string | null, handledAt: string | null, offline?: undefined }
  // SOS resté hors ligne (NAR-256) : déroulé du SOS natif sans alerte en ligne ; answeredBy = contact
  // qui a décroché (null : retiré depuis, ou personne).
  | { id: string, kind: 'sos', at: string, offline: true, outcome: SosRunOutcome, answeredBy: string | null }

// today : nombres du jour (heure de Madagascar), montrés dans la feuille du filtre du journal.
// Relecture d'une liste affichée (« vu par ») : chaque élément mis à jour par identifiant, liste et
// curseur inchangés ; une sortie « en cours » que le serveur ne renvoie plus est retirée (NAR-253).
export function mergeFresh(shown: JournalItem[], fresh: JournalItem[]): JournalItem[] {
  const byId = new Map(fresh.map((i) => [i.id, i]))
  return shown.filter((i) => !(i.kind === 'unlock' && i.ongoing) || byId.has(i.id)).map((i) => byId.get(i.id) ?? i)
}
// Pages suivantes : jamais deux fois le même élément (une sortie en cours peut changer d'heure).
export function appendPage(shown: JournalItem[], page: JournalItem[]): JournalItem[] {
  const ids = new Set(shown.map((i) => i.id))
  return [...shown, ...page.filter((i) => !ids.has(i.id))]
}
// Prochaine relecture utile de la liste affichée (ms) : échéance d'une sortie du verrou en cours
// (NAR-253) ; SOS en cours (NAR-252) : toutes les 30 s (pris en charge ailleurs, annulé, fini).
export const SOS_REFRESH_MS = 30_000
export function nextOngoingEnd(items: JournalItem[], now = Date.now()): number | null {
  const ends = items.flatMap((i) => (i.kind === 'unlock' && i.ongoing && i.until ? [Date.parse(i.until)]
    : i.kind === 'sos' && !i.offline && i.status === 'active' ? [now + SOS_REFRESH_MS] : [])).filter(Number.isFinite)
  return ends.length ? Math.min(...ends) : null
}
export interface JournalToday { calls: number, blocked: number, messages: number, unlocks: number, sos: number }
// day : la date retenue par le serveur quand un jour est demandé (« today » compris, NAR-244).
// hours (NAR-290) : activité par heure de Madagascar du jour, toutes pages confondues (sos : SOS non annulés).
export interface JournalHour { h: number, n: number, sos: number }
export interface JournalPage { items: JournalItem[], next: string | null, today?: JournalToday, day?: string, hours?: JournalHour[] }

// counts : nombres du jour demandés (écran Journal, au premier chargement d'un enfant).
// day : un seul jour « AAAA-MM-JJ » (heure de Madagascar, NAR-233), ou « today » (le jour du serveur,
// NAR-244) ; les nombres sont alors les siens. Sans day : tous les jours (accueil).
export const getJournal = (childId: string, { kind = 'all', before, limit = 30, counts = false, day }: { kind?: JournalFilter, before?: string | null, limit?: number, counts?: boolean, day?: string } = {}) =>
  // include=sos (NAR-252) : cette app sait afficher les SOS dans « Tout » ; offline=1 (NAR-256) : et les SOS
  // restés hors ligne (jamais rendus aux bundles antérieurs ; paramètre à part, qu'un serveur antérieur ignore).
  api.get<JournalPage>(`/children/${encodeURIComponent(childId)}/journal?kind=${kind}&include=sos&offline=1&limit=${limit}${counts ? '&counts=1' : ''}${before ? `&before=${encodeURIComponent(before)}` : ''}${day ? `&day=${day}` : ''}`)

// Jours avec activité (NAR-290) : point sous les jours de la carte semaine et du calendrier ; sos : un SOS ce jour-là.
export interface JournalDay { day: string, sos: boolean }
export const getJournalDays = (childId: string, from: string, to: string) =>
  api.get<{ days: JournalDay[] }>(`/children/${encodeURIComponent(childId)}/journal/days?from=${from}&to=${to}`)
// Comptes d'usage (NAR-299) : sur 7 jours, messages par emplacement et appels par contact (avec le dernier) ;
// sur 12 jours de Madagascar, les jours où le téléphone s'est manifesté. Des nombres seulement.
export interface ChildUsage { messages: Record<string, number>, calls: { contactId: string, count: number, lastAt: string }[], activeDays: string[] }
export const getUsage = (childId: string) => api.get<ChildUsage>(`/children/${encodeURIComponent(childId)}/usage`)

// « La semaine de Rasoa » (NAR-311) : bilan du lundi au dimanche (jour de Madagascar), des nombres seulement.
// end : un jour de la semaine voulue ; sans lui, la semaine qui finit le dimanche le plus récent.
export interface WeekDay { day: string, count: number, sos: number }
export interface ChildWeek {
  start: string
  end: string
  days: WeekDay[]
  totals: { calls: number, messages: number, sos: number, sosHandled: number, blocked: number, unlocks: number }
  sosDays: string[]
  busiestDay: string | null
  favouriteSlot: QuickSlot | null
  unlockMinutes: number
}
export const getWeek = (childId: string, end?: string) =>
  api.get<ChildWeek>(`/children/${encodeURIComponent(childId)}/week${end ? `?end=${end}` : ''}`)
