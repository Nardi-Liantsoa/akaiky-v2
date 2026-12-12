import { describe, expect, it } from 'vitest'
import { continuesAfter, plageAround } from './plageAround'

const TZ = 'Indian/Antananarivo'
// Vendredi 11 décembre 2026, heure de Madagascar (UTC+3).
const at = (d: number, h: number, m = 0) => new Date(Date.UTC(2026, 11, d, h - 3, m))
const school = { label: 'École', days: 31, startMin: 480, endMin: 960 }
const homework = { label: 'Devoirs', days: 15, startMin: 1020, endMin: 1110 }

describe('plageAround', () => {
  it('vendredi 17:30 : école finie à 16:00, la prochaine est l’école lundi (3 jours)', () => {
    expect(plageAround(at(11, 17, 30), [school, homework], TZ)).toEqual({ ended: { label: 'École', endMin: 960 }, next: { label: 'École', startMin: 480, dayOffset: 3 }, laterToday: 0 })
  })
  it('jeudi 19:00 : devoirs finis à 18:30, école demain', () => {
    expect(plageAround(at(10, 19), [school, homework], TZ)).toEqual({ ended: { label: 'Devoirs', endMin: 1110 }, next: { label: 'École', startMin: 480, dayOffset: 1 }, laterToday: 0 })
  })
  it('jeudi 07:00 : rien de fini aujourd’hui, école tout à l’heure', () => {
    expect(plageAround(at(10, 7), [school], TZ)).toEqual({ ended: null, next: { label: 'École', startMin: 480, dayOffset: 0 }, laterToday: 0 })
  })
  // Revue du 12/12/2026 : pendant « Sport » (13:00–17:00), ensuite Piano 17:30, puis encore trois plages aujourd'hui.
  it('jeudi 15:40 : ensuite Piano à 17:30, +3 aujourd’hui', () => {
    const every = 127
    const rules = [
      { label: 'Sport', days: every, startMin: 780, endMin: 1020 }, { label: 'Piano', days: every, startMin: 1050, endMin: 1110 },
      { label: 'Devoirs', days: every, startMin: 1110, endMin: 1170 }, { label: 'Repas', days: every, startMin: 1170, endMin: 1230 },
      { label: 'Dodo', days: every, startMin: 1260, endMin: 390 }
    ]
    const r = plageAround(at(10, 15, 40), rules, TZ)
    expect(r.next).toEqual({ label: 'Piano', startMin: 1050, dayOffset: 0 })
    expect(r.laterToday).toBe(3)
  })
  it('sans plage : rien', () => {
    expect(plageAround(at(10, 7), [], TZ)).toEqual({ ended: null, next: null, laterToday: 0 })
  })
  it('samedi 16:18 : Sport (jusqu’à 17:00) et Repos (jusqu’à 17:45) en même temps, Repos prend le relais', () => {
    const sport = { label: 'Sport', days: 32, startMin: 780, endMin: 1020 }
    const repos = { label: 'Repos', days: 32, startMin: 960, endMin: 1065 }
    expect(continuesAfter(at(12, 16, 18), [sport, repos], TZ)).toBe(repos)
    expect(continuesAfter(at(12, 16, 18), [repos, sport], TZ)).toBe(null)
    expect(continuesAfter(at(12, 16, 18), [sport], TZ)).toBe(null)
  })
})
