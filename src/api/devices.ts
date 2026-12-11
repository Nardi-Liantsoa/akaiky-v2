import { api } from './http'

// Charge utile du QR de provisionnement Android (Device Owner), construite par le
// serveur : le seul secret est le jeton d'appairage, 15 minutes et usage unique.
export interface Pairing {
  expiresAt: string
  provisioning: Record<string, unknown>
}

export interface ChildDevice {
  id: string
  model: string | null
  osVersion: string | null
  appVersion: string | null
  createdAt: string
  lastSeenAt: string
}

const child = (id: string) => `/children/${encodeURIComponent(id)}`
export const createPairing = (childId: string) => api.post<Pairing>(`${child(childId)}/pairing`, {})
export const listDevices = (childId: string) => api.get<ChildDevice[]>(`${child(childId)}/devices`)
export const revokeDevice = (id: string) => api.post<{ ok: true }>(`/devices/${encodeURIComponent(id)}/revoke`, {})

// État du téléphone de l'enfant (NAR-147) : derniers relevés et alertes ouvertes.
export type AlertKind = 'battery_low' | 'sim_absent' | 'silent'
export interface DeviceStatusInfo {
  id: string
  model: string | null
  batteryPct: number | null
  charging: boolean | null
  network: 'wifi' | 'mobile' | 'none' | 'unknown' | null
  simState: 'ready' | 'absent' | 'locked' | 'unknown' | null
  // Dernier signal du téléphone ; null tant qu'il n'en a envoyé aucun.
  statusAt: string | null
  alerts: { kind: AlertKind, openedAt: string }[]
}
// Dernier relevé connu d'un téléphone, vu de la carte de l'accueil (NAR-311).
export type PhoneReading = { statusAt: string, batteryPct: number | null, network: DeviceStatusInfo['network'], backOnlineWatch: boolean }
// `backOnlineWatch` (NAR-311) : ce membre a demandé à être prévenu au retour du téléphone ; absent
// d'un serveur antérieur.
export const getChildStatus = (childId: string) => api.get<{ devices: DeviceStatusInfo[], backOnlineWatch?: boolean }>(`${child(childId)}/status`)
// « Me prévenir quand il revient » (NAR-311) : demande à usage unique de CE membre.
export const setBackOnlineWatch = (childId: string, watch: boolean) => watch
  ? api.put<{ watching: boolean }>(`${child(childId)}/back-online`, {})
  : api.del<{ watching: boolean }>(`${child(childId)}/back-online`)
// Réveil du téléphone pour qu'il envoie son état tout de suite (02/12/2026) ; heure du serveur.
export const refreshChildStatus = (childId: string) => api.post<{ requestedAt: string, devices: number, woken: number, pending: number }>(`${child(childId)}/status/refresh`)
