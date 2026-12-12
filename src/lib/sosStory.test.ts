import { describe, expect, it } from 'vitest'
import { MESSAGES } from '../i18n/messages'
const fr = MESSAGES.fr
import { sosStory } from './sosStory'

describe('sosStory', () => {
  const startedAt = '2026-12-12T10:51:00Z'
  it('une seule frise dans l’ordre des heures : déclenchement, téléphone, gestes des membres ; jamais « a vu » ni la prise en charge vue par le téléphone', () => {
    const lines = sosStory({
      startedAt,
      events: [
        { kind: 'handled', at: '2026-12-12T10:52:10Z', name: 'Alice', isMe: true },
        { kind: 'seen', at: '2026-12-12T10:51:20Z', name: 'Papa', isMe: false },
        { kind: 'coming', at: '2026-12-12T10:51:40Z', name: 'Papa', isMe: false }
      ],
      runs: [{ startedAt, outcome: 'handled', steps: [
        { atS: 2, kind: 'sms', contact: 'Maman', result: 'sent' },
        { atS: 30, kind: 'call', contact: 'Maman', result: 'noAnswer' },
        { atS: 75, kind: 'handled' }
      ] }]
    }, 'Rasoa', fr)
    expect(lines.map((l) => [l.text, l.strong])).toEqual([
      ['SOS déclenché', false],
      ['SMS envoyé à Maman', false],
      [fr.sosAlert.runNoAnswer('Maman'), false],
      ['Papa arrive', false],
      ['Vous avez pris en charge · appels arrêtés', true]
    ])
  })
  it('sans déroulé du téléphone : le déclenchement seul', () => {
    expect(sosStory({ startedAt, events: [] }, 'Rasoa', fr).map((l) => l.text)).toEqual(['SOS déclenché'])
  })
})
