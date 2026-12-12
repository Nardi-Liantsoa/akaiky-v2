// Moteur de carte (NAR-205), chargé à la demande (import dynamique) : MapLibre 6, le
// protocole PMTiles et le style de MapLibre n'entrent pas dans le bundle de démarrage.
// Worker servi par notre origine (fichier du build) : aucun blob, la CSP reste inchangée.
import { AttributionControl, Map, Marker, addProtocol, setWorkerUrl } from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import { PMTiles, Protocol } from 'pmtiles'

let ready = false
export function prepareEngine() {
  if (ready) return
  setWorkerUrl(workerUrl)
  addProtocol('pmtiles', new Protocol().tile)
  ready = true
}
export { AttributionControl, Map, Marker }

// Zone couverte par le fichier de tuiles (en-tête PMTiles, une requête Range) : hors de cette zone, l'écran
// montre la carte factice plutôt qu'un fond vide (décision utilisateur du 12/12/2026). null si illisible.
export async function tilesBounds(url: string): Promise<[number, number, number, number] | null> {
  try {
    const h = await new PMTiles(url).getHeader()
    return [h.minLon, h.minLat, h.maxLon, h.maxLat]
  } catch { return null }
}
