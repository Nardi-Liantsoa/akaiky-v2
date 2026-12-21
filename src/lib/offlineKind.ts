// Démarrage sans session vérifiable (NAR-352, canvas « Akaiky · Pas d'Internet », pages 1 et 2). Un statut 0
// confond téléphone sans réseau et serveur muet : `navigator.onLine` les sépare. Une vraie réponse du
// serveur (429, 5xx : `server`) prouve que le réseau passe, quoi que dise `onLine` (WebView, VPN). Sans
// réseau, on attend l'événement `online` ; réseau présent, on réessaie seul, de plus en plus espacé.
export type OfflineKind = 'none' | 'noNetwork' | 'serverDown'

export function offlineKind(offline: false | 'network' | 'server', online: boolean): OfflineKind {
  if (!offline) return 'none'
  return offline === 'server' || online ? 'serverDown' : 'noNetwork'
}

const DELAYS_S = [12, 30, 60]

// Délai avant le nouvel essai automatique numéro `attempt` (0 = le premier) : 12 s, 30 s, puis 60 s.
export function retryDelayS(attempt: number): number {
  return DELAYS_S[Math.min(Math.max(0, Math.floor(attempt)), DELAYS_S.length - 1)]
}
