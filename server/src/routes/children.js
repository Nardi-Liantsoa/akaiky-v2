// Enfants de la famille de la session (NAR-135). Lecture : tous les membres (numéro de
// l'enfant compris, NAR-194) ; écriture : owner et manager. La famille vient de l'adhésion de la session et
// chaque requête filtre sur elle : l'enfant d'une autre famille n'existe pas (404).
import { randomUUID } from 'node:crypto'
import { HttpError, audit, isUuid, text } from '../lib.js'
import { withTransaction } from '../db.js'
import { MANAGERS, ROLES, lockOwnFamily, requireOwnFamily } from '../families.js'
import { openField, sealField } from '../crypto-fields.js'
import { normalizePhone } from '../phone.js'
import { hashParentCode, parentCodeProblem, reserveHashSlot } from '../parent-code.js'
import { createLimiter } from '../security.js'
import { notifyDevice } from '../push.js'

export const AVATAR_COLORS = ['orange', 'blue', 'violet', 'green', 'yellow']

// Couleur par défaut : la moins portée parmi `used` (ordre de la liste à égalité).
export function leastUsedColor(used) {
  const count = (c) => used.filter((u) => u === c).length
  return AVATAR_COLORS.reduce((best, c) => (count(c) < count(best) ? c : best))
}
export const MAX_CHILDREN = 20

const CREATE = {
  type: 'object',
  additionalProperties: false,
  required: ['firstName'],
  // parentalConsent : exigé à true (NAR-178), vérifié après le rôle pour un refus précis.
  // phone : numéro de l'enfant (NAR-194), E.164 après normalisation comme un contact ; null = aucun.
  properties: {
    firstName: { type: 'string', maxLength: 200 },
    avatarColor: { type: 'string', enum: AVATAR_COLORS },
    phone: { type: ['string', 'null'], maxLength: 40 },
    parentalConsent: { type: 'boolean' }
  }
}
const UPDATE = {
  type: 'object',
  additionalProperties: false,
  minProperties: 1,
  properties: { firstName: CREATE.properties.firstName, avatarColor: CREATE.properties.avatarColor, phone: CREATE.properties.phone }
}
// Corps du code parent : la forme exacte est vérifiée ensuite, pour un refus précis.
const PARENT_CODE = {
  type: 'object',
  additionalProperties: false,
  required: ['code'],
  properties: { code: { type: 'string', maxLength: 20 } }
}
// Sortie du verrou demandée à distance (NAR-168) : 15 minutes, comme au téléphone.
// Échéance renvoyée seulement tant qu'elle n'est pas passée (parents et téléphone).
export const REMOTE_UNLOCK_MINUTES = 15
export const REMOTE_UNLOCK_SQL = 'CASE WHEN remote_unlock_until > now() THEN remote_unlock_until END AS remote_unlock_until'
// Dernier passage d'un téléphone appairé non révoqué (état « vu à … » de la carte, NAR-174).
const LAST_SEEN_SQL = `(SELECT max(d.last_seen_at) FROM child_devices d
  WHERE d.child_id = children.id AND d.family_id = children.family_id AND d.revoked_at IS NULL) AS phone_last_seen_at`
// Sortie du verrou en cours sur un téléphone actif (NAR-216), telle que rapportée par lui :
// la plus longue, tant que son échéance n'est pas passée.
const PHONE_LOCK_SQL = `(SELECT json_build_object('until', d.unlocked_until, 'source', d.unlock_source, 'startedAt', d.unlock_started_at)
  FROM child_devices d WHERE d.child_id = children.id AND d.family_id = children.family_id AND d.revoked_at IS NULL
   AND d.unlocked_until > now() ORDER BY d.unlocked_until DESC, d.id LIMIT 1) AS phone_lock`
// « Arrivé sur son téléphone » (NAR-311) : version de la configuration relue par le téléphone actif
// (un seul par enfant) et l'heure de cette lecture ; null sans téléphone ou avant sa première lecture.
const PHONE_CONFIG_SQL = `(SELECT json_build_object('version', d.config_applied_version, 'at', d.config_applied_at)
  FROM child_devices d WHERE d.child_id = children.id AND d.family_id = children.family_id AND d.revoked_at IS NULL
   AND d.config_applied_version IS NOT NULL ORDER BY d.created_at DESC, d.id LIMIT 1) AS phone_config`
const COLUMNS = `id, first_name_enc, phone_enc, avatar_color, created_at, parent_code_set_at, parent_code_reset_requested_at, sos_siren, relock_requested_at, config_version, config_notified_version, ${REMOTE_UNLOCK_SQL}, ${LAST_SEEN_SQL}, ${PHONE_LOCK_SQL}, ${PHONE_CONFIG_SQL}`
const iso = (v) => new Date(v).toISOString()
const firstName = (v) => text(v, { min: 1, max: 40, field: 'Prénom' })
const notFound = () => new HttpError(404, 'Enfant introuvable.', 'child_not_found')
const aad = (id) => `children:first_name:${id}`
// Données associées du numéro de l'enfant (NAR-194) : aussi lues par l'export (export.js).
export const childPhoneAad = (id) => `children:phone:${id}`

export default async function childrenRoutes(app) {
  const { db, config } = app
  const seal = (id, name) => sealField(name, config.dataKey, aad(id))
  // Numéro de l'enfant : null efface, sinon normalisé en E.164 (même règle que les contacts) puis chiffré.
  const sealPhone = (id, raw) => raw === null ? null : sealField(normalizePhone(raw, config.phoneCountry), config.dataKey, childPhoneAad(id))
  // Champ par champ : jamais la ligne (ni le chiffré, ni le hachage du code parent) vers le navigateur.
  const serialize = (r) => ({
    id: r.id,
    firstName: openField(r.first_name_enc, config.dataKey, aad(r.id)),
    // Lu par tous les membres : un contact appelle aussi l'enfant (« Antsoy », NAR-194).
    phone: r.phone_enc ? openField(r.phone_enc, config.dataKey, childPhoneAad(r.id)) : null,
    avatarColor: r.avatar_color,
    createdAt: r.created_at,
    parentCodeSetAt: r.parent_code_set_at ?? null,
    // Nouveau code demandé par l'équipe (NAR-200) : bandeau pour les gestionnaires, effacé par le nouveau code.
    parentCodeResetRequestedAt: r.parent_code_reset_requested_at ?? null,
    remoteUnlockUntil: r.remote_unlock_until ?? null,
    // État réel du téléphone (NAR-216) : sortie en cours, sa source et son ouverture ; null = verrouillé.
    phoneUnlock: r.phone_lock ? { until: iso(r.phone_lock.until), source: r.phone_lock.source, startedAt: iso(r.phone_lock.startedAt) } : null,
    relockRequestedAt: r.relock_requested_at ?? null,
    sosSiren: r.sos_siren,
    phoneLastSeenAt: r.phone_last_seen_at ?? null,
    // Synchro des réglages (NAR-311) : version actuelle, version dont le réveil est parti (NAR-218), version
    // relue par le téléphone actif et heure de cette lecture. Des nombres et une heure, rien d'autre.
    configVersion: Number(r.config_version),
    configSentVersion: r.config_notified_version === null ? null : Number(r.config_notified_version),
    configAppliedVersion: r.phone_config ? Number(r.phone_config.version) : null,
    configAppliedAt: r.phone_config ? iso(r.phone_config.at) : null
  })
  const childId = (req) => { if (!isUuid(req.params.id)) throw notFound(); return req.params.id }

  app.get('/', async (req) => {
    const own = await requireOwnFamily(db, req, ROLES)
    const { rows } = await db.query(
      `SELECT ${COLUMNS} FROM children WHERE family_id = $1 ORDER BY created_at, id`, [own.familyId])
    return rows.map(serialize)
  })

  app.post('/', { schema: { body: CREATE } }, async (req, reply) => {
    const name = firstName(req.body.firstName)
    const row = await withTransaction(db, async (conn) => {
      const own = await lockOwnFamily(conn, req, MANAGERS)
      // Autorité parentale et journalisation acceptées (NAR-178) : date et auteur gardés.
      if (req.body.parentalConsent !== true) throw new HttpError(400, 'Confirmez votre autorité parentale sur cet enfant.', 'consent_required')
      // Plafond sous verrou : deux ajouts simultanés ne le dépassent pas.
      await conn.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`children:${own.familyId}`])
      const { rows: used } = await conn.query('SELECT avatar_color FROM children WHERE family_id = $1', [own.familyId])
      if (used.length >= MAX_CHILDREN) throw new HttpError(409, 'Nombre maximal d’enfants atteint.', 'too_many_children')
      const id = randomUUID()
      const phone = sealPhone(id, req.body.phone ?? null)
      const color = req.body.avatarColor ?? leastUsedColor(used.map((r) => r.avatar_color))
      const { rows: [created] } = await conn.query(
        `INSERT INTO children(id, family_id, first_name_enc, phone_enc, avatar_color, consent_at, consent_by) VALUES ($1, $2, $3, $4, $5, now(), $6)
         RETURNING ${COLUMNS}`, [id, own.familyId, seal(id, name), phone, color, req.user.id])
      await audit(conn, req, 'child_added', id)
      return created
    })
    return reply.code(201).send(serialize(row))
  })

  // Écriture, rôle verrouillé et audit dans une même transaction : tout ou rien.
  app.patch('/:id', { schema: { body: UPDATE } }, async (req) => {
    const id = childId(req)
    const name = req.body.firstName === undefined ? undefined : firstName(req.body.firstName)
    const row = await withTransaction(db, async (conn) => {
      const own = await lockOwnFamily(conn, req, MANAGERS)
      const sets = [], values = [id, own.familyId]
      if (name !== undefined) { values.push(seal(id, name)); sets.push(`first_name_enc = $${values.length}`) }
      // Numéro validé après le rôle : un contact reçoit 403 quel que soit le numéro envoyé.
      if (req.body.phone !== undefined) { values.push(sealPhone(id, req.body.phone)); sets.push(`phone_enc = $${values.length}`) }
      if (req.body.avatarColor !== undefined) { values.push(req.body.avatarColor); sets.push(`avatar_color = $${values.length}`) }
      const { rows: [updated] } = await conn.query(
        `UPDATE children SET ${sets.join(', ')} WHERE id = $1 AND family_id = $2 RETURNING ${COLUMNS}`, values)
      if (!updated) throw notFound()
      await audit(conn, req, 'child_updated', id)
      return updated
    })
    return serialize(row)
  })

  // Code parent (NAR-139) : seul son hachage est gardé, envoyé au seul téléphone de
  // l'enfant (GET /api/device/config). Le rôle est contrôlé avant le hachage (600 000
  // itérations), et chaque compte est limité : ni calcul gratuit ni arrosage.
  const parentCodeLimit = createLimiter({ max: 10, windowMs: 15 * 60_000 })
  app.put('/:id/parent-code', { schema: { body: PARENT_CODE } }, async (req) => {
    const id = childId(req)
    const own = await requireOwnFamily(db, req, MANAGERS)
    // Enfant d'une autre famille ou inconnu : 404 avant tout calcul et sans entamer le quota
    // (un enfant retiré pendant le calcul est refusé par l'UPDATE, après coup).
    const { rows: [found] } = await db.query('SELECT 1 FROM children WHERE id = $1 AND family_id = $2', [id, own.familyId])
    if (!found) throw notFound()
    const problem = parentCodeProblem(req.body.code)
    if (problem) throw new HttpError(400, problem === 'weak_parent_code' ? 'Code parent trop facile à deviner.' : 'Le code parent doit compter 6 chiffres.', problem)
    const release = reserveHashSlot()
    let hash
    try {
      if (!parentCodeLimit(req.user.id)) throw new HttpError(429, 'Trop de changements du code parent. Réessayez plus tard.')
      hash = await hashParentCode(req.body.code)
    } finally { release() }
    const row = await withTransaction(db, async (conn) => {
      // Rôle relu sous verrou : un gestionnaire rétrogradé pendant le calcul n'écrit rien.
      const locked = await lockOwnFamily(conn, req, MANAGERS)
      const { rows: [updated] } = await conn.query(
        `UPDATE children SET parent_code_hash = $3, parent_code_set_at = now(), remote_unlock_until = NULL,
                             parent_code_reset_requested_at = NULL
          WHERE id = $1 AND family_id = $2 RETURNING parent_code_set_at`, [id, locked.familyId, hash])
      if (!updated) throw notFound()
      await audit(conn, req, 'parent_code_set', id)
      return updated
    })
    return { parentCodeSetAt: row.parent_code_set_at }
  })

  // Déverrouillage à distance (NAR-168) : échéance de 15 minutes posée pour le téléphone de
  // l'enfant, qui la lit au relevé suivant (30 s au premier plan). Sans code parent, le
  // téléphone n'est jamais verrouillé : la demande est refusée (rien à déverrouiller).
  const unlockLimit = createLimiter({ max: 20, windowMs: 60 * 60_000 })
  app.post('/:id/unlock', async (req) => {
    const id = childId(req)
    const row = await withTransaction(db, async (conn) => {
      const own = await lockOwnFamily(conn, req, MANAGERS)
      // Enfant et code vérifiés d'abord : un refus (404, 409) n'entame pas le quota.
      const { rows: [kid] } = await conn.query(
        'SELECT parent_code_hash IS NOT NULL AS has_code FROM children WHERE id = $1 AND family_id = $2 FOR UPDATE', [id, own.familyId])
      if (!kid) throw notFound()
      if (!kid.has_code) throw new HttpError(409, 'Aucun code parent : le téléphone n’est pas verrouillé.', 'no_parent_code')
      if (!unlockLimit(req.user.id)) throw new HttpError(429, 'Trop de déverrouillages demandés. Réessayez plus tard.')
      const { rows: [updated] } = await conn.query(
        `UPDATE children SET remote_unlock_until = now() + make_interval(mins => $3)
          WHERE id = $1 AND family_id = $2 RETURNING remote_unlock_until`, [id, own.familyId, REMOTE_UNLOCK_MINUTES])
      await audit(conn, req, 'remote_unlock', id)
      return updated
    })
    return { remoteUnlockUntil: row.remote_unlock_until }
  })

  // Reverrouillage à distance (NAR-216) : referme la sortie en cours (rapportée par un
  // téléphone actif) ou la demande à distance encore ouverte. Le téléphone le lit dans sa
  // configuration (relockRequestedAt, réveil push `config`) ; hors ligne, la sortie se referme
  // de toute façon à son échéance. Rien d'ouvert : ni écriture ni audit.
  const relockLimit = createLimiter({ max: 20, windowMs: 60 * 60_000 })
  app.delete('/:id/unlock', async (req) => {
    const id = childId(req)
    return withTransaction(db, async (conn) => {
      const own = await lockOwnFamily(conn, req, MANAGERS)
      const { rows: [kid] } = await conn.query(
        `SELECT remote_unlock_until > now() AS remote_open, relock_requested_at,
                EXISTS (SELECT 1 FROM child_devices d WHERE d.child_id = children.id AND d.family_id = children.family_id
                         AND d.revoked_at IS NULL AND d.unlocked_until > now()) AS phone_open
           FROM children WHERE id = $1 AND family_id = $2 FOR UPDATE`, [id, own.familyId])
      if (!kid) throw notFound()
      if (!kid.remote_open && !kid.phone_open) return { relockRequestedAt: kid.relock_requested_at ?? null }
      if (!relockLimit(req.user.id)) throw new HttpError(429, 'Trop de demandes. Réessayez plus tard.')
      const { rows: [updated] } = await conn.query(
        `UPDATE children SET relock_requested_at = now(), remote_unlock_until = NULL
          WHERE id = $1 AND family_id = $2 RETURNING relock_requested_at`, [id, own.familyId])
      await audit(conn, req, 'remote_relock', id)
      const { rows: devices } = await conn.query(
        'SELECT id FROM child_devices WHERE child_id = $1 AND family_id = $2 AND revoked_at IS NULL', [id, own.familyId])
      // Réveil dans la même transaction : la file ne part que si la demande est écrite.
      // Plafond propre (NAR-218) : des modifications de réglages n'empêchent jamais un reverrouillage.
      for (const d of devices) await notifyDevice(conn, d.id, 'config', id, { cap: 'relock' })
      return { relockRequestedAt: updated.relock_requested_at }
    })
  })

  // Sirène pendant un SOS (NAR-151) : le téléphone de l'enfant la lit dans sa configuration
  // (sosSiren). Corps validé à la main, après les droits : un contact reçoit 403 quoi qu'il envoie.
  app.put('/:id/sos-siren', async (req) => {
    return withTransaction(db, async (conn) => {
      const own = await lockOwnFamily(conn, req, MANAGERS)
      if (!isUuid(req.params.id)) throw notFound()
      // Enfant verrouillé : deux enregistrements simultanés de la même valeur n'écrivent qu'une fois.
      const { rows: [kid] } = await conn.query(
        'SELECT sos_siren FROM children WHERE id = $1 AND family_id = $2 FOR UPDATE', [req.params.id, own.familyId])
      if (!kid) throw notFound()
      const body = req.body
      if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).join() !== 'enabled' || typeof body.enabled !== 'boolean') {
        throw new HttpError(400, 'Réglage de la sirène invalide.', 'invalid_sos_siren')
      }
      // Rien ne change : ni écriture, ni audit, ni nouvelle version de la configuration du téléphone.
      if (kid.sos_siren === body.enabled) return { sosSiren: body.enabled }
      await conn.query('UPDATE children SET sos_siren = $3 WHERE id = $1 AND family_id = $2', [req.params.id, own.familyId, body.enabled])
      await audit(conn, req, 'sos_siren_set', req.params.id, { enabled: body.enabled })
      return { sosSiren: body.enabled }
    })
  })

  app.delete('/:id', async (req) => {
    const id = childId(req)
    await withTransaction(db, async (conn) => {
      const own = await lockOwnFamily(conn, req, MANAGERS)
      const { rows } = await conn.query('DELETE FROM children WHERE id = $1 AND family_id = $2 RETURNING id', [id, own.familyId])
      if (!rows[0]) throw notFound()
      await audit(conn, req, 'child_removed', id)
    })
    return { ok: true }
  })
}
