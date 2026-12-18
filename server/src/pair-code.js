// Code d'appairage saisi (mode simple) : 8 caractères tirés d'un alphabet sans ambiguïté, que le
// parent lit et que l'enfant tape. Même ligne que le jeton du QR (pairing_tokens, 15 min, usage unique).
//
// Alphabet : chiffres 2 à 9 et lettres sans I, L, O (31 signes, ni 0/O ni 1/I/L à confondre).
// 31^8 ≈ 8,5 × 10^11 codes, soit 39,6 bits. Force brute bornée par 10 essais par IP (/64) et par
// 15 min, et 600 essais par heure pour tout le serveur (quota en base) : au plafond global, 14 400
// essais par jour, chacun ayant une chance sur 8,5 × 10^11 par code valable au même moment.
// Code stocké en HMAC-SHA256 (clé HKDF de DATA_ENCRYPTION_KEY) : la base seule ne permet pas d'essayer.
import { createHmac, hkdfSync, randomInt } from 'node:crypto'

export const PAIR_CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'
export const PAIR_CODE_LENGTH = 8

export function newPairCode() {
  let code = ''
  for (let i = 0; i < PAIR_CODE_LENGTH; i++) code += PAIR_CODE_ALPHABET[randomInt(PAIR_CODE_ALPHABET.length)]
  return code
}

// Tirets, espaces et casse ignorés ; null si ce n'est pas un code possible.
export function normalizePairCode(raw) {
  if (typeof raw !== 'string') return null
  const code = raw.replace(/[\s-]/g, '').toUpperCase()
  if (code.length !== PAIR_CODE_LENGTH) return null
  for (const c of code) if (!PAIR_CODE_ALPHABET.includes(c)) return null
  return code
}

export function pairCodeHasher(dataKey) {
  const key = Buffer.from(hkdfSync('sha256', Buffer.from(dataKey, 'hex'), Buffer.alloc(0), 'akaiky:pairing-codes', 32))
  return (code) => createHmac('sha256', key).update(code).digest()
}
