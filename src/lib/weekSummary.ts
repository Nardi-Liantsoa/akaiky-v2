import type { ChildWeek } from '../api/journal'
import type { Messages } from '../i18n/messages'
import { TZ } from './format'
import { weekMinute } from './schedule'

// « La semaine de Rasoa » (NAR-311, canvas « Encore plus loin », board F) : règles pures de la carte de l'accueil
// et de l'écran « Sa semaine ».

const DAY = 1440
// Carte affichée en tête de l'accueil le dimanche à partir de 18:00 et le lundi jusqu'à midi (heure de Madagascar),
// puis rangée : jamais de notification.
export function weekCardVisible(now: Date, timeZone: string = TZ): boolean {
  const m = weekMinute(now, timeZone)
  return m >= 6 * DAY + 18 * 60 || m < 12 * 60
}

// Nom du jour (« Jeudi ») d'une clé « AAAA-MM-JJ » : les noms du catalogue, lundi en premier.
export function weekdayName(key: string, names: readonly string[]): string {
  const d = new Date(`${key}T12:00:00Z`)
  return Number.isNaN(d.getTime()) ? '' : names[(d.getUTCDay() + 6) % 7]
}
export const dayNumber = (key: string) => Number(key.slice(8, 10))
// Jour « AAAA-MM-JJ » lu dans l'adresse (?end=) : entrée non fiable, gardée seulement si la date existe.
export function parseDayKey(raw: unknown): string | null {
  const v = Array.isArray(raw) ? raw[0] : raw
  if (typeof v !== 'string' || !/^2\d{3}-\d{2}-\d{2}$/.test(v)) return null
  const d = new Date(`${v}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v ? v : null
}

// Sept barres : hauteur relative au jour le plus actif (10 % au moins, pour garder la place du jour), teinte :
// jour d'un SOS en rouge, jour le plus actif en vert foncé, puis deux verts selon l'activité, gris sans rien.
export type BarTone = 'none' | 'low' | 'mid' | 'top' | 'sos'
export function weekBars(week: ChildWeek): { day: string, count: number, pct: number, tone: BarTone }[] {
  const max = Math.max(0, ...week.days.map((d) => d.count))
  return week.days.map((d) => {
    const pct = max ? Math.max(10, Math.round((d.count / max) * 100)) : 10
    const tone: BarTone = d.sos > 0 ? 'sos' : !d.count ? 'none' : d.day === week.busiestDay ? 'top' : d.count * 2 >= max ? 'mid' : 'low'
    return { day: d.day, count: d.count, pct, tone }
  })
}

// Une phrase (« Une semaine calme. Un SOS jeudi, pris en charge. ») : l'allure de la semaine, puis ce qui compte
// (les SOS ; sans SOS, les appels bloqués).
export const BUSY_FROM = 40
export function weekSentence(week: ChildWeek, t: Messages): string {
  const w = t.week
  const total = week.days.reduce((n, d) => n + d.count, 0)
  const parts = [total === 0 ? w.empty : total >= BUSY_FROM ? w.busy : w.calm]
  const { sos, sosHandled, blocked } = week.totals
  if (sos === 1) {
    const day = weekdayName(week.sosDays[0] ?? '', t.schedules.dayNames)
    parts.push(sosHandled ? w.sosOneHandled(day) : w.sosOneMissed(day))
  } else if (sos > 1) parts.push(w.sosMany(sos))
  else if (blocked > 0) parts.push(w.blocked(blocked))
  return parts.join(' ')
}

// Jour vers lequel mène « Voir le journal du … » : le dernier jour d'un SOS, sinon le jour le plus actif.
export const weekFocusDay = (week: ChildWeek): string | null => week.sosDays.at(-1) ?? week.busiestDay
