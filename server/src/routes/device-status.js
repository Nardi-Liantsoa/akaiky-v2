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
//   POST /ping       aucun corps (NAR-316, mode simple) : signe de vie de 30 s, gardé en mémoire et écrit
//                    par lots (presence.js) ; jeton « signal de vie » ou session d'appareil ; 204.
//   POST /escape     { kind } (NAR-316) : contournement vu par CE téléphone (liste fermée ESCAPE_KINDS),
//                    noté et notifié aussitôt à la famille, une fois par type et par téléphone en 5 min.
//   POST /heartbeat-token  session d'appareil seule : nouveau jeton « signal de vie »
//                    (256 bits), rendu une fois ; l'empreinte remplace la précédente (l'ancien
//                    jeton est refusé aussitôt). Pour le natif en arrière-plan, qui ne touche
//                    jamais à la session (pas de renouvellement croisé avec l'écran).
// Parent (session de compte, préfixe /api) :
//   GET  /children/:id/status  membres : téléphones actifs de l'enfant, relevés et alertes
//                              ouvertes ; autre famille → 404.
//   POST /children/:id/status/refresh  tout membre, aucun champ : réveil silencieux `status` de
//                              chaque téléphone actif (02/12/2026), qui envoie aussitôt son
//                              signal ; le parent relit ensuite GET …/status. Pas de réveil en
//                              double tant qu'un précédent a moins de 20 s. STATUS_REFRESH_MAX par
//                              STATUS_REFRESH_WINDOW_MS, par membre et par enfant. Rend
//                              { requestedAt, devices, woken, pending } (heure du serveur ; si un
//                              réveil récent est réutilisé, l'heure de ce réveil).
//   PUT|DELETE /children/:id/back-online  tout membre, aucun champ (NAR-311) : pose ou retire SA
//                              demande « Me prévenir quand il revient » ; rend { watching }. Lue dans
//                              `backOnlineWatch` de GET …/status. BACK_ONLINE_MAX par heure.
import { HttpError, audit, isUuid } from '../lib.js'
import { withTransaction } from '../db.js'
import { ROLES, requireOwnFamily } from '../families.js'
import { createLimiter, newToken } from '../security.js'
import { ESCAPE_KINDS, applyHeartbeat, parseHeartbeat, recordEscape } from '../device-status.js'
import { notifyDevice } from '../push.js'

// Un signal toutes les 15 minutes, plus un tout de suite à chaque changement (batterie qui
// passe sous 15 %, carte SIM) et à chaque demande d'un parent (02/12/2026 : écran et natif
// peuvent répondre tous les deux), et depuis NAR-313 à chaque changement d'état (sonnerie, mode
// avion, Wi-Fi, chargeur, économie de batterie, localisation ; même changement répété en moins de
// 2 min : pas de nouvel envoi immédiat) : 20 par tranche de 5 minutes.
export const HEARTBEAT_MAX = 20
// Demande d'état par un parent : 6 par 10 minutes, par membre et par enfant.
export const STATUS_REFRESH_MAX = 6
export const STATUS_REFRESH_WINDOW_MS = 10 * 60_000
// « Me prévenir quand il revient » (NAR-311) : 20 changements par heure, par membre et par enfant.
export const BACK_ONLINE_MAX = 20
export const BACK_ONLINE_WINDOW_MS = 60 * 60_000
// Un téléphone déjà réveillé depuis moins de 20 s n'est pas réveillé une seconde fois.
const STATUS_WAKE_DEDUP_S = 20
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

// Mode simple (NAR-316) : ping de 30 s, 4 par minute (une marge pour un ping retenté) ; contournements,
// 30 par heure et par téléphone.
export const PING_MAX = 4
export const PING_WINDOW_MS = 60_000
export const ESCAPE_MAX = 30
export const ESCAPE_WINDOW_MS = 60 * 60_000
const ESCAPE = { type: 'object', additionalProperties: false, required: ['kind'], properties: { kind: { type: 'string', enum: ESCAPE_KINDS } } }

export async function deviceStatusRoutes(app) {
  const { db } = app
  // Ping du mode simple (NAR-316) : aucun corps, aucune écriture en base (presence.js, écrit par lots ;
  // `presence: true` : app.js authentifie sans rien écrire). 204.
  const pingLimit = createLimiter({ max: PING_MAX, windowMs: PING_WINDOW_MS })
  app.post('/ping', { config: { device: true, heartbeat: true, presence: true } }, async (req, reply) => {
    if (req.body != null && (typeof req.body !== 'object' || Array.isArray(req.body) || Object.keys(req.body).length)) throw new HttpError(400, 'Requête invalide.')
    if (Object.keys(req.query ?? {}).length) throw new HttpError(400, 'Requête invalide.')
    if (!pingLimit(`device:${req.device.id}`)) throw new HttpError(429, 'Trop d’envois. Réessayez dans une minute.')
    app.presence.touch(req.device.id)
    return reply.code(204).send()
  })
  // Contournement vu par le téléphone (NAR-316) : noté, famille prévenue aussitôt (une fois par type et par
  // téléphone en 5 min). Rend { ok, notified }.
  const escapeLimit = createLimiter({ max: ESCAPE_MAX, windowMs: ESCAPE_WINDOW_MS })
  app.post('/escape', { config: { device: true, heartbeat: true }, schema: { body: ESCAPE } }, async (req) => {
    if (Object.keys(req.query ?? {}).length) throw new HttpError(400, 'Requête invalide.')
    if (!escapeLimit(`device:${req.device.id}`)) throw new HttpError(429, 'Trop d’envois. Réessayez plus tard.')
    const { notified } = await recordEscape(db, req.device, req.body.kind)
    // Un contournement est aussi un signe de vie.
    app.presence.touch(req.device.id)
    return { ok: true, notified }
  })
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
  const refreshLimit = createLimiter({ max: STATUS_REFRESH_MAX, windowMs: STATUS_REFRESH_WINDOW_MS })
  app.post('/children/:id/status/refresh', async (req) => {
    // Aucun corps attendu : un champ envoyé est une erreur, pas un réglage ignoré.
    if (req.body != null && (typeof req.body !== 'object' || Array.isArray(req.body) || Object.keys(req.body).length)) throw new HttpError(400, 'Requête invalide.')
    if (!isUuid(req.params.id)) throw childNotFound()
    const own = await requireOwnFamily(db, req, ROLES)
    const { rowCount: known } = await db.query('SELECT 1 FROM children WHERE id = $1 AND family_id = $2', [req.params.id, own.familyId])
    if (!known) throw childNotFound()
    if (!refreshLimit(`${req.user.id}:${req.params.id}`)) throw new HttpError(429, 'Trop de demandes. Réessayez dans quelques minutes.', 'status_rate_limited')
    return withTransaction(db, async (conn) => {
      // Enfant verrouillé : deux demandes simultanées ne réveillent pas deux fois un téléphone.
      const { rows: [child] } = await conn.query('SELECT id, now() AS at FROM children WHERE id = $1 AND family_id = $2 FOR UPDATE', [req.params.id, own.familyId])
      if (!child) throw childNotFound()
      const { rows: devices } = await conn.query(
        'SELECT id FROM child_devices WHERE child_id = $1 AND family_id = $2 AND revoked_at IS NULL', [child.id, own.familyId])
      let woken = 0
      let pending = 0
      // Heure rendue : la plus ancienne des demandes qui comptent (réveil récent réutilisé, ou
      // celle-ci). Un téléphone qui a déjà répondu au réveil d'un autre membre satisfait aussi
      // celui-ci : jamais un « n'a pas répondu » pour un téléphone qui vient de répondre.
      let requestedAt = child.at
      for (const d of devices) {
        const { rows: [recent] } = await conn.query(
          `SELECT o.created_at FROM push_outbox o JOIN push_tokens t ON t.id = o.token_id
            WHERE t.device_id = $1 AND o.event = 'status' AND o.status <> 'failed'
              AND o.created_at > now() - make_interval(secs => $2) ORDER BY o.created_at LIMIT 1`, [d.id, STATUS_WAKE_DEDUP_S])
        if (recent) {
          pending++
          if (recent.created_at < requestedAt) requestedAt = recent.created_at
          continue
        }
        const queued = (await notifyDevice(conn, d.id, 'status', child.id)).queued
        woken += queued
        if (queued) pending++
      }
      // `pending` : téléphones qu'un réveil atteindra (nouveau ou récent) ; 0 = aucun joignable à
      // distance (pas de jeton push, plafond atteint), l'écran le dit sans attendre.
      return { requestedAt, devices: devices.length, woken, pending }
    })
  })
  // « Me prévenir quand il revient » (NAR-311) : tout membre, aucun champ ; PUT pose la demande de CE
  // membre (idempotent), DELETE la retire. Consommée par le prochain signal d'un téléphone actif de
  // l'enfant (applyHeartbeat), qui le prévient par une notification `back_online`. Autre famille → 404.
  const watchLimit = createLimiter({ max: BACK_ONLINE_MAX, windowMs: BACK_ONLINE_WINDOW_MS })
  const backOnline = (watch) => async (req) => {
    if (req.body != null && (typeof req.body !== 'object' || Array.isArray(req.body) || Object.keys(req.body).length)) throw new HttpError(400, 'Requête invalide.')
    if (Object.keys(req.query ?? {}).length) throw new HttpError(400, 'Requête invalide.')
    if (!isUuid(req.params.id)) throw childNotFound()
    const own = await requireOwnFamily(db, req, ROLES)
    const { rowCount: known } = await db.query('SELECT 1 FROM children WHERE id = $1 AND family_id = $2', [req.params.id, own.familyId])
    if (!known) throw childNotFound()
    if (!watchLimit(`${req.user.id}:${req.params.id}`)) throw new HttpError(429, 'Trop de demandes. Réessayez plus tard.', 'back_online_rate_limited')
    if (watch) {
      await db.query(
        `INSERT INTO back_online_watches(family_id, child_id, user_id) VALUES ($1, $2, $3)
         ON CONFLICT (child_id, user_id) DO UPDATE SET created_at = now()`, [own.familyId, req.params.id, req.user.id])
    } else {
      await db.query('DELETE FROM back_online_watches WHERE child_id = $1 AND family_id = $2 AND user_id = $3', [req.params.id, own.familyId, req.user.id])
    }
    return { watching: watch }
  }
  app.put('/children/:id/back-online', backOnline(true))
  app.delete('/children/:id/back-online', backOnline(false))
  app.get('/children/:id/status', async (req) => {
    if (!isUuid(req.params.id)) throw childNotFound()
    const own = await requireOwnFamily(db, req, ROLES)
    const { rows: [child] } = await db.query('SELECT id FROM children WHERE id = $1 AND family_id = $2', [req.params.id, own.familyId])
    if (!child) throw childNotFound()
    const { rows: devices } = await db.query(
      `SELECT id, model, battery_pct, charging, network, sim_state, status_at, charging_source, battery_full, wifi_quality,
              carrier, mobile_gen, signal_bars, ringer_mode, airplane_mode, airplane_since, storage_free_bytes,
              storage_total_bytes, power_saver, location_enabled, app_version, os_version, protection,
              (SELECT count(*)::int FROM device_escape_events e WHERE e.device_id = child_devices.id AND e.kind <> 'power_menu'
                 AND e.day = (now() AT TIME ZONE 'Indian/Antananarivo')::date) AS escapes_today FROM child_devices
        WHERE child_id = $1 AND family_id = $2 AND revoked_at IS NULL ORDER BY created_at, id`, [child.id, own.familyId])
    const { rows: alerts } = devices.length ? await db.query(
      `SELECT device_id, kind, opened_at FROM device_alerts
        WHERE child_id = $1 AND family_id = $2 AND closed_at IS NULL AND device_id = ANY($3::uuid[])
        ORDER BY opened_at, kind`, [child.id, own.familyId, devices.map((d) => d.id)]) : { rows: [] }
    // « Me prévenir quand il revient » (NAR-311) : la demande de CE membre seulement.
    const { rowCount: watching } = await db.query(
      'SELECT 1 FROM back_online_watches WHERE child_id = $1 AND family_id = $2 AND user_id = $3', [child.id, own.familyId, req.user.id])
    // Champ par champ : ni famille, ni enfant, ni version du téléphone.
    return {
      backOnlineWatch: watching > 0,
      devices: devices.map((d) => ({
        id: d.id,
        model: d.model,
        batteryPct: d.battery_pct,
        charging: d.charging,
        network: d.network,
        simState: d.sim_state,
        statusAt: d.status_at,
        // Relevés détaillés (NAR-313) : null tant que la coque du téléphone ne les envoie pas.
        chargingSource: d.charging_source,
        batteryFull: d.battery_full,
        wifiQuality: d.wifi_quality,
        carrier: d.carrier,
        mobileGen: d.mobile_gen,
        signalBars: d.signal_bars,
        ringerMode: d.ringer_mode,
        airplaneMode: d.airplane_mode,
        airplaneSince: d.airplane_since,
        // bigint rendu en nombre : 2^50 au plus (contrôlé à l'entrée), sans perte.
        storageFreeBytes: d.storage_free_bytes === null ? null : Number(d.storage_free_bytes),
        storageTotalBytes: d.storage_total_bytes === null ? null : Number(d.storage_total_bytes),
        powerSaver: d.power_saver,
        locationEnabled: d.location_enabled,
        appVersion: d.app_version,
        osVersion: d.os_version,
        // Mode simple (NAR-318) : 'partial' = protégé sans Device Owner ; sorties du jour de Madagascar (contournements
        // hors menu d'arrêt, tentative que la garde referme).
        protection: d.protection,
        escapesToday: d.escapes_today,
        alerts: alerts.filter((a) => a.device_id === d.id).map((a) => ({ kind: a.kind, openedAt: a.opened_at }))
      }))
    }
  })
  // Événements de l'état du téléphone (NAR-313), tout membre, autre famille → 404. Seul paramètre :
  // `day`, « today » (défaut) ou une date AAAA-MM-JJ des 30 derniers jours (rétention), jour de
  // Madagascar. Tous les téléphones de l'enfant (un téléphone remplacé dans la journée compris), les
  // plus récents d'abord, 50 au plus ; jamais le repère `seen`. Champ par champ : ni famille ni téléphone.
  // `escapes` (NAR-318) : contournements du mode simple du même jour (`device_escape_events`).
  app.get('/children/:id/phone-events', async (req) => {
    const q = req.query ?? {}
    const keys = Object.keys(q)
    if (keys.some((k) => k !== 'day')) throw new HttpError(400, 'Requête invalide.')
    const day = q.day ?? 'today'
    if (typeof day !== 'string' || (day !== 'today' && !/^\d{4}-\d{2}-\d{2}$/.test(day))) throw new HttpError(400, 'Requête invalide.')
    if (!isUuid(req.params.id)) throw childNotFound()
    const own = await requireOwnFamily(db, req, ROLES)
    const { rows: [child] } = await db.query('SELECT id FROM children WHERE id = $1 AND family_id = $2', [req.params.id, own.familyId])
    if (!child) throw childNotFound()
    // Date réelle (pas de 31 février : le cast échoue → 400), dans les 30 derniers jours.
    const { rows: [span] } = await db.query(
      `SELECT to_char(x.d, 'YYYY-MM-DD') AS day, x.d BETWEEN x.today - 30 AND x.today AS ok
         FROM (SELECT (now() AT TIME ZONE 'Indian/Antananarivo')::date AS today,
                      CASE WHEN $1 = 'today' THEN (now() AT TIME ZONE 'Indian/Antananarivo')::date ELSE $1::date END AS d) x`,
      [day]).catch(() => ({ rows: [] }))
    if (!span?.ok || (day !== 'today' && span.day !== day)) throw new HttpError(400, 'Requête invalide.')
    const { rows } = await db.query(
      `SELECT kind, at, pct, minutes, carrier, source FROM device_status_events
        WHERE child_id = $1 AND family_id = $2 AND kind <> 'seen' AND day = $3::date
        ORDER BY at DESC, id LIMIT 50`, [child.id, own.familyId, span.day])
    // Contournements du mode simple (NAR-318), à part : un écran antérieur les ignore au lieu d'afficher
    // une ligne sans texte. Même jour, plus récents d'abord, 50 au plus ; type et heure seulement.
    const { rows: escapes } = await db.query(
      `SELECT kind, at FROM device_escape_events
        WHERE child_id = $1 AND family_id = $2 AND day = $3::date
        ORDER BY at DESC, id LIMIT 50`, [child.id, own.familyId, span.day])
    return {
      day: span.day,
      events: rows.map((r) => ({ kind: r.kind, at: r.at, pct: r.pct, minutes: r.minutes, carrier: r.carrier, source: r.source })),
      escapes: escapes.map((r) => ({ kind: r.kind, at: r.at }))
    }
  })

  // « Toujours joignable ? » (NAR-313) : les 12 derniers jours de Madagascar, du plus ancien à
  // aujourd'hui, tout membre, aucun paramètre. Par jour : 'none' (aucun téléphone relié ce jour-là),
  // 'silent' (alerte « silence » ouverte ce jour-là, ou relié sans aucun signal), 'gaps' (au moins un
  // trou de plus de 20 min), sinon 'reachable'. Aujourd'hui compte même commencé.
  app.get('/children/:id/phone-days', async (req) => {
    if (Object.keys(req.query ?? {}).length) throw new HttpError(400, 'Requête invalide.')
    if (!isUuid(req.params.id)) throw childNotFound()
    const own = await requireOwnFamily(db, req, ROLES)
    const { rows: [child] } = await db.query('SELECT id FROM children WHERE id = $1 AND family_id = $2', [req.params.id, own.familyId])
    if (!child) throw childNotFound()
    const { rows } = await db.query(
      `WITH days AS (
         SELECT d::date AS day,
                d::date::timestamp AT TIME ZONE 'Indian/Antananarivo' AS start,
                (d::date + 1)::timestamp AT TIME ZONE 'Indian/Antananarivo' AS stop
           FROM generate_series((now() AT TIME ZONE 'Indian/Antananarivo')::date - 11,
                                (now() AT TIME ZONE 'Indian/Antananarivo')::date, interval '1 day') d)
       SELECT to_char(days.day, 'YYYY-MM-DD') AS day,
              EXISTS (SELECT 1 FROM child_devices c WHERE c.child_id = $1 AND c.family_id = $2
                        AND c.created_at < days.stop AND (c.revoked_at IS NULL OR c.revoked_at > days.start)) AS paired,
              EXISTS (SELECT 1 FROM device_status_events e WHERE e.child_id = $1 AND e.family_id = $2
                        AND e.kind = 'seen' AND e.day = days.day) AS seen,
              EXISTS (SELECT 1 FROM device_status_events e WHERE e.child_id = $1 AND e.family_id = $2
                        AND e.kind = 'gap' AND e.day = days.day) AS gap,
              EXISTS (SELECT 1 FROM device_alerts a WHERE a.child_id = $1 AND a.family_id = $2 AND a.kind IN ('silent', 'unreachable')
                        AND a.opened_at < days.stop AND (a.closed_at IS NULL OR a.closed_at > days.start)) AS silent
         FROM days ORDER BY days.day`, [child.id, own.familyId])
    // Début de l'historique : premier repère « seen » gardé pour l'enfant. Avant lui, aucune donnée
    // (téléphone relié avant que le serveur ne note les signaux, ou repères purgés) : « none », jamais
    // « muet ». Sans aucun repère, un téléphone relié n'a jamais répondu : « silent ».
    const { rows: [first] } = await db.query(
      `SELECT to_char(min(day), 'YYYY-MM-DD') AS day FROM device_status_events
        WHERE child_id = $1 AND family_id = $2 AND kind = 'seen'`, [child.id, own.familyId])
    // Muet = aucun signal du jour. Un jour qui a répondu mais avec un trou ou une alerte « silence »
    // (même de quelques minutes) : « quelques coupures ».
    const state = (r) => {
      if (!r.paired || (first.day && r.day < first.day)) return 'none'
      if (!r.seen) return 'silent'
      return r.gap || r.silent ? 'gaps' : 'reachable'
    }
    return { days: rows.map((r) => ({ day: r.day, state: state(r) })) }
  })

}
