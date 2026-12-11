import { describe, expect, it } from 'vitest'
import { inMadagascar } from './mapArea'

describe('inMadagascar', () => {
  it('Antananarivo, Toliara et Antsiranana sont dans la zone', () => {
    expect(inMadagascar(-18.9137, 47.5361)).toBe(true)
    expect(inMadagascar(-23.35, 43.67)).toBe(true)
    expect(inMadagascar(-12.28, 49.29)).toBe(true)
  })
  it('Paris, La Réunion et Maurice sont hors zone', () => {
    expect(inMadagascar(48.8566, 2.3522)).toBe(false)
    expect(inMadagascar(-21.11, 55.53)).toBe(false)
    expect(inMadagascar(-20.16, 57.5)).toBe(false)
  })
})
