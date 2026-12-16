import type { DeviceDetails, DeviceStatus } from '../native/akaikyDevice'

// Signal de vie du téléphone de l'enfant (NAR-147) : batterie, réseau, carte SIM, envoyés
// à POST /api/device/heartbeat tant que l'app est au premier plan. Le serveur en tire les
// alertes (batterie < 15 %, carte SIM absente, silence de 60 minutes). La surveillance en
// arrière-plan, écran éteint, est native (NAR-180, BackgroundStatus.kt) : mêmes règles.
//
// Envoi au démarrage, puis au plus tard toutes les 15 minutes ; tout de suite quand la
// batterie passe sous 15 % ou que l'état de la carte SIM change. Hors ligne : rien n'est
// noté, le relevé suivant (chaque minute) réessaie. Relevé natif en échec : le signal part
// quand même (batterie et charge inconnues, carte SIM et réseau 'unknown', réseau 'none'
// si le navigateur se sait hors ligne) : le téléphone est vivant, c'est l'essentiel.
// `background` n'est jamais envoyé ici (le serveur garde la valeur déjà posée) : seule la surveillance native
// en arrière-plan (NAR-180) l'envoie à vrai et active l'alerte « silence ».
// `protection` (NAR-319) : `full` (Device Owner) ou `partial` (mode simple, ping de 30 s), donné par la coque
// (AkaikyBackground.status) ; coque antérieure : absent (le serveur garde la valeur connue). Un changement
// part tout de suite.
export const HEARTBEAT_EVERY_MS = 15 * 60_000
// Envoi sans réponse au-delà : abandonné (compté comme un échec), pour qu'un envoi bloqué
// ne fige jamais le verrou « un envoi à la fois ».
export const HEARTBEAT_TIMEOUT_MS = 20_000
export const BATTERY_LOW = 15

export type SimState = 'ready' | 'absent' | 'locked' | 'unknown'
export type Protection = 'full' | 'partial'
export interface HeartbeatBody extends DeviceDetails {
  batteryPct: number | null
  charging: boolean | null
  network: 'wifi' | 'mobile' | 'none' | 'unknown'
  simState: SimState
  protection?: Protection
}
const PROTECTIONS: readonly unknown[] = ['full', 'partial']

// Relevés détaillés (NAR-313) : seulement ceux que la coque donne (clé absente = coque antérieure :
// le serveur garde la valeur connue), chacun vérifié ; une valeur hors vocabulaire part à null
// (indisponible) plutôt que de faire refuser tout le signal.
const ONE_OF: Partial<Record<keyof DeviceDetails, readonly unknown[]>> = {
  chargingSource: ['ac', 'usb', 'wireless'],
  wifiQuality: ['good', 'fair', 'weak'],
  mobileGen: ['2G', '3G', '4G', '5G'],
  ringerMode: ['normal', 'vibrate', 'silent']
}
const BOOLS: (keyof DeviceDetails)[] = ['batteryFull', 'airplaneMode', 'powerSaver', 'locationEnabled']
const DETAIL_KEYS: (keyof DeviceDetails)[] = ['chargingSource', 'batteryFull', 'wifiQuality', 'carrier', 'mobileGen', 'signalBars',
  'ringerMode', 'airplaneMode', 'storageFreeBytes', 'storageTotalBytes', 'powerSaver', 'locationEnabled', 'appVersion', 'osVersion']
const STORAGE_MAX = 2 ** 50
function detailsOf(s: DeviceStatus): DeviceDetails {
  const out: Record<string, unknown> = {}
  for (const k of DETAIL_KEYS) {
    if (!(k in s)) continue
    const v = s[k]
    const list = ONE_OF[k]
    let ok: boolean
    if (v === null) ok = true
    else if (list) ok = list.includes(v)
    else if (BOOLS.includes(k)) ok = typeof v === 'boolean'
    else if (k === 'signalBars') ok = Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 4
    else if (k === 'storageFreeBytes') ok = Number.isSafeInteger(v) && (v as number) >= 0 && (v as number) <= STORAGE_MAX
    else if (k === 'storageTotalBytes') ok = Number.isSafeInteger(v) && (v as number) > 0 && (v as number) <= STORAGE_MAX
    else ok = typeof v === 'string' && v.length <= 64
    out[k] = ok ? v : null
  }
  const d = out as DeviceDetails
  if (typeof d.storageFreeBytes === 'number' && typeof d.storageTotalBytes === 'number' && d.storageFreeBytes > d.storageTotalBytes) {
    d.storageFreeBytes = null
    d.storageTotalBytes = null
  }
  return d
}

// États dont un changement part tout de suite (NAR-313, comme le natif) : sonnerie, mode avion,
// économie de batterie, localisation (le Wi-Fi et le chargeur : réseau et charge, ci-dessous).
const WATCHED: (keyof DeviceDetails)[] = ['ringerMode', 'airplaneMode', 'powerSaver', 'locationEnabled']

const SIM_STATES: SimState[] = ['ready', 'absent', 'locked', 'unknown']

// Relevé natif → corps attendu par le serveur. « other » (Ethernet, VPN…) : une connexion
// qui n'est pas celle de l'opérateur, comptée avec le Wi-Fi. Pas de relevé (natif en
// échec) : tout inconnu ; `online` (navigator.onLine) donne seulement « aucun réseau ».
export function heartbeatBody(s: DeviceStatus | null, online?: boolean, protection?: unknown): HeartbeatBody {
  const mode = PROTECTIONS.includes(protection) ? { protection: protection as Protection } : {}
  if (!s) return { batteryPct: null, charging: null, network: online === false ? 'none' : 'unknown', simState: 'unknown', ...mode }
  const pct = typeof s.battery === 'number' && Number.isFinite(s.battery) && s.battery >= 0 && s.battery <= 100 ? Math.round(s.battery) : null
  return {
    batteryPct: pct,
    charging: typeof s.charging === 'boolean' ? s.charging : null,
    network: s.network === 'cellular' ? 'mobile' : s.network === 'none' ? 'none' : 'wifi',
    simState: s.simState && SIM_STATES.includes(s.simState) ? s.simState : 'unknown',
    ...detailsOf(s),
    ...mode
  }
}

export interface LastBeat { at: number, body: HeartbeatBody }

export function heartbeatDue(last: LastBeat | null, next: HeartbeatBody, now: number): boolean {
  if (!last) return true
  if (now - last.at >= HEARTBEAT_EVERY_MS || now < last.at) return true
  if (next.simState !== last.body.simState) return true
  // NAR-313 : Wi-Fi perdu ou revenu, chargeur branché ou débranché, et les états surveillés ; une
  // valeur inconnue n'est jamais un changement.
  const known = (v: unknown) => v !== null && v !== undefined && v !== 'unknown'
  const changed = (a: unknown, b: unknown) => known(a) && known(b) && a !== b
  if (changed(last.body.network === 'wifi' ? 'wifi' : last.body.network === 'unknown' ? 'unknown' : 'off', next.network === 'wifi' ? 'wifi' : next.network === 'unknown' ? 'unknown' : 'off')) return true
  if (changed(last.body.charging, next.charging)) return true
  if (WATCHED.some((k) => changed(last.body[k], next[k]))) return true
  if (changed(last.body.protection, next.protection)) return true
  const wasLow = last.body.batteryPct !== null && last.body.batteryPct < BATTERY_LOW
  const isLow = next.batteryPct !== null && next.batteryPct < BATTERY_LOW
  return isLow && !wasLow
}

const browserOnline = () => typeof navigator === 'undefined' ? undefined : navigator.onLine

// Un envoi à la fois ; le dernier envoi réussi sert de référence. reset() (session
// effacée) change de génération : un envoi parti avant et terminé après n'écrit pas `last`
// (la nouvelle session repart d'un premier signal).
export function createHeartbeat({ post, now, online = browserOnline, timeoutMs = HEARTBEAT_TIMEOUT_MS }: {
  post: (body: HeartbeatBody) => Promise<unknown>, now: () => number, online?: () => boolean | undefined, timeoutMs?: number
}) {
  let last: LastBeat | null = null
  let inflight = false
  let generation = 0
  return {
    // Renvoie vrai si un signal est parti. `status` null : relevé natif en échec. `force` :
    // état demandé par un parent (push `status`, 02/12/2026), envoyé même s'il n'est pas dû. Un
    // envoi déjà en vol l'emporte (même relevé, à quelques secondes près) : rien n'est rejoué.
    // `protection` : mode lu sur la coque (NAR-319), absent si elle ne le donne pas.
    async tick(status: DeviceStatus | null, { force = false, protection }: { force?: boolean, protection?: unknown } = {}): Promise<boolean> {
      if (inflight) return false
      const body = heartbeatBody(status, status ? undefined : online(), protection)
      const at = now()
      if (!force && !heartbeatDue(last, body, at)) return false
      inflight = true
      const gen = generation
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        // deviceSession.post n'accepte pas de signal d'abandon : course avec un délai. La
        // requête abandonnée peut encore aboutir côté serveur ; elle n'est simplement pas notée.
        await Promise.race([post(body), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), timeoutMs) })])
        if (gen !== generation) return false
        last = { at, body }
        return true
      } catch {
        return false
      } finally {
        clearTimeout(timer)
        if (gen === generation) inflight = false
      }
    },
    reset() { generation++; last = null; inflight = false }
  }
}
