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

describe('inBounds', () => {
  it('dans ou hors de la zone des tuiles ; zone inconnue = dedans', async () => {
    const { inBounds } = await import('./mapArea')
    const tana: [number, number, number, number] = [47.515, -18.925, 47.535, -18.905]
    expect(inBounds(-18.915, 47.525, tana)).toBe(true)
    expect(inBounds(-18.8792, 47.5079, tana)).toBe(false)
    expect(inBounds(-18.8792, 47.5079, null)).toBe(true)
  })
})
