import { describe, expect, it } from 'vitest'
import { AVATAR_COLORS, colorToken, initial, initials2, leastUsedColor, memberColor } from './avatar'

describe('avatar', () => {
  it('initiale : premier caractère visible, en majuscule', () => {
    expect(initial('fy')).toBe('F')
    expect(initial('  élodie')).toBe('É')
    expect(initial('👨‍👩‍👧 Rabe')).toBe('👨‍👩‍👧')
    expect(initial('   ')).toBe('')
  })
  it('couleurs : liste fermée, chacune liée à un jeton', () => {
    for (const c of AVATAR_COLORS) expect(colorToken(c)).toMatch(/^var\(--[a-z-]+\)$/)
    expect(new Set(AVATAR_COLORS.map(colorToken)).size).toBe(AVATAR_COLORS.length)
  })
})

describe('leastUsedColor', () => {
  it('propose la première couleur quand rien n’est pris', () => {
    expect(leastUsedColor([])).toBe('orange')
  })
  it('propose la moins portée, la première de la liste à égalité', () => {
    expect(leastUsedColor(['orange'])).toBe('blue')
    expect(leastUsedColor(['orange', 'blue', 'violet', 'green', 'yellow', 'orange'])).toBe('blue')
    expect(leastUsedColor(['orange', 'orange', 'blue', null, 'inconnue'])).toBe('violet')
  })
})

describe('initials2', () => {
  it('deux lettres, majuscule puis minuscule', () => {
    expect(initials2('LIANTSOA')).toBe('Li')
    expect(initials2('rado')).toBe('Ra')
  })
  it('un seul caractère, espaces et nom vide', () => {
    expect(initials2('A')).toBe('A')
    expect(initials2('  r iv')).toBe('Ri')
    expect(initials2('   ')).toBe('')
  })
})

describe('memberColor', () => {
  // Identifiants de compte des tests e2e (tests/e2e/mock.ts) ; attendus calculés hors du code (FNV-1a 32 bits, modulo 5).
  it('une couleur fixe par compte, tirée de son identifiant', () => {
    expect(memberColor('6f1c2b1e-0000-4000-8000-000000000001')).toBe('orange')
    expect(memberColor('6f1c2b1e-0000-4000-8000-000000000002')).toBe('violet')
    expect(memberColor('6f1c2b1e-0000-4000-8000-000000000003')).toBe('green')
  })
  it('stable d’un appel à l’autre et toujours un jeton d’avatar', () => {
    const ids = Array.from({ length: 200 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`)
    for (const id of ids) {
      expect(memberColor(id)).toBe(memberColor(id))
      expect(AVATAR_COLORS).toContain(memberColor(id))
    }
    // Les cinq couleurs servent : la règle ne retombe pas toujours sur la même.
    expect(new Set(ids.map(memberColor)).size).toBe(AVATAR_COLORS.length)
  })
})
