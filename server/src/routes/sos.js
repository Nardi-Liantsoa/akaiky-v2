// SOS en ligne (NAR-248, tranche 1 de NAR-149 ; CdC §4.3, §5.4). Le chemin hors ligne (SMS,
// cascade d'appels, sirène : NAR-151) reste sur le téléphone ; celui-ci le double dès qu'il a
// du réseau, sans jamais l'attendre.
//
// Téléphone (session d'appareil, préfixe /api/device) :
//   POST /sos                   { clientId } : ouvre une alerte pour SON enfant (lu sur la
//                               session), 15 min. Idempotent : le même clientId renvoie la même
//                               alerte (201 la première fois, 200 ensuite), une seule
//                               notification `sos` par membre.
//   POST /sos/:id/cancel        annulation par l'enfant, dans les 10 s qui suivent l'ouverture (NAR-341 : boutons du téléphone actifs à 5 s)
//                               (heure du serveur) ; après, 409 `sos_too_late` : une alerte
//                               ouverte n'est plus retirée depuis le téléphone (un enfant forcé
//                               d'annuler ne la ferme pas). Notification `sos_cancelled`.
//   POST /sos/:id/positions     { lat, lng, accuracyM, ageS } : relevé pendant l'alerte ouverte
//                               (ni annulée, ni prise en charge, moins de 15 min), sinon 409
//                               `sos_closed`. Chiffré comme une position à la demande.
//   GET  /sos/:id               { status } de SON alerte (NAR-254 : la cascade s'arrête sur
//                               prise en charge), ni nom ni position ; 30 par minute.
// Membres (session de compte, préfixe /api ; tous les rôles, `member` compris) :
//   GET  /families/me/sos       alertes en cours de la famille (ni annulées, ni échues ; prises
//                               en charge comprises) : bandeau de l'accueil (NAR-249), relu
//                               toutes les 5 s, une requête pour tous les enfants.
//   GET  /children/:id/sos      dernière alerte de l'enfant (24 h au plus), ou null.
//   GET  /sos/:id               alerte, dernière position, ce que chaque membre a fait.
//   POST /sos/:id/seen|coming   noté une fois par membre (heure de la première fois) ; `coming`
//                               refusé (409 `sos_closed`) sur une alerte annulée ou échue.
//   POST /sos/:id/handle        prise en charge : la première gagne (409 `sos_already_handled`
//                               ; l’auteur se lit par GET) ; refusée sur une alerte annulée ou échue.
// Alerte d'une autre famille ou inconnue : 404. Aucune route de l'équipe (admin) n'y mène.
// Ni position ni nom dans un journal, l'audit ou une notification (prénom de l'enfant seul).
import { HttpError, audit, isUuid } from '../lib.js'
import { withTransaction } from '../db.js'
import { ROLES, requireOwnFamily } from '../families.js'
import { createLimiter } from '../security.js'
import { openField, sealField } from '../crypto-fields.js'
import { contactAad } from './contacts.js'
import { notifyFamily } from '../push.js'
import { openPosition, positionAad, coord, MAX_AGE_S } from './location.js'

export const SOS_MINUTES = 15
export const CANCEL_WINDOW_S = 10
// Alertes non annulées par téléphone et par 10 min (compté en base : des appuis annulés ne
// privent jamais d'un vrai SOS) ; le limiteur en mémoire ne fait que borner un envoi en boucle.
export const SOS_OPEN_MAX = 5
export const SOS_OPEN_WINDOW_MS = 10 * 60_000
const SOS_FLOOD_MAX = 30
// Une position toutes les 30 s, plus quelques renvois (réseau qui revient).
export const SOS_POSITIONS_MAX = 6
export const SOS_POSITIONS_WINDOW_MS = 60_000
// État relu par le téléphone pendant le SOS (NAR-254) : toutes les 5 s, 30 par minute au plus.
export const SOS_STATUS_MAX = 30
// Déroulés du SOS natif envoyés par un téléphone (NAR-255) : 30 par heure.
export const SOS_RUNS_MAX = 30
const UUID_PATTERN = '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
// Étape du déroulé : jamais de numéro ni de position, un contact par son identifiant de la liste.
const STEP = {
  type: 'object',
  additionalProperties: false,
  required: ['atS', 'kind'],
  properties: {
    atS: { type: 'integer', minimum: 0, maximum: 86_400 },
    kind: { type: 'string', enum: ['sms', 'call', 'emergency', 'incoming', 'cancelled', 'handled'] },
    contactId: { type: 'string', pattern: UUID_PATTERN },
    result: { type: 'string', enum: ['sent', 'failed', 'pending', 'answered', 'noAnswer'] }
  }
}
const RUN = {
  type: 'object',
  additionalProperties: false,
  required: ['ageS', 'outcome', 'steps'],
  properties: {
    alertId: { anyOf: [{ type: 'string', pattern: UUID_PATTERN }, { type: 'null' }] },
    // Âge du début du SOS mesuré par le téléphone (90 jours au plus : purgé ensuite).
    ageS: { type: 'integer', minimum: 0, maximum: 90 * 86_400 },
    outcome: { type: 'string', enum: ['answered', 'cancelled', 'emergency', 'handled', 'interrupted'] },
    steps: { type: 'array', maxItems: 60, items: STEP }
  }
}
// SMS : envoyé, en échec, ou sans résultat à la fin du SOS ; appel : décroché, pas de réponse, ou
// impossible ; les autres sans résultat.
const RESULTS = { sms: ['sent', 'failed', 'pending'], call: ['answered', 'noAnswer', 'failed'] }
const validStep = (st) => (RESULTS[st.kind]
  ? typeof st.contactId === 'string' && RESULTS[st.kind].includes(st.result)
  : st.contactId === undefined && st.result === undefined)
// Une alerte plus vieille n'est plus montrée comme « la dernière » de l'enfant.
export const RECENT_HOURS = 24

const sosNotFound = () => new HttpError(404, 'Alerte introuvable.', 'sos_not_found')
const childNotFound = () => new HttpError(404, 'Enfant introuvable.', 'child_not_found')
const runNotFound = () => new HttpError(404, 'SOS introuvable.', 'sos_run_not_found')
const noBody = (req) => {
  if (req.body != null && (typeof req.body !== 'object' || Array.isArray(req.body) || Object.keys(req.body).length)) throw new HttpError(400, 'Requête invalide.')
}

const OPEN = {
  type: 'object',
  additionalProperties: false,
  required: ['clientId'],
  properties: { clientId: { type: 'string', pattern: '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' } }
}
const POSITION = {
  type: 'object',
  additionalProperties: false,
  required: ['lat', 'lng', 'accuracyM', 'ageS'],
  properties: {
    lat: { type: 'number', minimum: -90, maximum: 90 },
    lng: { type: 'number', minimum: -180, maximum: 180 },
    accuracyM: { type: 'number', minimum: 0, maximum: 100000 },
    ageS: { type: 'integer', minimum: 0, maximum: MAX_AGE_S }
  }
}

// État lisible, calculé par la base (son horloge) : active, cancelled, resolved (« en sécurité », revue
// « SOS pris en charge » du 12/12/2026), handled, ended.
export const STATUS_CASE = `CASE WHEN a.cancelled_at IS NOT NULL THEN 'cancelled'
                         WHEN a.resolved_at IS NOT NULL THEN 'resolved'
                         WHEN a.handled_at IS NOT NULL THEN 'handled'
                         WHEN a.ends_at <= now() THEN 'ended' ELSE 'active' END`
export const STATUS_SQL = `${STATUS_CASE} AS status`
const shape = (a) => ({ id: a.id, childId: a.child_id, startedAt: a.started_at, endsAt: a.ends_at, cancelledAt: a.cancelled_at ?? null, handledAt: a.handled_at ?? null, resolvedAt: a.resolved_at ?? null, status: a.status })
// « Un mot pour les autres » : texte libre de celui qui a terminé l'alerte, 140 caractères, chiffré.
export const noteAad = (id) => `sos_alerts:note:${id}`
const NOTE_MAX = 140
const NOTE = { type: 'object', additionalProperties: false, required: ['text'], properties: { text: { type: ['string', 'null'], maxLength: 400 } } }
// « Je ne peux plus y aller » : un « J'arrive » ou une prise en charge compte tant que son auteur ne s'est pas retiré après.
const STILL_ON = `NOT EXISTS (SELECT 1 FROM sos_events r WHERE r.sos_id = e.sos_id AND r.user_id = e.user_id AND r.kind = 'released' AND r.at > e.at)`
// Nouveau geste après un retrait : son heure est remise à maintenant ; sinon la première heure est gardée.
const REDO = `ON CONFLICT (sos_id, user_id, kind) DO UPDATE SET at = CASE
  WHEN EXISTS (SELECT 1 FROM sos_events r WHERE r.sos_id = sos_events.sos_id AND r.user_id = sos_events.user_id AND r.kind = 'released' AND r.at > sos_events.at)
  THEN now() ELSE sos_events.at END`
// Qui arrive, pour le téléphone de l'enfant (« Papa arrive ») : le premier membre actuel encore en route (J'arrive ou
// prise en charge, sans retrait après), nommé par SON contact dans la liste de l'enfant (le nom que l'enfant connaît) ;
// sans contact lié : nom null (« Un parent arrive »). Jamais d'adresse, de numéro ni de position.
async function comingForChild(db, config, a) {
  const { rows: [c] } = await db.query(
    `SELECT e.user_id, ac.id AS contact_id, ac.name_enc FROM sos_events e
       JOIN memberships m ON m.user_id = e.user_id AND m.family_id = $2
       LEFT JOIN allowed_contacts ac ON ac.child_id = $3 AND ac.family_id = $2 AND ac.member_user_id = e.user_id
      WHERE e.sos_id = $1 AND e.kind IN ('coming', 'handled') AND ${STILL_ON}
      ORDER BY e.at, e.user_id LIMIT 1`, [a.id, a.family_id, a.child_id])
  if (!c) return null
  let name = null
  if (c.name_enc) try { name = openField(c.name_enc, config.dataKey, contactAad(c.contact_id, 'name')) } catch { name = null }
  return { name }
}
// Rouvrir l'alerte : son auteur seulement, dans les 10 minutes.
export const REOPEN_MINUTES = 10

export async function deviceSosRoutes(app) {
  const { db, config } = app
  const openLimit = createLimiter({ max: SOS_FLOOD_MAX, windowMs: SOS_OPEN_WINDOW_MS })
  const positionsLimit = createLimiter({ max: SOS_POSITIONS_MAX, windowMs: SOS_POSITIONS_WINDOW_MS })
  const mine = (req) => {
    if (!isUuid(req.params.id)) throw sosNotFound()
    return req.params.id
  }

  app.post('/sos', { config: { device: true }, schema: { body: OPEN } }, async (req, reply) => {
    const clientId = req.body.clientId.toLowerCase()
    return withTransaction(db, async (conn) => {
      // Renvoi du même SOS (réseau revenu, réponse perdue) : la même alerte, sans compter au plafond.
      const { rows: [known] } = await conn.query(
        `SELECT a.*, ${STATUS_SQL} FROM sos_alerts a WHERE a.device_id = $1 AND a.client_id = $2`, [req.device.id, clientId])
      if (known) return shape(known)
      const { rows: [{ n }] } = await conn.query(
        `SELECT count(*)::int AS n FROM sos_alerts WHERE device_id = $1 AND cancelled_at IS NULL
            AND started_at > now() - $2 * interval '1 millisecond'`, [req.device.id, SOS_OPEN_WINDOW_MS])
      if (n >= SOS_OPEN_MAX || !openLimit(`device:${req.device.id}`)) throw new HttpError(429, 'Trop d’alertes. Réessayez dans quelques minutes.', 'sos_rate_limited')
      const { rows: [created] } = await conn.query(
        `INSERT INTO sos_alerts AS a (family_id, child_id, device_id, client_id, ends_at)
         SELECT d.family_id, d.child_id, d.id, $2, now() + make_interval(mins => $3)
           FROM child_devices d WHERE d.id = $1 AND d.revoked_at IS NULL
         ON CONFLICT (device_id, client_id) DO NOTHING
         RETURNING a.*, 'active' AS status`, [req.device.id, clientId, SOS_MINUTES])
      if (!created) {
        // Deux envois simultanés : l'autre a écrit ; téléphone révoqué entre-temps : session finie.
        const { rows: [raced] } = await conn.query(
          `SELECT a.*, ${STATUS_SQL} FROM sos_alerts a WHERE a.device_id = $1 AND a.client_id = $2`, [req.device.id, clientId])
        if (!raced) throw new HttpError(401, 'Session de l’appareil expirée.')
        return shape(raced)
      }
      // Chaque membre, `member` compris, dans la même transaction que l'alerte.
      await notifyFamily(conn, created.family_id, 'sos', created.id)
      await audit(conn, req, 'sos_started', created.id)
      reply.code(201)
      return shape(created)
    })
  })

  app.post('/sos/:id/cancel', { config: { device: true } }, async (req) => {
    noBody(req)
    const id = mine(req)
    return withTransaction(db, async (conn) => {
      const { rows: [a] } = await conn.query(
        `SELECT a.*, ${STATUS_SQL}, a.started_at > now() - make_interval(secs => $3) AS in_window
           FROM sos_alerts a WHERE a.id = $1 AND a.device_id = $2 FOR UPDATE`, [id, req.device.id, CANCEL_WINDOW_S])
      if (!a) throw sosNotFound()
      if (a.status === 'cancelled') return shape(a)
      if (a.status !== 'active' || !a.in_window) throw new HttpError(409, 'L’alerte ne peut plus être annulée depuis le téléphone.', 'sos_too_late')
      const { rows: [done] } = await conn.query(
        `UPDATE sos_alerts a SET cancelled_at = now() WHERE a.id = $1 RETURNING a.*, 'cancelled' AS status`, [id])
      await notifyFamily(conn, done.family_id, 'sos_cancelled', done.id)
      await audit(conn, req, 'sos_cancelled', done.id)
      return shape(done)
    })
  })

  // État de l'alerte pour SON téléphone (NAR-254) : la cascade d'appels s'arrête sur prise en
  // charge. Statut seul : ni nom, ni position. Alerte d'un autre téléphone ou inconnue : 404.
  const statusLimit = createLimiter({ max: SOS_STATUS_MAX, windowMs: 60_000 })
  // `heartbeat` : aussi lu par le service natif du SOS avec le jeton « signal de vie » (NAR-254).
  app.get('/sos/:id', { config: { device: true, heartbeat: true } }, async (req) => {
    const id = mine(req)
    if (!statusLimit(`device:${req.device.id}`)) throw new HttpError(429, 'Trop de lectures. Réessayez dans une minute.', 'sos_status_rate_limited')
    const { rows: [a] } = await db.query(`SELECT a.id, a.family_id, a.child_id, ${STATUS_SQL}, a.ends_at > now() AS in_window FROM sos_alerts a WHERE a.id = $1 AND a.device_id = $2`, [id, req.device.id])
    if (!a) throw sosNotFound()
    // Revue « SOS pris en charge » : « Papa arrive » sur l'écran de l'enfant (décision utilisateur du 12/12/2026).
    const coming = a.status === 'active' || a.status === 'handled' ? await comingForChild(db, config, a) : null
    if (a.status === 'handled') return { status: 'handled', tracking: a.in_window, coming }
    if (a.status === 'active') return { status: 'active', coming }
    // « En sécurité » : lu « handled » (une coque ou un écran antérieurs arrêtent leur cascade comme pour une prise en
    // charge), avec `resolved: true` qui arrête aussi l'envoi de la position. Pris en charge, dans les 15 min :
    // `tracking: true`, la position continue (revue « SOS pris en charge » : « En direct » pour celui qui arrive).
    if (a.status === 'resolved') return { status: 'handled', resolved: true }
    return { status: a.status }
  })

  // Déroulé d'un SOS natif fini (NAR-255), envoyé par l'écran au retour du réseau. Identifiant =
  // celui du SOS sur le téléphone : un renvoi rend 200 sans rien écrire ; l'identifiant d'un autre
  // téléphone → 409. Contact qui n'est pas (ou plus) dans la liste de l'enfant : étape gardée sans
  // lui. Alerte d'un autre téléphone : déroulé gardé, non rattaché.
  const runsLimit = createLimiter({ max: SOS_RUNS_MAX, windowMs: 60 * 60_000 })
  app.put('/sos-runs/:id', { config: { device: true }, schema: { body: RUN } }, async (req) => {
    const id = mine(req)
    const { alertId, ageS, outcome, steps } = req.body
    if (!steps.every(validStep)) throw new HttpError(400, 'Requête invalide.')
    if (!runsLimit(`device:${req.device.id}`)) throw new HttpError(429, 'Trop d’envois. Réessayez plus tard.', 'sos_runs_rate_limited')
    return withTransaction(db, async (conn) => {
      const { rows: [known] } = await conn.query('SELECT device_id FROM sos_runs WHERE id = $1', [id])
      if (known) {
        if (known.device_id !== req.device.id) throw new HttpError(409, 'Identifiant déjà utilisé.', 'sos_run_conflict')
        return { ok: true }
      }
      const ids = [...new Set(steps.map((st) => st.contactId).filter(Boolean).map((c) => c.toLowerCase()))]
      const { rows: listed } = ids.length
        ? await conn.query('SELECT id FROM allowed_contacts WHERE id = ANY($1::uuid[]) AND child_id = $2 AND family_id = $3', [ids, req.device.childId, req.device.familyId])
        : { rows: [] }
      const ok = new Set(listed.map((r) => r.id))
      const kept = steps.map((st) => {
        const c = st.contactId?.toLowerCase()
        return { atS: st.atS, kind: st.kind, ...(st.contactId !== undefined ? { contactId: ok.has(c) ? c : null } : {}), ...(st.result ? { result: st.result } : {}) }
      })
      const { rows: [alert] } = alertId
        ? await conn.query('SELECT id FROM sos_alerts WHERE id = $1 AND device_id = $2', [alertId.toLowerCase(), req.device.id])
        : { rows: [] }
      const { rowCount } = await conn.query(
        `INSERT INTO sos_runs(id, family_id, child_id, device_id, alert_id, started_at, outcome, steps)
         SELECT $1, d.family_id, d.child_id, d.id, $3, now() - make_interval(secs => $4), $5, $6
           FROM child_devices d WHERE d.id = $2 AND d.revoked_at IS NULL
         ON CONFLICT (id) DO NOTHING`,
        [id, req.device.id, alert?.id ?? null, ageS, outcome, JSON.stringify(kept)])
      // Envoi concurrent du même déroulé : déjà là, même réponse.
      if (!rowCount) {
        const { rows: [again] } = await conn.query('SELECT device_id FROM sos_runs WHERE id = $1', [id])
        if (again && again.device_id !== req.device.id) throw new HttpError(409, 'Identifiant déjà utilisé.', 'sos_run_conflict')
      }
      return { ok: true }
    })
  })

  app.post('/sos/:id/positions', { config: { device: true }, schema: { body: POSITION } }, async (req) => {
    const id = mine(req)
    const { lat, lng, accuracyM, ageS } = req.body
    if (!positionsLimit(`device:${req.device.id}`)) throw new HttpError(429, 'Trop d’envois. Réessayez dans une minute.', 'positions_rate_limited')
    return withTransaction(db, async (conn) => {
      // Alerte de CE téléphone, encore ouverte ; relevé pris pendant l'alerte (pas avant).
      const { rows: [a] } = await conn.query(
        `SELECT a.id, a.family_id, a.child_id, ${STATUS_SQL}, a.ends_at > now() AS in_window,
                now() - $3 * interval '1 second' < a.started_at - interval '30 seconds' AS too_old
           FROM sos_alerts a WHERE a.id = $1 AND a.device_id = $2`, [id, req.device.id, ageS])
      if (!a) throw sosNotFound()
      // Prise en charge : la position continue jusqu'à « en sécurité » ou la fin des 15 min.
      if (a.status !== 'active' && !(a.status === 'handled' && a.in_window)) throw new HttpError(409, 'Alerte terminée : la position n’est plus envoyée.', 'sos_closed')
      if (a.too_old) throw new HttpError(409, 'Position prise bien avant l’alerte.', 'stale_position')
      const { rows: [{ pid }] } = await conn.query('SELECT gen_random_uuid() AS pid')
      await conn.query(
        `INSERT INTO positions(id, family_id, child_id, device_id, lat_enc, lng_enc, accuracy_m, source, sos_id, recorded_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'sos', $8, now() - $9 * interval '1 second')`,
        [pid, a.family_id, a.child_id, req.device.id,
          sealField(coord(lat), config.dataKey, positionAad(pid, 'lat')),
          sealField(coord(lng), config.dataKey, positionAad(pid, 'lng')),
          Math.round(accuracyM), a.id, ageS])
      return { ok: true }
    })
  })
}

// Noms affichés des contacts d'une famille, par identifiant de la liste (retiré depuis : absent).
export async function contactNames(conn, config, familyId, ids) {
  const unique = [...new Set(ids.filter(Boolean))]
  if (!unique.length) return new Map()
  const { rows } = await conn.query('SELECT id, name_enc FROM allowed_contacts WHERE id = ANY($1::uuid[]) AND family_id = $2', [unique, familyId])
  return new Map(rows.map((c) => [c.id, openField(c.name_enc, config.dataKey, contactAad(c.id, 'name'))]))
}

// Contact qui a décroché en dernier dans un déroulé (issue « répondu »), sinon null. Un contact qui a
// appelé l'enfant après (étape `incoming`, sans identifiant) a mis fin à la cascade : personne de nommé.
export function answeredContactId(steps) {
  const last = steps.findLast((st) => st.kind === 'incoming' || (st.kind === 'call' && st.result === 'answered'))
  return last?.kind === 'call' ? last.contactId ?? null : null
}

// Déroulés du SOS natif (NAR-255) : contacts nommés par la liste actuelle (retiré depuis : sans
// nom), champ par champ, jamais de numéro ni de position.
async function namedRuns(conn, config, familyId, runRows) {
  const names = await contactNames(conn, config, familyId, runRows.flatMap((r) => r.steps.map((st) => st.contactId)))
  return runRows.map((r) => ({
    ...(r.id ? { id: r.id, childId: r.child_id } : {}),
    startedAt: r.started_at,
    outcome: r.outcome,
    steps: r.steps.map((st) => ({
      atS: st.atS, kind: st.kind,
      ...(st.contactId !== undefined ? { contact: (st.contactId && names.get(st.contactId)) || null } : {}),
      ...(st.result ? { result: st.result } : {})
    }))
  }))
}

export async function sosRoutes(app) {
  const { db, config } = app

  // Alerte de la famille de la session ; une autre famille ou une alerte inconnue : 404.
  const alertOf = async (conn, req, { lock = false } = {}) => {
    if (!isUuid(req.params.id)) throw sosNotFound()
    const own = await requireOwnFamily(conn, req, ROLES)
    const { rows: [a] } = await conn.query(
      `SELECT a.*, ${STATUS_SQL} FROM sos_alerts a WHERE a.id = $1 AND a.family_id = $2${lock ? ' FOR UPDATE' : ''}`, [req.params.id, own.familyId])
    if (!a) throw sosNotFound()
    return a
  }

  async function details(conn, req, a) {
    const { rows: recent } = await conn.query(
      `SELECT id, lat_enc, lng_enc, accuracy_m, source, recorded_at FROM positions
        WHERE sos_id = $1 AND family_id = $2 ORDER BY recorded_at DESC, received_at DESC, id DESC LIMIT 5`, [a.id, a.family_id])
    let position = null
    for (const r of recent) if ((position = openPosition(config, r, req.log))) break
    if (position) delete position.source
    // Membres actuels seulement (un membre parti n'est plus montré) ; noms affichés, jamais d'adresse.
    const { rows: events } = await conn.query(
      `SELECT e.kind, e.at, e.user_id, u.name FROM sos_events e
         JOIN memberships m ON m.user_id = e.user_id AND m.family_id = $2
         JOIN users u ON u.id = e.user_id
        WHERE e.sos_id = $1 ORDER BY e.at, e.kind`, [a.id, a.family_id])
    // Auteur de la prise en charge : nommé tant qu'il est membre (parti : sans nom, comme les événements).
    const { rows: [handler] } = a.handled_by ? await conn.query(
      'SELECT u.name FROM users u JOIN memberships m ON m.user_id = u.id AND m.family_id = $2 WHERE u.id = $1', [a.handled_by, a.family_id]) : { rows: [] }
    // Déroulé du SOS natif sur le téléphone (NAR-255) : contacts nommés par la liste actuelle
    // (retiré depuis : sans nom), jamais de numéro ni de position.
    const { rows: runRows } = await conn.query(
      'SELECT started_at, outcome, steps FROM sos_runs WHERE alert_id = $1 AND family_id = $2 ORDER BY started_at, id', [a.id, a.family_id])
    const runs = await namedRuns(conn, config, a.family_id, runRows)
    const { rows: [resolver] } = a.resolved_by ? await conn.query(
      'SELECT u.name FROM users u JOIN memberships m ON m.user_id = u.id AND m.family_id = $2 WHERE u.id = $1', [a.resolved_by, a.family_id]) : { rows: [] }
    // NAR-332 : localisation du système coupée sur le téléphone de l'alerte (dernier relevé du signal) :
    // l'écran dit qu'aucune position ne viendra. Inconnue (coque antérieure, aucun relevé) : null.
    const { rows: [dev] } = await conn.query(
      'SELECT location_enabled FROM child_devices WHERE id = $1 AND family_id = $2', [a.device_id, a.family_id])
    const locationOff = typeof dev?.location_enabled === 'boolean' ? !dev.location_enabled : null
    let note = null
    if (a.note_enc) try { note = openField(a.note_enc, config.dataKey, noteAad(a.id)) } catch { note = null }
    return {
      ...shape(a),
      handledBy: a.handled_at ? { name: handler?.name ?? null, isMe: a.handled_by === req.user.id } : null,
      resolvedBy: a.resolved_at ? { name: resolver?.name ?? null, isMe: a.resolved_by === req.user.id } : null,
      note,
      // Rouvrir : son auteur, dans les 10 minutes (heure du serveur).
      canReopen: !!a.resolved_at && a.resolved_by === req.user.id && Date.now() - new Date(a.resolved_at).getTime() < REOPEN_MINUTES * 60_000,
      position,
      locationOff,
      events: events.map((e) => ({ kind: e.kind, at: e.at, name: e.name, isMe: e.user_id === req.user.id })),
      runs
    }
  }

  app.get('/children/:id/sos', async (req) => {
    const own = await requireOwnFamily(db, req, ROLES)
    if (!isUuid(req.params.id)) throw childNotFound()
    const { rows: [child] } = await db.query('SELECT id FROM children WHERE id = $1 AND family_id = $2', [req.params.id, own.familyId])
    if (!child) throw childNotFound()
    const { rows: [a] } = await db.query(
      `SELECT a.*, ${STATUS_SQL} FROM sos_alerts a
        WHERE a.child_id = $1 AND a.family_id = $2 AND a.started_at > now() - make_interval(hours => $3)
        ORDER BY a.started_at DESC, a.id DESC LIMIT 1`, [child.id, own.familyId, RECENT_HOURS])
    return { sos: a ? await details(db, req, a) : null }
  })

  app.get('/families/me/sos', async (req) => {
    const own = await requireOwnFamily(db, req, ROLES)
    const { rows } = await db.query(
      `SELECT a.*, ${STATUS_SQL},
              (SELECT json_build_object('name', u.name, 'isMe', e.user_id = $2) FROM sos_events e
                 JOIN memberships m ON m.user_id = e.user_id AND m.family_id = a.family_id
                 JOIN users u ON u.id = e.user_id
                WHERE e.sos_id = a.id AND e.kind = 'coming' AND ${STILL_ON} ORDER BY e.at, e.user_id LIMIT 1) AS coming
         FROM sos_alerts a
        WHERE a.family_id = $1 AND a.cancelled_at IS NULL AND a.resolved_at IS NULL AND a.ends_at > now()
        ORDER BY a.started_at DESC, a.id DESC LIMIT 20`, [own.familyId, req.user.id])
    // Champ par champ, sans position : l'écran de l'alerte la relit. `coming` (canvas « Après ») : le premier
    // membre actuel qui a dit « J'arrive », pour « Papa arrive » dans le bandeau ; null sinon.
    return { alerts: rows.map((a) => ({ ...shape(a), coming: a.coming ?? null })) }
  })

  app.get('/sos/:id', async (req) => details(db, req, await alertOf(db, req)))

  // Déroulé d'un SOS natif (NAR-256), surtout un SOS resté hors ligne (sans alerte en ligne) ouvert
  // depuis le journal. Tout membre de la famille ; autre famille ou inconnu : 404 ; jamais l'admin.
  app.get('/sos-runs/:id', async (req) => {
    if (!isUuid(req.params.id)) throw runNotFound()
    const own = await requireOwnFamily(db, req, ROLES)
    const { rows: [r] } = await db.query(
      'SELECT id, child_id, alert_id, started_at, outcome, steps FROM sos_runs WHERE id = $1 AND family_id = $2', [req.params.id, own.familyId])
    if (!r) throw runNotFound()
    const [run] = await namedRuns(db, config, own.familyId, [r])
    return { ...run, alertId: r.alert_id ?? null }
  })

  for (const kind of ['seen', 'coming']) {
    app.post(`/sos/:id/${kind}`, async (req) => {
      noBody(req)
      const a = await alertOf(db, req)
      // « J'arrive » sur une alerte annulée ou échue : refusé (rien n'est plus suivi).
      if (kind === 'coming' && (a.status === 'cancelled' || a.status === 'ended' || a.status === 'resolved')) throw new HttpError(409, 'Alerte terminée.', 'sos_closed')
      await db.query(
        `INSERT INTO sos_events(sos_id, user_id, kind) VALUES ($1, $2, $3) ${kind === 'coming' ? REDO : 'ON CONFLICT (sos_id, user_id, kind) DO NOTHING'}`, [a.id, req.user.id, kind])
      return details(db, req, a)
    })
  }

  app.post('/sos/:id/handle', async (req) => {
    noBody(req)
    return withTransaction(db, async (conn) => {
      // Alerte verrouillée : deux prises en charge simultanées, une seule gagne.
      const a = await alertOf(conn, req, { lock: true })
      if (a.status === 'cancelled') throw new HttpError(409, 'Alerte annulée par l’enfant.', 'sos_cancelled')
      // Échue (15 min sans prise en charge) ou terminée : plus de prise en charge enregistrée après coup.
      if (a.status === 'ended' || a.status === 'resolved') throw new HttpError(409, 'Alerte terminée.', 'sos_closed')
      if (a.handled_at) {
        // Déjà pris par un autre : refus, l'écran relit l'alerte (qui la tient) par GET.
        if (a.handled_by === req.user.id) return details(conn, req, a)
        throw new HttpError(409, 'Déjà pris en charge.', 'sos_already_handled')
      }
      const { rows: [done] } = await conn.query(
        `UPDATE sos_alerts a SET handled_by = $2, handled_at = now() WHERE a.id = $1 RETURNING a.*, 'handled' AS status`, [a.id, req.user.id])
      await conn.query(
        `INSERT INTO sos_events(sos_id, user_id, kind) VALUES ($1, $2, 'handled') ${REDO}`, [a.id, req.user.id])
      await audit(conn, req, 'sos_handled', a.id)
      return details(conn, req, done)
    })
  })

  // « Rasoa est en sécurité » : tout membre ; annulée par l'enfant → 409 ; déjà terminée : rendue telle quelle.
  // La famille est prévenue (`sos_resolved`, prénom seul) ; le téléphone cesse d'envoyer sa position.
  app.post('/sos/:id/resolve', async (req) => {
    noBody(req)
    return withTransaction(db, async (conn) => {
      const a = await alertOf(conn, req, { lock: true })
      if (a.status === 'cancelled') throw new HttpError(409, 'Alerte annulée par l’enfant.', 'sos_cancelled')
      if (a.status === 'resolved') return details(conn, req, a)
      const { rows: [done] } = await conn.query(
        `UPDATE sos_alerts a SET resolved_at = now(), resolved_by = $2 WHERE a.id = $1 RETURNING a.*, 'resolved' AS status`, [a.id, req.user.id])
      await notifyFamily(conn, done.family_id, 'sos_resolved', done.id)
      await audit(conn, req, 'sos_resolved', a.id)
      return details(conn, req, done)
    })
  })

  // Rouvrir : l'auteur de « en sécurité », dans les 10 minutes ; le mot est effacé avec.
  app.post('/sos/:id/reopen', async (req) => {
    noBody(req)
    return withTransaction(db, async (conn) => {
      const a = await alertOf(conn, req, { lock: true })
      if (a.status !== 'resolved') throw new HttpError(409, 'L’alerte n’est pas terminée.', 'sos_not_resolved')
      const { rows: [ok] } = await conn.query(
        `UPDATE sos_alerts a SET resolved_at = NULL, resolved_by = NULL, note_enc = NULL
          WHERE a.id = $1 AND a.resolved_by = $2 AND a.resolved_at > now() - make_interval(mins => $3) RETURNING a.id`, [a.id, req.user.id, REOPEN_MINUTES])
      if (!ok) throw new HttpError(409, 'Seul celui qui a terminé l’alerte peut la rouvrir, dans les 10 minutes.', 'sos_reopen_refused')
      await audit(conn, req, 'sos_reopened', a.id)
      return details(conn, req, (await alertOf(conn, req)))
    })
  })

  // « Un mot pour les autres » : l'auteur de « en sécurité » seulement ; null ou vide l'efface.
  app.put('/sos/:id/note', { schema: { body: NOTE } }, async (req) => {
    const raw = req.body.text
    const text = typeof raw === 'string' ? raw.replace(/[\u0000-\u001f\u007f]/g, ' ').trim() : ''
    if ([...text].length > NOTE_MAX) throw new HttpError(400, 'Texte trop long.', 'note_too_long')
    return withTransaction(db, async (conn) => {
      const a = await alertOf(conn, req, { lock: true })
      if (a.status !== 'resolved' || a.resolved_by !== req.user.id) throw new HttpError(409, 'Seul celui qui a terminé l’alerte écrit ce mot.', 'sos_note_refused')
      const sealed = text ? sealField(text, config.dataKey, noteAad(a.id)) : null
      await conn.query('UPDATE sos_alerts SET note_enc = $2 WHERE id = $1', [a.id, sealed])
      return details(conn, req, { ...a, note_enc: sealed })
    })
  })

  // « Je ne peux plus y aller » : celui qui arrivait ou s'en occupait se retire ; sa prise en charge est levée (l'alerte
  // redevient « en cours » pour les autres, le bandeau revient) et la famille est prévenue (`sos_released`). La cascade
  // d'appels déjà arrêtée sur le téléphone ne repart pas (le natif la tient pour finie) ; la position continue.
  app.post('/sos/:id/release', async (req) => {
    noBody(req)
    return withTransaction(db, async (conn) => {
      const a = await alertOf(conn, req, { lock: true })
      if (a.status !== 'active' && a.status !== 'handled') throw new HttpError(409, 'Alerte terminée.', 'sos_closed')
      const { rows: [on] } = await conn.query(
        `SELECT 1 FROM sos_events e WHERE e.sos_id = $1 AND e.user_id = $2 AND e.kind IN ('coming', 'handled') AND ${STILL_ON} LIMIT 1`, [a.id, req.user.id])
      if (!on && a.handled_by !== req.user.id) throw new HttpError(409, 'Vous n’étiez pas en route.', 'sos_not_coming')
      let current = a
      if (a.handled_by === req.user.id) {
        const { rows: [up] } = await conn.query(
          `UPDATE sos_alerts a SET handled_by = NULL, handled_at = NULL WHERE a.id = $1 RETURNING a.*, ${STATUS_CASE} AS status`, [a.id])
        current = up
      }
      await conn.query(
        `INSERT INTO sos_events(sos_id, user_id, kind) VALUES ($1, $2, 'released')
         ON CONFLICT (sos_id, user_id, kind) DO UPDATE SET at = now()`, [a.id, req.user.id])
      await notifyFamily(conn, a.family_id, 'sos_released', a.id)
      await audit(conn, req, 'sos_released', a.id)
      return details(conn, req, current)
    })
  })
}
