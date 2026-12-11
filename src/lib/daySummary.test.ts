import { describe, expect, it } from 'vitest'
import { MESSAGES } from '../i18n/messages'
import { daySummary } from './daySummary'

const t = MESSAGES.fr
const zero = { calls: 0, blocked: 0, messages: 0, unlocks: 0, sos: 0 }

describe('daySummary', () => {
  it('matinée calme et un appel inconnu bloqué (board 02)', () => {
    expect(daySummary({ ...zero, calls: 2, messages: 1, blocked: 1 }, 'morning', t)).toBe('Une matinée calme, un appel inconnu bloqué')
  })
  it('rien du tout : une journée sans rien', () => {
    expect(daySummary(zero, 'day', t)).toBe('Une journée sans appel ni message')
  })
  it('beaucoup d’échanges : une journée animée', () => {
    expect(daySummary({ ...zero, calls: 3, messages: 2 }, 'day', t)).toBe('Une journée animée')
  })
  it('un SOS passe avant tout, sans parler des bloqués', () => {
    expect(daySummary({ ...zero, sos: 1, blocked: 2 }, 'day', t)).toBe('Une journée avec un SOS')
  })
  it('plusieurs bloqués au pluriel', () => {
    expect(daySummary({ ...zero, calls: 1, blocked: 2 }, 'day', t)).toBe('Une journée calme, 2 appels inconnus bloqués')
  })
})
