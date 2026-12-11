import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Liste des enfants simulée : chaque relecture rend la ligne suivante de `script`.
const store = vi.hoisted(() => ({ children: { items: [] as Record<string, unknown>[] }, script: [] as Record<string, unknown>[], reads: 0 }))
vi.mock('../store/children', () => ({
  children: store.children,
  upsertChild: vi.fn((c: Record<string, unknown>) => { store.children.items = [c] })
}))
vi.mock('../api/children', () => ({
  listChildren: vi.fn(async () => {
    store.reads++
    const next = store.script.shift()
    return next ? [next] : store.children.items
  })
}))

import { afterSave, dismissSync, DONE_MS, POLL_MS, resetConfigSync, useConfigSync, WATCH_MS } from './useConfigSync'

const kid = (over: Record<string, unknown>) => ({ id: 'c1', phoneLastSeenAt: '2026-12-11T10:00:00Z', configVersion: 6, configSentVersion: 5, configAppliedVersion: 5, ...over })
const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve() }

beforeEach(() => {
  vi.useFakeTimers()
  resetConfigSync()
  store.children.items = [kid({ configVersion: 5 })]
  store.script = []
  store.reads = 0
})
afterEach(() => { vi.useRealTimers() })

describe('useConfigSync', () => {
  it('enregistré, envoyé, puis appliqué : relu toutes les 2 s, puis rangé', async () => {
    const { sync, watching, savesOf } = useConfigSync()
    store.script = [kid({}), kid({ configSentVersion: 6 }), kid({ configSentVersion: 6, configAppliedVersion: 6 })]
    afterSave('c1')
    expect(savesOf('c1')).toBe(1)
    await flush()
    expect([sync.step, sync.target]).toEqual([1, 6])
    expect(watching('c1')).toBe(true)
    await vi.advanceTimersByTimeAsync(POLL_MS)
    expect(sync.step).toBe(2)
    await vi.advanceTimersByTimeAsync(POLL_MS)
    expect(sync.step).toBe(3)
    expect(savesOf('c1')).toBe(0)
    expect(watching('c1')).toBe(false)
    await vi.advanceTimersByTimeAsync(DONE_MS)
    expect(sync.childId).toBe(null)
    expect(store.reads).toBe(3)
  })

  it('téléphone éteint : au bout de 30 s, « il s’appliquera dès qu’il se rallume », plus de relecture', async () => {
    const { sync, savesOf } = useConfigSync()
    store.script = Array.from({ length: 40 }, () => kid({ configSentVersion: 6 }))
    afterSave('c1')
    await vi.advanceTimersByTimeAsync(WATCH_MS + POLL_MS)
    expect(sync.late).toBe(true)
    expect(sync.step).toBe(2)
    const reads = store.reads
    expect(reads).toBeLessThanOrEqual(WATCH_MS / POLL_MS + 2)
    await vi.advanceTimersByTimeAsync(10 * POLL_MS)
    expect(store.reads).toBe(reads)
    expect(savesOf('c1')).toBe(1)
  })

  it('enfant sans téléphone : rien à suivre ; fermer la pastille arrête le suivi', async () => {
    const { sync } = useConfigSync()
    store.script = [kid({ phoneLastSeenAt: null })]
    afterSave('c1')
    await flush()
    expect(sync.step).toBe(0)
    store.script = Array.from({ length: 5 }, () => kid({}))
    afterSave('c1')
    await flush()
    dismissSync()
    const reads = store.reads
    await vi.advanceTimersByTimeAsync(5 * POLL_MS)
    expect(store.reads).toBe(reads)
    expect(sync.step).toBe(0)
  })

  it('ligne modifiée : gardée 2 minutes pour son enfant seulement', () => {
    const { rowChange } = useConfigSync()
    afterSave('c1', { id: 'k1', change: 'name' })
    const now = Date.now()
    expect(rowChange('c1', 'k1', now)).toBe('name')
    expect(rowChange('c2', 'k1', now)).toBe(null)
    expect(rowChange('c1', 'k2', now)).toBe(null)
    expect(rowChange('c1', 'k1', now + 120_001)).toBe(null)
  })
})
