import { dayKey } from './format'

// Jour du journal (NAR-233) : clé « AAAA-MM-JJ » à l'heure de Madagascar (celle du serveur et
// des nombres du jour). Calculs sur la clé, à midi UTC : jamais de décalage d'heure d'été ni de
// minuit qui fait sauter un jour.
export const JOURNAL_DAYS = 90 // durée de conservation du journal (NAR-153)

const noon = (key: string) => new Date(`${key}T12:00:00Z`)
// Date à afficher pour une clé (midi à Madagascar : le bon jour quel que soit le fuseau).
export const dayDate = (key: string) => new Date(`${key}T09:00:00Z`)

export function shiftDay(key: string, days: number): string {
  const d = noon(key)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

// Bornes du sélecteur : aujourd'hui au plus tard, 89 jours avant au plus tôt (90 jours en tout).
export function dayBounds(now: Date | string = new Date()): { min: string, max: string } {
  const max = typeof now === 'string' ? now : dayKey(now)
  return { min: shiftDay(max, -(JOURNAL_DAYS - 1)), max }
}

// Nom d'un jour, le même pour le sélecteur et la liste : « Aujourd'hui », « Hier », sinon la date.
export function dayName(key: string, todayKey: string, names: { today: string, yesterday: string }, long: (d: Date) => string): string {
  if (key === todayKey) return names.today
  if (key === shiftDay(todayKey, -1)) return names.yesterday
  return long(dayDate(key))
}

// Nom affiché avec la date (maquette page 3) : « Aujourd'hui, 10 décembre », « Hier, 9 décembre » ;
// un autre jour garde sa date longue.
export function dayLabel(key: string, todayKey: string, names: { today: string, yesterday: string }, long: (d: Date) => string, short: (d: Date) => string): string {
  const name = dayName(key, todayKey, names, long)
  return key === todayKey || key === shiftDay(todayKey, -1) ? `${name}, ${short(dayDate(key))}` : name
}

// Clé lue d'un champ date : valide et dans les bornes, sinon null (entrée non fiable).
export function clampDay(raw: string, now: Date | string = new Date()): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || noon(raw).toISOString().slice(0, 10) !== raw) return null
  const { min, max } = dayBounds(now)
  return raw < min || raw > max ? null : raw
}



// Semaine de la carte du journal (« Journal plus vivant », NAR-290) : lundi à dimanche du jour choisi ;
// si elle déborde sur l'avenir, les 7 jours qui finissent aujourd'hui (on ne montre jamais demain).
export function weekDays(selected: string, todayKey: string): string[] {
  const weekday = (noon(selected).getUTCDay() + 6) % 7
  // Toujours du lundi au dimanche (maquette du 12/12/2026) : les jours à venir sont affichés, grisés.
  void todayKey
  const start = shiftDay(selected, -weekday)
  return Array.from({ length: 7 }, (_, i) => shiftDay(start, i))
}

// Grille d'un mois (« AAAA-MM ») de la feuille « Choisir une date », semaine commençant le lundi :
// null pour les cases vides avant le 1er.
export function monthGrid(month: string): (string | null)[] {
  const first = `${month}-01`
  const lead = (noon(first).getUTCDay() + 6) % 7
  const out: (string | null)[] = Array.from({ length: lead }, () => null)
  for (let d = first; d.startsWith(month); d = shiftDay(d, 1)) out.push(d)
  return out
}

export const shiftMonth = (month: string, by: number): string => {
  const d = new Date(`${month}-15T12:00:00Z`)
  d.setUTCMonth(d.getUTCMonth() + by)
  return d.toISOString().slice(0, 7)
}

// Heure à Madagascar (UTC+3, sans heure d'été) d'un instant ISO.
export const mgHour = (iso: string): number => (new Date(iso).getUTCHours() + 3) % 24

// Moment de la journée d'un événement : nuit (0–5 h), matin (5–12 h), après-midi (12–17 h), soir (17–24 h ; maquette :
// 17:45 est le soir).
export type DayPart = 'night' | 'morning' | 'afternoon' | 'evening'
export function dayPart(iso: string): DayPart {
  const h = mgHour(iso)
  return h < 5 ? 'night' : h < 12 ? 'morning' : h < 17 ? 'afternoon' : 'evening'
}
