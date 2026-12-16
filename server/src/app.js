import Fastify from 'fastify'
import { createHash, timingSafeEqual } from 'node:crypto'
import { readdir, readFile, stat } from 'node:fs/promises'
import { join, extname, relative } from 'node:path'
import { HttpError, SESSION_RULE } from './lib.js'
import { createSms } from './sms.js'
import { tokenHash, createLimiter, rateLimitKey } from './security.js'
import { readAuthCookie } from './auth-cookies.js'
import { createPasswordConfirm } from './password-confirm.js'
import authRoutes from './routes/auth.js'
import adminRoutes from './routes/admin.js'
import familiesRoutes from './routes/families.js'
import { exportRoutes } from './routes/export.js'
import invitationsRoutes from './routes/invitations.js'
import childrenRoutes from './routes/children.js'
import contactsRoutes from './routes/contacts.js'
import { deviceMessagesRoutes, messagesRoutes } from './routes/messages.js'
import { journalRoutes } from './routes/journal.js'
import { schedulesRoutes } from './routes/schedules.js'
import { devicesRoutes, deviceSessionRoutes } from './routes/devices.js'
import { devicePushRoutes, pushRoutes } from './routes/push.js'
import { childStatusRoutes, deviceStatusRoutes } from './routes/device-status.js'
import { createPresence } from './presence.js'
import { appsRoutes, deviceAppsRoutes } from './routes/apps.js'
import otaRoutes from './routes/ota.js'
import { deviceLocationRoutes, locationRoutes } from './routes/location.js'
import { deviceSosRoutes, sosRoutes } from './routes/sos.js'
import { mapRoutes } from './routes/map.js'

// Politique de contenu : tout vient de la même origine, aucun script en ligne,
// aucun tiers (polices hébergées sur place).
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'"
]

const securityHeaders = (production) => ({
  // En production, tout sous-chargement http est forcé en https.
  'content-security-policy': [...CSP, ...(production ? ['upgrade-insecure-requests'] : [])].join('; '),
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'strict-origin-when-cross-origin',
  // Ouvrir ici, une à une, les permissions dont l'app a besoin (geolocation=(self)…).
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin'
})

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json'
}

// Le front compilé est chargé en mémoire au démarrage : servi par une table
// fermée, aucun chemin fourni par le visiteur n'atteint le disque.
async function loadStatic(dir) {
  const files = new Map()
  async function walk(d) {
    for (const e of await readdir(d, { withFileTypes: true })) {
      const p = join(d, e.name)
      if (e.name.startsWith('.')) continue
      if (e.isDirectory()) await walk(p)
      else if (TYPES[extname(e.name)]) files.set('/' + relative(dir, p).split('\\').join('/'), await readFile(p))
    }
  }
  try { await stat(dir); await walk(dir) } catch { /* API seule (tests) */ }
  return files
}

// En-tête que seul notre JavaScript envoie : un formulaire d'un autre site ne
// peut pas l'ajouter, et un fetch d'un autre site qui l'ajoute déclenche un
// pré-vol que l'API refuse.
export const CSRF_HEADER = 'x-app'

// Requêtes de l'application native : jeton Bearer, jamais de cookie.
const NATIVE_PATH = /^\/api\/auth\/native\//
// Téléphone de l'enfant (NAR-138) : ses seules routes, avec sa propre session.
const DEVICE_PATH = /^\/api\/device(?:[/?]|$)/
const BEARER = /^Bearer /
const bearerOf = (req) => {
  const m = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization || '')
  return m ? m[1] : null
}
// Jeton « signal de vie » du natif en arrière-plan (NAR-180, 021_heartbeat_tokens.sql) :
// schéma à part, accepté sur la route du signal et, en lecture seule, sur l'état de l'alerte SOS
// de son téléphone (NAR-254 : le service du SOS le relit pendant la cascade, WebView suspendue
// derrière l'écran d'appel), puis, pour le réveil natif `config` (NAR-257, décision utilisateur du
// 01/12/2026), la configuration de son téléphone en lecture, l'ordre de reverrouillage en lecture
// et le rapport « verrouillé » (jamais l'ouverture d'une sortie), puis, pour le réveil natif
// `locate` (NAR-258, même décision), la demande de position en lecture et l'envoi du relevé
// (refusé sans demande ouverte d'un membre), puis le ping et les contournements du mode simple (NAR-316).
// Ailleurs, il n'ouvre rien (routes marquées `config.heartbeat`).
const HEARTBEAT_PATH = /^\/api\/device\/heartbeat(?:\?|$)/
const HEARTBEAT_SOS_PATH = /^\/api\/device\/sos\/[0-9a-f-]{36}(?:\?|$)/i
const HEARTBEAT_CONFIG_PATH = /^\/api\/device\/config(?:\?|$)/
const HEARTBEAT_LOCK_PATH = /^\/api\/device\/lock(?:\?|$)/
const HEARTBEAT_LOCATE_PATH = /^\/api\/device\/locate(?:\?|$)/
const HEARTBEAT_POSITIONS_PATH = /^\/api\/device\/positions(?:\?|$)/
// Mode simple (NAR-316) : ping de 30 s et contournements, envoyés par le natif.
const HEARTBEAT_SIMPLE_PATH = /^\/api\/device\/(?:ping|escape)(?:\?|$)/
const heartbeatPath = (req) => (req.method === 'POST' && (HEARTBEAT_PATH.test(req.url) || HEARTBEAT_POSITIONS_PATH.test(req.url) || HEARTBEAT_SIMPLE_PATH.test(req.url)))
  || (req.method === 'GET' && (HEARTBEAT_SOS_PATH.test(req.url) || HEARTBEAT_CONFIG_PATH.test(req.url) || HEARTBEAT_LOCK_PATH.test(req.url) || HEARTBEAT_LOCATE_PATH.test(req.url)))
  || (req.method === 'PUT' && HEARTBEAT_LOCK_PATH.test(req.url))
// Serveur OTA (NAR-189, routes/ota.js) : appelé par le greffon natif, sans session ni origine.
// Routes publiques en lecture seule : ni cookie lu, ni contrôle CSRF (rien n'est écrit).
const OTA_PATH = /^\/api\/ota\//
// Fond de carte (NAR-205) : sa propre limite (une vue lit des dizaines de morceaux).
const MAP_PATH = /^\/api\/map\//
const heartbeatOf = (req) => {
  const m = /^Heartbeat ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization || '')
  return m ? m[1] : null
}

export async function buildApp({ config, db, mailer, sms, logger = true, dbReady = true }) {
  const app = Fastify({
    // `logger.stream` : sortie du journal capturée par un test (aucun code SMS ne doit y passer).
    logger: logger && { level: 'info', redact: ['req.headers.cookie', 'req.headers.authorization', 'res.headers["set-cookie"]'], ...(logger.stream ? { stream: logger.stream } : {}) },
    trustProxy: config.trustProxy,
    bodyLimit: 64 * 1024,
    requestTimeout: 30000,
    connectionTimeout: 65000,
    maxRequestsPerSocket: 1000,
    // Un champ inconnu est refusé (400), jamais retiré en silence : c'est la
    // parade à l'affectation de masse (s'attribuer is_admin en l'ajoutant au corps).
    ajv: { customOptions: { removeAdditional: false, coerceTypes: false } }
  })
  app.decorate('config', config)
  app.decorate('db', db)
  // Présence du mode simple (NAR-316) : pings gardés en mémoire, écrits par lots (jobs.js, arrêt).
  app.decorate('presence', createPresence(db, { log: app.log }))
  // Vrai une fois les migrations appliquées (ou vérifiées). Avant, l'API répond
  // 503 ; /health répond toujours (il ne doit jamais dépendre de la base).
  app.decorate('dbReady', dbReady)
  app.decorate('mailer', mailer)
  // SMS d'authentification (NAR-136) : fournisseur de la configuration, ou celui d'un test.
  app.decorate('sms', sms ?? createSms(config))
  // Mot de passe redemandé avant une suppression (famille, compte) : garde de connexion partagée.
  app.decorate('confirmPassword', createPasswordConfirm(db))

  // Par IP et par minute. Derrière le NAT d'un opérateur mobile, beaucoup
  // d'utilisateurs partagent une adresse : à relever (API_RATE_LIMIT) si l'app
  // native a du monde (HANDOFF.md, limites résiduelles).
  const apiLimit = createLimiter({ max: config.limits.apiPerMinute, windowMs: 60000 })
  // Deux calculs de mot de passe simultanés au plus par source : chacun réserve
  // ~128 Mo (scrypt). Libérés à la réponse, au délai dépassé ou à l'abandon.
  const hashes = new Map(), hashingRequests = new Map()
  const HASHING = /^\/api\/auth\/(?:login|register|reset-password|native\/login|phone\/register|phone\/reset)(?:\?|$)/
  // Suppressions confirmées par mot de passe (famille, compte) : un calcul aussi.
  const HASHING_DELETE = /^\/api\/(?:families|auth)\/me(?:\?|$)/
  app.addHook('onRequest', async (req, reply) => {
    const path = req.url.split('?')[0]
    let decoded
    try { decoded = decodeURIComponent(path) } catch { throw new HttpError(400, 'Adresse invalide.') }
    // Un chemin d'API encodé (/%61pi/…) contournerait les contrôles qui regardent le préfixe.
    if (decoded !== path && /^\/+api(?:[/%]|$)/i.test(decoded)) throw new HttpError(400, 'Adresse API non canonique.')
    // Les pré-vols CORS ne comptent pas : ils ne touchent ni la base ni un calcul.
    if (req.url.startsWith('/api/') && req.method !== 'OPTIONS' && !MAP_PATH.test(req.url) && !apiLimit(rateLimitKey(req.ip))) {
      reply.header('retry-after', '60')
      throw new HttpError(429, 'Trop de requêtes. Réessayez dans une minute.')
    }
    if ((req.method === 'POST' && HASHING.test(req.url)) || (req.method === 'DELETE' && HASHING_DELETE.test(req.url))) {
      const source = rateLimitKey(req.ip)
      if ((hashes.get(source) || 0) >= 2) throw new HttpError(429, 'Trop de requêtes simultanées. Réessayez.')
      hashes.set(source, (hashes.get(source) || 0) + 1)
      hashingRequests.set(req.id, source)
    }
  })
  const release = async req => {
    const ip = hashingRequests.get(req.id)
    if (ip) {
      const n = hashes.get(ip) - 1
      if (n) hashes.set(ip, n); else hashes.delete(ip)
      hashingRequests.delete(req.id)
    }
  }
  app.addHook('onResponse', release)
  app.addHook('onRequestAbort', release)
  app.addHook('onTimeout', release)

  const origins = new Set([config.origin, ...config.extraOrigins])
  const natives = new Set(config.nativeOrigins)

  const SECURITY_HEADERS = securityHeaders(config.production)
  app.addHook('onSend', async (req, reply, payload) => {
    reply.headers(SECURITY_HEADERS)
    if (req.url.startsWith('/api/')) {
      // Fond de carte : données publiques, gardées par le téléphone (sa route pose son cache).
      if (!req.routeOptions.config?.mapAsset || reply.statusCode >= 400) reply.header('cache-control', 'no-store')
      // CORS de l'application native : origines exactes, jamais de cookie.
      // La valeur écrite vient de la liste de configuration, jamais de la requête.
      const allowed = config.nativeOrigins.find((o) => o === req.headers.origin)
      if (allowed) reply.header('access-control-allow-origin', allowed).header('vary', 'Origin').header('access-control-expose-headers', 'etag, content-range, content-length')
    }
    return payload
  })

  app.addHook('onRequest', async (req, reply) => {
    if (!req.url.startsWith('/api/')) return
    const origin = req.headers.origin
    // Pré-vol de l'application native. Sans « allow-credentials » : aucun cookie ne traverse.
    if (req.method === 'OPTIONS') {
      const allowed = config.nativeOrigins.find((o) => o === origin)
      if (!allowed) throw new HttpError(403, 'Origine refusée.')
      return reply.code(204).headers({
        'access-control-allow-origin': allowed,
        'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE',
        // if-none-match : relevé conditionnel de la configuration d'appareil (304).
        // range : fond de carte lu par morceaux (NAR-205).
        'access-control-allow-headers': 'authorization, content-type, if-none-match, range',
        'access-control-max-age': '600',
        vary: 'Origin'
      }).send()
    }
    if (!app.dbReady) throw new HttpError(503, 'Service en cours de démarrage. Réessayez dans un instant.')
    if (OTA_PATH.test(req.url)) { req.authTransport = 'ota'; return }
    // Signal du natif (NAR-180) : envoyé hors WebView, donc sans origine. Un navigateur en
    // met toujours une sur un POST, et l'en-tête Authorization impose un pré-vol refusé hors
    // des origines natives : aucune page ne l'atteint. Ni cookie ni contrôle CSRF.
    if (heartbeatPath(req) && heartbeatOf(req) && (!origin || natives.has(origin))) {
      req.authTransport = 'heartbeat'
      return
    }
    if ((NATIVE_PATH.test(req.url) || DEVICE_PATH.test(req.url)) && !natives.has(origin)) throw new HttpError(403, 'Origine refusée.')
    // Le transport se décide UNE fois, ici, et le hook de session le relit :
    // application native (origine exacte de la WebView, qu'une page web ne peut
    // pas usurper) ou en-tête Authorization (qui ne part jamais tout seul depuis
    // un autre site) → le cookie n'est jamais lu, le contrôle CSRF ne s'applique pas.
    // Tout le reste → cookie, et contrôle CSRF sur les écritures.
    // Seul un en-tête « Bearer » compte : un « Basic » ajouté par un mandataire
    // (préprod protégée par mot de passe) ne doit pas faire perdre la session web.
    req.authTransport = natives.has(origin) || BEARER.test(req.headers.authorization || '') ? 'bearer' : 'cookie'
    if (req.authTransport === 'bearer') return
    if (['GET', 'HEAD'].includes(req.method)) return
    // Anti-CSRF, en plus du cookie SameSite=Strict : toute écriture exige la
    // bonne origine ET l'en-tête que seul notre JavaScript envoie.
    // Hors production seulement : tout port de localhost (serveur Vite du développeur).
    const devLocal = !config.production && /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin || '')
    if (!origin || !(origins.has(origin) || devLocal)) throw new HttpError(403, 'Origine refusée.')
    if (req.headers[CSRF_HEADER] !== '1') throw new HttpError(403, 'Requête refusée.')
  })

  // Session : jeton opaque ; la base ne connaît que son empreinte. Web : cookie
  // HttpOnly, expiration glissante plafonnée. Natif : en-tête Bearer, jeton
  // d'accès court renouvelé par /api/auth/native/refresh. Un transport ne
  // remplace jamais l'autre : un jeton présenté par le mauvais canal est refusé.
  app.decorateRequest('user', null)
  app.decorateRequest('sessionHash', null)
  // 'cookie' tant que onRequest n'a pas tranché : c'est le cas qui exige le contrôle CSRF.
  app.decorateRequest('authTransport', 'cookie')
  app.decorateRequest('device', null)
  app.addHook('preHandler', async (req) => {
    if (!req.url.startsWith('/api/')) return
    // OTA : aucune session cherchée ; seule une route déclarée `ota` est servie sous ce préfixe.
    if (req.authTransport === 'ota') {
      if (req.routeOptions.url && !req.routeOptions.config?.ota) throw new HttpError(401, 'Connexion requise.')
      return
    }
    // Session d'appareil : cherchée parmi les seules sessions d'appareil, jamais par
    // cookie ni parmi les sessions de compte. Un appareil révoqué n'en a plus.
    // Réciproquement, plus bas, une session de compte n'atteint jamais ces routes.
    if (DEVICE_PATH.test(req.url)) {
      const route = req.routeOptions
      const token = bearerOf(req)
      const beat = heartbeatOf(req)
      if (route.config?.presence && (beat || token)) {
        // Ping du mode simple (NAR-316) : authentifié SANS rien écrire (ni « vu à », ni verrou de ligne) :
        // 10 000 téléphones pinguent toutes les 30 s. Téléphone révoqué : refusé (lu à chaque ping).
        const { rows: [row] } = beat
          ? await db.query(
            `SELECT id, family_id, child_id, heartbeat_token_hash FROM child_devices
              WHERE heartbeat_token_hash = $1 AND heartbeat_token_expires_at > now() AND revoked_at IS NULL`, [tokenHash(beat)])
          : await db.query(
            `SELECT d.id, d.family_id, d.child_id FROM device_sessions s JOIN child_devices d ON d.id = s.device_id
              WHERE s.token_hash = $1 AND s.expires_at > now() AND d.revoked_at IS NULL`, [tokenHash(token)])
        const hash = beat ? tokenHash(beat) : null
        if (row && (!beat || (row.heartbeat_token_hash.length === hash.length && timingSafeEqual(row.heartbeat_token_hash, hash)))) {
          req.device = { id: row.id, familyId: row.family_id, childId: row.child_id, viaHeartbeatToken: !!beat }
        }
      } else if (beat && route.config?.heartbeat) {
        // Jeton « signal de vie » : téléphone non révoqué dont l'empreinte est celle-là, non échu. La
        // recherche porte sur l'empreinte d'un secret de 256 bits (comme les sessions) ;
        // comparaison finale à temps constant. Même « vu à » que la session d'appareil.
        const hash = tokenHash(beat)
        const { rows } = await db.query(
          `WITH d AS (
             SELECT id, family_id, child_id, heartbeat_token_hash FROM child_devices
              WHERE heartbeat_token_hash = $1 AND heartbeat_token_expires_at > now() AND revoked_at IS NULL
              FOR SHARE
           ), seen AS (
             UPDATE child_devices c SET last_seen_at = now() FROM d
              WHERE c.id = d.id AND c.last_seen_at < now() - interval '1 minute'
           ), push_seen AS (
             UPDATE push_tokens t SET last_seen_at = now() FROM d
              WHERE t.device_id = d.id AND t.last_seen_at < now() - interval '1 hour'
           )
           SELECT id, family_id, child_id, heartbeat_token_hash FROM d`, [hash])
        const row = rows[0]
        if (row && row.heartbeat_token_hash.length === hash.length && timingSafeEqual(row.heartbeat_token_hash, hash)) {
          req.device = { id: row.id, familyId: row.family_id, childId: row.child_id, viaHeartbeatToken: true }
        }
      } else if (token) {
        // Une seule requête : session valable d'un appareil non révoqué, et « vu à »
        // de l'appareil rafraîchi au plus une fois par minute.
        const { rows } = await db.query(
          `WITH s AS (
             SELECT d.id, d.family_id, d.child_id FROM device_sessions s JOIN child_devices d ON d.id = s.device_id
              WHERE s.token_hash = $1 AND s.expires_at > now() AND d.revoked_at IS NULL
              -- Verrou partagé : une révocation en cours (UPDATE de l'appareil, DELETE
              -- des sessions) est attendue, puis la ligne relue : jamais servie après.
              FOR SHARE OF s, d
           ), seen AS (
             UPDATE child_devices c SET last_seen_at = now() FROM s
              WHERE c.id = s.id AND c.last_seen_at < now() - interval '1 minute'
           ), push_seen AS (
             -- Jeton push du téléphone : « vu à » au plus une fois par heure (purge à 60 jours).
             UPDATE push_tokens t SET last_seen_at = now() FROM s
              WHERE t.device_id = s.id AND t.last_seen_at < now() - interval '1 hour'
           )
           SELECT id, family_id, child_id FROM s`, [tokenHash(token)])
        if (rows[0]) req.device = { id: rows[0].id, familyId: rows[0].family_id, childId: rows[0].child_id }
      }
      // Jeton « signal de vie » présenté ailleurs que sur le signal : rien n'est ouvert.
      if (route.url && !route.config?.public && !req.device) throw new HttpError(401, 'Session de l’appareil expirée.')
      return
    }
    const kind = req.authTransport
    const token = kind === 'bearer' ? bearerOf(req) : readAuthCookie(req, config, 'session')
    if (token) {
      const hash = tokenHash(token)
      // Une seule requête : prolonge, joint l'utilisateur (relu à chaque fois :
      // un changement de rôle s'applique tout de suite) et intègre la condition
      // MFA — une session d'admin sans second facteur vérifié n'est pas une session.
      // Le jeton push de la session est « vu » au plus une fois par heure (purge à 60 jours).
      const { rows } = await db.query(
        `WITH sess AS (
           UPDATE sessions s SET last_seen_at = now(),
                  expires_at = CASE WHEN s.kind = 'cookie'
                    THEN LEAST(now() + make_interval(days => $2), s.created_at + make_interval(days => $3))
                    ELSE s.expires_at END
             FROM users u
            WHERE s.token_hash = $1 AND s.kind = $4 AND s.expires_at > now() AND u.id = s.user_id
              AND ${SESSION_RULE}
            RETURNING s.id AS session_id, u.id, u.email, u.phone, u.name, u.is_admin, u.lang
         ), push_seen AS (
           UPDATE push_tokens t SET last_seen_at = now() FROM sess
            WHERE t.session_id = sess.session_id AND t.last_seen_at < now() - interval '1 hour'
         )
         SELECT id, email, phone, name, is_admin, lang FROM sess`,
        [hash, config.session.idleDays, config.session.absoluteDays, kind])
      if (rows[0]) { req.user = rows[0]; req.sessionHash = hash }
    }
    // Fermé par défaut : une route d'API exige une session, sauf si elle est
    // déclarée `config: { public: true }`. Une route oubliée est fermée, pas ouverte.
    const route = req.routeOptions
    if (route.url && !route.config?.public && !req.user) throw new HttpError(401, 'Connexion requise.')
    // Une route d'appareil hors de /api/device/ serait une erreur de montage : fermée.
    if (route.config?.device) throw new HttpError(401, 'Connexion requise.')
    if (route.config?.admin && !req.user?.is_admin) throw new HttpError(403, 'Action réservée à l’équipe.')
  })

  app.decorate('requireUser', (req) => {
    if (!req.user) throw new HttpError(401, 'Connexion requise.')
    return req.user
  })
  app.decorate('requireAdmin', (req) => {
    if (!req.user) throw new HttpError(401, 'Connexion requise.')
    if (!req.user.is_admin) throw new HttpError(403, 'Action réservée à l’équipe.')
    return req.user
  })

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof HttpError) {
      if (err.retryAfter) reply.header('retry-after', String(err.retryAfter))
      return reply.code(err.status).send({ ...(err.extra ?? {}), error: err.message, ...(err.code ? { code: err.code } : {}) })
    }
    if (err.validation) return reply.code(400).send({ error: 'Requête invalide.' })
    if (err.statusCode === 413) return reply.code(413).send({ error: 'Requête trop volumineuse.' })
    if (err.statusCode && err.statusCode < 500) return reply.code(err.statusCode).send({ error: 'Requête invalide.' })
    // Le détail (SQL, chemins, pile) va dans le journal, jamais dans la réponse.
    req.log.error(err)
    return reply.code(500).send({ error: 'Erreur interne. Réessayez dans un instant.' })
  })

  // Santé (contrat NosyHost) : ne dépend PAS de la base, sinon une coupure de
  // la base déclencherait un retour arrière inutile. /ready la vérifie.
  app.get('/health', async () => ({ ok: true }))
  app.get('/ready', async (req, reply) => {
    if (!app.dbReady) return reply.code(503).send({ ok: false })
    try { await db.query('SELECT 1'); return { ok: true } } catch { return reply.code(503).send({ ok: false }) }
  })

  await app.register(authRoutes, { prefix: '/api/auth' })
  await app.register(adminRoutes, { prefix: '/api/admin' })
  await app.register(familiesRoutes, { prefix: '/api/families' })
  await app.register(exportRoutes, { prefix: '/api/families' })
  await app.register(invitationsRoutes, { prefix: '/api/invitations' })
  await app.register(childrenRoutes, { prefix: '/api/children' })
  await app.register(contactsRoutes, { prefix: '/api' })
  await app.register(devicesRoutes, { prefix: '/api' })
  await app.register(deviceSessionRoutes, { prefix: '/api/device' })
  await app.register(messagesRoutes, { prefix: '/api' })
  await app.register(journalRoutes, { prefix: '/api' })
  await app.register(schedulesRoutes, { prefix: '/api' })
  await app.register(deviceMessagesRoutes, { prefix: '/api/device' })
  await app.register(pushRoutes, { prefix: '/api' })
  await app.register(devicePushRoutes, { prefix: '/api/device' })
  await app.register(childStatusRoutes, { prefix: '/api' })
  await app.register(deviceStatusRoutes, { prefix: '/api/device' })
  await app.register(appsRoutes, { prefix: '/api' })
  await app.register(deviceAppsRoutes, { prefix: '/api/device' })
  await app.register(locationRoutes, { prefix: '/api' })
  await app.register(deviceLocationRoutes, { prefix: '/api/device' })
  await app.register(mapRoutes, { prefix: '/api' })
  await app.register(sosRoutes, { prefix: '/api' })
  await app.register(deviceSosRoutes, { prefix: '/api/device' })
  await app.register(otaRoutes, { prefix: '/api/ota' })

  // APK de l'app enfant (NAR-165) : lu une fois au démarrage, servi tel quel, sans
  // session (Android le télécharge pendant le provisionnement par QR). L'intégrité
  // est garantie par la somme du certificat de signature portée par le QR.
  // En mémoire (quelques Mo) : servi sans accès disque ni chemin fourni par le visiteur.
  const childApk = await readFile(join(config.downloadsDir, 'akaiky-enfant.apk')).catch(() => null)
  const apkTag = childApk && `"${createHash('sha256').update(childApk).digest('base64url')}"`
  // QR qui pointerait vers ce serveur sans l'APK attendu : refusé (routes/devices.js).
  // APK absent, ou empreinte de son certificat (écrite par la release) différente de
  // DEVICE_APK_SIGNATURE_SHA256 : Android refuserait l'installation sur le téléphone.
  const apkCert = (await readFile(join(config.downloadsDir, 'akaiky-enfant.cert-sha256'), 'utf8').catch(() => '')).trim()
  const hosts = new Set([config.origin, ...config.extraOrigins].map((o) => new URL(o).host.toLowerCase()))
  const apkUrl = config.deviceApk ? new URL(config.deviceApk.url) : null
  const servedHere = Boolean(apkUrl && hosts.has(apkUrl.host.toLowerCase()) && apkUrl.pathname === '/downloads/akaiky-enfant.apk')
  const apkProblem = !servedHere ? null
    : !childApk ? 'downloads/akaiky-enfant.apk manque à l’image'
    : apkCert !== config.deviceApk.signatureChecksum ? 'l’empreinte du certificat de l’APK embarqué diffère de DEVICE_APK_SIGNATURE_SHA256'
    : null
  app.decorate('childApkMissing', Boolean(apkProblem))
  if (apkProblem) app.log.error(`DEVICE_APK_URL désigne ce serveur, mais ${apkProblem} : aucun QR ne sera émis (NOSYHOST.md § 6).`)
  // Mise à jour annoncée aux téléphones (NAR-170) : versionCode configuré, SHA-256 du fichier
  // calculé ici sur l'APK servi par ce serveur (sinon DEVICE_APK_SHA256). Le téléphone vérifie
  // aussi le paquet, la version et le certificat ; un doute ici n'annonce rien.
  app.decorate('childApkUpdate', childApkUpdate({ config, servedHere, apkProblem, childApk, versionFile: (await readFile(join(config.downloadsDir, 'akaiky-enfant.version-code'), 'utf8').catch(() => '')).trim(), log: app.log }))
  // Hors /api, donc hors du limiteur global : le sien, qui ne compte que les envois complets.
  const apkLimit = createLimiter({ max: 30, windowMs: 15 * 60000 })
  const fresh = (header) => typeof header === 'string' && header.split(',').some((t) => { const v = t.trim().replace(/^W\//, ''); return v === '*' || v === apkTag })
  app.get('/downloads/akaiky-enfant.apk', async (req, reply) => {
    if (!childApk) return reply.code(404).type('text/plain; charset=utf-8').send('Introuvable')
    reply.header('etag', apkTag).header('cache-control', 'no-cache')
    if (fresh(req.headers['if-none-match'])) return reply.code(304).send()
    if (req.method === 'GET' && !apkLimit(rateLimitKey(req.ip))) return reply.code(429).header('retry-after', '900').type('text/plain; charset=utf-8').send('Trop de téléchargements.')
    return reply
      .type('application/vnd.android.package-archive')
      .header('content-disposition', 'attachment; filename="akaiky-enfant.apk"')
      .send(childApk)
  })

  const files = await loadStatic(config.staticDir)
  app.setNotFoundHandler(async (req, reply) => {
    if (req.url.startsWith('/api/') || !['GET', 'HEAD'].includes(req.method)) {
      return reply.code(404).send({ error: 'Introuvable.' })
    }
    let path
    try { path = decodeURIComponent(req.url.split('?')[0]) } catch { return reply.code(400).send({ error: 'Adresse invalide.' }) }
    let body = files.get(path)
    let file = path
    if (!body) {
      // Route de l'application (SPA) : index.html. Un fichier manquant garde son 404.
      if (extname(path)) return reply.code(404).type('text/plain; charset=utf-8').send('Introuvable')
      body = files.get('/index.html'); file = '/index.html'
      if (!body) return reply.code(404).send('Introuvable')
    }
    return reply
      .type(TYPES[extname(file)])
      .header('cache-control', file.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache')
      .send(body)
  })

  return app
}

// Bloc `apk` de /api/device/config (NAR-170), ou null : rien à annoncer, ou une incohérence
// (journalisée) qui pourrait faire télécharger un fichier que le téléphone refuserait.
function childApkUpdate({ config, servedHere, apkProblem, childApk, versionFile, log }) {
  const apk = config.deviceApk
  if (!apk?.versionCode) return null
  const embedded = servedHere && childApk ? createHash('sha256').update(childApk).digest('hex') : null
  const problem = apkProblem ? apkProblem
    : servedHere && !embedded ? 'APK absent de l’image'
    : !servedHere && !apk.sha256 ? 'DEVICE_APK_SHA256 manque (APK servi ailleurs)'
    : embedded && apk.sha256 && apk.sha256 !== embedded ? 'DEVICE_APK_SHA256 diffère de l’APK embarqué'
    // Version de l'APK embarqué inconnue : un écart ferait télécharger en boucle un fichier refusé.
    : servedHere && !versionFile ? 'downloads/akaiky-enfant.version-code manque à l’image'
    : servedHere && versionFile !== String(apk.versionCode) ? `DEVICE_APK_VERSION_CODE (${apk.versionCode}) diffère de l’APK embarqué (${versionFile})`
    : null
  if (problem) { log.error(`Mise à jour de l’app enfant non annoncée : ${problem} (NOSYHOST.md § 6).`); return null }
  return { versionCode: apk.versionCode, url: apk.url, sha256: embedded ?? apk.sha256 }
}
