import { describe, expect, it } from 'vitest'
import { phoneState, phoneTone } from './phoneTone'

const now = Date.parse('2026-12-12T09:00:00Z')
const base = { sos: false, parentOffline: false, alerts: [] as never[], lastSeenAt: now - 60_000, now, batteryPct: 64, charging: false }
const min = (n: number) => now - n * 60_000

describe('phoneState', () => {
  it('tout va bien en ligne', () => {
    expect(phoneState(base)).toEqual({ state: 'ok', extra: [] })
    expect(phoneTone(base)).toBe('on')
  })
  it('batterie faible d’après l’alerte du serveur ; en charge à 15–19 % ; carte SIM en plus', () => {
    expect(phoneState({ ...base, alerts: ['battery_low'], batteryPct: 12 }).state).toBe('battery')
    expect(phoneState({ ...base, alerts: ['battery_low'], batteryPct: 17, charging: true }).state).toBe('charging')
    expect(phoneState({ ...base, alerts: ['battery_low'], batteryPct: 17 }).state).toBe('battery')
    expect(phoneState({ ...base, alerts: ['battery_low', 'sim_absent'], batteryPct: 9 })).toEqual({ state: 'battery', extra: ['sim'] })
    expect(phoneState({ ...base, alerts: ['sim_absent'] }).state).toBe('sim')
    expect(phoneTone({ ...base, alerts: ['sim_absent'] })).toBe('warn')
  })
  it('silence : pas de signal (20–60 min), sans nouvelles (≥ 60 min ou alerte), sans doute éteint (batterie < 5 %)', () => {
    expect(phoneState({ ...base, lastSeenAt: min(34) }).state).toBe('quiet')
    expect(phoneState({ ...base, lastSeenAt: min(72) }).state).toBe('lost')
    expect(phoneState({ ...base, alerts: ['silent'], lastSeenAt: min(30) }).state).toBe('lost')
    expect(phoneState({ ...base, lastSeenAt: min(30), batteryPct: 3 }).state).toBe('dead')
    expect(phoneTone({ ...base, lastSeenAt: min(72) })).toBe('lost')
    expect(phoneTone({ ...base, lastSeenAt: min(34) })).toBe('off')
  })
  it('SOS avant tout, puis parent hors ligne, puis état non lu', () => {
    expect(phoneState({ ...base, sos: true, parentOffline: true }).state).toBe('sos')
    expect(phoneState({ ...base, parentOffline: true, alerts: ['silent'] }).state).toBe('parentOffline')
    expect(phoneState({ ...base, alerts: null }).state).toBe('unknown')
  })
})

describe('protection partielle : injoignable (NAR-318)', () => {
  it('unreachable vaut le silence, même vu il y a une minute', () => {
    expect(phoneState({ ...base, alerts: ['unreachable'] }).state).toBe('lost')
    expect(phoneState({ ...base, alerts: ['unreachable'], batteryPct: 3 }).state).toBe('dead')
    expect(phoneTone({ ...base, alerts: ['unreachable'] })).toBe('lost')
  })
})
