import { describe, expect, it } from 'vitest'
import { encodePairCode, parsePairCode } from './pairCode'

const TOKEN = 'A'.repeat(20) + '-_' + 'z9'.repeat(10) + 'b'

describe('code d’appairage scanné', () => {
  it('aller-retour : le jeton seul, derrière le préfixe versionné', () => {
    expect(TOKEN).toHaveLength(43)
    expect(encodePairCode(TOKEN)).toBe(`akaiky-pair:1:${TOKEN}`)
    expect(parsePairCode(encodePairCode(TOKEN))).toBe(TOKEN)
    expect(parsePairCode(`  akaiky-pair:1:${TOKEN}\n`)).toBe(TOKEN)
  })

  it('refuse ce qui n’est pas un code Akaiky', () => {
    for (const text of ['', TOKEN, `https://example.org/?t=${TOKEN}`, `akaiky-pair:2:${TOKEN}`, `akaiky-pair:1:${TOKEN}x`,
      `akaiky-pair:1:${TOKEN.slice(1)}`, `akaiky-pair:1:${TOKEN.slice(1)}=`, `AKAIKY-PAIR:1:${TOKEN}`]) {
      expect(parsePairCode(text)).toBeNull()
    }
  })

  it('n’encode jamais autre chose qu’un jeton', () => {
    expect(() => encodePairCode('https://example.org')).toThrow()
  })
})
