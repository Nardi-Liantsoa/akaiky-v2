import { describe, expect, it } from 'vitest'
import { byPerson, easeInOut, GLIDE_MS, glideAt, glideDuration } from './mapFollow'

describe('suivi sur la carte (NAR-339)', () => {
  it('glisse en douceur et arrive exactement sur la nouvelle position', () => {
    const from = { lng: 47.5, lat: -18.9 }, to = { lng: 47.6, lat: -18.8 }
    expect(glideAt(from, to, 0)).toEqual(from)
    expect(glideAt(from, to, 1)).toEqual(to)
    expect(glideAt(from, to, 2)).toEqual(to)
    const mid = glideAt(from, to, 0.5)
    expect(mid.lng).toBeCloseTo(47.55, 10)
    expect(mid.lat).toBeCloseTo(-18.85, 10)
    // Lent au départ et à l'arrivée.
    expect(easeInOut(0.1)).toBeLessThan(0.1)
    expect(easeInOut(0.9)).toBeGreaterThan(0.9)
    expect(easeInOut(-1)).toBe(0)
  })
  it('aucun glissement avec « Réduire les animations »', () => {
    expect(glideDuration(true)).toBe(0)
    expect(glideDuration(false)).toBe(GLIDE_MS)
  })
  it('seul un geste de la personne arrête le suivi', () => {
    expect(byPerson({ originalEvent: new Event('mousedown') })).toBe(true)
    expect(byPerson({})).toBe(false)
    expect(byPerson({ originalEvent: undefined })).toBe(false)
  })
})
