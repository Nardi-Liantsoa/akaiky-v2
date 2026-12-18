import type { DeviceStatusInfo, EscapeKind, PhoneEvent } from '../api/devices'
import { formatNumber } from './format'

// « Son téléphone » enrichi (NAR-313) : règles pures des tuiles, du verdict et des encadrés,
// d'après les relevés détaillés du signal. Toute valeur inconnue (null : coque antérieure ou
// relevé indisponible) donne l'affichage d'avant, jamais un faux état.

export const BATTERY_LOW = 15
// Stockage interne libre (octets, unités décimales comme Android) : sous 1 Go « Presque plein »,
// sous 300 Mo « Stockage plein » (Android lui-même prévient vers 10 % ou quelques centaines de Mo ;
// à 300 Mo, photos et mises à jour commencent à échouer).
export const STORAGE_ALMOST = 1e9
export const STORAGE_FULL = 3e8

export type BatteryState = 'unknown' | 'full' | 'charging' | 'normal' | 'low'
export function batteryState(s: Pick<DeviceStatusInfo, 'batteryPct' | 'charging' | 'batteryFull'> | null): BatteryState {
  const pct = s?.batteryPct ?? null
  if (pct === null) return 'unknown'
  if (s?.batteryFull === true || (s?.charging === true && pct >= 100)) return 'full'
  if (s?.charging === true) return 'charging'
  return pct < BATTERY_LOW ? 'low' : 'normal'
}

export type StorageLevel = 'ok' | 'almost' | 'full'
export function storageLevel(free: number | null | undefined, total: number | null | undefined): StorageLevel | null {
  if (typeof free !== 'number' || typeof total !== 'number' || total <= 0 || free < 0) return null
  if (free < STORAGE_FULL) return 'full'
  if (free < STORAGE_ALMOST) return 'almost'
  return 'ok'
}
// Part utilisée (0–1) pour la barre des tuiles « Presque plein » / « Stockage plein ».
export const storageUsed = (free: number, total: number) => Math.min(1, Math.max(0, 1 - free / total))

// Octets → « 3 Go », « 2,5 Go », « 900 Mo » (décimal, comme Android). `units` : libellés traduits.
export function formatBytes(bytes: number, units: { gb: string, mb: string }, locale: string): string {
  if (bytes >= 1e9) {
    const gb = bytes / 1e9
    const n = gb >= 10 ? Math.round(gb) : Math.round(gb * 10) / 10
    return `${formatNumber(n, locale)} ${units.gb}`
  }
  const mb = Math.max(0, Math.round(bytes / 1e7) * 10)
  return `${formatNumber(mb, locale)} ${units.mb}`
}

export type AirplaneState = 'off' | 'on' | 'onWifi'
export function airplaneState(s: Pick<DeviceStatusInfo, 'airplaneMode' | 'network'> | null): AirplaneState | null {
  if (typeof s?.airplaneMode !== 'boolean') return null
  if (!s.airplaneMode) return 'off'
  return s.network === 'wifi' ? 'onWifi' : 'on'
}

// Tuile réseau : Wi-Fi (et sa qualité) ; données mobiles, en rouge « Wi-Fi coupé » si le Wi-Fi a
// été perdu aujourd'hui sans revenir depuis ; aucun réseau ; inconnu.
export type NetTile = 'wifi' | 'wifiCut' | 'mobile' | 'none' | 'unknown'
export function netTile(network: DeviceStatusInfo['network'] | undefined, events: PhoneEvent[]): NetTile {
  if (network === 'wifi') return 'wifi'
  if (network === 'none') return 'none'
  if (network !== 'mobile') return 'unknown'
  // Événements les plus récents d'abord : le dernier mouvement du Wi-Fi décide.
  const last = events.find((e) => e.kind === 'wifi_lost' || e.kind === 'wifi_back')
  return last?.kind === 'wifi_lost' ? 'wifiCut' : 'mobile'
}

// Couleur du point de « Aujourd'hui » : rouge ce qui rend l'enfant moins joignable, vert ce qui le
// rétablit, orange un trou de signal, gris le reste.
export type EventTone = 'bad' | 'good' | 'warn' | 'neutral'
export function eventTone(kind: PhoneEvent['kind']): EventTone {
  switch (kind) {
    case 'battery_low': case 'wifi_lost': case 'sim_removed': case 'airplane_on': case 'silent_on': return 'bad'
    case 'plugged': case 'wifi_back': case 'sim_back': case 'airplane_off': case 'silent_off': return 'good'
    case 'gap': return 'warn'
    default: return 'neutral'
  }
}

// Contournements du mode simple (NAR-318, maquette 7) : rouge une sortie réelle de la protection, orange une
// tentative (menu d'arrêt ouvert, que la garde referme).
export function escapeTone(kind: EscapeKind): EventTone {
  return kind === 'power_menu' ? 'warn' : 'bad'
}

// « À régler sur son téléphone » : réglages connus qui gênent la surveillance.
export function toFix(s: Pick<DeviceStatusInfo, 'powerSaver' | 'locationEnabled'> | null): ('powerSaver' | 'location')[] {
  const out: ('powerSaver' | 'location')[] = []
  if (s?.powerSaver === true) out.push('powerSaver')
  if (s?.locationEnabled === false) out.push('location')
  return out
}

// Tuiles de « Son téléphone » (NAR-329) : ce qui n'est pas normal d'abord, en pleine taille (rouge, puis
// ambre, chaque groupe dans son ordre d'origine) ; tout ce qui est normal à part, pour la ligne compacte.
export type TileTone = 'plain' | 'warn' | 'bad'
export function splitTiles<T extends { tone: TileTone }>(tiles: readonly T[]): { alerts: T[], calm: T[] } {
  return {
    alerts: [...tiles.filter((t) => t.tone === 'bad'), ...tiles.filter((t) => t.tone === 'warn')],
    calm: tiles.filter((t) => t.tone === 'plain')
  }
}

// Tuile que la carte du haut nomme quand le téléphone répond sans alerte du serveur (NAR-350) : la première rouge
// seulement (une ambre, vibreur ou stockage presque plein, est un réglage ordinaire), hors mode avion (sa propre
// carte), stockage plein (son encadré à part) et Wi-Fi coupé (joignable par les données mobiles ; il dépend aussi
// des événements, lus après coup : le verdict changerait tout seul à l'ouverture).
export function verdictTile<T extends { key: string, tone: TileTone, icon: string }>(alerts: readonly T[]): T | null {
  return alerts.find((t) => t.tone === 'bad' && t.key !== 'airplane' && t.key !== 'storage' && t.icon !== 'wifi-off') ?? null
}
