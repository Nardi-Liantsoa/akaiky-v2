import { hasSilentAlert, type AlertKind } from '../api/devices'

// État du téléphone de l'enfant, une seule règle pour la carte de l'accueil et « Son téléphone » (décision
// utilisateur du 12/12/2026), et ses pastilles (PDF « Pastille de statut – propositions », 12/12/2026).
// Priorité : SOS > parent sans Internet > état pas encore lu > silence (éteint, sans nouvelles, pas de signal)
// > batterie faible (alerte du serveur) > carte SIM absente > tout va bien. Les autres problèmes en cours
// restent listés (`extra`), rien n'est caché.
export type PhoneState = 'sos' | 'parentOffline' | 'unknown' | 'dead' | 'lost' | 'quiet' | 'battery' | 'charging' | 'sim' | 'ok'
export type PhoneTone = 'sos' | 'warn' | 'on' | 'off' | 'lost'
export const ONLINE_MS = 20 * 60_000
export const LOST_MS = 60 * 60_000

export interface PhoneInput {
  sos: boolean
  parentOffline: boolean
  alerts: readonly AlertKind[] | null
  lastSeenAt: number | null
  now: number
  batteryPct?: number | null
  charging?: boolean | null
}

export function phoneState(o: PhoneInput): { state: PhoneState, extra: ('sim')[] } {
  if (o.sos) return { state: 'sos', extra: [] }
  if (o.parentOffline) return { state: 'parentOffline', extra: [] }
  if (!o.alerts || !o.lastSeenAt) return { state: 'unknown', extra: [] }
  const quietMs = o.now - o.lastSeenAt
  // `unreachable` (protection partielle, 2 min sans ping) : même sens que le silence.
  const silent = hasSilentAlert(o.alerts)
  if (silent || quietMs >= ONLINE_MS) {
    // Silence après une batterie presque vide : cause probable, bien moins inquiétante.
    if (o.batteryPct != null && o.batteryPct < 5 && !o.charging) return { state: 'dead', extra: [] }
    return { state: silent || quietMs >= LOST_MS ? 'lost' : 'quiet', extra: [] }
  }
  const sim = o.alerts.includes('sim_absent')
  if (o.alerts.includes('battery_low')) {
    const state = o.charging && o.batteryPct != null && o.batteryPct >= 15 ? 'charging' : 'battery'
    return { state, extra: sim ? ['sim'] : [] }
  }
  if (sim) return { state: 'sim', extra: [] }
  return { state: 'ok', extra: [] }
}

export function toneOf(state: PhoneState): PhoneTone {
  switch (state) {
    case 'sos': return 'sos'
    case 'battery': case 'charging': case 'sim': return 'warn'
    case 'ok': return 'on'
    case 'lost': return 'lost'
    default: return 'off'
  }
}

export function phoneTone(o: PhoneInput): PhoneTone {
  return toneOf(phoneState(o).state)
}
