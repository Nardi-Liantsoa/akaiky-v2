// Emprise du fond de carte auto-hébergé (extrait PMTiles de Madagascar, NAR-205 : bbox 43.1,-25.7,50.6,-11.9).
// Hors de cette zone, aucune tuile : l'aperçu de la carte de l'enfant montre le fond fictif.
export function inMadagascar(lat: number, lng: number): boolean {
  return lat >= -25.7 && lat <= -11.9 && lng >= 43.1 && lng <= 50.6
}
