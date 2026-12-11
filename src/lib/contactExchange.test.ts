import { describe, expect, it } from 'vitest'
import { MESSAGES } from '../i18n/messages'
import { contactExchange } from './contactExchange'

const t = MESSAGES.fr
const now = new Date('2026-12-11T10:00:00Z') // 13:00 à Madagascar

describe('contactExchange', () => {
  it('appel décroché aujourd’hui : heure de Madagascar et durée arrondie à la minute', () => {
    expect(contactExchange('2026-12-11T09:12:00Z', 130, 'Rasoa', t, 'fr', now)).toBe('A parlé avec Rasoa à 12:12 · 2 min')
  })
  it('appel très court : au moins une minute', () => {
    expect(contactExchange('2026-12-11T09:12:00Z', 10, 'Rasoa', t, 'fr', now)).toBe('A parlé avec Rasoa à 12:12 · 1 min')
  })
  it('sans durée : appel manqué', () => {
    expect(contactExchange('2026-12-11T05:20:00Z', null, 'Rasoa', t, 'fr', now)).toBe('Appel manqué à 08:20')
  })
  it('autre jour (à Madagascar) : la date seulement', () => {
    expect(contactExchange('2026-12-10T20:30:00Z', 60, 'Rasoa', t, 'fr', now)).toMatch(/^Dernier appel : /)
  })
})
