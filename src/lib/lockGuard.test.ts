import { describe, expect, it } from 'vitest'
import { canAskGuard, guardOff } from './lockGuard'

const status = (over = {}) => ({ deviceOwner: true, armed: true, locked: true, guardEnabled: false, ...over })

describe('guardOff', () => {
  it('garde inactive sur un téléphone appairé en Device Owner', () => {
    expect(guardOff(status(), true)).toBe(true)
    expect(guardOff(status({ guardEnabled: true }), true)).toBe(false)
  })
  it('rien à dire : pas appairé, pas Device Owner, état inconnu ou coque antérieure', () => {
    expect(guardOff(status(), false)).toBe(false)
    expect(guardOff(status({ deviceOwner: false }), true)).toBe(false)
    expect(guardOff(null, true)).toBe(false)
    expect(guardOff(status({ guardEnabled: undefined }), true)).toBe(false)
  })
})

describe('canAskGuard', () => {
  it('proposée avant l’armement ou pendant la sortie, jamais verrou posé', () => {
    expect(canAskGuard(true, false, false)).toBe(true)
    expect(canAskGuard(true, true, true)).toBe(true)
    expect(canAskGuard(true, true, false)).toBe(false)
    expect(canAskGuard(false, false, false)).toBe(false)
  })
})
