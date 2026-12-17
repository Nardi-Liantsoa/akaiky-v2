import { describe, expect, it } from 'vitest'
import { canAskGuard, canPin, guardOff, isPartial, nextStep, partialBadge, protectionSteps, requiredLeft, showProtect } from './lockGuard'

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

const state = (over = {}) => ({
  deviceOwner: false, armed: false, locked: false, mode: 'partial' as const,
  sdk: 34, home: true, guard: true, admin: true, permissions: true, battery: true, ...over,
})
const roles = { available: true, held: true, incomingActive: true, outgoingActive: true, redirectionAvailable: true, redirectionHeld: true }

describe('mode simple (NAR-317)', () => {
  it('reconnu au champ mode, jamais pour une coque antérieure', () => {
    expect(isPartial(status({ mode: 'partial' }))).toBe(true)
    expect(isPartial(status({ mode: 'full' }))).toBe(false)
    expect(isPartial(status())).toBe(false)
    expect(isPartial(null)).toBe(false)
  })
  it('assistant proposé téléphone ouvert seulement', () => {
    expect(showProtect(status({ mode: 'partial', armed: false }), true)).toBe(true)
    expect(showProtect(status({ mode: 'partial', armed: true, unlockedUntil: 1 }), true)).toBe(true)
    expect(showProtect(status({ mode: 'partial', armed: true }), true)).toBe(false)
    expect(showProtect(status({ mode: 'partial', armed: false }), false)).toBe(false)
    expect(showProtect(status({ mode: 'full', armed: false }), true)).toBe(false)
  })
  it('badge « Protection partielle » verrou posé', () => {
    expect(partialBadge(status({ mode: 'partial', armed: true }))).toBe(true)
    expect(partialBadge(status({ mode: 'partial', armed: true, unlockedUntil: 1 }))).toBe(false)
    expect(partialBadge(status({ mode: 'partial', armed: false }))).toBe(false)
    expect(partialBadge(status({ armed: true }))).toBe(false)
  })
})

describe('protectionSteps', () => {
  it('sept étapes sur Android 13+, six avant', () => {
    expect(protectionSteps(state(), roles).map((s) => s.id)).toEqual(['home', 'guard', 'restricted', 'admin', 'permissions', 'battery', 'roles'])
    expect(protectionSteps(state({ sdk: 30 }), roles).map((s) => s.id)).toEqual(['home', 'guard', 'admin', 'permissions', 'battery', 'roles'])
  })
  it('cochées d’après l’état réel', () => {
    const steps = protectionSteps(state({ home: false, guard: false, restricted: false }), { ...roles, incomingActive: false })
    expect(steps.filter((s) => !s.done).map((s) => s.id)).toEqual(['home', 'guard', 'restricted', 'roles'])
    expect(protectionSteps(state({ guard: true, restricted: false }), roles).find((s) => s.id === 'restricted')?.done).toBe(true)
    expect(protectionSteps(null, null).every((s) => !s.done)).toBe(true)
  })
  it('la garde d’abord ; paramètres restreints après un essai de la garde resté sans effet', () => {
    expect(nextStep(protectionSteps(state({ home: false, guard: false }), roles))).toBe('home')
    expect(nextStep(protectionSteps(state({ guard: false }), roles))).toBe('guard')
    expect(nextStep(protectionSteps(state({ guard: false }), roles), true)).toBe('restricted')
    expect(nextStep(protectionSteps(state({ guard: false, sdk: 30 }), roles), true)).toBe('guard')
    expect(nextStep(protectionSteps(state(), roles))).toBeNull()
  })
  it('épinglage permis dès le code parent connu ; étapes conseillées manquantes comptées', () => {
    expect(requiredLeft(protectionSteps(state({ battery: false }), roles))).toBe(0)
    expect(requiredLeft(protectionSteps(state({ admin: false }), { ...roles, outgoingActive: false }))).toBe(2)
    expect(canPin(true)).toBe(true)
    expect(canPin(false)).toBe(false)
  })
})
