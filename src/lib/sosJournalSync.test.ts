import { describe, expect, it, vi } from 'vitest'
import { DeviceError } from './deviceSession'
import { createSosJournalSync, type PendingSosRun } from './sosJournalSync'

const run = (runId: string, over: Partial<PendingSosRun> = {}): PendingSosRun => ({ runId, ageS: 30, outcome: 'answered', steps: [{ atS: 4, kind: 'sms', contactId: 'c1', result: 'sent' }], ...over })

function setup(runs: PendingSosRun[], put: (path: string, body: unknown) => Promise<unknown> = async () => ({ ok: true })) {
  const sent = vi.fn(async () => {})
  const putSpy = vi.fn(put)
  const s = createSosJournalSync({ journal: async () => ({ runs }), sent, put: putSpy })
  return { s, sent, put: putSpy }
}

describe('createSosJournalSync (NAR-255)', () => {
  it('envoie chaque déroulé (alerte rattachée si connue) puis le fait oublier au natif', async () => {
    const t = setup([run('r1', { alertId: 'a1' }), run('r2')])
    await t.s.flush()
    expect(t.put.mock.calls).toEqual([
      ['/device/sos-runs/r1', { alertId: 'a1', ageS: 30, outcome: 'answered', steps: [{ atS: 4, kind: 'sms', contactId: 'c1', result: 'sent' }] }],
      ['/device/sos-runs/r2', expect.objectContaining({ alertId: null })]
    ])
    expect(t.sent.mock.calls).toEqual([['r1'], ['r2']])
  })

  it('réseau en échec : s’arrête, rien n’est oublié (renvoyé au prochain essai)', async () => {
    const t = setup([run('r1'), run('r2')], async () => { throw new Error('offline') })
    await t.s.flush()
    expect(t.put).toHaveBeenCalledTimes(1)
    expect(t.sent).not.toHaveBeenCalled()
  })

  it('refus définitif (400, 409) : oublié, les suivants partent ; session perdue (401) : on s’arrête', async () => {
    const t = setup([run('r1'), run('r2'), run('r3')], async (path) => {
      if (path.endsWith('r1')) throw new DeviceError(400, null)
      if (path.endsWith('r2')) throw new DeviceError(401, null)
      return { ok: true }
    })
    await t.s.flush()
    expect(t.sent.mock.calls).toEqual([['r1']])
  })

  it('coque antérieure (journal absent) : rien', async () => {
    const put = vi.fn()
    const s = createSosJournalSync({ journal: async () => { throw new Error('not implemented') }, sent: vi.fn(), put })
    await s.flush()
    expect(put).not.toHaveBeenCalled()
  })

  it('déroulé retenu (alerte en ligne en train de s’ouvrir) : pas envoyé à ce tour, les autres si', async () => {
    const sent = vi.fn(async () => {})
    const put = vi.fn(async (_path: string, _body: unknown) => ({ ok: true }))
    const s = createSosJournalSync({ journal: async () => ({ runs: [run('r1'), run('r2')] }), sent, put, hold: (id) => id === 'r1' })
    await s.flush()
    expect(put.mock.calls.map(([p]) => p)).toEqual(['/device/sos-runs/r2'])
    expect(sent.mock.calls).toEqual([['r2']])
  })
})
