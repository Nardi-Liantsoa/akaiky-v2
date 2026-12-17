import { describe, expect, it } from 'vitest'
import { androidRelease, canAskGuard, canPin, guardOff, guardPhases, isPartial, nextStep, partialBadge, permRows, protectionSteps, showProtect } from './lockGuard'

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

const P = (over = {}) => ({ deviceOwner: false, armed: false, locked: false, mode: 'partial' as const, sdk: 34, home: false, guard: false, admin: false, permissions: false, battery: false, ...over })
const ROLES = { available: true, held: true, redirectionAvailable: true, redirectionHeld: true }

describe('protectionSteps (NAR-330)', () => {
  it('Android 13+ : sept étapes avec les paramètres restreints ; Android 12 et avant : six', () => {
    expect(protectionSteps(P(), ROLES).map((s) => s.id)).toEqual(['home', 'guard', 'restricted', 'admin', 'permissions', 'pin', 'battery'])
    expect(protectionSteps(P({ sdk: 32 }), ROLES).map((s) => s.id)).toEqual(['home', 'guard', 'admin', 'permissions', 'pin', 'battery'])
    expect(protectionSteps(P({ sdk: 31 }), ROLES).map((s) => s.n)).toEqual([1, 2, 3, 4, 5, 6])
  })
  it('cochées d’après l’état réel : restreints faits avec la garde, épinglage = verrou armé, permissions = groupes et filtre', () => {
    const done = (p: object, s: object | null = ROLES) => protectionSteps(P(p), s as never).filter((x) => x.done).map((x) => x.id)
    expect(done({ guard: true })).toEqual(['guard', 'restricted'])
    expect(done({ restricted: true })).toEqual(['restricted'])
    expect(done({ armed: true })).toEqual(['pin'])
    expect(done({ permissions: true })).toEqual(['permissions'])
    expect(done({ permissions: true }, { ...ROLES, held: false })).toEqual([])
    // Filtrage illisible ou impossible à demander : les permissions seules suffisent.
    expect(done({ permissions: true }, null)).toEqual(['permissions'])
    expect(done({ permissions: true }, { available: false, held: false, incomingActive: false })).toEqual(['permissions'])
  })
  it('prochaine : la première à faire, l’épinglage en dernier', () => {
    expect(nextStep(protectionSteps(P(), ROLES))).toBe('home')
    expect(nextStep(protectionSteps(P({ home: true }), ROLES))).toBe('guard')
    expect(nextStep(protectionSteps(P({ home: true, guard: true, admin: true, permissions: true }), ROLES))).toBe('battery')
    expect(nextStep(protectionSteps(P({ home: true, guard: true, admin: true, permissions: true, battery: true }), ROLES))).toBe('pin')
    expect(nextStep(protectionSteps(P({ home: true, guard: true, admin: true, permissions: true, battery: true, armed: true }), ROLES))).toBeNull()
  })
})

describe('guardPhases (Android 13+, 3 temps)', () => {
  it('essayer, autoriser, activer : cochés d’après l’état relu et l’essai retenu', () => {
    expect(guardPhases(P(), false).current).toBe(1)
    expect(guardPhases(P(), true).current).toBe(2)
    expect(guardPhases(P({ restricted: true }), false)).toEqual({ tried: true, allowed: true, active: false, current: 3 })
    expect(guardPhases(P({ guard: true }), false)).toEqual({ tried: true, allowed: true, active: true, current: null })
  })
})

describe('permRows', () => {
  it('une ligne par groupe du natif, puis le filtrage des appels sur 10+ ; coque antérieure : aucune', () => {
    const p = P({ perms: { calls: true, sms: false, location: false, notifications: true } })
    expect(permRows(p, ROLES)).toEqual([
      { id: 'calls', done: true }, { id: 'sms', done: false }, { id: 'location', done: false }, { id: 'notifications', done: true }, { id: 'filter', done: true }
    ])
    expect(permRows(P({ sdk: 28, perms: { calls: false, sms: true, location: true } }), { available: false, held: false })?.map((r) => r.id)).toEqual(['calls', 'sms', 'location'])
    expect(permRows(P(), ROLES)).toBeNull()
  })
})

describe('androidRelease et canPin', () => {
  it('version affichée', () => {
    expect([26, 28, 31, 32, 33, 34, 36].map(androidRelease)).toEqual(['8', '9', '12', '12L', '13', '14', '16'])
    expect(androidRelease(undefined)).toBe('')
  })
  it('épinglage permis dès le code parent connu', () => {
    expect(canPin(true)).toBe(true)
    expect(canPin(false)).toBe(false)
  })
})
