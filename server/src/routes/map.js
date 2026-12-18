// Fond de carte auto-hébergé (NAR-205, ampy-carte) : un extrait OpenStreetMap de Madagascar au
// format PMTiles (Protomaps), lu par morceaux (en-tête Range) par MapLibre dans l'app, et les
// polices des noms de lieux. Aucun service tiers ne voit quelle zone est affichée, donc aucune
// position d'enfant : toutes les requêtes de la carte arrivent ici.
//
//   GET /api/map/tiles.pmtiles             fichier MAP_TILES_FILE (volume, hors image et hors base),
//                                          un seul intervalle d'octets par requête (206), sinon le
//                                          fichier entier (200) ; ETag fort = taille + empreinte de
//                                          l'en-tête et du répertoire racine (16 Kio), le même sur
//                                          chaque instance pour un même fichier.
//   GET /api/map/fonts/:stack/:range.pbf   polices de server/map/fonts (Noto Sans, OFL), liste fermée ;
//                                          noms sans espace (noto-sans-regular) : un chemin d'API encodé
//                                          (%20) est refusé, l'app réécrit le nom de la police.
//
// Publiques (données OpenStreetMap, rien de propre à une famille), lecture seule, hors session ;
// limite propre par adresse IP (une vue de carte lit des dizaines de morceaux), hors de la
// limite globale de l'API. Tuiles : gardées par le téléphone mais revalidées à chaque usage (no-cache
// + ETag, 304 sans contenu, Range compris) : un fichier remplacé sur le volume n'est jamais mélangé
// avec des morceaux de l'ancien (NAR-346). Polices : immuables, gardées une journée.
// Pas de fichier configuré : 404, l'app montre la position en texte.
import { createHash } from 'node:crypto'
import { open as openFile, readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createLimiter, rateLimitKey } from '../security.js'

export const MAP_PER_MINUTE = 1200
const FONTS_DIR = new URL('../../map/fonts', import.meta.url).pathname
const RANGE = /^bytes=(\d+)-(\d*)$/
const FONT_RANGE = /^\d+-\d+\.pbf$/
export const MAP_CACHE = 'private, max-age=86400'
// Le fichier de tuiles peut être remplacé sans redéploiement : jamais de morceau resservi sans
// revalidation, sinon l'en-tête de l'ancien fichier (zone couverte, répertoires) serait lu avec les
// octets du nouveau pendant toute la durée du cache.
export const TILES_CACHE = 'private, no-cache'

// Empreinte des 16 premiers Kio (en-tête PMTiles et répertoire racine : ce que l'app lit d'abord),
// calculée une fois par fichier (inode, date, taille) : un ETag qui ne dépend que du contenu, donc le
// même sur toutes les instances qui servent une copie du même fichier.
const HEAD_BYTES = 16384
let etagMemo = { key: '', etag: '' }
async function fileEtag(handle, info) {
  const key = `${info.ino}-${info.mtimeMs}-${info.size}`
  if (etagMemo.key === key) return etagMemo.etag
  const head = Buffer.alloc(Math.min(HEAD_BYTES, info.size))
  await handle.read(head, 0, head.length, 0)
  const etag = `"${info.size.toString(36)}-${createHash('sha256').update(head).digest('base64url').slice(0, 22)}"`
  etagMemo = { key, etag }
  return etag
}

// Liste d'ETag d'un If-None-Match (« * » compris) ; comparaison faible tolérée (W/ d'un proxy).
function etagMatches(header, etag) {
  if (!header) return false
  return header.split(',').some((t) => { const v = t.trim(); return v === '*' || v.replace(/^W\//, '') === etag })
}

async function loadFonts() {
  const fonts = new Map()
  for (const stack of await readdir(FONTS_DIR).catch(() => [])) {
    for (const file of await readdir(join(FONTS_DIR, stack)).catch(() => [])) {
      if (FONT_RANGE.test(file)) fonts.set(`${stack}/${file}`, await readFile(join(FONTS_DIR, stack, file)))
    }
  }
  return fonts
}

export async function mapRoutes(app) {
  const { config } = app
  const limit = createLimiter({ max: MAP_PER_MINUTE, windowMs: 60_000 })
  const fonts = await loadFonts()
  const open = { config: { public: true, mapAsset: true } }
  const guard = (req, reply) => {
    if (limit(rateLimitKey(req.ip))) return true
    reply.code(429).header('retry-after', '60').send({ error: 'Trop de requêtes. Réessayez dans une minute.' })
    return false
  }

  app.get('/map/tiles.pmtiles', open, async (req, reply) => {
    if (!guard(req, reply)) return reply
    const file = config.mapTilesFile
    // Un seul descripteur pour l'ETag, la taille et les octets envoyés : un fichier renommé par-dessus
    // pendant la requête ne mêle jamais l'ETag de l'ancien aux octets du nouveau.
    const handle = file ? await openFile(file, 'r').catch(() => null) : null
    const info = handle ? await handle.stat().catch(() => null) : null
    if (!info?.isFile()) {
      await handle?.close()
      return reply.code(404).send({ error: 'Carte indisponible.', code: 'map_unavailable' })
    }
    let etag
    try { etag = await fileEtag(handle, info) } catch (err) { await handle.close(); throw err }
    reply.header('etag', etag).header('accept-ranges', 'bytes').header('cache-control', TILES_CACHE)
    // Revalidation d'un morceau gardé (avec ou sans Range) : 304, aucun octet.
    if (etagMatches(req.headers['if-none-match'], etag)) { await handle.close(); return reply.code(304).send() }
    const bytes = 'application/octet-stream'
    const range = req.headers.range
    if (!range) {
      return reply.type(bytes).header('content-length', info.size).send(handle.createReadStream())
    }
    const m = RANGE.exec(range)
    const start = m ? Number(m[1]) : NaN
    const end = m ? (m[2] === '' ? info.size - 1 : Math.min(Number(m[2]), info.size - 1)) : NaN
    if (!m || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= info.size) {
      await handle.close()
      return reply.code(416).header('content-range', `bytes */${info.size}`).type('application/json').send({ error: 'Intervalle invalide.' })
    }
    return reply.code(206).type(bytes)
      .header('content-range', `bytes ${start}-${end}/${info.size}`)
      .header('content-length', end - start + 1)
      .send(handle.createReadStream({ start, end }))
  })

  app.get('/map/fonts/:stack/:range', open, async (req, reply) => {
    if (!guard(req, reply)) return reply
    const body = fonts.get(`${req.params.stack}/${req.params.range}`)
    // Plage absente (écriture non latine) : 404, MapLibre affiche le reste.
    if (!body) return reply.code(404).send({ error: 'Introuvable.' })
    return reply.type('application/x-protobuf').header('cache-control', MAP_CACHE).send(body)
  })
}
