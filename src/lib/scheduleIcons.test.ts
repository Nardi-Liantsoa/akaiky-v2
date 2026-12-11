import { describe, expect, it } from 'vitest'
import { iconForName, scheduleIcon } from './scheduleIcons'

describe('icônes des plages', () => {
  it('propose une icône d’après le nom, dans les trois langues', () => {
    expect(iconForName('École')).toBe('school')
    expect(iconForName('Sortie piscine')).toBe('ball')
    expect(iconForName('Alina')).toBe('moon')
    expect(iconForName('Homework')).toBe('pencil')
    expect(iconForName('Atelier')).toBeNull()
  })
  it('icône inconnue ou absente : le livre', () => {
    expect(scheduleIcon('moon')).toBe('moon')
    expect(scheduleIcon(null)).toBe('book')
    expect(scheduleIcon('rocket')).toBe('book')
  })
})
