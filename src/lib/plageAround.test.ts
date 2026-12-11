import { describe, expect, it } from 'vitest'
import { plageAround } from './plageAround'

const TZ = 'Indian/Antananarivo'
// Vendredi 11 décembre 2026, heure de Madagascar (UTC+3).
const at = (d: number, h: number, m = 0) => new Date(Date.UTC(2026, 11, d, h - 3, m))
const school = { label: 'École', days: 31, startMin: 480, endMin: 960 }
const homework = { label: 'Devoirs', days: 15, startMin: 1020, endMin: 1110 }

describe('plageAround', () => {
  it('vendredi 17:30 : école finie à 16:00, la prochaine est l’école lundi (3 jours)', () => {
    expect(plageAround(at(11, 17, 30), [school, homework], TZ)).toEqual({ ended: { label: 'École', endMin: 960 }, next: { label: 'École', startMin: 480, dayOffset: 3 } })
  })
  it('jeudi 19:00 : devoirs finis à 18:30, école demain', () => {
    expect(plageAround(at(10, 19), [school, homework], TZ)).toEqual({ ended: { label: 'Devoirs', endMin: 1110 }, next: { label: 'École', startMin: 480, dayOffset: 1 } })
  })
  it('jeudi 07:00 : rien de fini aujourd’hui, école tout à l’heure', () => {
    expect(plageAround(at(10, 7), [school], TZ)).toEqual({ ended: null, next: { label: 'École', startMin: 480, dayOffset: 0 } })
  })
  it('sans plage : rien', () => {
    expect(plageAround(at(10, 7), [], TZ)).toEqual({ ended: null, next: null })
  })
})
