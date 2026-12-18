import { describe, expect, it } from 'vitest'
import type { ProtectionState } from '../native/kiosk'
import { androidRelease, canAskGuard, canConfigure, canPin, configItems, guardOff, guardPhases, guardReady, isPartial, nextStep, partialBadge, permRows, pinOffer, protectionSteps, quickSetup, setupMinutes, showProtect, touchButtons, unlockFlow, canRemove, removableItems, canRemoveAll, removeAfterPin, canUninstall, removalView } from './lockGuard'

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

describe('« Tout configurer » (NAR-335)', () => {
  const p = (over = {}) => ({
    deviceOwner: false, armed: false, locked: false, mode: 'partial' as const, sdk: 34, home: false, guard: true, admin: false,
    permissions: false, battery: false, configureAll: true, perms: { calls: false, sms: false, location: false, notifications: false }, ...over
  })
  const roles = { available: true, held: false, redirectionAvailable: true, redirectionHeld: false }

  it('épinglage proposé dès le code parent connu, quelles que soient les étapes restantes', () => {
    const steps = protectionSteps(p(), roles)
    expect(steps.filter((s) => !s.done).length).toBeGreaterThan(1)
    expect(pinOffer(steps, true)).toBe(true)
    expect(pinOffer(steps, false)).toBe(false)
    // Déjà épinglé (verrou armé) : rien à proposer.
    expect(pinOffer(protectionSteps(p({ armed: true }), roles), true)).toBe(false)
  })

  it('bouton seulement si la coque le sait, en mode simple', () => {
    expect(quickSetup(p())).toBe(true)
    expect(quickSetup(p({ configureAll: undefined }))).toBe(false)
    expect(quickSetup(p({ mode: 'full' }))).toBe(false)
    expect(quickSetup(null)).toBe(false)
  })

  it('réglages dans l’ordre du natif, filtrage seulement avec les rôles', () => {
    expect(configItems(p(), roles).map((i) => i.id)).toEqual(['home', 'admin', 'perms', 'location', 'filter', 'battery'])
    expect(configItems(p({ sdk: 28 }), { available: false, held: false }).map((i) => i.id)).toEqual(['home', 'admin', 'perms', 'location', 'battery'])
  })

  it('faits d’après l’état relu (notifications absentes avant Android 13)', () => {
    const items = configItems(p({ home: true, perms: { calls: true, sms: true, location: true } }), { ...roles, held: true, redirectionHeld: true })
    expect(items.filter((i) => i.done).map((i) => i.id)).toEqual(['home', 'perms', 'location', 'filter'])
    expect(configItems(p({ perms: { calls: true, sms: true, notifications: false } }), roles).find((i) => i.id === 'perms')?.done).toBe(false)
  })

  it('durée annoncée en minutes, au moins une', () => {
    expect(setupMinutes(6)).toBe(1)
    expect(setupMinutes(1)).toBe(1)
    expect(setupMinutes(12)).toBe(2)
  })

  // Revue du 17/12/2026 : le filtrage n'est listé que si le natif ouvrira sa fenêtre (même test que lui).
  it('filtrage d’après la disponibilité des rôles relue par le natif', () => {
    expect(configItems(p({ filterRoles: { screening: false, redirection: false } }), roles).map((i) => i.id)).not.toContain('filter')
    expect(configItems(p({ filterRoles: { screening: true, redirection: false } }), roles).find((i) => i.id === 'filter')?.done).toBe(false)
    expect(configItems(p({ filterRoles: { screening: true, redirection: false } }), { ...roles, held: true }).find((i) => i.id === 'filter')?.done).toBe(true)
  })

  // Revue du 17/12/2026 : « Tout configurer », l'épinglage automatique et « Téléphone protégé » exigent la garde.
  it('garde prête : garde en marche (paramètres restreints levés sur 13+)', () => {
    expect(guardReady(p({ guard: true }))).toBe(true)
    expect(guardReady(p({ guard: false }))).toBe(false)
    expect(guardReady(p({ guard: true, restricted: false }))).toBe(false)
    expect(guardReady(p({ sdk: 31, guard: true, restricted: undefined }))).toBe(true)
    expect(guardReady(null)).toBe(false)
  })
})

// Revue du 17/12/2026 : le bandeau nomme le bouton que la fenêtre d'Android montre vraiment.
describe('touchButtons', () => {
  it('position : « toujours » n’est jamais dans la première boîte', () => {
    expect(touchButtons('location', 29)).toEqual(['location29'])
    expect(touchButtons('location', 30)).toEqual(['location30'])
    expect(touchButtons('location', 28)).toEqual(['location'])
    expect(touchButtons('background', 29)).toEqual(['background'])
    expect(touchButtons('background', 34)).toEqual(['background', 'back'])
  })
  it('écran d’accueil : liste des lanceurs avant Android 10 (un seul toucher)', () => {
    expect(touchButtons('home', 28)).toEqual(['home'])
    expect(touchButtons('home', 29)).toEqual(['home', 'setDefault'])
    expect(touchButtons('home', 34, 'list')).toEqual(['home'])
  })
  it('batterie : page de liste quand la boîte n’existe pas', () => {
    expect(touchButtons('battery', 34)).toEqual(['battery'])
    expect(touchButtons('battery', 34, 'list')).toEqual(['home', 'batteryList'])
  })
})


describe('« Débloquer Android » (NAR-344)', () => {
  const N = (over = {}) => P({ queueGuard: true, restrictedState: 'blocked' as const, ...over })

  it('Android 13+, coque NAR-344 : débloquer puis la garde, étape ordinaire ; sept étapes', () => {
    const steps = protectionSteps(N(), ROLES)
    expect(steps.map((s) => s.id)).toEqual(['home', 'unlock', 'guard', 'admin', 'permissions', 'pin', 'battery'])
    expect(nextStep(steps)).toBe('home')
    expect(nextStep(protectionSteps(N({ home: true }), ROLES))).toBe('unlock')
    // Menu vu mais pas encore touché : toujours à faire.
    expect(protectionSteps(N({ restrictedState: 'seen' }), ROLES)[1].done).toBe(false)
    expect(protectionSteps(N({ restrictedState: 'allowed' }), ROLES)[1].done).toBe(true)
    // Page de l'app ouverte sans preuve du menu touché : l'étape reste à faire, son bouton aussi.
    expect(protectionSteps(N({ restrictedState: 'visited' }), ROLES)[1].done).toBe(false)
    // Garde active : débloqué (elle ne s'active jamais sans).
    expect(protectionSteps(N({ guard: true }), ROLES).slice(1, 3).every((s) => s.done)).toBe(true)
  })

  it('coque antérieure ou Android 12 et avant : pas d’étape « Débloquer »', () => {
    expect(unlockFlow(P())).toBe(false)
    expect(protectionSteps(P(), ROLES).map((s) => s.id)).toContain('restricted')
    expect(unlockFlow(N({ sdk: 31, restrictedState: undefined }))).toBe(false)
    expect(protectionSteps(N({ sdk: 31, restrictedState: undefined }), ROLES)).toHaveLength(6)
  })

  it('« Tout configurer » : garde dans la file, toujours possible (l’opération d’Android est illisible)', () => {
    expect(configItems(N(), ROLES).map((i) => i.id)).toEqual(['guard', 'home', 'admin', 'perms', 'location', 'filter', 'battery'])
    expect(canConfigure(N())).toBe(true)
    expect(canConfigure(N({ restrictedState: 'visited' }))).toBe(true)
    // Android 12 et avant : rien à débloquer.
    expect(canConfigure(N({ sdk: 31, restrictedState: undefined }))).toBe(true)
    // Coque antérieure : garde faite à la main d'abord, jamais dans la file.
    expect(configItems(P(), ROLES)[0].id).toBe('home')
    expect(canConfigure(P({ restricted: true }))).toBe(false)
    expect(canConfigure(P({ guard: true, restricted: true }))).toBe(true)
  })

  it('bandeau de la garde : Akaiky puis « Autoriser »', () => {
    expect(touchButtons('guard', 34)).toEqual(['guardApp', 'guardAllow'])
    // Android 11 et avant : la confirmation dit « OK ».
    expect(touchButtons('guard', 30)).toEqual(['guardApp', 'guardOk'])
  })
})

describe('retrait de la protection (NAR-347)', () => {
  const on = {
    deviceOwner: false, mode: 'partial', armed: true, locked: true, guardEnabled: true, sdk: 34, removable: true,
    home: true, guard: true, admin: true, permissions: true, battery: true, unlockedUntil: Date.now() + 60_000
  } as unknown as ProtectionState

  it('proposé pendant la sortie du parent ou avant la protection, jamais verrou posé', () => {
    expect(canRemove(on)).toBe(true)
    expect(canRemove({ ...on, armed: false, unlockedUntil: undefined })).toBe(true)
    expect(canRemove({ ...on, unlockedUntil: undefined })).toBe(false)
    expect(removableItems({ ...on, unlockedUntil: undefined })).toEqual([])
  })

  it('jamais en mode complet ni sur une coque antérieure', () => {
    expect(canRemove({ ...on, mode: 'full' })).toBe(false)
    expect(canRemove({ ...on, removable: undefined })).toBe(false)
  })

  it('liste les protections actives ; administrateur et garde seulement après l’épinglage', () => {
    expect(removableItems(on)).toEqual(['pin', 'home', 'permissions', 'battery'])
    expect(removeAfterPin(on)).toBe(true)
    const unpinned = { ...on, armed: false }
    expect(removableItems(unpinned)).toEqual(['admin', 'guard', 'home', 'permissions', 'battery'])
    expect(removeAfterPin(unpinned)).toBe(false)
    expect(removableItems({ ...on, armed: false, unlockedUntil: undefined, admin: false, battery: false, permissions: false, perms: { calls: true, sms: false } }))
      .toEqual(['guard', 'home', 'permissions'])
  })

  it('« Tout retirer » seulement s’il reste épinglage, administrateur ou garde', () => {
    expect(canRemoveAll(on)).toBe(true)
    expect(canRemoveAll({ ...on, armed: false, unlockedUntil: undefined, admin: false, guard: false })).toBe(false)
  })

  it('désinstallation proposée sans épinglage ni administrateur', () => {
    expect(canUninstall(on)).toBe(false)
    expect(canUninstall({ ...on, armed: false })).toBe(false)
    expect(canUninstall({ ...on, armed: false, admin: false })).toBe(true)
  })

  it('écran en étapes (NAR-348) : état de chaque protection et « N sur M retirées »', () => {
    expect(removalView({ ...on, unlockedUntil: undefined })).toBeNull()
    const v = removalView({ ...on, home: false, perms: { calls: true, sms: true, location: false, notifications: true } })!
    expect(v.perms).toEqual([{ id: 'calls', on: true }, { id: 'sms', on: true }, { id: 'notifications', on: true }, { id: 'location', on: false }])
    expect([v.pin, v.admin, v.guard, v.home, v.battery, v.permsOn]).toEqual([true, true, true, false, true, true])
    expect([v.done, v.total]).toEqual([2, 9])
    // Coque sans détail des permissions : une seule ligne ; Android 12 : pas de notifications.
    const old = removalView({ ...on, permissions: false })!
    expect(old.perms).toBeNull()
    expect([old.permsOn, old.done, old.total]).toEqual([false, 1, 6])
    expect(removalView({ ...on, perms: { calls: true, sms: true, location: true } })!.perms!.map((g) => g.id)).toEqual(['calls', 'sms', 'location'])
    const all = removalView({ ...on, armed: false, admin: false, guard: false, home: false, battery: false, perms: { calls: false, sms: false } })!
    expect([all.done, all.total]).toEqual([7, 7])
  })
})
