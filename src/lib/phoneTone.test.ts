import { describe, expect, it } from 'vitest'
import { phoneTone } from './phoneTone'

const now = Date.parse('2026-12-12T09:00:00Z')
const base = { sos: false, parentOffline: false, alerts: [] as never[], lastSeenAt: now - 60_000, now }

describe('phoneTone', () => {
  it('vert en ligne, gris au-delà de 20 min', () => {
    expect(phoneTone(base)).toBe('on')
    expect(phoneTone({ ...base, lastSeenAt: now - 21 * 60_000 })).toBe('off')
  })
  it('orange pour batterie faible ou carte SIM absente, même vu récemment', () => {
    expect(phoneTone({ ...base, alerts: ['battery_low'] })).toBe('warn')
    expect(phoneTone({ ...base, alerts: ['sim_absent'] })).toBe('warn')
  })
  it('gris si le téléphone ne répond plus, si le parent est hors ligne ou si l’état n’est pas lu', () => {
    expect(phoneTone({ ...base, alerts: ['silent', 'battery_low'] })).toBe('off')
    expect(phoneTone({ ...base, parentOffline: true })).toBe('off')
    expect(phoneTone({ ...base, alerts: null })).toBe('off')
  })
  it('rouge pendant un SOS, avant tout le reste', () => {
    expect(phoneTone({ ...base, sos: true, parentOffline: true, alerts: ['silent'] })).toBe('sos')
  })
})
