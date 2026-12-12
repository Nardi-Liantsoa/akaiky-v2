import { describe, expect, it } from 'vitest'
import { dayView } from './scheduleDay'

const TZ = 'Indian/Antananarivo'
// Samedi 12 décembre 2026, heure de Madagascar (UTC+3).
const at = (h: number, m = 0) => new Date(Date.UTC(2026, 11, 12, h - 3, m))
const r = (label: string, days: number, startMin: number, endMin: number, enabled = true) => ({ label, days, startMin, endMin, enabled })
const nuit = r('Nuit', 127, 1260, 390, false)
const ecole = r('École', 31, 480, 960)
const piscineVen = r('Piscine', 16, 900, 960)
const piscine = r('Piscine', 32, 690, 900)
const sport = r('Sport', 32, 780, 1020)
const repos = r('Repos', 32, 960, 1065)
const all = [nuit, ecole, piscineVen, piscine, sport, repos]

describe('dayView', () => {
  it('samedi 16:31 (maquette « liste améliorée ») : Piscine terminée, Sport en cours en avant, Repos en cours ; chevauchements', () => {
    const v = dayView(at(16, 31), all, TZ)
    expect(v.today.map((x) => [x.s.label, x.phase])).toEqual([['Piscine', 'done'], ['Sport', 'now'], ['Repos', 'now']])
    expect(v.today[0].overlap).toBeNull()
    expect(v.today[1].overlap).toEqual({ label: 'Piscine', from: 780, to: 900 })
    expect(v.today[2].overlap).toEqual({ label: 'Sport', from: 960, to: 1020 })
    expect(v.others).toEqual([nuit, ecole, piscineVen])
    expect(v.primary).toBe(sport)
    // Repos continue après Sport : il prend le relais à 17:00 ; libre dès 17:45.
    expect(v.upcoming).toEqual([{ s: repos, at: 1020, relay: true }])
    expect(v.freeFrom).toBe(1065)
  })
  it('plusieurs à venir (horloge v4) : dans l’ordre des heures', () => {
    const devoirs = r('Devoirs', 32, 1050, 1110), diner = r('Dîner', 32, 1140, 1200)
    const v = dayView(at(16, 22), [sport, diner, devoirs], TZ)
    expect(v.upcoming.map((u) => [u.s.label, u.at])).toEqual([['Devoirs', 1050], ['Dîner', 1140]])
  })
  it('rien aujourd’hui (horloge v5) : liste du jour vide, rien en cours', () => {
    const v = dayView(at(16, 22), [ecole], TZ)
    expect(v.today).toEqual([])
    expect(v.primary).toBeNull()
    expect(v.upcoming).toEqual([])
    expect(v.freeFrom).toBeNull()
  })
  it('une seule (horloge v6) : rien ensuite, libre dès 17:00', () => {
    const v = dayView(at(16, 22), [sport], TZ)
    expect(v.upcoming).toEqual([])
    expect(v.freeFrom).toBe(1020)
  })
})
