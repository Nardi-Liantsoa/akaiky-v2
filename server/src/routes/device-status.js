// État du téléphone de l'enfant (NAR-147), règles dans ../device-status.js.
//
// Téléphone (session d'appareil, préfixe /api/device) :
//   POST /heartbeat  { batteryPct, charging, network, simState, background? } : signal de
//                    vie et relevés de CE téléphone (lu sur la session ; aucun identifiant
//                    accepté). `background` : vrai si envoyé par la surveillance native en
//                    arrière-plan (NAR-180), seule à déclencher l'alerte « silence » ;
//                    gardé ensuite (absent ou faux ne le remet jamais à faux).
//                    Accepte la session d'appareil OU le jeton « signal de vie »
//                    (`Authorization: Heartbeat <jeton>`, NAR-180), qui n'ouvre que cette route.
//   PUT  /lock       { remainingS, openedAgoS?, source? } : état réel du verrou de CE téléphone
//                    (NAR-216). remainingS 0 = verrouillé ; sinon sortie en cours, durées en
//                    secondes mesurées par le téléphone (jamais son heure), 15 min au plus.
//                    Rend { unlockStartedAt } (heure du serveur), comparée par le téléphone à
//                    relockRequestedAt de sa configuration. Verrouillé après une sortie à
//                    distance : la demande appliquée est effacée (elle ne se réapplique pas).
//   POST /heartbeat-token  session d'appareil seule : nouveau jeton « signal de vie »
//                    (256 bits), rendu une fois ; l'empreinte remplace la précédente (l'ancien
//                    jeton est refusé aussitôt). Pour le natif en arrière-plan, qui ne touche
//                    jamais à la session (pas de renouvellement croisé avec l'écran).
// Parent (session de compte, préfixe /api) :
//   GET  /children/:id/status  membres : téléphones actifs de l'enfant, relevés et alertes
//                              ouvertes ; autre famille → 404.
import { HttpError, audit, isUuid } from '../lib.js'
import { withTransaction } from '../db.js'
import { ROLES, requireOwnFamily } from '../families.js'
import { createLimiter, newToken } from '../security.js'
import { applyHeartbeat, parseHeartbeat } from '../device-status.js'

// Un signal toutes les 15 minutes, plus un tout de suite à chaque changement (batterie qui
// passe sous 15 %, carte SIM) : 5 par tranche de 5 minutes, environ un par minute.
export const HEARTBEAT_MAX = 5
export const HEARTBEAT_WINDOW_MS = 5 * 60_000
// Jeton « signal de vie » : un par démarrage de l'app appairée, ou quand le natif l'a perdu.
export const HEARTBEAT_TOKEN_MAX = 10
export const HEARTBEAT_TOKEN_WINDOW_MS = 60 * 60_000
// Validité du jeton : l'app le réémet à chaque démarrage, un téléphone utilisé le renouvelle.
export const HEARTBEAT_TOKEN_DAYS = 30

// Sortie du verrou : 15 minutes au plus (NAR-167, NAR-168).
export const LOCK_MAX_S = 15 * 60
export const LOCK_REPORTS_MAX = 30
export const LOCK_REPORTS_WINDOW_MS = 5 * 60_000
const LOCK = {
  type: 'object',
  additionalProperties: false,
  required: ['remainingS'],
  properties: {
    remainingS: { type: 'integer', minimum: 0, maximum: LOCK_MAX_S },
    openedAgoS: { type: 'integer', minimum: 0, maximum: LOCK_MAX_S },
    source: { type: 'string', enum: ['code', 'remote'] }
  }
}

export async function deviceStatusRoutes(app) {
  const { db } = app
  const limit = createLimiter({ max: HEARTBEAT_MAX, windowMs: HEARTBEAT_WINDOW_MS })
  const tokenLimit = createLimiter({ max: HEARTBEAT_TOKEN_MAX, windowMs: HEARTBEAT_TOKEN_WINDOW_MS })
  // `heartbeat: true` : seule route où app.js accepte le jeton « signal de vie ».
  app.post('/heartbeat', { config: { device: true, heartbeat: true } }, async (req) => {
    const status = parseHeartbeat(req.body)
    if (!limit(`device:${req.device.id}`)) throw new HttpError(429, 'Trop d’envois. Réessayez dans une minute.')
    await applyHeartbeat(db, req.device, status)
    return { ok: true }
  })

  const lockLimit = createLimiter({ max: LOCK_REPORTS_MAX, windowMs: LOCK_REPORTS_WINDOW_MS })
  // Ordre de reverrouillage pour CE téléphone (NAR-257) : lu par le natif au réveil `config`, qui
  // donne l'âge de la sortie ouverte EN CE MOMENT chez lui (`openedAgoS`, horloge monotone, jamais
  // son heure). Dû si un parent l'a demandé après cette ouverture (placée sur l'horloge du serveur,
  // même règle que relockDue de l'écran) : jamais pour une sortie plus ancienne que le serveur
  // croirait encore ouverte. Rien d'autre.
  const lockReadLimit = createLimiter({ max: LOCK_REPORTS_MAX, windowMs: LOCK_REPORTS_WINDOW_MS })
  app.get('/lock', { config: { device: true, heartbeat: true } }, async (req) => {
    // Seul paramètre : un entier de secondes (0 à 15 min) ; tout autre ou absent → 400.
    const keys = Object.keys(req.query ?? {})
    const raw = req.query?.openedAgoS
    const openedAgoS = typeof raw === 'string' && /^\d{1,4}$/.test(raw) ? Number(raw) : NaN
    if (keys.length !== 1 || !(openedAgoS <= LOCK_MAX_S)) throw new HttpError(400, 'Requête invalide.')
    // Compteur à part : les lectures du réveil natif ne privent jamais l'écran de ses rapports.
    if (!lockReadLimit(`device:${req.device.id}`)) throw new HttpError(429, 'Trop d’envois. Réessayez dans une minute.')
    const { rows: [r] } = await db.query(
      `SELECT c.relock_requested_at > now() - make_interval(secs => $2) AS due
         FROM child_devices d JOIN children c ON c.id = d.child_id AND c.family_id = d.family_id
        WHERE d.id = $1 AND d.revoked_at IS NULL`, [req.device.id, openedAgoS])
    if (!r) throw new HttpError(401, 'Session de l’appareil expirée.')
    return { relockDue: r.due === true }
  })

  // Jeton « signal de vie » (NAR-257) : seulement « verrouillé », jamais l'ouverture d'une sortie.
  app.put('/lock', { config: { device: true, heartbeat: true }, schema: { body: LOCK } }, async (req) => {
    const { remainingS, openedAgoS, source } = req.body
    const open = remainingS > 0
    if (open && req.device.viaHeartbeatToken) throw new HttpError(403, 'Requête refusée.')
    // Sortie en cours : source et ouverture exigées ; verrouillé : rien d'autre.
    if (open ? source === undefined || openedAgoS === undefined : source !== undefined || openedAgoS !== undefined) {
      throw new HttpError(400, 'Requête invalide.')
    }
    if (!lockLimit(`device:${req.device.id}`)) throw new HttpError(429, 'Trop d’envois. Réessayez dans une minute.')
    return withTransaction(db, async (conn) => {
      // Téléphone de la session, non révoqué, verrouillé : une révocation concurrente passe avant.
      const { rows: [prev] } = await conn.query(
        `SELECT unlock_source, unlock_started_at FROM child_devices WHERE id = $1 AND revoked_at IS NULL FOR UPDATE`, [req.device.id])
      if (!prev) throw new HttpError(401, 'Session de l’appareil expirée.')
      if (open) {
        const { rows: [row] } = await conn.query(
          `UPDATE child_devices SET unlocked_until = now() + make_interval(secs => $2), unlock_source = $3,
                  unlock_started_at = now() - make_interval(secs => $4), lock_reported_at = now()
            WHERE id = $1 RETURNING unlock_started_at`, [req.device.id, remainingS, source, openedAgoS])
        return { unlockStartedAt: row.unlock_started_at }
      }
      await conn.query(
        `UPDATE child_devices SET unlocked_until = NULL, unlock_source = NULL, unlock_started_at = NULL, lock_reported_at = now()
          WHERE id = $1`, [req.device.id])
      // Sortie refermée (enfant, alarme, parent) : une demande à distance posée avant son
      // ouverture (à 10 s près : durées arrondies à la seconde, trajet réseau) a été
      // appliquée par elle, ou couverte ; elle est effacée, pour ne pas la montrer encore
      // ouverte au parent ni la réappliquer. Quelle que soit l'origine rapportée (un téléphone
      // qui n'a pas pu noter l'origine d'une sortie la rapporte « code »). Une demande posée
      // plus tard, pas encore appliquée, reste.
      if (prev.unlock_started_at) {
        await conn.query(
          `UPDATE children SET remote_unlock_until = NULL
            WHERE id = $1 AND family_id = $2 AND remote_unlock_until IS NOT NULL
              AND remote_unlock_until - make_interval(mins => $4) <= $3::timestamptz + interval '10 seconds'`,
          [req.device.childId, req.device.familyId, prev.unlock_started_at, LOCK_MAX_S / 60])
      }
      return { unlockStartedAt: null }
    })
  })

  app.post('/heartbeat-token', { config: { device: true } }, async (req) => {
    if (req.body !== undefined && req.body !== null && (typeof req.body !== 'object' || Object.keys(req.body).length)) {
      throw new HttpError(400, 'Requête invalide.')
    }
    if (!tokenLimit(`device:${req.device.id}`)) throw new HttpError(429, 'Trop de demandes. Réessayez plus tard.')
    const { token, hash } = newToken()
    // Téléphone toujours actif : une révocation concurrente (ligne verrouillée) passe avant,
    // et la condition relue n'émet alors rien.
    const { rows: [device] } = await db.query(
      `UPDATE child_devices SET heartbeat_token_hash = $2, heartbeat_token_expires_at = now() + make_interval(days => $3)
        WHERE id = $1 AND revoked_at IS NULL RETURNING id`, [req.device.id, hash, HEARTBEAT_TOKEN_DAYS])
    if (!device) throw new HttpError(401, 'Session de l’appareil expirée.')
    await audit(db, req, 'device_heartbeat_token', device.id)
    return { token }
  })
}

export async function childStatusRoutes(app) {
  const { db } = app
  const childNotFound = () => new HttpError(404, 'Enfant introuvable.', 'child_not_found')
  app.get('/children/:id/status', async (req) => {
    if (!isUuid(req.params.id)) throw childNotFound()
    const own = await requireOwnFamily(db, req, ROLES)
    const { rows: [child] } = await db.query('SELECT id FROM children WHERE id = $1 AND family_id = $2', [req.params.id, own.familyId])
    if (!child) throw childNotFound()
    const { rows: devices } = await db.query(
      `SELECT id, model, battery_pct, charging, network, sim_state, status_at FROM child_devices
        WHERE child_id = $1 AND family_id = $2 AND revoked_at IS NULL ORDER BY created_at, id`, [child.id, own.familyId])
    const { rows: alerts } = devices.length ? await db.query(
      `SELECT device_id, kind, opened_at FROM device_alerts
        WHERE child_id = $1 AND family_id = $2 AND closed_at IS NULL AND device_id = ANY($3::uuid[])
        ORDER BY opened_at, kind`, [child.id, own.familyId, devices.map((d) => d.id)]) : { rows: [] }
    // Champ par champ : ni famille, ni enfant, ni version du téléphone.
    return {
      devices: devices.map((d) => ({
        id: d.id,
        model: d.model,
        batteryPct: d.battery_pct,
        charging: d.charging,
        network: d.network,
        simState: d.sim_state,
        statusAt: d.status_at,
        alerts: alerts.filter((a) => a.device_id === d.id).map((a) => ({ kind: a.kind, openedAt: a.opened_at }))
      }))
    }
  })
}
