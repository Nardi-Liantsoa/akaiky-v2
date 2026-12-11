// Plages horaires « école » d'un enfant (NAR-148).
//   GET    /children/:id/schedules        membres
//   POST   /children/:id/schedules        owner, manager (10 par enfant)
//   PUT    /children/:id/schedules/:sid   owner, manager (remplacement complet)
//   DELETE /children/:id/schedules/:sid   owner, manager
// Corps validés à la main APRÈS les droits : un contact reçoit 403 quoi qu'il envoie.
// Le téléphone reçoit les plages par sa configuration (devices.js) et les applique seul,
// hors ligne, dans le fuseau de la famille.
import { randomUUID } from 'node:crypto'
import { HttpError, audit, isUuid, text } from '../lib.js'
import { withTransaction } from '../db.js'
import { MANAGERS, ROLES, lockOwnFamily, requireOwnFamily } from '../families.js'
import { openField, sealField } from '../crypto-fields.js'

export const MAX_SCHEDULES = 10
export const scheduleAad = (id) => `schedules:label:${id}`
const childNotFound = () => new HttpError(404, 'Enfant introuvable.', 'child_not_found')
const scheduleNotFound = () => new HttpError(404, 'Plage introuvable.', 'schedule_not_found')
const invalid = () => new HttpError(400, 'Plage invalide.', 'invalid_schedule')
const FIELDS = ['label', 'days', 'startMin', 'endMin', 'enabled', 'icon']
// Icônes des plages (NAR-291, 037_schedule_position.sql) ; facultative, null = livre.
export const SCHEDULE_ICONS = ['school', 'pencil', 'moon', 'food', 'ball', 'book', 'game', 'heart']
const minute = (v) => Number.isInteger(v) && v >= 0 && v <= 1439
const ORDER = {
  type: 'object',
  additionalProperties: false,
  required: ['ids'],
  properties: { ids: { type: 'array', maxItems: MAX_SCHEDULES, items: { type: 'string', pattern: '^[0-9a-f-]{36}$' } } }
}

// Plage lue d'une ligne, champ par champ (le nom est déchiffré).
export const scheduleOf = (config, r) => ({
  id: r.id,
  label: openField(r.label_enc, config.dataKey, scheduleAad(r.id)),
  days: r.days_mask,
  startMin: r.start_min,
  endMin: r.end_min,
  enabled: r.enabled,
  icon: r.icon ?? null
})

// Création : enabled facultatif (vrai). Remplacement (PUT) : tous les champs, enabled
// compris : une plage désactivée n'est jamais réactivée par un oubli.
function parse(body, { replace = false } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw invalid()
  const keys = Object.keys(body)
  // Icône toujours facultative (une app antérieure ne l'envoie pas).
  const required = replace ? FIELDS.slice(0, 5) : FIELDS.slice(0, 4)
  if (keys.some((k) => !FIELDS.includes(k)) || required.some((k) => !(k in body))) throw invalid()
  const { days, startMin, endMin } = body
  const enabled = body.enabled ?? true
  if (!Number.isInteger(days) || days < 1 || days > 127 || !minute(startMin) || !minute(endMin) || startMin === endMin || typeof enabled !== 'boolean') throw invalid()
  const icon = body.icon ?? null
  if (icon !== null && !SCHEDULE_ICONS.includes(icon)) throw invalid()
  return { label: text(body.label, { min: 1, max: 30, field: 'Nom' }), days, startMin, endMin, enabled, icon }
}

async function lockedChild(conn, familyId, childId) {
  if (!isUuid(childId)) throw childNotFound()
  // Verrou : plafond juste sous deux créations simultanées.
  const { rows: [child] } = await conn.query('SELECT id FROM children WHERE id = $1 AND family_id = $2 FOR UPDATE', [childId, familyId])
  if (!child) throw childNotFound()
  return child.id
}

export async function schedulesRoutes(app) {
  const { db, config } = app

  app.get('/children/:id/schedules', async (req) => {
    const own = await requireOwnFamily(db, req, ROLES)
    if (!isUuid(req.params.id)) throw childNotFound()
    const { rows: [child] } = await db.query('SELECT id FROM children WHERE id = $1 AND family_id = $2', [req.params.id, own.familyId])
    if (!child) throw childNotFound()
    const { rows } = await db.query(
      'SELECT * FROM schedules WHERE child_id = $1 AND family_id = $2 ORDER BY position NULLS LAST, start_min, created_at, id', [child.id, own.familyId])
    return rows.map((r) => scheduleOf(config, r))
  })

  app.post('/children/:id/schedules', async (req, reply) => {
    return withTransaction(db, async (conn) => {
      const own = await lockOwnFamily(conn, req, MANAGERS)
      const childId = await lockedChild(conn, own.familyId, req.params.id)
      const s = parse(req.body)
      const { rows: [{ n }] } = await conn.query('SELECT count(*)::int AS n FROM schedules WHERE child_id = $1', [childId])
      if (n >= MAX_SCHEDULES) throw new HttpError(409, `${MAX_SCHEDULES} plages au plus.`, 'too_many_schedules')
      const id = randomUUID()
      const { rows: [row] } = await conn.query(
        `INSERT INTO schedules(id, family_id, child_id, label_enc, days_mask, start_min, end_min, enabled, icon, position)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, (SELECT COALESCE(max(position), 0) + 1 FROM schedules WHERE child_id = $3)) RETURNING *`,
        [id, own.familyId, childId, sealField(s.label, config.dataKey, scheduleAad(id)), s.days, s.startMin, s.endMin, s.enabled, s.icon])
      await audit(conn, req, 'schedule_create', childId, { schedule: id })
      reply.code(201)
      return scheduleOf(config, row)
    })
  })

  app.put('/children/:id/schedules/:sid', async (req) => {
    return withTransaction(db, async (conn) => {
      const own = await lockOwnFamily(conn, req, MANAGERS)
      const childId = await lockedChild(conn, own.familyId, req.params.id)
      if (!isUuid(req.params.sid)) throw scheduleNotFound()
      const s = parse(req.body, { replace: true })
      const { rows: [row] } = await conn.query(
        `UPDATE schedules SET label_enc = $4, days_mask = $5, start_min = $6, end_min = $7, enabled = $8, icon = $9
          WHERE id = $1 AND child_id = $2 AND family_id = $3 RETURNING *`,
        [req.params.sid, childId, own.familyId, sealField(s.label, config.dataKey, scheduleAad(req.params.sid)), s.days, s.startMin, s.endMin, s.enabled, s.icon])
      if (!row) throw scheduleNotFound()
      await audit(conn, req, 'schedule_update', childId, { schedule: row.id })
      return scheduleOf(config, row)
    })
  })

  // Nouvel ordre (NAR-291) : la liste complète des plages de l'enfant, chacune une fois. Affichage seulement :
  // rien ne part vers le téléphone (le déclencheur de config_version ignore la position).
  app.put('/children/:id/schedules/order', { schema: { body: ORDER } }, async (req) => {
    return withTransaction(db, async (conn) => {
      const own = await lockOwnFamily(conn, req, MANAGERS)
      const childId = await lockedChild(conn, own.familyId, req.params.id)
      const ids = req.body.ids
      const { rows } = await conn.query('SELECT id FROM schedules WHERE child_id = $1 AND family_id = $2', [childId, own.familyId])
      const current = new Set(rows.map((r) => r.id))
      if (ids.length !== current.size || new Set(ids).size !== ids.length || !ids.every((id) => current.has(id))) {
        throw new HttpError(409, 'La liste a changé entre-temps. Rechargez-la.', 'order_mismatch')
      }
      const { rowCount } = await conn.query(
        `UPDATE schedules s SET position = o.rank
           FROM unnest($1::uuid[]) WITH ORDINALITY AS o(id, rank)
          WHERE s.id = o.id AND s.child_id = $2 AND s.position IS DISTINCT FROM o.rank`, [ids, childId])
      if (rowCount) await audit(conn, req, 'schedules_reordered', childId)
      return { ok: true }
    })
  })

  app.delete('/children/:id/schedules/:sid', async (req) => {
    return withTransaction(db, async (conn) => {
      const own = await lockOwnFamily(conn, req, MANAGERS)
      const childId = await lockedChild(conn, own.familyId, req.params.id)
      if (!isUuid(req.params.sid)) throw scheduleNotFound()
      const { rowCount } = await conn.query('DELETE FROM schedules WHERE id = $1 AND child_id = $2 AND family_id = $3', [req.params.sid, childId, own.familyId])
      if (!rowCount) throw scheduleNotFound()
      await audit(conn, req, 'schedule_delete', childId, { schedule: req.params.sid })
      return { ok: true }
    })
  })
}
