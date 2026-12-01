import { describe, expect, it, vi } from 'vitest'
import type { SosStatus, SosSummary } from '../api/sos'
import type { DeliveredNotification } from '../native/firebaseMessaging'
import { createSosNotifications, sosIdOf } from './sosNotifications'

const A = '6f1c2b1e-0000-4000-8000-0000000005a1'
const B = '6f1c2b1e-0000-4000-8000-0000000005b2'
const C = '6f1c2b1e-0000-4000-8000-0000000005c3'
const summary = (id: string, status: SosStatus = 'active'): SosSummary => ({
  id, childId: '6f1c2b1e-0000-4000-8000-000000000101', startedAt: '2026-11-30T07:00:00Z', endsAt: '2026-11-30T07:15:00Z', cancelledAt: null, handledAt: null, status
})
// Android : étiquette, données absentes ; iOS : `data` du serveur.
const android = (id: string, n = 1): DeliveredNotification => ({ id: String(n), tag: `sos-${id}`, title: 'SOS', data: { 'android.title': 'SOS' } })
const ios = (id: string, type = 'sos'): DeliveredNotification => ({ id: `ios-${id}-${type}`, data: { type, id } })

function setup(tray: DeliveredNotification[], statuses: Record<string, SosStatus | null | Error> = {}) {
  let shown = [...tray]
  const removed: DeliveredNotification[] = []
  const status = vi.fn(async (id: string) => { const s = statuses[id]; if (s instanceof Error) throw s; return s ?? null })
  const n = createSosNotifications({
    messaging: {
      getDeliveredNotifications: async () => ({ notifications: shown }),
      removeDeliveredNotifications: async ({ notifications }) => { removed.push(...notifications); shown = shown.filter((x) => !notifications.includes(x)) }
    },
    status
  })
  return { n, removed, status, tray: () => shown }
}

describe('sosIdOf', () => {
  it('lit l’étiquette Android ou les données iOS ; ignore le reste', () => {
    expect(sosIdOf(android(A))).toBe(A)
    expect(sosIdOf(ios(A, 'sos_cancelled'))).toBe(A)
    expect(sosIdOf({ id: '1', data: { type: 'message', id: A } })).toBeNull()
    expect(sosIdOf({ id: '2', tag: 'FCM-Notification:123' })).toBeNull()
    expect(sosIdOf({ id: '3', data: { type: 'sos', id: 'pas-un-uuid' } })).toBeNull()
  })
})

describe('createSosNotifications', () => {
  it('remove : retire les notifications de cette alerte seulement (Android et iOS)', async () => {
    const t = setup([android(A, 1), ios(A, 'sos_cancelled'), android(B, 2), { id: '9', data: { type: 'message', id: A } }])
    await t.n.remove(A.toUpperCase())
    expect(t.tray().map(sosIdOf)).toEqual([B, null])
  })

  it('sweep : garde une alerte active, retire une alerte prise en charge', async () => {
    const t = setup([android(A, 1), ios(B)])
    await t.n.sweep([summary(A), summary(B, 'handled')])
    expect(t.tray().map(sosIdOf)).toEqual([A])
    expect(t.status).not.toHaveBeenCalled()
  })

  it('sweep : alerte absente de la liste relue sur le serveur — finie ou introuvable retirée, active gardée (arrivée après la lecture)', async () => {
    const t = setup([android(A, 1), android(B, 2), ios(C)], { [A]: 'cancelled', [B]: 'active', [C]: null })
    await t.n.sweep([])
    expect(t.tray().map(sosIdOf)).toEqual([B])
  })

  it('sweep : serveur injoignable → la notification reste ; une alerte finie n’est relue qu’une fois', async () => {
    const t = setup([ios(A)], { [A]: new Error('réseau') })
    await t.n.sweep([])
    expect(t.tray()).toHaveLength(1)
    const u = setup([ios(B), ios(B, 'sos_cancelled')], { [B]: 'ended' })
    await u.n.sweep([])
    expect(u.tray()).toEqual([])
    expect(u.status).toHaveBeenCalledTimes(1)
  })

  it('volet inaccessible (greffon sans réponse) : rien ne plante', async () => {
    vi.useFakeTimers()
    const n = createSosNotifications({
      messaging: { getDeliveredNotifications: () => new Promise(() => {}), removeDeliveredNotifications: async () => {} },
      status: async () => null
    })
    const p = n.sweep([])
    await vi.advanceTimersByTimeAsync(5000)
    await expect(p).resolves.toBeUndefined()
    vi.useRealTimers()
  })
})
