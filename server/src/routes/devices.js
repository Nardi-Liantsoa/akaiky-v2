// Appairage du téléphone de l'enfant (NAR-138).
//
// Côté parent (session de compte, préfixe /api) :
//   POST /children/:id/pairing   owner, manager : jeton 15 min, usage unique, et
//                                 la charge utile du QR de provisionnement Android ;
//   GET  /children/:id/devices   membres : téléphones appairés actifs ;
//   GET  /children/:id/calls     membres : appels de l'enfant (sortants, reçus, bloqués), NAR-145 ;
//   POST /devices/:id/revoke     owner, manager : révocation immédiate (revokeDevice, aussi
//                                 appelée par l'équipe : POST /api/admin/devices/:id/revoke).
// Côté téléphone (session d'appareil, préfixe /api/device) :
//   POST /pair     public : jeton d'appairage → identifiants d'appareil ;
//   POST /refresh  public : renouvellement tourné (mécanique de native.js) ;
//   GET  /me       appareil : son identifiant et l'enfant auquel il est lié.
// Une session d'appareil n'atteint que /api/device/* et une session de compte
// jamais ces routes : le cloisonnement est posé dans app.js.
import { HttpError, audit, isUuid } from '../lib.js'
import { REMOTE_UNLOCK_MINUTES, REMOTE_UNLOCK_SQL } from './children.js'
import { templateAad } from './messages.js'
import { scheduleOf } from './schedules.js'
import { withTransaction } from '../db.js'
import { MANAGERS, ROLES, lockOwnFamily, requireOwnFamily } from '../families.js'
import { createLimiter, newToken, rateLimitKey, tokenHash } from '../security.js'
import { securityAlert } from '../login-guard.js'
import { blindIndex, openField, sealField } from '../crypto-fields.js'
import { contactAad } from './contacts.js'
import { allowedAppAad } from './apps.js'
import { newPairCode, normalizePairCode, pairCodeHasher } from '../pair-code.js'

export const PAIRING_MINUTES = 15
// Téléphones actifs par enfant : le sien, plus un de rechange pendant un changement.
// Un seul téléphone actif par enfant (décision utilisateur du 11/12/2026) : l'appairage d'un nouveau téléphone
// retire les précédents.
export const MAX_DEVICES = 1
// Receveur Device Admin de l'app enfant (NAR-164) : Android le désigne Device Owner.
export const DEVICE_ADMIN_COMPONENT = 'mg.nosytech.akaiky.enfant/mg.nosytech.akaiky.AkaikyDeviceAdminReceiver'
// Session d'appareil : renouvelable 180 jours après le dernier usage, sans plafond
// absolu. Un téléphone d'enfant ne se réappaire qu'en le réinitialisant : on ne le
// déconnecte pas au bout d'un an. Contrepartie assumée : un jeton de renouvellement
// volé et tourné régulièrement reste valable tant qu'un gestionnaire ne révoque pas
// le téléphone (rejeu détecté seulement si le vrai téléphone renouvelle aussi).
export const DEVICE_REFRESH_DAYS = 180
const PREVIOUS_DAYS = 7

const PUBLIC = { config: { public: true } }

// If-None-Match : liste séparée par des virgules, validateurs faibles (W/) acceptés
// (un mandataire qui compresse affaiblit l'ETag), `*` exclu.
function matches(header, etag) {
  if (typeof header !== 'string') return false
  return header.split(',').some((t) => t.trim().replace(/^W\//, '') === etag)
}

const childNotFound = () => new HttpError(404, 'Enfant introuvable.', 'child_not_found')
const deviceNotFound = () => new HttpError(404, 'Téléphone introuvable.', 'device_not_found')
// Même réponse pour un jeton inconnu, expiré ou déjà utilisé : rien à apprendre en sondant.
const pairingInvalid = () => new HttpError(401, 'Code d’appairage invalide ou expiré.', 'pairing_invalid')
const TOKEN = { type: 'string', pattern: '^[A-Za-z0-9_-]{43}$' }
const LABEL = { type: 'string', maxLength: 200 }
// Texte libre envoyé par le téléphone : sans caractère de contrôle, borné.
const clean = (v, max) => typeof v === 'string' ? v.replace(/[^\p{L}\p{N} ._()+/-]/gu, '').trim().slice(0, max) || null : null

// Jeton du QR, ou code saisi (mode simple) : l'un ou l'autre, jamais les deux. Le code est validé
// après normalisation (tirets, espaces, casse) : tout code impossible répond comme un code faux.
const PAIR = {
  type: 'object',
  additionalProperties: false,
  oneOf: [{ required: ['token'] }, { required: ['code'] }],
  properties: { token: TOKEN, code: { type: 'string', maxLength: 24 }, model: LABEL, osVersion: LABEL, appVersion: LABEL }
}
// Code saisi : 10 échecs par réseau (IPv4, ou /48 en IPv6 : un /56 ne donne pas 256 essais de plus) et par
// 15 min, 3000 échecs par heure pour tout le serveur ; un appairage réussi ne compte pas (plusieurs familles
// derrière le même NAT d'un opérateur). Compteurs en base : toutes instances confondues (pair-code.js).
const PAIR_CODE_FAILS_PER_IP = 10
const PAIR_CODE_FAILS_PER_HOUR = 3000
// Appairage avec réinitialisation (Device Owner) : aucun code, il ne serait jamais montré. Corps facultatif
// (les clients antérieurs n'en envoient pas toujours) ; sinon `{ code?: boolean }` seul.
function wantsPairCode(body) {
  if (body === undefined || body === null) return false
  if (typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some((k) => k !== 'code')
    || (body.code !== undefined && typeof body.code !== 'boolean')) throw new HttpError(400, 'Requête invalide.', 'invalid_body')
  return body.code === true
}
const pairCodeLimited = () => new HttpError(429, 'Trop d’essais. Réessayez dans quelques minutes.', 'pair_code_rate_limited')
// Journal du téléphone (NAR-166) : lots d'événements, identifiant choisi par le téléphone.
export const MAX_EVENTS = 50
const EVENTS = {
  type: 'object',
  additionalProperties: false,
  required: ['events'],
  properties: {
    events: {
      type: 'array',
      minItems: 1,
      maxItems: MAX_EVENTS,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'kind', 'startedAt'],
        properties: {
          id: { type: 'string', maxLength: 36 },
          // call_out : appel sortant (contactId requis) ; unlock : sortie du verrou (NAR-168,
          // source requise, durée de la sortie en secondes).
          // call_in : appel reçu d'un contact ; call_blocked : appel rejeté sans sonnerie
          // (numéro hors liste, ou masqué : sans numéro), NAR-145 ; ou contact non parent
          // pendant une plage « école » (NAR-176) : contactId et nom, numéro E.164.
          kind: { type: 'string', enum: ['call_out', 'call_in', 'call_blocked', 'unlock'] },
          source: { type: 'string', enum: ['code', 'remote'] },
          contactId: { type: 'string', maxLength: 36 },
          // Instantané au moment de l'appel : le contact peut être retiré avant l'envoi.
          name: { type: 'string', maxLength: 200 },
          // Contact : E.164. Numéro bloqué : tel que reçu (E.164 si possible, sinon chiffres).
          phone: { type: 'string', pattern: '^\\+?[0-9]{2,15}$' },
          startedAt: { type: 'string', maxLength: 40 },
          durationS: { type: ['integer', 'null'], minimum: 0, maximum: 86400 },
          // call_in laissé sonner par la fenêtre des secours (NAR-196) : l'enfant avait appelé
          // les secours moins de 30 min plus tôt ; numéro tel que reçu, absent s'il était masqué.
          emergencyWindow: { type: 'boolean' }
        }
      }
    }
  }
}
export const eventAad = (id, column) => `device_events:${column}:${id}`
const REFRESH = { type: 'object', additionalProperties: false, required: ['refreshToken'], properties: { refreshToken: TOKEN } }

// Routes de compte (préfixe /api).
export async function devicesRoutes(app) {
  const { db, config } = app
  const childId = (req) => { if (!isUuid(req.params.id)) throw childNotFound(); return req.params.id }
  const codeHash = pairCodeHasher(config.dataKey)

  app.post('/children/:id/pairing', async (req, reply) => {
    const id = childId(req)
    if (!config.deviceApk || app.childApkMissing) throw new HttpError(503, 'L’appairage n’est pas encore disponible sur ce serveur.', 'pairing_unavailable')
    const { token, hash } = newToken()
    const { expiresAt, code } = await withTransaction(db, async (conn) => {
      const own = await lockOwnFamily(conn, req, MANAGERS)
      const { rows: [child] } = await conn.query('SELECT id FROM children WHERE id = $1 AND family_id = $2 FOR UPDATE', [id, own.familyId])
      if (!child) throw childNotFound()
      // Droits d'abord, corps ensuite.
      const withCode = wantsPairCode(req.body)
      // Un seul QR valable par enfant : le nouveau remplace les précédents encore inutilisés.
      await conn.query('DELETE FROM pairing_tokens WHERE child_id = $1 AND family_id = $2 AND (used_at IS NULL OR created_at < now() - interval \'1 day\')', [id, own.familyId])
      // Même ligne : le code saisi (mode simple) et le jeton du QR. Un code déjà pris par une ligne
      // encore inutilisée (une chance sur 8,5 × 10^11 par ligne) : on en tire un autre.
      for (let i = 0; i < 5; i++) {
        const code = withCode ? newPairCode() : null
        const { rows: [row] } = await conn.query(
          `INSERT INTO pairing_tokens(token_hash, family_id, child_id, created_by, expires_at, code_hash)
           VALUES ($1, $2, $3, $4, now() + make_interval(mins => $5), $6)
           ON CONFLICT (code_hash) WHERE code_hash IS NOT NULL AND used_at IS NULL DO NOTHING
           RETURNING expires_at`,
          [hash, own.familyId, id, req.user.id, PAIRING_MINUTES, code && codeHash(code)])
        if (row) {
          await audit(conn, req, 'pairing_created', id)
          return { expiresAt: row.expires_at, code }
        }
      }
      throw new Error('pairing code collisions')
    })
    // Charge utile du QR de provisionnement Android (Device Owner). Seul secret : le
    // jeton d'appairage, 15 minutes et usage unique ; l'APK et son certificat sont publics.
    const provisioning = {
      'android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME': DEVICE_ADMIN_COMPONENT,
      'android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION': config.deviceApk.url,
      'android.app.extra.PROVISIONING_DEVICE_ADMIN_SIGNATURE_CHECKSUM': config.deviceApk.signatureChecksum,
      // Téléphone, contacts et SMS du système restent disponibles pour l'app enfant ;
      // ce qui est montré à l'enfant se règle au verrouillage (NAR-139).
      'android.app.extra.PROVISIONING_LEAVE_ALL_SYSTEM_APPS_ENABLED': true,
      'android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE': { 'akaiky.pairing': token, 'akaiky.api': config.origin }
    }
    return reply.code(201).send({ expiresAt, provisioning, ...(code ? { code } : {}) })
  })

  app.get('/children/:id/devices', async (req) => {
    const id = childId(req)
    const own = await requireOwnFamily(db, req, ROLES)
    const { rows: [child] } = await db.query('SELECT id FROM children WHERE id = $1 AND family_id = $2', [id, own.familyId])
    if (!child) throw childNotFound()
    const { rows } = await db.query(
      `SELECT id, model, os_version, app_version, created_at, last_seen_at FROM child_devices
        WHERE child_id = $1 AND family_id = $2 AND revoked_at IS NULL ORDER BY created_at, id`, [id, own.familyId])
    return rows.map((r) => ({ id: r.id, model: r.model, osVersion: r.os_version, appVersion: r.app_version, createdAt: r.created_at, lastSeenAt: r.last_seen_at }))
  })

  // Appels de l'enfant (NAR-145) : sortants, reçus et bloqués, du plus récent au plus
  // ancien, par pages de 50 ; curseur (date, id) : ni doublon ni trou quand de nouveaux
  // appels arrivent pendant la lecture. Tous les membres de la famille ; jamais l'admin
  // de la plateforme (pas membre). Champ par champ, numéros déchiffrés ici seulement.
  const CALL_KINDS = ['call_out', 'call_in', 'call_blocked']
  app.get('/children/:id/calls', async (req) => {
    const id = childId(req)
    const own = await requireOwnFamily(db, req, ROLES)
    const { rows: [child] } = await db.query('SELECT id FROM children WHERE id = $1 AND family_id = $2', [id, own.familyId])
    if (!child) throw childNotFound()
    const kind = typeof req.query.kind === 'string' && CALL_KINDS.includes(req.query.kind) ? [req.query.kind] : CALL_KINDS
    const [beforeAt, beforeId] = typeof req.query.before === 'string' ? req.query.before.split('_') : []
    const cursor = beforeAt && !Number.isNaN(Date.parse(beforeAt)) && isUuid(beforeId) ? [new Date(beforeAt), beforeId] : null
    const { rows } = await db.query(
      `SELECT id, kind, contact_id, name_enc, phone_enc, started_at, duration_s, emergency_window FROM device_events
        WHERE child_id = $1 AND family_id = $2 AND kind = ANY($3::text[])
          AND ($4::timestamptz IS NULL OR (started_at, id) < ($4, $5::uuid))
        ORDER BY started_at DESC, id DESC LIMIT 51`,
      [id, own.familyId, kind, cursor?.[0] ?? null, cursor?.[1] ?? null])
    const page = rows.slice(0, 50)
    const last = page.at(-1)
    return {
      calls: page.map((r) => ({
        id: r.id,
        kind: r.kind,
        contactId: r.contact_id,
        name: r.name_enc ? openField(r.name_enc, config.dataKey, eventAad(r.id, 'name')) : null,
        phone: r.phone_enc ? openField(r.phone_enc, config.dataKey, eventAad(r.id, 'phone')) : null,
        startedAt: r.started_at,
        durationS: r.duration_s,
        ...(r.emergency_window ? { emergencyWindow: true } : {})
      })),
      next: rows.length > 50 && last ? `${last.started_at.toISOString()}_${last.id}` : null
    }
  })

  app.post('/devices/:id/revoke', async (req) => {
    if (!isUuid(req.params.id)) throw deviceNotFound()
    await withTransaction(db, async (conn) => {
      const own = await lockOwnFamily(conn, req, MANAGERS)
      await revokeDevice(conn, req, req.params.id, { familyId: own.familyId })
    })
    return { ok: true }
  })
}

// Révocation d'un téléphone, dans la transaction de l'appelant : par un gestionnaire de sa
// famille (`familyId` : la ligne doit lui appartenir) ou par l'équipe (`familyId` null,
// POST /api/admin/devices/:id/revoke, NAR-199). Téléphone inconnu, d'une autre famille ou
// déjà révoqué → 404, rien d'écrit. `details` : complément de la ligne d'audit.
export async function revokeDevice(conn, req, deviceId, { familyId = null, details = null } = {}) {
  const { rows: [device] } = await conn.query(
    // Jeton « signal de vie » (NAR-180) effacé avec : revoked_at suffit déjà à le refuser.
    `UPDATE child_devices SET revoked_at = now(), heartbeat_token_hash = NULL, heartbeat_token_expires_at = NULL
      WHERE id = $1 AND ($2::uuid IS NULL OR family_id = $2) AND revoked_at IS NULL RETURNING id`,
    [deviceId, familyId])
  if (!device) throw deviceNotFound()
  // Ses sessions tombent tout de suite : la requête suivante du téléphone reçoit 401.
  await conn.query('DELETE FROM device_sessions WHERE device_id = $1', [device.id])
  // Ses jetons push aussi : plus aucune notification vers ce téléphone (la ligne de
  // l'appareil reste, la cascade ne joue donc pas).
  await conn.query('DELETE FROM push_tokens WHERE device_id = $1', [device.id])
  // Ses alertes ouvertes (NAR-147) se ferment : un téléphone retiré n'est plus suivi.
  await conn.query('UPDATE device_alerts SET closed_at = now() WHERE device_id = $1 AND closed_at IS NULL', [device.id])
  // Son inventaire d'applications (NAR-143) : plus rien de ce téléphone n'est gardé ni montré.
  await conn.query('DELETE FROM device_apps WHERE device_id = $1', [device.id])
  await audit(conn, req, 'device_revoked', device.id, details)
}

// Routes du téléphone (préfixe /api/device).
export async function deviceSessionRoutes(app) {
  const { db, config } = app
  // Jeton de 256 bits : la limite par IP freine seulement un sondage aveugle. Large
  // (100 par 15 min au moins) : plusieurs téléphones s'appairent derrière un même NAT.
  const pairLimit = createLimiter({ max: Math.max(100, config.limits.perIp), windowMs: 15 * 60000 })
  // Code saisi : 39,6 bits seulement, d'où des limites bien plus serrées que pour le jeton.
  const pairCodeHash = pairCodeHasher(config.dataKey)
  // Réseau de la requête, haché (aucune IP en clair dans security_quotas) ; IPv6 au /48.
  const pairCodeNet = (ip) => {
    const k = rateLimitKey(ip)
    const net = k.endsWith('::/64') ? `${k.split(':').slice(0, 3).join(':')}::/48` : k
    return `pair_code_ip:${pairCodeHash(`net:${net}`).toString('hex').slice(0, 32)}`
  }
  // Un essai pris d'avance sur les deux compteurs (atomique), rendu si l'appairage réussit : seuls les échecs restent.
  async function takePairCodeTry(net) {
    const { rows } = await db.query(
      `INSERT INTO security_quotas(name, hits, expires_at)
       SELECT n, 1, now() + w FROM (VALUES ($1::text, interval '15 minutes'), ('pair_code', interval '1 hour')) v(n, w)
       ON CONFLICT (name) DO UPDATE SET
         hits = CASE WHEN security_quotas.expires_at <= now() THEN 1 ELSE LEAST(security_quotas.hits + 1, 1000000) END,
         expires_at = CASE WHEN security_quotas.expires_at <= now() THEN EXCLUDED.expires_at ELSE security_quotas.expires_at END
       RETURNING name, hits`, [net])
    const hits = Object.fromEntries(rows.map((r) => [r.name, r.hits]))
    if (hits.pair_code === PAIR_CODE_FAILS_PER_HOUR + 1) await securityAlert(db, 'pair_code_quota')
    if (hits[net] > PAIR_CODE_FAILS_PER_IP || hits.pair_code > PAIR_CODE_FAILS_PER_HOUR) throw pairCodeLimited()
  }
  const givePairCodeTryBack = (net) => db.query(
    `UPDATE security_quotas SET hits = GREATEST(hits - 1, 0) WHERE name = ANY($1) AND expires_at > now()`,
    [[net, 'pair_code']]).catch(() => {})
  const tokens = (access, refresh) => ({
    accessToken: access, refreshToken: refresh, expiresIn: config.native.accessMinutes * 60
  })

  app.post('/pair', { ...PUBLIC, schema: { body: PAIR } }, async (req, reply) => {
    if (!pairLimit(rateLimitKey(req.ip))) throw new HttpError(429, 'Trop de tentatives. Réessayez dans quelques minutes.')
    const b = req.body
    let match, net = null
    if (b.code !== undefined) {
      // Essai pris avant toute lecture : la limite ne dit rien de la validité du code.
      net = pairCodeNet(req.ip)
      await takePairCodeTry(net)
      const code = normalizePairCode(b.code)
      if (!code) throw pairingInvalid()
      match = { column: 'code_hash', value: pairCodeHash(code) }
    } else match = { column: 'token_hash', value: tokenHash(b.token) }
    const access = newToken(), refresh = newToken()
    const result = await withTransaction(db, async (conn) => {
      // Consommation atomique : deux échanges simultanés du même jeton (ou code), un seul succès.
      // Jeton et code vivent sur la même ligne : utiliser l'un consomme l'autre.
      const { rows: [used] } = await conn.query(
        `UPDATE pairing_tokens SET used_at = now()
          WHERE ${match.column} = $1 AND used_at IS NULL AND expires_at > now()
          RETURNING family_id, child_id`, [match.value])
      if (!used) throw pairingInvalid()
      // Enfant verrouillé : deux appairages simultanés ne laissent jamais deux téléphones actifs.
      const { rows: [child] } = await conn.query('SELECT id FROM children WHERE id = $1 AND family_id = $2 FOR UPDATE', [used.child_id, used.family_id])
      if (!child) throw pairingInvalid()
      // Un seul téléphone par enfant : les précédents sont retirés (sessions, jetons push, alertes, inventaire),
      // audités « device_revoked » { by: 'replace' }, dans la même transaction que le nouvel appareil.
      const { rows: olds } = await conn.query('SELECT id FROM child_devices WHERE child_id = $1 AND family_id = $2 AND revoked_at IS NULL', [child.id, used.family_id])
      for (const old of olds) await revokeDevice(conn, req, old.id, { familyId: used.family_id, details: { by: 'replace' } })
      const { rows: [device] } = await conn.query(
        `INSERT INTO child_devices(family_id, child_id, model, os_version, app_version) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [used.family_id, child.id, clean(b.model, 80), clean(b.osVersion, 40), clean(b.appVersion, 40)])
      await conn.query(
        `INSERT INTO device_sessions(token_hash, device_id, expires_at, refresh_hash, refresh_expires_at)
         VALUES ($1, $2, now() + make_interval(mins => $3), $4, now() + make_interval(days => $5))`,
        [access.hash, device.id, config.native.accessMinutes, refresh.hash, DEVICE_REFRESH_DAYS])
      await audit(conn, req, 'device_paired', device.id, { childId: child.id })
      return { device: { id: device.id }, child: { id: child.id } }
    })
    if (net) await givePairCodeTryBack(net)
    return reply.code(201).send({ ...result, ...tokens(access.token, refresh.token) })
  })

  // Même rotation que /api/auth/native/refresh (voir native.js), sur les sessions
  // d'appareil, seulement pour un appareil non révoqué, et sans plafond absolu.
  app.post('/refresh', { ...PUBLIC, schema: { body: REFRESH } }, async (req) => {
    const hash = tokenHash(req.body.refreshToken)
    const access = newToken(), refresh = newToken()
    const { rows } = await db.query(
      `UPDATE device_sessions s SET token_hash = $2, expires_at = now() + make_interval(mins => $4),
              refresh_hash = $3, last_seen_at = now(),
              previous_refresh_hash = CASE WHEN s.refresh_hash = $1 THEN s.refresh_hash END,
              discarded_refresh_hash = CASE WHEN s.refresh_hash = $1 THEN s.discarded_refresh_hash ELSE s.refresh_hash END,
              rotated_at = CASE WHEN s.refresh_hash = $1 THEN now() ELSE s.rotated_at END,
              refresh_expires_at = now() + make_interval(days => $5)
         FROM child_devices d
        WHERE s.refresh_expires_at > now()
          AND (s.refresh_hash = $1 OR (s.previous_refresh_hash = $1 AND s.rotated_at > now() - make_interval(days => $6)))
          AND d.id = s.device_id AND d.revoked_at IS NULL
        RETURNING d.id`,
      [hash, access.hash, refresh.hash, config.native.accessMinutes, DEVICE_REFRESH_DAYS, PREVIOUS_DAYS])
    if (rows[0]) return tokens(access.token, refresh.token)
    // Successeur écarté présenté : deux détenteurs pour une session. Fermée, signalée.
    const replayed = (await db.query('DELETE FROM device_sessions WHERE discarded_refresh_hash = $1 RETURNING device_id', [hash])).rows[0]
    if (replayed) {
      // Le jeton « signal de vie » a pu être émis par le détenteur illégitime : effacé aussi.
      await db.query('UPDATE child_devices SET heartbeat_token_hash = NULL, heartbeat_token_expires_at = NULL WHERE id = $1', [replayed.device_id])
      await audit(db, req, 'device_refresh_replay', replayed.device_id)
      await securityAlert(db, 'device_refresh_replay')
    }
    throw new HttpError(401, 'Session de l’appareil expirée.')
  })

  // Configuration du téléphone (NAR-160) : contacts autorisés de SON enfant, lu sur la
  // session (jamais un identifiant envoyé par le téléphone). ETag = enfant + version :
  // une configuration d'un autre enfant (téléphone réappairé) ne vaut jamais 304.
  // Le 304 ne coûte qu'une lecture ; version et liste ne sont lues ensemble, dans une
  // même photo de la base, que lorsqu'elles ont changé.
  // Aussi au jeton « signal de vie » (NAR-257) : le natif relit la configuration au réveil `config`,
  // WebView endormie (app en arrière-plan, écran éteint).
  app.get('/config', { config: { device: true, heartbeat: true } }, async (req, reply) => {
    // Le pays fait partie de la réponse : il entre dans l'ETag, sinon un changement de
    // pays (ou un téléphone mis en cache avant ce champ) resterait sur un 304.
    // Mise à jour annoncée (NAR-170) : version et fichier aussi, sinon un téléphone à jour
    // de ses contacts ne verrait jamais une nouvelle version de l'app.
    const apk = app.childApkUpdate ?? null
    const apkTag = apk ? `.${apk.versionCode}.${apk.sha256.slice(0, 16)}` : ''
    const tagOf = (version) => `"${req.device.childId}.${version}.${config.phoneCountry}${apkTag}"`
    // « Arrivé sur son téléphone » (NAR-311) : version servie à CE téléphone (réponse complète ou 304),
    // notée seulement quand elle avance ; une écriture manquée ne fait jamais échouer la lecture.
    // Seulement la relecture de l'écran (session d'appareil) : celle du natif (jeton « signal de vie »,
    // réveil `config`) ne dit pas que l'écran montre les nouveaux réglages (NAR-328).
    const noteApplied = async (version) => req.device.viaHeartbeatToken ? undefined : db.query(
      `UPDATE child_devices SET config_applied_version = $2, config_applied_at = now()
        WHERE id = $1 AND revoked_at IS NULL AND (config_applied_version IS NULL OR config_applied_version < $2)`,
      [req.device.id, version]).catch((e) => req.log.warn({ err: e }, 'config_applied'))
    if (req.headers['if-none-match']) {
      const { rows: [current] } = await db.query(
        'SELECT config_version FROM children WHERE id = $1 AND family_id = $2', [req.device.childId, req.device.familyId])
      if (!current) throw new HttpError(401, 'Session de l’appareil expirée.')
      if (matches(req.headers['if-none-match'], tagOf(current.config_version))) {
        await noteApplied(current.config_version)
        return reply.header('etag', tagOf(current.config_version)).code(304).send()
      }
    }
    let served = null
    const body = await withTransaction(db, async (conn) => {
      await conn.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY')
      const { rows: [child] } = await conn.query(
        `SELECT config_version, parent_code_hash, sos_siren, relock_requested_at,
                ${REMOTE_UNLOCK_SQL}
           FROM children WHERE id = $1 AND family_id = $2`, [req.device.childId, req.device.familyId])
      if (!child) throw new HttpError(401, 'Session de l’appareil expirée.')
      reply.header('etag', tagOf(child.config_version))
      served = child.config_version
      // Textes modifiés des messages rapides (NAR-173) ; un emplacement absent = défaut.
      const { rows: tpl } = await conn.query(
        'SELECT slot, text_enc FROM quick_message_templates WHERE child_id = $1 AND family_id = $2', [req.device.childId, req.device.familyId])
      const messageTexts = Object.fromEntries(tpl.map((r) => [r.slot, openField(r.text_enc, config.dataKey, templateAad(req.device.childId, r.slot))]))
      // Icône et couleur choisies (NAR-291) ; un emplacement absent = celles par défaut.
      const { rows: styles } = await conn.query(
        'SELECT slot, icon, color FROM quick_message_styles WHERE child_id = $1 AND family_id = $2', [req.device.childId, req.device.familyId])
      const messageStyles = Object.fromEntries(styles.map((r) => [r.slot, { icon: r.icon, color: r.color }]))
      // Contacts, avec « parent » : lié à un membre owner ou manager (seuls montrés pendant
      // une plage « école », NAR-148). Ni le membre ni son rôle ne partent vers le téléphone.
      const { rows } = await conn.query(
        `SELECT a.id, a.name_enc, a.phone_enc, a.position, a.avatar_color,
                COALESCE(m.role IN ('owner', 'manager'), false) AS parent
           FROM allowed_contacts a
           LEFT JOIN memberships m ON m.family_id = a.family_id AND m.user_id = a.member_user_id
          WHERE a.child_id = $1 AND a.family_id = $2 ORDER BY a.position`, [req.device.childId, req.device.familyId])
      // Plages « école » actives (désactivées : non envoyées) et fuseau de la famille.
      const { rows: plan } = await conn.query(
        'SELECT * FROM schedules WHERE child_id = $1 AND family_id = $2 AND enabled ORDER BY start_min, id', [req.device.childId, req.device.familyId])
      const { rows: [fam] } = await conn.query('SELECT timezone FROM families WHERE id = $1', [req.device.familyId])
      // Applications autorisées (NAR-143), dans l'ordre choisi par le parent.
      const { rows: apps } = await conn.query(
        'SELECT package, label_enc, position FROM allowed_apps WHERE child_id = $1 AND family_id = $2 ORDER BY position', [req.device.childId, req.device.familyId])
      // Jeton « signal de vie » (réveil natif, NAR-257) : seulement ce que le natif applique —
      // ni hachage du code parent, ni demande à distance, ni nom, ni texte.
      if (req.device.viaHeartbeatToken) {
        // Autre représentation : jamais le même validateur que la configuration complète.
        reply.removeHeader('etag')
        return {
          version: Number(child.config_version),
          country: config.phoneCountry,
          timezone: fam.timezone,
          allowedApps: apps.map((r) => ({ package: r.package, position: r.position })),
          schedules: plan.map((r) => { const s = scheduleOf(config, r); return { days: s.days, startMin: s.startMin, endMin: s.endMin } }),
          contacts: rows.map((r) => ({ phone: openField(r.phone_enc, config.dataKey, contactAad(r.id, 'phone')), position: r.position, parent: r.parent }))
        }
      }
      // Champ par champ : ni membre lié ni rôle, seulement ce que le téléphone affiche et appelle.
      return {
        version: Number(child.config_version),
        // Pays des numéros (MG, FR) : numéro d'urgence affiché par le téléphone (NAR-142).
        country: config.phoneCountry,
        // Hachage du code parent (NAR-139), vérifié hors ligne par le téléphone (NAR-167) ;
        // null tant qu'aucun gestionnaire ne l'a défini. Jamais envoyé à un compte.
        parentCode: child.parent_code_hash ?? null,
        // Déverrouillage demandé à distance (NAR-168), tant que l'échéance n'est pas passée ;
        // le téléphone l'applique une fois (l'échéance sert d'identifiant de la demande).
        remoteUnlockUntil: child.remote_unlock_until ?? null,
        // Reverrouillage demandé par un parent (NAR-216) : le téléphone referme une sortie
        // ouverte avant cette heure (unlockStartedAt rendu par PUT /device/lock, même horloge).
        relockRequestedAt: child.relock_requested_at ?? null,
        // Sirène pendant un SOS (NAR-151), appliquée hors ligne par le téléphone.
        sosSiren: child.sos_siren,
        // Dernière version de l'app enfant (NAR-170) : { versionCode, url, sha256 } ou null.
        apk,
        messageTexts,
        messageStyles,
        timezone: fam.timezone,
        allowedApps: apps.map((r) => ({ package: r.package, label: openField(r.label_enc, config.dataKey, allowedAppAad(req.device.childId, r.package)), position: r.position })),
        schedules: plan.map((r) => { const s = scheduleOf(config, r); return { label: s.label, days: s.days, startMin: s.startMin, endMin: s.endMin } }),
        contacts: rows.map((r) => ({
          id: r.id,
          name: openField(r.name_enc, config.dataKey, contactAad(r.id, 'name')),
          phone: openField(r.phone_enc, config.dataKey, contactAad(r.id, 'phone')),
          position: r.position,
          avatarColor: r.avatar_color,
          parent: r.parent
        }))
      }
    })
    if (served !== null) await noteApplied(served)
    return body
  })

  // Événements du téléphone (NAR-166). L'enfant vient de la session. Un contact
  // d'un autre enfant est refusé ; un contact retiré entre l'appel et l'envoi (file hors
  // ligne) est accepté avec l'instantané envoyé (nom, numéro composé), sans lien : un
  // téléphone modifié ne peut écrire que dans le journal de SON enfant. Idempotent : un
  // identifiant déjà enregistré pour cet enfant est accepté.
  const eventsLimit = createLimiter({ max: 60, windowMs: 60_000 })
  app.post('/events', { config: { device: true }, schema: { body: EVENTS } }, async (req) => {
    if (!eventsLimit(`device:${req.device.id}`)) throw new HttpError(429, 'Trop d’envois. Réessayez dans une minute.')
    const now = Date.now()
    const accepted = [], rejected = []
    await withTransaction(db, async (conn) => {
      const ids = [...new Set(req.body.events.map((e) => e.contactId).filter(isUuid))]
      // Contacts du lot lus d'un coup : ceux de cet enfant, et ceux qui existent ailleurs.
      const { rows } = await conn.query('SELECT id, child_id, family_id, phone_index FROM allowed_contacts WHERE id = ANY($1::uuid[])', [ids])
      const known = new Map(rows.map((r) => [r.id, r]))
      for (const e of req.body.events) {
        const started = Date.parse(e.startedAt)
        const unlock = e.kind === 'unlock'
        // Forme propre à chaque type : un appel a un contact, un déverrouillage une origine
        // et aucune donnée de contact (au plus 15 minutes).
        const e164 = typeof e.phone === 'string' && /^\+[1-9][0-9]{6,14}$/.test(e.phone)
        const shaped = unlock
          ? e.source !== undefined && e.contactId === undefined && e.name === undefined && e.phone === undefined
            && typeof e.durationS === 'number' && e.durationS > 0 && e.durationS <= REMOTE_UNLOCK_MINUTES * 60
          : e.kind === 'call_blocked'
            ? e.source === undefined && (e.durationS === undefined || e.durationS === null)
              && (e.contactId === undefined ? e.name === undefined : isUuid(e.contactId) && e164 && typeof e.name === 'string')
            : e.kind === 'call_in'
              ? e.source === undefined && (e.contactId === undefined || isUuid(e.contactId))
                && (e164 || (e.emergencyWindow === true && e.contactId === undefined))
              : e.source === undefined && isUuid(e.contactId) && (e.phone === undefined || e164)
        // Marque de la fenêtre des secours : appels reçus seulement.
        const marked = e.emergencyWindow === true
        const shapedMark = !marked || e.kind === 'call_in'
        const plausible = shaped && shapedMark && isUuid(e.id) && !Number.isNaN(started)
          && started <= now + 5 * 60000 && started >= now - 90 * 86400000
        const contact = known.get(e.contactId)
        const foreign = contact && (contact.child_id !== req.device.childId || contact.family_id !== req.device.familyId)
        if (!plausible || foreign) { rejected.push(e.id); continue }
        // Contact bloqué pendant une plage (NAR-176) : nom et contact gardés seulement si le
        // numéro est bien le sien (index aveugle) ; sinon (contact inconnu ou retiré, numéro
        // modifié depuis) l'appel reste, comme un numéro bloqué ordinaire : jamais un numéro
        // quelconque sous le nom d'un contact, et rien de perdu.
        const plainBlock = e.kind === 'call_blocked' && e.contactId !== undefined
          && !(contact && blindIndex(e.phone, config.dataKey, 'phone').equals(contact.phone_index))
        const name = !plainBlock && typeof e.name === 'string' ? e.name.trim().slice(0, 80) : ''
        const insert = (contactId) => conn.query(
          `INSERT INTO device_events(id, family_id, child_id, device_id, kind, contact_id, name_enc, phone_enc, started_at, duration_s, unlock_source, phone_index, emergency_window)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) ON CONFLICT (id) DO NOTHING`,
          [e.id, req.device.familyId, req.device.childId, req.device.id, e.kind, contactId,
            name ? sealField(name, config.dataKey, eventAad(e.id, 'name')) : null,
            e.phone ? sealField(e.phone, config.dataKey, eventAad(e.id, 'phone')) : null,
            new Date(started), e.durationS ?? null, unlock ? e.source : null,
            // Index aveugle : regrouper les appels d'un même numéro sans le déchiffrer.
            e.phone ? blindIndex(e.phone, config.dataKey, 'phone') : null, marked])
        await conn.query('SAVEPOINT ev')
        let rowCount
        try {
          ;({ rowCount } = await insert(contact && !plainBlock ? contact.id : null))
        } catch (err) {
          // Contact retiré entre la lecture du lot et l'écriture : enregistré sans lien.
          // Toute autre erreur remonte (500) : la file du téléphone est gardée pour un nouvel essai.
          if (err.code !== '23503') throw err
          await conn.query('ROLLBACK TO SAVEPOINT ev')
          ;({ rowCount } = await insert(null))
        }
        await conn.query('RELEASE SAVEPOINT ev')
        // Rejeu par ce même enfant : accepté ; identifiant pris par un autre enfant : refusé.
        const mine = rowCount || (await conn.query('SELECT 1 FROM device_events WHERE id = $1 AND child_id = $2', [e.id, req.device.childId])).rowCount
        ;(mine ? accepted : rejected).push(e.id)
      }
    })
    return { accepted, rejected }
  })

  app.get('/me', { config: { device: true } }, async (req) => {
    const { rows: [child] } = await db.query(
      'SELECT id, first_name_enc FROM children WHERE id = $1 AND family_id = $2', [req.device.childId, req.device.familyId])
    if (!child) throw new HttpError(401, 'Session de l’appareil expirée.')
    return {
      device: { id: req.device.id },
      child: { id: child.id, firstName: openField(child.first_name_enc, config.dataKey, `children:first_name:${child.id}`) }
    }
  })
}
