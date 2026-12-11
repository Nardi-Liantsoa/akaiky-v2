import { api } from './http'
import type { AvatarColor } from '../lib/avatar'

export interface Child {
  id: string
  firstName: string
  // Numéro de l'enfant en E.164 (NAR-194), lu par tous les membres ; null sans numéro.
  phone: string | null
  avatarColor: AvatarColor
  createdAt: string
  // Date du dernier code parent défini (NAR-139) ; le code et son hachage ne sont jamais envoyés.
  parentCodeSetAt: string | null
  // Nouveau code demandé par l'équipe Akaiky (NAR-200) ; effacé dès qu'un code est défini.
  // Facultatif : absent d'une réponse plus ancienne, il vaut « aucune demande ».
  parentCodeResetRequestedAt?: string | null
  // Fin d'un déverrouillage demandé à distance (NAR-168), absente une fois passée.
  remoteUnlockUntil: string | null
  // Sortie du verrou en cours sur un téléphone de l'enfant, rapportée par lui (NAR-216) ;
  // null = verrouillé. Facultatif : absent d'une réponse plus ancienne.
  phoneUnlock?: { until: string, source: 'code' | 'remote', startedAt: string } | null
  // Dernier reverrouillage demandé par un gestionnaire (NAR-216).
  relockRequestedAt?: string | null
  // Dernier passage du téléphone de l'enfant (NAR-174) ; null sans téléphone relié.
  phoneLastSeenAt: string | null
  // Sirène pendant un SOS (NAR-151), appliquée hors ligne par le téléphone de l'enfant.
  sosSiren: boolean
  // Synchro des réglages (NAR-311) : version de la configuration, version dont le réveil est parti,
  // version relue par le téléphone actif (null : sans téléphone ou rien relu encore) et heure de cette
  // lecture. Facultatifs : absents d'une réponse plus ancienne (l'état n'est alors pas affiché).
  configVersion?: number
  configSentVersion?: number | null
  configAppliedVersion?: number | null
  configAppliedAt?: string | null
}

export const listChildren = () => api.get<Child[]>('/children')
// Sans couleur choisie, le serveur applique sa rotation (calculée sous verrou).
// parentalConsent : autorité parentale et journalisation acceptées (NAR-178), exigé par le serveur.
// phone : numéro saisi (normalisé en E.164 par le serveur) ; absent ou null = aucun numéro.
export const addChild = (firstName: string, avatarColor?: AvatarColor, phone?: string | null) =>
  api.post<Child>('/children', { firstName, ...(avatarColor ? { avatarColor } : {}), ...(phone ? { phone } : {}), parentalConsent: true })
// phone : null efface le numéro (gestionnaires seulement, vérifié par le serveur).
export const updateChild = (id: string, changes: Partial<Pick<Child, 'firstName' | 'avatarColor' | 'phone'>>) =>
  api.patch<Child>(`/children/${encodeURIComponent(id)}`, changes)
export const removeChild = (id: string) => api.del<{ ok: true }>(`/children/${encodeURIComponent(id)}`)
export const setParentCode = (id: string, code: string) =>
  api.put<{ parentCodeSetAt: string }>(`/children/${encodeURIComponent(id)}/parent-code`, { code })
export const remoteUnlock = (id: string) =>
  api.post<{ remoteUnlockUntil: string }>(`/children/${encodeURIComponent(id)}/unlock`)
// Reverrouillage à distance (NAR-216) : rien d'ouvert = rien d'écrit (heure de la demande précédente).
export const remoteRelock = (id: string) =>
  api.del<{ relockRequestedAt: string | null }>(`/children/${encodeURIComponent(id)}/unlock`)
export const setSosSiren = (id: string, enabled: boolean) =>
  api.put<{ sosSiren: boolean }>(`/children/${encodeURIComponent(id)}/sos-siren`, { enabled })
