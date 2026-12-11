import { describe, expect, it } from 'vitest'
import type { ChildWeek } from '../api/journal'
import { MESSAGES } from '../i18n/messages'
import { dayNumber, parseDayKey, weekBars, weekCardVisible, weekdayName, weekFocusDay, weekSentence } from './weekSummary'

const t = MESSAGES.fr
// Semaine du board : lundi 7 au dimanche 13 décembre 2026, un SOS jeudi, vendredi le plus actif.
const days = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13']
const week = (over: Partial<ChildWeek> = {}): ChildWeek => ({
  start: days[0],
  end: days[6],
  days: days.map((day, i) => ({ day, count: [3, 5, 0, 7, 10, 0, 0][i], sos: i === 3 ? 1 : 0 })),
  totals: { calls: 2, messages: 1, sos: 1, sosHandled: 1, blocked: 1, unlocks: 1 },
  sosDays: [days[3]],
  busiestDay: days[4],
  favouriteSlot: 1,
  unlockMinutes: 10,
  ...over
})
// Heure de Madagascar (UTC+3) : 2026-12-13 est un dimanche.
const at = (day: string, hh: number, mm = 0) => new Date(Date.parse(`${day}T00:00:00Z`) + ((hh - 3) * 60 + mm) * 60_000)

describe('weekCardVisible', () => {
  it('le dimanche dès 18:00 et le lundi jusqu’à midi, heure de Madagascar', () => {
    expect(weekCardVisible(at('2026-12-13', 17, 59))).toBe(false)
    expect(weekCardVisible(at('2026-12-13', 18))).toBe(true)
    expect(weekCardVisible(at('2026-12-13', 23, 59))).toBe(true)
    expect(weekCardVisible(at('2026-12-14', 0, 10))).toBe(true)
    expect(weekCardVisible(at('2026-12-14', 11, 59))).toBe(true)
    expect(weekCardVisible(at('2026-12-14', 12))).toBe(false)
    expect(weekCardVisible(at('2026-12-10', 19))).toBe(false)
  })
})

describe('weekSentence', () => {
  it('semaine calme avec un SOS pris en charge (board F)', () => {
    expect(weekSentence(week(), t)).toBe('Une semaine calme. Un SOS jeudi, pris en charge.')
  })
  it('SOS sans prise en charge, plusieurs SOS', () => {
    expect(weekSentence(week({ totals: { ...week().totals, sosHandled: 0 } }), t)).toBe('Une semaine calme. Un SOS jeudi, sans prise en charge.')
    expect(weekSentence(week({ totals: { ...week().totals, sos: 2, sosHandled: 2 }, sosDays: [days[1], days[3]] }), t)).toBe('Une semaine calme. 2 SOS cette semaine.')
  })
  it('sans SOS : les appels bloqués ; rien du tout ; semaine chargée', () => {
    const noSos = { ...week().totals, sos: 0, sosHandled: 0, blocked: 2 }
    expect(weekSentence(week({ totals: noSos, sosDays: [] }), t)).toBe('Une semaine calme. 2 appels bloqués.')
    expect(weekSentence(week({ days: days.map((day) => ({ day, count: 0, sos: 0 })), totals: { calls: 0, messages: 0, sos: 0, sosHandled: 0, blocked: 0, unlocks: 0 }, sosDays: [] }), t)).toBe('Une semaine sans activité.')
    expect(weekSentence(week({ days: days.map((day) => ({ day, count: 10, sos: 0 })), totals: { ...noSos, blocked: 0 }, sosDays: [] }), t)).toBe('Une semaine bien remplie.')
  })
})

describe('weekBars', () => {
  it('hauteurs relatives au jour le plus actif, 10 % au moins ; SOS en rouge, jour le plus actif en vert foncé', () => {
    const bars = weekBars(week())
    expect(bars.map((b) => b.pct)).toEqual([30, 50, 10, 70, 100, 10, 10])
    expect(bars.map((b) => b.tone)).toEqual(['low', 'mid', 'none', 'sos', 'top', 'none', 'none'])
  })
  it('semaine vide : sept barres au plancher', () => {
    expect(weekBars(week({ days: days.map((day) => ({ day, count: 0, sos: 0 })), busiestDay: null })).every((b) => b.pct === 10 && b.tone === 'none')).toBe(true)
  })
})

describe('jours', () => {
  it('nom et numéro du jour, jour visé par « Voir le journal »', () => {
    expect(weekdayName('2026-12-10', t.schedules.dayNames)).toBe('Jeudi')
    expect(weekdayName('2026-12-13', MESSAGES.mg.schedules.dayNames)).toBe('Alahady')
    expect(dayNumber('2026-12-07')).toBe(7)
    expect(weekFocusDay(week())).toBe(days[3])
    expect(weekFocusDay(week({ sosDays: [] }))).toBe(days[4])
    expect(weekFocusDay(week({ sosDays: [], busiestDay: null }))).toBe(null)
  })
})

describe('parseDayKey', () => {
  it('garde une date qui existe, refuse le reste', () => {
    expect(parseDayKey('2026-12-13')).toBe('2026-12-13')
    expect(parseDayKey(['2026-12-13'])).toBe('2026-12-13')
    expect(parseDayKey('2026-02-30')).toBe(null)
    expect(parseDayKey('demain')).toBe(null)
    expect(parseDayKey(undefined)).toBe(null)
  })
})
