import { describe, expect, it } from 'vitest'
import { dayPart, mgHour, monthGrid, shiftMonth, weekDays } from './journalDay'

describe('weekDays', () => {
  it('lundi à dimanche du jour choisi', () => {
    expect(weekDays('2026-12-02', '2026-12-11')).toEqual(['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06'])
  })
  it('semaine en cours : du lundi au dimanche, jours à venir compris', () => {
    expect(weekDays('2026-12-10', '2026-12-12')).toEqual(['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13'])
  })
  it('dimanche aujourd’hui : la semaine entière', () => {
    expect(weekDays('2026-12-13', '2026-12-13')[0]).toBe('2026-12-07')
  })
})

describe('monthGrid', () => {
  it('décembre 2026 commence un mardi : une case vide, 31 jours', () => {
    const g = monthGrid('2026-12')
    expect(g[0]).toBeNull()
    expect(g[1]).toBe('2026-12-01')
    expect(g.filter(Boolean)).toHaveLength(31)
  })
  it('mois voisins', () => {
    expect(shiftMonth('2026-12', 1)).toBe('2027-01')
    expect(shiftMonth('2026-03', -1)).toBe('2026-02')
  })
})

describe('moments', () => {
  it('heure de Madagascar et moment de la journée', () => {
    expect(mgHour('2026-12-02T15:20:00Z')).toBe(18)
    expect(dayPart('2026-12-02T15:20:00Z')).toBe('evening')
    expect(dayPart('2026-12-02T06:22:00Z')).toBe('morning')
    expect(dayPart('2026-12-02T09:00:00Z')).toBe('afternoon')
    expect(dayPart('2026-12-01T22:00:00Z')).toBe('night')
    expect(dayPart('2026-12-02T14:45:00Z')).toBe('evening')
    expect(dayPart('2026-12-02T13:59:00Z')).toBe('afternoon')
  })
})
