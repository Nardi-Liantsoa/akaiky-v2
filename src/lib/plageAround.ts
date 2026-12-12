import { weekMinute, type ScheduleRule } from './schedule'

const DAY = 1440
const WEEK = 7 * DAY

// Carte de l'enfant hors plage (revue « Cartes enfants », 11/12/2026) : la dernière plage finie aujourd'hui
// (« école terminée à 16:00 ») et la prochaine qui commence (« École, demain à 08:00 »), dans le fuseau de la famille.
// Une plage qui traverse minuit finit le lendemain. `dayOffset` : 0 aujourd'hui, 1 demain…
export interface PlageAround {
  ended: { label: string, endMin: number } | null
  next: { label: string, startMin: number, dayOffset: number } | null
  // Plages qui commencent encore aujourd'hui après la prochaine (« +3 aujourd'hui », revue du 12/12/2026).
  laterToday: number
}

export function plageAround(now: Date, rules: readonly ScheduleRule[], timeZone: string): PlageAround {
  const at = weekMinute(now, timeZone)
  const today = Math.floor(at / DAY)
  let ended: PlageAround['ended'] = null
  let endedAt = -1
  let next: PlageAround['next'] = null
  let nextIn = Infinity
  let startsToday = 0
  for (const r of rules) {
    const length = ((r.endMin - r.startMin + DAY) % DAY) || DAY
    for (let d = 0; d < 7; d++) {
      if (!(r.days & (1 << d))) continue
      const start = d * DAY + r.startMin
      if (d === today && start > at) startsToday++
      // Fin la plus récente avant maintenant, aujourd'hui seulement (semaine circulaire).
      const end = (start + length) % WEEK
      const sinceEnd = (at - end + WEEK) % WEEK
      if (sinceEnd > 0 && Math.floor(end / DAY) === today && sinceEnd <= at % DAY && end > endedAt) { ended = { label: r.label, endMin: end % DAY }; endedAt = end }
      // Prochain début après maintenant (au plus une semaine).
      const until = (start - at + WEEK) % WEEK
      if (until > 0 && until < nextIn) { nextIn = until; next = { label: r.label, startMin: r.startMin, dayOffset: Math.floor((at % DAY + until) / DAY) } }
    }
  }
  const laterToday = Math.max(0, startsToday - (next && next.dayOffset === 0 ? 1 : 0))
  return { ended, next, laterToday }
}

// Plages en cours en même temps (retour du 12/12/2026) : celle qui continue après la fin de la première (ordre du parent)
// prend le relais, « Ensuite : Repos jusqu'à 17:45 ». La première qui finit après elle ; null sinon.
export function continuesAfter<T extends ScheduleRule>(now: Date, running: readonly T[], timeZone: string): T | null {
  const [first, ...others] = running
  if (!first) return null
  const m = weekMinute(now, timeZone) % DAY
  const left = (r: ScheduleRule) => (r.endMin - m + DAY) % DAY
  return others.filter((r) => left(r) > left(first)).sort((a, b) => left(a) - left(b))[0] ?? null
}
