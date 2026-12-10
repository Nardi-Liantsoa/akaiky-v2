import { reactive } from 'vue'
import type { SosSummary } from '../api/sos'

// Alertes SOS en cours de la famille (NAR-249), lues toutes les 5 s par SosBanner et partagées
// avec la carte de l'enfant sur l'accueil (NAR-265 : pastille « SOS en cours », anneau rouge,
// « Appeler Fy » et « Où est Fy ? »).
export const sosAlerts = reactive<{ items: SosSummary[] }>({ items: [] })

/** Alerte en cours, non prise en charge, d'un enfant (la plus récente), ou null. */
export function activeSosFor(childId: string) {
  // Échue d'après son heure de fin (bandeau démonté, relecture en échec) : plus montrée en cours.
  const now = Date.now()
  return sosAlerts.items.filter((a) => a.childId === childId && a.status === 'active' && Date.parse(a.endsAt) > now).sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))[0] ?? null
}
