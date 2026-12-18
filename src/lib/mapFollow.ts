// Suivi de l'enfant sur la carte pendant un SOS (NAR-339) : la pastille glisse de l'ancienne
// position vers la nouvelle, la carte reste centrée sur elle. Règles pures, sans MapLibre.

export interface LngLat { lng: number, lat: number }

// Durée du glissement : courte devant les 30 s entre deux relevés ; aucune avec « Réduire les animations ».
export const GLIDE_MS = 1000
export const glideDuration = (reducedMotion: boolean): number => (reducedMotion ? 0 : GLIDE_MS)

// Accélère puis ralentit (ease-in-out cubique), bornée à [0, 1].
export function easeInOut(p: number): number {
  const x = Math.min(1, Math.max(0, p))
  return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2
}

// Point du glissement à la fraction `p` du temps écoulé (0 : départ, 1 : arrivée exacte).
export function glideAt(from: LngLat, to: LngLat, p: number): LngLat {
  const k = easeInOut(p)
  if (k >= 1) return { lng: to.lng, lat: to.lat }
  return { lng: from.lng + (to.lng - from.lng) * k, lat: from.lat + (to.lat - from.lat) * k }
}

// Un mouvement de la carte vient-il de la personne (glisser, pincer, molette, double toucher) ?
// MapLibre joint l'événement du navigateur aux seuls gestes ; un easeTo du suivi n'en a pas.
export const byPerson = (e: { originalEvent?: unknown }): boolean => !!e.originalEvent
