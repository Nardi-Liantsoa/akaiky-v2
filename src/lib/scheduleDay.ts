import { activeWindow, weekMinute, type ScheduleRule } from './schedule'

const DAY = 1440

// Écran « Horaires » (maquettes « liste améliorée » et « horloge v4 à v6 », 12/12/2026), jour de la famille :
// les plages actives aujourd'hui dans l'ordre des heures, chacune terminée, en cours ou à venir, et la plage plus
// ancienne qu'elle chevauche ; la plage en cours mise en avant (la première commencée) ; ce qui vient ensuite (une plage
// en cours qui continue après elle prend le relais, puis celles qui commencent plus tard) ; l'heure où tout est fini.
export type Phase = 'done' | 'now' | 'later'
export interface DayRow<T> { s: T, phase: Phase, overlap: { label: string, from: number, to: number } | null }
export interface Upcoming<T> { s: T, at: number, relay: boolean }
export interface DayView<T> {
  day: number
  minute: number
  today: DayRow<T>[]
  others: T[]
  primary: T | null
  upcoming: Upcoming<T>[]
  freeFrom: number | null
}

const endOf = (r: ScheduleRule) => (r.endMin > r.startMin ? r.endMin : r.endMin + DAY)

export function dayView<T extends ScheduleRule & { enabled: boolean }>(now: Date, rules: readonly T[], timeZone: string): DayView<T> {
  const week = weekMinute(now, timeZone)
  const day = Math.floor(week / DAY) % 7
  const minute = week % DAY
  const todayRules = rules.filter((r) => r.enabled && r.days & (1 << day)).sort((a, b) => a.startMin - b.startMin)
  const phase = (r: T): Phase => {
    if (activeWindow(now, [r], timeZone)) return 'now'
    return r.endMin > r.startMin ? (minute >= r.endMin ? 'done' : 'later') : (minute < r.startMin ? 'later' : 'done')
  }
  const today = todayRules.map((s, i) => {
    let overlap: DayRow<T>['overlap'] = null
    for (let j = i - 1; j >= 0 && !overlap; j--) {
      const o = todayRules[j], from = Math.max(o.startMin, s.startMin), to = Math.min(endOf(o), endOf(s))
      if (from < to) overlap = { label: o.label, from, to: to % DAY }
    }
    return { s, phase: phase(s), overlap }
  })
  const running = today.filter((r) => r.phase === 'now').map((r) => r.s)
  const primary = running[0] ?? null
  const left = (r: ScheduleRule) => (r.endMin - minute + DAY) % DAY
  const upcoming: Upcoming<T>[] = []
  if (primary) {
    const relay = running.slice(1).filter((r) => left(r) > left(primary)).sort((a, b) => left(a) - left(b))[0]
    if (relay) upcoming.push({ s: relay, at: primary.endMin, relay: true })
  }
  for (const r of today) if (r.phase === 'later') upcoming.push({ s: r.s, at: r.s.startMin, relay: false })
  const last = running.length ? running.reduce((a, b) => (left(b) > left(a) ? b : a)) : null
  return {
    day, minute, today, primary, upcoming,
    others: rules.filter((r) => !todayRules.includes(r)),
    freeFrom: last ? last.endMin : null
  }
}
