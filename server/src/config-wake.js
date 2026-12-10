// Réveil `config` à chaque changement de configuration d'un enfant (NAR-218).
//
// children.config_version avance par déclencheurs SQL (contacts, plages, messages, applications,
// code parent, déverrouillage, sirène, rôle d'un membre lié, fuseau…) ; config_notified_version garde
// la dernière version notifiée. Un tour lit les enfants dont la version a avancé, puis traite chacun
// dans une transaction courte (ligne verrouillée sans attente : deux instances ne réveillent jamais
// deux fois) : un réveil silencieux `config` ({ type, id: enfant }, rien d'autre) en file pour chacun
// de ses téléphones actifs, puis la version notée. Plusieurs changements coup sur coup : un seul
// réveil. Un réveil `config` en file, pas encore pris par l'envoi (aucun essai) et dû sous 30 s
// suffit : il partira après le changement. Version toujours notée : un téléphone au plafond horaire
// (30 réveils `config` par heure) manque ce réveil, rattrapé au prochain changement ou à la reprise
// de l'app (relevé de 30 s au premier plan) ; jamais de boucle de réessais. Un enfant en échec est
// journalisé et n'empêche jamais les suivants. Index partiel `children_config_dirty`. Lancé à chaque
// NOTIFY `akaiky_push` et toutes les 10 s (jobs.js).
import { withTransaction } from './db.js'
import { notifyDevice } from './push.js'

export async function runConfigWake(db, { batch = 1000, log = null } = {}) {
  const { rows: candidates } = await db.query(
    `SELECT id FROM children WHERE config_version IS DISTINCT FROM config_notified_version ORDER BY id LIMIT $1`, [batch])
  let children = 0
  let woken = 0
  let failed = 0
  for (const { id } of candidates) {
    const r = await withTransaction(db, async (conn) => {
      const { rows: [kid] } = await conn.query(
        `SELECT id, config_version FROM children
          WHERE id = $1 AND config_version IS DISTINCT FROM config_notified_version
          FOR NO KEY UPDATE SKIP LOCKED`, [id])
      if (!kid) return null
      const { rows: devices } = await conn.query(
        `SELECT d.id,
                EXISTS (SELECT 1 FROM push_outbox o JOIN push_tokens t ON t.id = o.token_id
                         WHERE t.device_id = d.id AND o.event = 'config' AND o.status = 'pending' AND o.attempts = 0
                           AND o.next_attempt_at <= now() + interval '30 seconds') AS queued
           FROM child_devices d WHERE d.child_id = $1 AND d.revoked_at IS NULL ORDER BY d.id`, [kid.id])
      let sent = 0
      for (const d of devices) if (!d.queued) sent += (await notifyDevice(conn, d.id, 'config', kid.id)).queued
      await conn.query('UPDATE children SET config_notified_version = $2 WHERE id = $1', [kid.id, kid.config_version])
      return sent
    }).catch((e) => { failed++; log?.error({ err: e.message }, 'réveil de configuration en échec pour un enfant'); return null })
    if (r === null) continue
    children++
    woken += r
  }
  return { children, woken, failed }
}
