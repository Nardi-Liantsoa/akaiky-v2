import { describe, expect, it } from 'vitest'
import { formatPhone, phoneFull, phoneLocal, samePhone, typedDigits } from './phone'

describe('formatPhone', () => {
  it('groupes lisibles pour Madagascar et la France, autres numéros tels quels', () => {
    expect(formatPhone('+261341234567')).toBe('+261 34 12 345 67')
    expect(formatPhone('+33612345678')).toBe('+33 6 12 34 56 78')
    expect(formatPhone('+14155550123')).toBe('+14155550123')
  })
})

describe('samePhone', () => {
  it('la forme lisible d’un numéro est ce numéro', () => {
    expect(samePhone('+261 34 12 345 67', '+261341234567')).toBe(true)
    expect(samePhone(' +261341234567 ', '+261341234567')).toBe(true)
    expect(samePhone('+261-34-12.345 (67)', '+261341234567')).toBe(true)
  })
  it('un autre numéro, ou une écriture locale, est un changement', () => {
    expect(samePhone('+261 34 12 345 68', '+261341234567')).toBe(false)
    expect(samePhone('034 12 345 67', '+261341234567')).toBe(false)
  })
  it('vide et absent se valent', () => {
    expect(samePhone('', null)).toBe(true)
    expect(samePhone('  ', null)).toBe(true)
    expect(samePhone('', '+261341234567')).toBe(false)
    expect(samePhone('+261341234567', null)).toBe(false)
  })
})


describe('saisie avec indicatif (PhoneField, NAR-268)', () => {
  it('ajoute l’indicatif à une saisie nationale, garde « 0… » et « +… »', () => {
    expect(phoneFull('34 12 345 67', '+261')).toBe('+261 34 12 345 67')
    expect(phoneFull('034 12 345 67', '+261')).toBe('034 12 345 67')
    expect(phoneFull('+33 6 12 34 56 78', '+261')).toBe('+33 6 12 34 56 78')
    expect(phoneFull('  ', '+261')).toBe('')
  })
  it('retire l’indicatif seulement suivi d’un espace ou d’un chiffre', () => {
    expect(phoneLocal('+261 34 12 345 67', '+261')).toBe('34 12 345 67')
    expect(phoneLocal('+261341234567', '+261')).toBe('341234567')
    expect(phoneLocal('+261', '+261')).toBe('+261')
    expect(phoneLocal('+33 6 12', '+261')).toBe('+33 6 12')
  })
  it('compte les chiffres tapés, sans l’indicatif ajouté', () => {
    expect(typedDigits('+261 3', '+261')).toBe(1)
    expect(typedDigits('+261 34 12 345 67', '+261')).toBe(9)
    expect(typedDigits('034 12', '+261')).toBe(5)
  })
})
