import { describe, expect, it } from 'vitest'
import { encodePairCode, formatPairCode, pairCodeFrom, parsePairCode, typedPairCode, validPairCode } from './pairCode'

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

describe('code d’appairage tapé (mode simple)', () => {
  it('saisie ramenée aux signes du code : majuscules, sans espaces ni tirets, 8 au plus', () => {
    expect(typedPairCode('abcd-efgh')).toBe('ABCDEFGH')
    expect(typedPairCode('  2345 6789  ')).toBe('23456789')
    expect(typedPairCode('ABCD EFGH JK')).toBe('ABCDEFGH')
    expect(typedPairCode('abc')).toBe('ABC')
  })

  it('signes absents de l’alphabet (0, 1, I, L, O, ponctuation) ignorés', () => {
    expect(typedPairCode('O0I1L!ab')).toBe('AB')
  })

  it('texte collé : le code isolé est pris tel quel, les mots autour ignorés', () => {
    expect(pairCodeFrom('Code : K7MQ-2XPA')).toBe('K7MQ2XPA')
    expect(pairCodeFrom('Voici le code k7mq 2xpa, valable 15 min')).toBe('K7MQ2XPA')
    expect(pairCodeFrom('k7mq2xpa')).toBe('K7MQ2XPA')
    expect(pairCodeFrom(' K7MQ 2XPA ')).toBe('K7MQ2XPA')
    // Saisie en cours, ou sans code isolé : les signes du code dans l'ordre.
    expect(pairCodeFrom('k7m')).toBe('K7M')
    expect(pairCodeFrom('K7 MQ 2X PA')).toBe('K7MQ2XPA')
  })

  it('affichage en deux groupes de quatre', () => {
    expect(formatPairCode('ABCDEFGH')).toBe('ABCD EFGH')
  })

  it('code du serveur accepté seulement au bon format', () => {
    expect(validPairCode('K7MQ2XPA')).toBe('K7MQ2XPA')
    for (const c of [undefined, null, 42, '', 'k7mq2xpa', 'K7MQ2XP', 'K7MQ2XPO', 'K7MQ 2XP']) expect(validPairCode(c)).toBe('')
  })
})
