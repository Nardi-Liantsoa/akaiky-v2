import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { ApiError } from '../api/http'
import { auth } from '../store/auth'
import { cancelPending, isNetworkFailure, keepForLater, resetPendingWrite, RETRY_MS, sendPending, usePendingWrite } from './usePendingWrite'

// Environnement Node : une fenêtre réduite à ses événements et un localStorage espion, posés avant
// l'import du module, qui écoute `online` dès son chargement (vi.hoisted passe avant les imports).
const storage = vi.hoisted(() => {
  const calls: string[] = []
  ;(globalThis as Record<string, unknown>).window = new EventTarget()
  ;(globalThis as Record<string, unknown>).localStorage = { setItem: (k: string) => { calls.push(k) }, getItem: () => null, removeItem: () => {} }
  return calls
})

const { pendingWrite } = usePendingWrite()
const offline = () => new ApiError(0, 'réseau')
const write = (send: () => Promise<void>, label = 'Contact « Papa »') => ({ childId: 'c1', label, send, errorText: (e: unknown) => `refus ${(e as ApiError).code}` })

afterEach(() => resetPendingWrite())

describe('isNetworkFailure', () => {
  it('seul un échec sans réponse du serveur est gardé', () => {
    expect(isNetworkFailure(offline())).toBe(true)
    expect(isNetworkFailure(new ApiError(409, 'pris', 'contact_phone_taken'))).toBe(false)
    expect(isNetworkFailure(new ApiError(503, 'occupé'))).toBe(false)
    expect(isNetworkFailure(new Error('x'))).toBe(false)
  })
})

describe('usePendingWrite', () => {
  it('un seul enregistrement en attente : le second est refusé', () => {
    expect(keepForLater(write(async () => {}))).toBe(true)
    expect(keepForLater(write(async () => {}, 'Contact « Maman »'))).toBe(false)
    expect(pendingWrite.pending?.label).toBe('Contact « Papa »')
  })

  it('renvoyé seul au retour du réseau, puis oublié', async () => {
    const send = vi.fn(async () => {})
    keepForLater(write(send))
    window.dispatchEvent(new Event('online'))
    await vi.waitFor(() => expect(pendingWrite.pending).toBeNull())
    expect(send).toHaveBeenCalledTimes(1)
    expect(pendingWrite.failed).toBeNull()
  })

  it('toujours sans réseau au renvoi : gardé', async () => {
    keepForLater(write(async () => { throw offline() }))
    await sendPending()
    expect(pendingWrite.pending?.label).toBe('Contact « Papa »')
    expect(pendingWrite.sending).toBe(false)
  })

  it('refusé par le serveur au renvoi : oublié, refus montré, jamais rejoué', async () => {
    const send = vi.fn(async () => { throw new ApiError(409, 'pris', 'contact_phone_taken') })
    keepForLater(write(send))
    await sendPending()
    expect(pendingWrite.pending).toBeNull()
    expect(pendingWrite.failed).toEqual({ childId: 'c1', label: 'Contact « Papa »', message: 'refus contact_phone_taken' })
    await sendPending()
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('« Annuler le changement » : rien n’est envoyé', async () => {
    const send = vi.fn(async () => {})
    keepForLater(write(send))
    cancelPending()
    await sendPending()
    expect(send).not.toHaveBeenCalled()
  })

  it('jamais deux envois à la fois', async () => {
    let release = () => {}
    const send = vi.fn(() => new Promise<void>((r) => { release = r }))
    keepForLater(write(send))
    const first = sendPending()
    await sendPending()
    release()
    await first
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('réseau revenu pendant un envoi en échec : nouvel essai aussitôt après', async () => {
    let fail = (_e: unknown) => {}
    const send = vi.fn()
      .mockImplementationOnce(() => new Promise<void>((_r, reject) => { fail = reject }))
      .mockImplementationOnce(async () => {})
    keepForLater(write(send))
    const first = sendPending()
    window.dispatchEvent(new Event('online'))
    fail(offline())
    await first
    await vi.waitFor(() => expect(pendingWrite.pending).toBeNull())
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('serveur injoignable sans événement « online » : nouvel essai toutes les 30 s, arrêté une fois parti', async () => {
    vi.useFakeTimers()
    try {
      const send = vi.fn().mockRejectedValueOnce(offline()).mockResolvedValueOnce(undefined)
      keepForLater(write(send))
      await vi.advanceTimersByTimeAsync(RETRY_MS)
      expect(send).toHaveBeenCalledTimes(1)
      expect(pendingWrite.pending).not.toBeNull()
      await vi.advanceTimersByTimeAsync(RETRY_MS)
      expect(send).toHaveBeenCalledTimes(2)
      expect(pendingWrite.pending).toBeNull()
      await vi.advanceTimersByTimeAsync(RETRY_MS * 3)
      expect(send).toHaveBeenCalledTimes(2)
    } finally { vi.useRealTimers() }
  })

  it('autre compte (déconnexion) : l’enregistrement de l’ancien est oublié, jamais rejoué', async () => {
    const send = vi.fn(async () => {})
    auth.user = { id: 'u1' } as typeof auth.user
    await nextTick()
    keepForLater(write(send))
    auth.user = null
    await nextTick()
    expect(pendingWrite.pending).toBeNull()
    await sendPending()
    expect(send).not.toHaveBeenCalled()
  })

  it('rien n’est écrit dans localStorage', async () => {
    keepForLater(write(async () => { throw offline() }))
    await sendPending()
    expect(storage).toEqual([])
  })
})
