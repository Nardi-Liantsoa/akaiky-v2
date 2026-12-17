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
