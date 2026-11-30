import { describe, expect, it } from 'vitest'
import type { SosSummary } from '../api/sos'
import { dismiss, MAX_DISMISSED, parseDismissed, prune, serializeDismissed, visibleAlerts } from './sosDismiss'

const A = '6f1c2b1e-0000-4000-8000-0000000005a1'
const B = '6f1c2b1e-0000-4000-8000-0000000005b2'
const ME = '6f1c2b1e-0000-4000-8000-0000000000aa'
const alert = (id: string, status: SosSummary['status'] = 'active'): SosSummary => ({
  id, childId: '6f1c2b1e-0000-4000-8000-000000000101', startedAt: '2026-11-30T07:00:00Z', endsAt: '2026-11-30T07:15:00Z',
  cancelledAt: null, handledAt: status === 'handled' ? '2026-11-30T07:02:00Z' : null, status
})

describe('sosDismiss', () => {
  it('masque cette alerte seulement ; une autre reste visible', () => {
    const d = dismiss([], alert(A))
    expect(visibleAlerts([alert(A), alert(B)], d).map((a) => a.id)).toEqual([B])
  })

  it('une alerte masquée active réapparaît quand son état change, et son masquage est oublié', () => {
    const d = dismiss([], alert(A))
    const now = [alert(A, 'handled')]
    expect(visibleAlerts(now, d).map((a) => a.id)).toEqual([A])
    expect(prune(d, now)).toEqual([])
    // Masquée de nouveau une fois prise en charge : reste masquée tant qu'elle ne change plus.
    const again = dismiss(prune(d, now), alert(A, 'handled'))
    expect(visibleAlerts(now, again)).toEqual([])
  })

  it('oublie les alertes que le serveur ne renvoie plus', () => {
    const d = dismiss(dismiss([], alert(A)), alert(B))
    expect(prune(d, [alert(B)])).toEqual([{ id: B, status: 'active' }])
  })

  it(`garde ${MAX_DISMISSED} alertes au plus, les plus récentes`, () => {
    let d = parseDismissed(null, ME)
    const ids = Array.from({ length: MAX_DISMISSED + 3 }, (_, i) => `6f1c2b1e-0000-4000-8000-${String(i).padStart(12, '0')}`)
    for (const id of ids) d = dismiss(d, alert(id))
    expect(d).toHaveLength(MAX_DISMISSED)
    expect(d[0].id).toBe(ids[3])
  })

  it('valeur stockée invalide : ignorée, entrée par entrée', () => {
    expect(parseDismissed('pas du json', ME)).toEqual([])
    expect(parseDismissed('{"id":"x"}', ME)).toEqual([])
    expect(parseDismissed(JSON.stringify({ user: ME, alerts: [
      { id: A.toUpperCase(), status: 'active' },
      { id: 'pas-un-uuid', status: 'active' },
      { id: B, status: 'inconnu' },
      { id: A, status: 'handled' },
      null, 3
    ] }), ME)).toEqual([{ id: A, status: 'active' }])
  })

  it('relu par le même compte seulement', () => {
    const raw = serializeDismissed(ME, dismiss([], alert(A)))
    expect(parseDismissed(raw, ME)).toEqual([{ id: A, status: 'active' }])
    expect(parseDismissed(raw, '6f1c2b1e-0000-4000-8000-0000000000bb')).toEqual([])
  })
})
