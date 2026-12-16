// Présence des téléphones en mode simple (NAR-316) : le ping de 30 s (POST /api/device/ping) n'écrit
// rien en base. Il note l'heure du serveur dans une table en mémoire ; toutes les 60 s, UNE requête
// écrit le lot (`presence_at`, qui ne recule jamais) et ferme les alertes « injoignable » des téléphones
// revenus. 10 000 téléphones : une écriture par minute au lieu de 333 par seconde.
//
// La base fait foi : la veille (jobs.js) ne lit que `presence_at`. Plusieurs instances : chacune écrit ses
// propres pings, le délai d'alerte peut s'allonger d'un lot (HANDOFF.md). Taille de la table : bornée par
// les téléphones actifs (le ping exige un téléphone non révoqué) ; vidée à chaque lot.
//
// Après un démarrage, la veille attend un lot complet (`ready()`) : les pings reçus par l'instance arrêtée
// depuis son dernier lot sont perdus, les téléphones les renvoient dans les 30 s ; sans cette attente, un
// redémarrage ferait des fausses alertes.
import { withTransaction } from './db.js'
import { consumeBackOnline } from './device-status.js'

export const PING_EVERY_MS = 30_000
export const FLUSH_EVERY_MS = 60_000

export function createPresence(db, { now = () => Date.now(), log = null } = {}) {
  // Démarrage : l'instant où les pings sont acceptés et les tâches lancées (start(), jobs.js), pas la
  // construction de l'app (la base et ses migrations peuvent prendre du temps entre les deux).
  let startedAt = now()
  // id du téléphone → heure du serveur (ms) du dernier ping reçu par cette instance.
  let pending = new Map()
  let readyAt = null
  let flushing = null
  // Téléphones dont cette instance a ouvert l'alerte « injoignable » : leur ping déclenche un lot tout de
  // suite (le parent apprend le retour sans attendre 60 s).
  const alerted = new Set()
  let kick = null

  const touch = (deviceId) => {
    pending.set(deviceId, now())
    if (alerted.has(deviceId) && kick) kick()
  }

  const write = async () => {
    const batch = pending
    pending = new Map()
    const snapshotAt = now()
    if (batch.size) {
      try { await writeBatch(batch) } catch (e) {
        // Lot non écrit : remis en attente (sans écraser un ping plus récent), retenté au lot suivant.
        for (const [id, at] of batch) if (!(pending.get(id) >= at)) pending.set(id, at)
        throw e
      }
    }
    // Prêt : un lot écrit qui couvre au moins une période de ping complète depuis le démarrage.
    if (readyAt === null && snapshotAt - startedAt >= PING_EVERY_MS) readyAt = now()
  }

  const writeBatch = async (batch) => {
    const ids = [...batch.keys()]
    // Âge de chaque ping, appliqué à l'horloge de la base (celle de la veille et des alertes) : un écart
    // d'horloge entre l'API et la base ne déplace jamais le seuil de 2 min.
    const t = now()
    const ages = ids.map((id) => Math.max(0, t - batch.get(id)) / 1000)
    // Une seule requête par lot : présence écrite (jamais en arrière), puis alertes « injoignable »
    // ouvertes AVANT ce ping fermées. Téléphone révoqué entre-temps : ignoré.
    const { rows: back } = await db.query(
      `WITH upd AS (
         UPDATE child_devices d SET presence_at = GREATEST(d.presence_at, v.at)
           FROM (SELECT id, now() - make_interval(secs => age) AS at FROM unnest($1::uuid[], $2::float8[]) AS x(id, age)) AS v
          WHERE d.id = v.id AND d.revoked_at IS NULL
         RETURNING d.id, d.family_id, d.child_id, v.at
       )
       UPDATE device_alerts a SET closed_at = now() FROM upd
        WHERE a.device_id = upd.id AND a.kind = 'unreachable' AND a.closed_at IS NULL AND a.opened_at < upd.at
       RETURNING upd.id, upd.family_id, upd.child_id`, [ids, ages])
    for (const id of ids) alerted.delete(id)
    // « Me prévenir quand il revient » : rare, à part.
    for (const r of back) {
      await withTransaction(db, (conn) => consumeBackOnline(conn, { id: r.id, familyId: r.family_id, childId: r.child_id }))
        .catch((e) => log?.error({ err: e.message }, 'retour du téléphone : prévenir les membres a échoué'))
    }
  }

  const flush = async () => {
    while (flushing) await flushing.catch(() => {})
    flushing = write().finally(() => { flushing = null })
    return flushing
  }

  return {
    touch,
    flush,
    ready: () => readyAt !== null,
    start: () => { startedAt = now(); readyAt = null },
    size: () => pending.size,
    noteAlerted: (ids) => { for (const id of ids) alerted.add(id) },
    onKick: (fn) => { kick = fn }
  }
}
