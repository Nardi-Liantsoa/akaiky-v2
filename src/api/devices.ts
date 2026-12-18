import { api } from './http'

// Charge utile du QR de provisionnement Android (Device Owner), construite par le
// serveur : le seul secret est le jeton d'appairage, 15 minutes et usage unique.
export interface Pairing {
  expiresAt: string
  provisioning: Record<string, unknown>
  // Code à taper sur le téléphone de l'enfant (mode simple), même ligne que le jeton ; absent d'un serveur antérieur.
  code?: string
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
// Sans réinitialisation (NAR-326) : le jeton seul, lu dans les extras du provisionnement, et l'adresse
// publique de l'APK enfant (montrée en QR pour son téléchargement). Réponse inattendue : erreur.
const EXTRAS = 'android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE'
const APK_LOCATION = 'android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION'
export function pairingToken(p: Pairing): string {
  const extras = p.provisioning[EXTRAS] as Record<string, unknown> | undefined
  const token = extras?.['akaiky.pairing']
  if (typeof token !== 'string') throw new Error('jeton d’appairage absent')
  return token
}
export function pairingApkUrl(p: Pairing): string {
  const url = p.provisioning[APK_LOCATION]
  if (typeof url !== 'string' || !url.startsWith('https://')) throw new Error('adresse de l’APK absente')
  return url
}
// withCode : mode simple, le serveur émet aussi le code à taper ; sans (réinitialisation), aucun code n'existe.
export const createPairing = (childId: string, withCode = false) => api.post<Pairing>(`${child(childId)}/pairing`, withCode ? { code: true } : {})
export const listDevices = (childId: string) => api.get<ChildDevice[]>(`${child(childId)}/devices`)
export const revokeDevice = (id: string) => api.post<{ ok: true }>(`/devices/${encodeURIComponent(id)}/revoke`, {})

// État du téléphone de l'enfant (NAR-147) : derniers relevés et alertes ouvertes.
// `unreachable` (NAR-316) : téléphone en protection partielle muet depuis 2 min, même sens que `silent`.
export type AlertKind = 'battery_low' | 'sim_absent' | 'silent' | 'unreachable'
// Ne répond plus : `silent` (60 min) ou, en protection partielle, `unreachable` (2 min).
export const isSilentAlert = (kind: AlertKind) => kind === 'silent' || kind === 'unreachable'
export const hasSilentAlert = (alerts: readonly AlertKind[] | null | undefined) => !!alerts?.some(isSilentAlert)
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
  // Relevés détaillés (NAR-313) : absents d'un serveur antérieur, null tant que la coque du téléphone
  // ne les envoie pas. Jamais le nom du Wi-Fi ni d'usage par application.
  chargingSource?: 'ac' | 'usb' | 'wireless' | null
  batteryFull?: boolean | null
  wifiQuality?: 'good' | 'fair' | 'weak' | null
  carrier?: string | null
  mobileGen?: '2G' | '3G' | '4G' | '5G' | null
  signalBars?: number | null
  ringerMode?: 'normal' | 'vibrate' | 'silent' | null
  airplaneMode?: boolean | null
  airplaneSince?: string | null
  storageFreeBytes?: number | null
  storageTotalBytes?: number | null
  powerSaver?: boolean | null
  locationEnabled?: boolean | null
  appVersion?: string | null
  osVersion?: string | null
  // Mode simple (NAR-318) : 'partial' = protégé sans Device Owner ; absent d'un serveur antérieur
  // (= 'full'). Contournements notés aujourd'hui (jour de Madagascar).
  protection?: 'full' | 'partial'
  escapesToday?: number
}
export const isPartial = (s: Pick<DeviceStatusInfo, 'protection'> | null | undefined) => s?.protection === 'partial'
// Ce qui a changé sur le téléphone aujourd'hui (NAR-313), déduit par le serveur ; les plus récents d'abord.
export type PhoneEventKind = 'plugged' | 'unplugged' | 'battery_low' | 'wifi_lost' | 'wifi_back' | 'sim_removed' | 'sim_back'
  | 'airplane_on' | 'airplane_off' | 'silent_on' | 'silent_off' | 'gap'
export interface PhoneEvent { kind: PhoneEventKind, at: string, pct: number | null, minutes: number | null, carrier: string | null, source: 'ac' | 'usb' | 'wireless' | null }
// Contournements du mode simple (NAR-318, `device_escape_events`) : type et heure seuls ; absents d'un serveur antérieur.
export type EscapeKind = 'unpinned' | 'launcher_changed' | 'guard_off' | 'admin_off' | 'power_menu' | 'safe_mode_attempt'
  | 'shutdown' | 'unseen_boot' | 'permission_lost' | 'role_lost'
export const ESCAPE_KINDS: readonly EscapeKind[] = ['unpinned', 'launcher_changed', 'guard_off', 'admin_off', 'power_menu', 'safe_mode_attempt',
  'shutdown', 'unseen_boot', 'permission_lost', 'role_lost']
export interface EscapeEvent { kind: EscapeKind, at: string }
export const getPhoneEvents = (childId: string) => api.get<{ day: string, events: PhoneEvent[], escapes?: EscapeEvent[] }>(`${child(childId)}/phone-events?day=today`)
// « Toujours joignable ? » (NAR-313) : 12 derniers jours de Madagascar, du plus ancien à aujourd'hui.
export type PhoneDayState = 'reachable' | 'gaps' | 'silent' | 'none'
export const getPhoneDays = (childId: string) => api.get<{ days: { day: string, state: PhoneDayState }[] }>(`${child(childId)}/phone-days`)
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
