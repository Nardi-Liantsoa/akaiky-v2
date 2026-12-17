import { afterEach, describe, expect, it, vi } from 'vitest'
import { PAIR_DEADLINE_MS, withDeadline } from './pairDeadline'

// Écran « Connexion du téléphone… » du scanner (NAR-333) : jamais d'attente sans fin.
describe('withDeadline', () => {
  afterEach(() => { vi.useRealTimers() })

  it('résultat avant le délai : rendu tel quel, rien d’annoncé plus tard', async () => {
    vi.useFakeTimers()
    const late = vi.fn()
    const out = withDeadline(Promise.resolve('paired' as const), PAIR_DEADLINE_MS, late)
    await expect(out).resolves.toBe('paired')
    await vi.advanceTimersByTimeAsync(PAIR_DEADLINE_MS + 1)
    expect(late).not.toHaveBeenCalled()
  })

  it('aucune réponse : « slow » au délai, puis le résultat tardif annoncé', async () => {
    vi.useFakeTimers()
    let finish!: (v: 'paired') => void
    const late = vi.fn()
    const out = withDeadline(new Promise<'paired'>((r) => { finish = r }), PAIR_DEADLINE_MS, late)
    await vi.advanceTimersByTimeAsync(PAIR_DEADLINE_MS - 1)
    let settled = false
    void out.then(() => { settled = true })
    await Promise.resolve()
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await expect(out).resolves.toBe('slow')
    finish('paired')
    await vi.advanceTimersByTimeAsync(0)
    expect(late).toHaveBeenCalledWith('paired')
  })

  it('délai de 30 s au plus', () => {
    expect(PAIR_DEADLINE_MS).toBeLessThanOrEqual(30_000)
  })
})
