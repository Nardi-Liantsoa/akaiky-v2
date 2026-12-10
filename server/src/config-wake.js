// Réveil `config` à chaque changement de configuration d'un enfant (NAR-218).
//
// children.config_version avance par déclencheurs SQL (contacts, plages, messages, applications,
// code parent, déverrouillage, sirène, rôle d'un membre lié, fuseau…) ; config_notified_version garde
// la dernière version notifiée. Un tour réserve les enfants dont la version a avancé, met un réveil
// silencieux `config` ({ type, id: enfant }, rien d'autre) en file pour chacun de leurs téléphones
// actifs, puis note la version, dans la même transaction. Plusieurs changements coup sur coup : un
// seul réveil ; un réveil `config` encore en attente pour ce téléphone suffit (pas de doublon avec
// celui du reverrouillage à distance). Lancé à chaque NOTIFY `akaiky_push` et toutes les 10 s
// (jobs.js). Une instance à la fois (verrou consultatif), enfants verrouillés sans attente.
import { withTransaction } from './db.js'
import { notifyDevice } from './push.js'

export async function runConfigWake(db, { batch = 100 } = {}) {
  return withTransaction(db, async (conn) => {
    const { rows: [lock] } = await conn.query("SELECT pg_try_advisory_xact_lock(hashtext('akaiky:config-wake')) AS ok")
    if (!lock.ok) return null
    const { rows: kids } = await conn.query(
      `SELECT id, config_version FROM children
        WHERE config_version IS DISTINCT FROM config_notified_version
        ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED`, [batch])
    let woken = 0
    for (const kid of kids) {
      const { rows: devices } = await conn.query(
        `SELECT d.id FROM child_devices d
          WHERE d.child_id = $1 AND d.revoked_at IS NULL
            AND NOT EXISTS (SELECT 1 FROM push_outbox o JOIN push_tokens t ON t.id = o.token_id
                             WHERE t.device_id = d.id AND o.event = 'config' AND o.status = 'pending')
          ORDER BY d.id`, [kid.id])
      for (const d of devices) woken += (await notifyDevice(conn, d.id, 'config', kid.id)).queued
      await conn.query('UPDATE children SET config_notified_version = $2 WHERE id = $1', [kid.id, kid.config_version])
    }
    return { children: kids.length, woken }
  })
}
