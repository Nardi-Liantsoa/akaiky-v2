// QR d'appairage sans réinitialisation (NAR-326) : le parent montre « akaiky-pair:1:<jeton> »,
// l'app enfant le scanne. Jamais une URL : un lecteur de QR ordinaire n'ouvre rien. Le seul
// contenu est le jeton d'appairage (32 octets en base64url, 15 min, usage unique), le même que
// celui du QR de provisionnement : l'échange (POST /api/device/pair) ne change pas.
const PREFIX = 'akaiky-pair:1:'
const TOKEN = /^[A-Za-z0-9_-]{43}$/

export const encodePairCode = (token: string): string => {
  if (!TOKEN.test(token)) throw new Error('jeton d’appairage invalide')
  return PREFIX + token
}

// Jeton du code lu, ou null si ce n'est pas un code Akaiky (espaces autour tolérés : certains
// lecteurs ajoutent un retour à la ligne).
export function parsePairCode(text: string): string | null {
  const s = text.trim()
  if (!s.startsWith(PREFIX)) return null
  const token = s.slice(PREFIX.length)
  return TOKEN.test(token) ? token : null
}

// Code tapé par l'enfant (mode simple) : 8 signes d'un alphabet sans ambiguïté (chiffres 2 à 9,
// lettres sans I, L, O), même règle que server/src/pair-code.js. Le serveur en garde un HMAC seulement.
export const PAIR_CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'
export const PAIR_CODE_LENGTH = 8

// Ce que l'enfant a tapé ou collé, ramené aux signes du code : majuscules, sans espaces ni tirets, et
// sans signe hors alphabet (un O ou un 0 tapé n'existe dans aucun code), 8 au plus.
export function typedPairCode(text: string): string {
  let out = ''
  for (const c of text.toUpperCase()) if (PAIR_CODE_ALPHABET.includes(c) && out.length < PAIR_CODE_LENGTH) out += c
  return out
}

// Texte collé ou tapé → code envoyé : d'abord un code entier isolé dans le texte (« Code : K7MQ-2XPA »,
// quatre signes, un espace ou un tiret au plus, quatre signes), sinon les signes du code dans l'ordre.
const ISOLATED = new RegExp(`(?:^|[^A-Z0-9])([${PAIR_CODE_ALPHABET}]{4})[ -]?([${PAIR_CODE_ALPHABET}]{4})(?![A-Z0-9])`)
export function pairCodeFrom(text: string): string {
  const m = ISOLATED.exec(text.toUpperCase())
  return m ? m[1] + m[2] : typedPairCode(text)
}

// Affichage chez le parent : deux groupes de quatre, plus faciles à lire à voix haute.
export const formatPairCode = (code: string): string => `${code.slice(0, 4)} ${code.slice(4)}`

// Code rendu par le serveur, s'il en a un du bon format ; sinon '' (serveur antérieur : QR seul).
export const validPairCode = (code: unknown): string =>
  typeof code === 'string' && code.length === PAIR_CODE_LENGTH && typedPairCode(code) === code ? code : ''
