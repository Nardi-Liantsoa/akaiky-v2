import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CANCEL_RETRY_MS, createSosOnline, OPEN_RETRY_MS, POSITION_EVERY_MS, SOS_ONLINE_MS, STATUS_EVERY_MS } from './sosOnline'
import { DeviceError } from './deviceSession'

const FIX = { lat: -18.9, lng: 47.5, accuracyM: 10, ageS: 1 }

function setup(over: { post?: (path: string, body?: unknown) => Promise<unknown>, fix?: () => Promise<typeof FIX>, get?: (path: string) => Promise<unknown> } = {}) {
  const calls: [string, unknown][] = []
  const get = vi.fn(over.get ?? (async () => ({ status: 'active' })))
  const onHandled = vi.fn()
  const onComing = vi.fn()
  const onReleased = vi.fn()
  const post = vi.fn(over.post ?? (async (path: string) => (path === '/device/sos' ? { id: 'sos-1', status: 'active' } : { ok: true })))
  const fix = vi.fn(over.fix ?? (async () => FIX))
  const s = createSosOnline({
    post: async (path, body) => { calls.push([path, body]); return post(path, body) },
    get, onHandled, onComing, onReleased,
    fix, cancelFix: vi.fn(async () => {}), uuid: () => 'c-1'
  })
  return { s, post, get, onHandled, onComing, onReleased, fix, calls, paths: () => calls.map(([p]) => p) }
}
const flush = () => vi.advanceTimersByTimeAsync(0)

describe('createSosOnline', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('ouvre l’alerte, envoie la position tout de suite puis toutes les 30 s, s’arrête à 15 min', async () => {
    const t = setup()
    t.s.start()
    await flush()
    expect(t.calls[0]).toEqual(['/device/sos', { clientId: 'c-1' }])
    expect(t.calls[1]).toEqual(['/device/sos/sos-1/positions', FIX])
    await vi.advanceTimersByTimeAsync(POSITION_EVERY_MS)
    expect(t.paths().filter((p) => p.endsWith('/positions'))).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(SOS_ONLINE_MS)
    const sent = t.paths().filter((p) => p.endsWith('/positions')).length
    expect(sent).toBe(SOS_ONLINE_MS / POSITION_EVERY_MS)
    await vi.advanceTimersByTimeAsync(10 * POSITION_EVERY_MS)
    expect(t.paths().filter((p) => p.endsWith('/positions'))).toHaveLength(sent)
    expect(t.s.active()).toBe(false)
  })

  it('hors ligne : l’ouverture est retentée (même clientId) jusqu’à passer', async () => {
    let fails = 2
    const t = setup({ post: async (path) => { if (path === '/device/sos' && fails-- > 0) throw new Error('offline'); return path === '/device/sos' ? { id: 'sos-1' } : { ok: true } } })
    t.s.start()
    await flush()
    await vi.advanceTimersByTimeAsync(OPEN_RETRY_MS * 2)
    expect(t.calls.filter(([p]) => p === '/device/sos').map(([, b]) => b)).toEqual([{ clientId: 'c-1' }, { clientId: 'c-1' }, { clientId: 'c-1' }])
    expect(t.paths()).toContain('/device/sos/sos-1/positions')
  })

  it('alerte terminée par le serveur (prise en charge, 15 min) : plus de position', async () => {
    const t = setup({ post: async (path) => { if (path.endsWith('/positions')) throw new DeviceError(409, 'sos_closed'); return { id: 'sos-1' } }, get: async () => ({ status: 'ended' }) })
    t.s.start()
    await flush()
    await vi.advanceTimersByTimeAsync(POSITION_EVERY_MS * 3)
    expect(t.paths().filter((p) => p.endsWith('/positions'))).toHaveLength(1)
    expect(t.s.active()).toBe(false)
  })

  it('relevé impossible : rien n’est envoyé à ce tour, le suivant réessaie', async () => {
    let n = 0
    const t = setup({ fix: async () => { if (n++ === 0) throw new Error('timeout'); return FIX } })
    t.s.start()
    await flush()
    expect(t.paths().filter((p) => p.endsWith('/positions'))).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(POSITION_EVERY_MS)
    expect(t.paths().filter((p) => p.endsWith('/positions'))).toHaveLength(1)
  })

  it('annulation acceptée : arrêt ; refusée (trop tard) : l’alerte reste et la position continue', async () => {
    const t = setup()
    t.s.start()
    await flush()
    await t.s.cancel()
    expect(t.paths()).toContain('/device/sos/sos-1/cancel')
    expect(t.s.active()).toBe(false)

    const late = setup({ post: async (path) => { if (path.endsWith('/cancel')) throw new DeviceError(409, 'sos_too_late'); return path === '/device/sos' ? { id: 'sos-1' } : { ok: true } } })
    late.s.start()
    await flush()
    await late.s.cancel()
    expect(late.s.active()).toBe(true)
    await vi.advanceTimersByTimeAsync(POSITION_EVERY_MS)
    expect(late.paths().filter((p) => p.endsWith('/positions'))).toHaveLength(2)
  })

  it('annulation avant que l’alerte soit ouverte : elle est annulée dès son ouverture, sans position', async () => {
    let release!: () => void
    const t = setup({ post: async (path) => { if (path === '/device/sos') { await new Promise<void>((r) => { release = r }); return { id: 'sos-1' } } return { ok: true } } })
    t.s.start()
    await flush()
    const cancelling = t.s.cancel()
    release()
    await cancelling
    await flush()
    expect(t.paths()).toEqual(['/device/sos', '/device/sos/sos-1/cancel'])
  })

  it('annulation touchée à 7 s (boutons actifs à 5 s, NAR-341) : envoyée', async () => {
    const t = setup()
    t.s.start()
    await flush()
    await vi.advanceTimersByTimeAsync(7_000)
    await t.s.cancel()
    expect(t.paths()).toContain('/device/sos/sos-1/cancel')
  })

  it('annulation touchée après 10 s : rien n’est envoyé, l’alerte reste aux parents', async () => {
    const t = setup()
    t.s.start()
    await flush()
    await vi.advanceTimersByTimeAsync(11_000)
    await t.s.cancel()
    expect(t.paths()).not.toContain('/device/sos/sos-1/cancel')
    expect(t.s.active()).toBe(true)
  })

  it('hors ligne : annulée dans les 10 s mais ouverte bien plus tard → annulée ; annulée après 10 s → l’alerte reste', async () => {
    let online = false
    const t = setup({ post: async (path) => { if (!online) throw new Error('offline'); return path === '/device/sos' ? { id: 'sos-1' } : { ok: true } } })
    t.s.start()
    await vi.advanceTimersByTimeAsync(7_000)
    await t.s.cancel()
    online = true
    await vi.advanceTimersByTimeAsync(60_000)
    expect(t.paths().filter((p) => p !== '/device/sos')).toEqual(['/device/sos/sos-1/cancel'])

    online = false
    const late = setup({ post: async (path) => { if (!online) throw new Error('offline'); return path === '/device/sos' ? { id: 'sos-1' } : { ok: true } } })
    late.s.start()
    await vi.advanceTimersByTimeAsync(60_000)
    await late.s.cancel()
    online = true
    await vi.advanceTimersByTimeAsync(OPEN_RETRY_MS)
    expect(late.paths()).not.toContain('/device/sos/sos-1/cancel')
    expect(late.paths()).toContain('/device/sos/sos-1/positions')
  })

  it('annulation perdue sur le réseau : renvoyée jusqu’à passer', async () => {
    let fails = 2
    const t = setup({ post: async (path) => { if (path.endsWith('/cancel') && fails-- > 0) throw new Error('timeout'); return path === '/device/sos' ? { id: 'sos-1' } : { ok: true } } })
    t.s.start()
    await flush()
    const cancelling = t.s.cancel()
    await vi.advanceTimersByTimeAsync(CANCEL_RETRY_MS * 3)
    await cancelling
    expect(t.paths().filter((p) => p.endsWith('/cancel'))).toHaveLength(3)
    expect(t.s.active()).toBe(false)
  })

  it('un relevé refusé seul (stale_position) n’arrête pas les suivants', async () => {
    let n = 0
    const t = setup({ post: async (path) => { if (path.endsWith('/positions') && n++ === 0) throw new DeviceError(409, 'stale_position'); return { id: 'sos-1' } } })
    t.s.start()
    await flush()
    await vi.advanceTimersByTimeAsync(POSITION_EVERY_MS)
    expect(t.paths().filter((p) => p.endsWith('/positions'))).toHaveLength(2)
    expect(t.s.active()).toBe(true)
  })

  it('un seul SOS à la fois ; stop() arrête tout, sans nouvel envoi', async () => {
    const t = setup()
    t.s.start()
    t.s.start()
    await flush()
    expect(t.paths().filter((p) => p === '/device/sos')).toHaveLength(1)
    t.s.stop()
    await vi.advanceTimersByTimeAsync(POSITION_EVERY_MS * 3)
    expect(t.paths().filter((p) => p.endsWith('/positions'))).toHaveLength(1)
  })

  // NAR-254 : prise en charge par un parent → la cascade du SOS natif s'arrête.
  it('état relu toutes les 5 s : pris en charge → onHandled une fois, puis plus rien', async () => {
    let status = 'active'
    const t = setup({ get: async () => ({ status }) })
    t.s.start()
    await flush()
    await vi.advanceTimersByTimeAsync(STATUS_EVERY_MS)
    expect(t.get).toHaveBeenCalledWith('/device/sos/sos-1')
    expect(t.onHandled).not.toHaveBeenCalled()
    status = 'handled'
    await vi.advanceTimersByTimeAsync(STATUS_EVERY_MS)
    expect(t.onHandled).toHaveBeenCalledTimes(1)
    expect(t.s.active()).toBe(false)
    const reads = t.get.mock.calls.length
    await vi.advanceTimersByTimeAsync(POSITION_EVERY_MS * 2)
    expect(t.get.mock.calls.length).toBe(reads)
  })

  // Revue « SOS pris en charge » (12/12/2026) : la position continue après la prise en charge, jusqu'à « en sécurité ».
  it('pris en charge et suivi : onHandled une fois, la position continue ; « en sécurité » : fini', async () => {
    let res: Record<string, unknown> = { status: 'handled', tracking: true }
    const t = setup({ get: async () => res })
    t.s.start()
    await flush()
    await vi.advanceTimersByTimeAsync(POSITION_EVERY_MS * 2)
    expect(t.onHandled).toHaveBeenCalledTimes(1)
    expect(t.s.active()).toBe(true)
    expect(t.paths().filter((p) => p.endsWith('/positions')).length).toBeGreaterThanOrEqual(3)
    res = { status: 'handled', resolved: true }
    await vi.advanceTimersByTimeAsync(STATUS_EVERY_MS)
    expect(t.s.active()).toBe(false)
    expect(t.onHandled).toHaveBeenCalledTimes(1)
  })

  it('qui arrive : transmis à chaque lecture de l’état (nom de contact, sinon null) ; personne : null', async () => {
    let res: Record<string, unknown> = { status: 'active', coming: { name: 'Papa' } }
    const t = setup({ get: async () => res })
    t.s.start()
    await flush()
    await vi.advanceTimersByTimeAsync(STATUS_EVERY_MS)
    expect(t.onComing).toHaveBeenLastCalledWith({ name: 'Papa' })
    res = { status: 'active', coming: { name: 42 } }
    await vi.advanceTimersByTimeAsync(STATUS_EVERY_MS)
    expect(t.onComing).toHaveBeenLastCalledWith({ name: null })
    res = { status: 'active', coming: null }
    await vi.advanceTimersByTimeAsync(STATUS_EVERY_MS)
    expect(t.onComing).toHaveBeenLastCalledWith(null)
  })

  it('position refusée (alerte close) : l’état dit si c’est une prise en charge', async () => {
    const t = setup({ post: async (path) => { if (path.endsWith('/positions')) throw new DeviceError(409, 'sos_closed'); return { id: 'sos-1' } }, get: async () => ({ status: 'handled' }) })
    t.s.start()
    await flush()
    expect(t.onHandled).toHaveBeenCalledTimes(1)
    expect(t.s.active()).toBe(false)
  })

  it('annulée ou échue : fini sans onHandled ; réseau en échec : relue au tour suivant', async () => {
    let fail = true
    const t = setup({ get: async () => { if (fail) throw new Error('offline'); return { status: 'ended' } } })
    t.s.start()
    await flush()
    await vi.advanceTimersByTimeAsync(STATUS_EVERY_MS)
    expect(t.s.active()).toBe(true)
    fail = false
    await vi.advanceTimersByTimeAsync(STATUS_EVERY_MS)
    expect(t.s.active()).toBe(false)
    expect(t.onHandled).not.toHaveBeenCalled()
  })

  it('position refusée puis lecture de l’état en échec : relue toutes les 5 s, sans relevé, jusqu’à la prise en charge', async () => {
    let fail = true
    const t = setup({
      post: async (path) => { if (path.endsWith('/positions')) throw new DeviceError(409, 'sos_closed'); return { id: 'sos-1' } },
      get: async () => { if (fail) throw new Error('offline'); return { status: 'handled' } }
    })
    t.s.start()
    await flush()
    expect(t.s.active()).toBe(true)
    fail = false
    await vi.advanceTimersByTimeAsync(STATUS_EVERY_MS)
    expect(t.onHandled).toHaveBeenCalledTimes(1)
    expect(t.s.active()).toBe(false)
    expect(t.fix).toHaveBeenCalledTimes(1)
  })

  it('« Je ne peux plus y aller » : après une prise en charge ou un « J’arrive », plus personne en route → onReleased(true) ; un autre arrive → false', async () => {
    let res: Record<string, unknown> = { status: 'active', coming: null }
    const t = setup({ get: async () => res })
    t.s.start()
    await flush()
    await vi.advanceTimersByTimeAsync(STATUS_EVERY_MS)
    // Personne n'est encore venu : rien n'est « retiré ».
    expect(t.onReleased).not.toHaveBeenCalledWith(true)
    res = { status: 'handled', tracking: true, coming: { name: 'Papa' } }
    await vi.advanceTimersByTimeAsync(STATUS_EVERY_MS)
    expect(t.onHandled).toHaveBeenCalledTimes(1)
    expect(t.onReleased).toHaveBeenLastCalledWith(false)
    // Papa se retire : l'alerte redevient « en cours », personne n'arrive.
    res = { status: 'active', coming: null }
    await vi.advanceTimersByTimeAsync(STATUS_EVERY_MS)
    expect(t.onComing).toHaveBeenLastCalledWith(null)
    expect(t.onReleased).toHaveBeenLastCalledWith(true)
    expect(t.s.active()).toBe(true)
    // Maman arrive : plus « retiré ».
    res = { status: 'active', coming: { name: 'Maman' } }
    await vi.advanceTimersByTimeAsync(STATUS_EVERY_MS)
    expect(t.onReleased).toHaveBeenLastCalledWith(false)
  })

  it('serveur antérieur (sans `coming`) : onReleased jamais appelé', async () => {
    let res: Record<string, unknown> = { status: 'handled', tracking: true }
    const t = setup({ get: async () => res })
    t.s.start()
    await flush()
    await vi.advanceTimersByTimeAsync(STATUS_EVERY_MS)
    res = { status: 'active' }
    await vi.advanceTimersByTimeAsync(STATUS_EVERY_MS * 2)
    expect(t.onReleased).not.toHaveBeenCalled()
  })

  it('relevé de position lent (20 s) : l’état est quand même relu toutes les 5 s', async () => {
    let res: Record<string, unknown> = { status: 'active', coming: { name: 'Papa' } }
    const t = setup({ get: async () => res, fix: () => new Promise((r) => setTimeout(() => r(FIX), 20_000)) })
    t.s.start()
    await flush()
    await vi.advanceTimersByTimeAsync(20_000)
    // Second relevé en cours (20 s) : un retrait doit se voir en moins de 5 s.
    await vi.advanceTimersByTimeAsync(POSITION_EVERY_MS + 1_000)
    res = { status: 'active', coming: null }
    await vi.advanceTimersByTimeAsync(STATUS_EVERY_MS + 100)
    expect(t.onComing).toHaveBeenLastCalledWith(null)
  })

  it('second SOS sur le même écran : sa prise en charge est aussi transmise', async () => {
    const t = setup({ get: async () => ({ status: 'handled' }) })
    t.s.start()
    await flush()
    await vi.advanceTimersByTimeAsync(STATUS_EVERY_MS)
    expect(t.onHandled).toHaveBeenCalledTimes(1)
    expect(t.s.active()).toBe(false)
    t.s.start()
    await flush()
    await vi.advanceTimersByTimeAsync(STATUS_EVERY_MS)
    expect(t.onHandled).toHaveBeenCalledTimes(2)
  })

  it('retiré puis « en sécurité » (réponse sans `coming`) : onReleased(false), plus « personne en route »', async () => {
    let res: Record<string, unknown> = { status: 'handled', tracking: true, coming: { name: 'Papa' } }
    const t = setup({ get: async () => res })
    t.s.start()
    await flush()
    await vi.advanceTimersByTimeAsync(STATUS_EVERY_MS)
    res = { status: 'active', coming: null }
    await vi.advanceTimersByTimeAsync(STATUS_EVERY_MS)
    expect(t.onReleased).toHaveBeenLastCalledWith(true)
    res = { status: 'handled', resolved: true }
    await vi.advanceTimersByTimeAsync(STATUS_EVERY_MS)
    expect(t.onReleased).toHaveBeenLastCalledWith(false)
    expect(t.s.active()).toBe(false)
  })

  it('relevé rapide : aucun minuteur de 5 s laissé derrière lui ; arrêt pendant un relevé : fini tout de suite', async () => {
    const t = setup({ fix: () => new Promise((r) => setTimeout(() => r(FIX), 20_000)) })
    t.s.start()
    await flush()
    await vi.advanceTimersByTimeAsync(1_000)
    t.s.stop()
    await flush()
    expect(vi.getTimerCount()).toBe(1) // le seul relevé encore en cours (simulé)
  })
})
