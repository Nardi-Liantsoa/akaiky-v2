import { describe, expect, it } from 'vitest'
import { appendPage, mergeFresh, nextOngoingEnd, type JournalItem } from './journal'

const open = (id: string, until: string): JournalItem => ({ id, kind: 'unlock', at: '2026-11-30T09:00:00Z', source: 'code', durationS: null, ongoing: true, until })
const closed = (id: string, durationS = 300): JournalItem => ({ id, kind: 'unlock', at: '2026-11-30T09:00:00Z', source: 'code', durationS })

describe('journal (NAR-253)', () => {
  it('mergeFresh : met à jour par identifiant, retire une sortie en cours que le serveur ne renvoie plus', () => {
    const shown = [open('d1', '2026-11-30T09:15:00Z'), closed('e1', 60)]
    expect(mergeFresh(shown, [closed('e1', 90)])).toEqual([closed('e1', 90)])
    // Un élément ordinaire absent de la relecture (page plus courte) reste.
    expect(mergeFresh([closed('e2')], [])).toEqual([closed('e2')])
  })

  it('appendPage : jamais deux fois le même élément', () => {
    expect(appendPage([open('d1', '2026-11-30T09:15:00Z')], [open('d1', '2026-11-30T09:15:00Z'), closed('e1')]).map((i) => i.id)).toEqual(['d1', 'e1'])
  })

  it('nextOngoingEnd : la plus proche échéance d’une sortie en cours, relecture d’un SOS en cours, sinon null', () => {
    expect(nextOngoingEnd([closed('e1'), open('d1', '2026-11-30T09:15:00Z'), open('d2', '2026-11-30T09:10:00Z')])).toBe(Date.parse('2026-11-30T09:10:00Z'))
    expect(nextOngoingEnd([closed('e1')])).toBeNull()
    // SOS en cours : relu toutes les 30 s ; fini : plus de relecture.
    const sos = (status: 'active' | 'ended'): JournalItem => ({ id: 's1', kind: 'sos', at: '2026-11-30T09:00:00Z', status, handledBy: null, handledAt: null })
    expect(nextOngoingEnd([sos('active')], 1000)).toBe(31_000)
    expect(nextOngoingEnd([sos('ended')], 1000)).toBeNull()
    // SOS resté hors ligne (NAR-256) : fini par nature, jamais relu.
    expect(nextOngoingEnd([{ id: 'r1', kind: 'sos', at: '2026-11-30T09:00:00Z', offline: true, outcome: 'interrupted', answeredBy: null }], 1000)).toBeNull()
  })
})
