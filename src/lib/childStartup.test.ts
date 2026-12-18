import { describe, expect, it, vi } from 'vitest'
import { pairScanned, startChild, type ChildDeps } from './childStartup'
import { DeviceError, type DeviceSession } from './deviceSession'

// Session et greffon natif simulés : on vérifie l'enchaînement, pas le réseau.
function deps({ identity = null as { childId: string, firstName: string } | null, session = false, token = null as string | null, pair = async () => ({ device: { id: 'd' }, child: { id: 'c' } }), me = async () => ({ child: { id: 'c', firstName: 'Fy' } }) as unknown } = {}) {
  let stored = token
  let known = identity
  const d: ChildDeps & { cleared: () => boolean } = {
    session: { hasSession: async () => session, pair: vi.fn(pair), get: vi.fn(me) } as unknown as DeviceSession,
    provisioning: { token: async () => stored, clear: async () => { stored = null } },
    info: async () => ({ model: 'Pixel' }),
    identity: { get: async () => known, set: async (v) => { known = v } },
    cleared: () => stored === null
  }
  return d
}

describe('startChild', () => {
  it('sans session ni jeton : attente', async () => {
    expect(await startChild(deps())).toEqual({ kind: 'waiting' })
  })

  it('jeton du QR : échangé, effacé, puis écran de l’enfant', async () => {
    const d = deps({ token: 't' })
    expect(await startChild(d)).toEqual({ kind: 'paired', firstName: 'Fy', childId: 'c' })
    expect(d.session.pair).toHaveBeenCalledWith('t', { model: 'Pixel' })
    expect(d.cleared()).toBe(true)
  })

  it('jeton expiré ou déjà utilisé : message, jeton effacé', async () => {
    const d = deps({ token: 't', pair: async () => { throw new DeviceError(401, 'pairing_invalid') } })
    expect(await startChild(d)).toEqual({ kind: 'expired' })
    expect(d.cleared()).toBe(true)
  })

  it('plafond de téléphones atteint : message dédié, jeton gardé (encore valable)', async () => {
    const d = deps({ token: 't', pair: async () => { throw new DeviceError(409, 'too_many_devices') } })
    expect(await startChild(d)).toEqual({ kind: 'tooMany' })
    expect(d.cleared()).toBe(false)
  })

  it('autre refus (400, 403…) : « échec », pas « hors ligne » ni « expiré », jeton gardé', async () => {
    const d = deps({ token: 't', pair: async () => { throw new DeviceError(400, null) } })
    expect(await startChild(d)).toEqual({ kind: 'failed' })
    expect(d.cleared()).toBe(false)
  })

  it('session saine : le greffon n’est pas consulté (même en panne)', async () => {
    const d = deps({ session: true })
    d.provisioning.token = async () => { throw new Error('greffon absent') }
    expect(await startChild(d)).toEqual({ kind: 'paired', firstName: 'Fy', childId: 'c' })
  })

  it('effacement du jeton en échec après un appairage réussi : écran de l’enfant quand même', async () => {
    const d = deps({ token: 't' })
    d.provisioning.clear = async () => { throw new Error('greffon') }
    expect(await startChild(d)).toEqual({ kind: 'paired', firstName: 'Fy', childId: 'c' })
  })

  it('hors ligne pendant l’échange : jeton gardé pour un nouvel essai', async () => {
    const d = deps({ token: 't', pair: async () => { throw new TypeError('Failed to fetch') } })
    expect(await startChild(d)).toEqual({ kind: 'offline' })
    expect(d.cleared()).toBe(false)
  })

  it('session existante : écran de l’enfant sans nouvel échange', async () => {
    const d = deps({ session: true, token: 't' })
    expect(await startChild(d)).toEqual({ kind: 'paired', firstName: 'Fy', childId: 'c' })
    expect(d.session.pair).not.toHaveBeenCalled()
  })

  it('session refusée (téléphone retiré) sans jeton : retiré ; hors ligne : rien n’est perdu', async () => {
    expect(await startChild(deps({ session: true, me: async () => { throw new DeviceError(401, 'device_session_lost') } }))).toEqual({ kind: 'revoked' })
    expect(await startChild(deps({ session: true, me: async () => { throw new TypeError('offline') } }))).toEqual({ kind: 'offline' })
    // Session et enfant connu : l'accueil s'ouvre hors ligne, depuis le cache.
    expect(await startChild(deps({ session: true, identity: { childId: 'c', firstName: 'Fy' }, me: async () => { throw new TypeError('offline') } })))
      .toEqual({ kind: 'paired', childId: 'c', firstName: 'Fy' })
    // 404 ou 403 inattendu : pas « retiré », on réessaiera.
    expect(await startChild(deps({ session: true, me: async () => { throw new DeviceError(404, null) } }))).toEqual({ kind: 'failed' })
    expect(await startChild(deps({ session: true, me: async () => { throw new DeviceError(503, null) } }))).toEqual({ kind: 'offline' })
  })
})

describe('pairScanned (code du parent scanné, NAR-326)', () => {
  it('jeton scanné : échangé comme celui du provisionnement, puis écran de l’enfant', async () => {
    const d = deps()
    expect(await pairScanned(d, 's')).toEqual({ kind: 'paired', firstName: 'Fy', childId: 'c' })
    expect(d.session.pair).toHaveBeenCalledWith('s', { model: 'Pixel' })
  })

  it('jeton de provisionnement resté en attente : effacé au succès', async () => {
    const d = deps({ token: 'old' })
    await pairScanned(d, 's')
    expect(d.cleared()).toBe(true)
  })

  it('code scanné refusé : un jeton de provisionnement encore en attente n’est pas effacé', async () => {
    const d = deps({ token: 'pending', pair: async () => { throw new DeviceError(401, 'pairing_invalid') } })
    expect(await pairScanned(d, 's')).toEqual({ kind: 'expired' })
    expect(d.cleared()).toBe(false)
  })

  it('code tapé (mode simple) : même échange, `{ code }` à la place du jeton', async () => {
    const d = deps()
    expect(await pairScanned(d, { code: 'K7MQ2XPA' })).toEqual({ kind: 'paired', firstName: 'Fy', childId: 'c' })
    expect(d.session.pair).toHaveBeenCalledWith({ code: 'K7MQ2XPA' }, { model: 'Pixel' })
  })

  it('code tapé : trop d’essais distingué d’un code faux', async () => {
    const limited = deps({ pair: async () => { throw new DeviceError(429, 'pair_code_rate_limited') } })
    expect(await pairScanned(limited, { code: 'K7MQ2XPA' })).toEqual({ kind: 'rateLimited' })
    expect(await pairScanned(deps({ pair: async () => { throw new DeviceError(429, null) } }), { code: 'K7MQ2XPA' })).toEqual({ kind: 'rateLimited' })
    // Jeton du QR : un 429 reste passager, comme avant.
    expect(await pairScanned(deps({ pair: async () => { throw new DeviceError(429, null) } }), 's')).toEqual({ kind: 'offline' })
  })

  it('expiré ou déjà utilisé, plafond, réseau, autre refus', async () => {
    expect(await pairScanned(deps({ pair: async () => { throw new DeviceError(401, 'pairing_invalid') } }), 's')).toEqual({ kind: 'expired' })
    expect(await pairScanned(deps({ pair: async () => { throw new DeviceError(409, 'too_many_devices') } }), 's')).toEqual({ kind: 'tooMany' })
    expect(await pairScanned(deps({ pair: async () => { throw new TypeError('Failed to fetch') } }), 's')).toEqual({ kind: 'offline' })
    expect(await pairScanned(deps({ pair: async () => { throw new DeviceError(400, null) } }), 's')).toEqual({ kind: 'failed' })
  })
})

