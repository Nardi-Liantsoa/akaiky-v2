import pg from 'pg'
import { PUSH_EVERY_MS, runPushWorker } from './push.js'
import { runConfigWake } from './config-wake.js'
import { PRESENCE_WATCH_EVERY_MS, SILENT_EVERY_MS, runBatteryWatch, runPresenceWatch, runSilentWatch } from './device-status.js'
import { FLUSH_EVERY_MS } from './presence.js'

// Tâches planifiées (NAR-153). La purge à échéance tourne au démarrage puis toutes les
// heures ; la fonction SQL purge_expired() (016_retention.sql) décide si un tour est dû
// (au plus un toutes les 20 heures, une seule instance à la fois) et applique les durées
// de conservation, fixées dans la base. Un échec est journalisé et retenté à l'heure
// suivante ; il n'arrête jamais l'API.
export const RETENTION_EVERY_MS = 60 * 60_000

// Client dédié : la purge peut dépasser le statement_timeout de 15 s du pool (db.js) ;
// elle a droit à 10 minutes, rendues au pool une fois finie.
export async function runRetention(db, log) {
  let client
  try {
    client = await db.connect()
    await client.query("SET statement_timeout = '10min'")
    const { rows: [row] } = await client.query('SELECT purge_expired() AS result')
    await client.query('RESET statement_timeout')
    if (row.result) log.info({ retention: row.result }, 'purge à échéance')
    client.release()
    return row.result
  } catch (e) {
    // Connexion dans un état douteux (délai réglé à 10 min) : détruite, pas rendue.
    client?.release(e)
    log.error({ err: e.message }, 'purge à échéance en échec')
    return null
  }
}

// File des notifications push (NAR-141) : un tour toutes les 10 s, jamais deux à la fois
// ici (FOR UPDATE SKIP LOCKED entre instances). Un échec est journalisé, retenté au tour suivant.
export async function runPush(db, provider, config, log) {
  try {
    const summary = await runPushWorker(db, provider, config, log)
    if (summary.claimed) log.info({ push: summary }, 'notifications push')
    return summary
  } catch (e) {
    log.error({ err: e.message }, 'file push en échec')
    return null
  }
}

// Réveils `config` des enfants dont la configuration a changé (NAR-218), avant l'envoi de la file.
export async function runConfig(db, log) {
  try {
    const r = await runConfigWake(db, { log })
    if (r?.woken || r?.failed) log.info({ configWake: r }, 'réveils de configuration')
    return r
  } catch (e) {
    log.error({ err: e.message }, 'réveils de configuration en échec')
    return null
  }
}

// Téléphones silencieux (NAR-147) : toutes les 5 minutes, une alerte par téléphone sans
// signal depuis 60 minutes (une instance à la fois, verrou consultatif dans runSilentWatch).
export async function runSilent(db, log) {
  try {
    const opened = await runSilentWatch(db)
    if (opened) log.info({ silent: opened }, 'téléphones silencieux')
    return opened
  } catch (e) {
    log.error({ err: e.message }, 'veille des téléphones en échec')
    return null
  } finally {
    await runBattery(db, log)
  }
}

// Batterie faible retenue par la pause d'une heure, toujours basse à sa fin (NAR-260) : même
// tour que la veille « silence », jamais empêchée par son échec.
export async function runBattery(db, log) {
  try {
    const opened = await runBatteryWatch(db)
    if (opened) log.info({ batteryLow: opened }, 'batteries faibles après la pause')
    return opened
  } catch (e) {
    log.error({ err: e.message }, 'veille de la batterie en échec')
    return null
  }
}

// Mode simple (NAR-316) : pings écrits par lots toutes les 60 s ; veille « injoignable » toutes les 30 s,
// seulement une fois un lot complet écrit depuis le démarrage (jamais de fausse alerte après un
// redémarrage). Chacune n'échoue jamais l'autre.
export async function runPresenceFlush(presence, log) {
  try { await presence.flush() } catch (e) { log.error({ err: e.message }, 'écriture des présences en échec') }
}
export async function runPresence(db, presence, log) {
  if (!presence.ready()) return null
  try {
    const ids = await runPresenceWatch(db)
    if (ids?.length) {
      presence.noteAlerted(ids)
      log.info({ unreachable: ids.length }, 'téléphones injoignables')
    }
    return ids
  } catch (e) {
    log.error({ err: e.message }, 'veille de présence en échec')
    return null
  }
}

// Un tour au démarrage puis toutes les `ms` (sauté si le précédent tourne encore). `kick()` en lance
// un tout de suite ; pendant un tour, il en demande un autre juste après (jamais deux tours en
// parallèle, jamais un réveil perdu).
function every(ms, run) {
  let running = null
  let again = false
  let stopped = false
  const tick = (kicked = false) => {
    if (stopped) return
    if (running) { if (kicked) again = true; return }
    running = run().finally(() => {
      running = null
      if (again) { again = false; tick(true) }
    })
  }
  tick()
  const timer = setInterval(() => tick(), ms)
  timer.unref()
  const stop = async () => {
    stopped = true
    clearInterval(timer)
    while (running) await running
  }
  return Object.assign(stop, { kick: () => tick(true) })
}

// Écoute du canal `akaiky_push` (NAR-218) : une ligne mise en file ou une configuration d'enfant
// modifiée, dans n'importe quelle instance, lance aussitôt un tour ici (sans attendre les 10 s).
// Client dédié, hors du pool de l'API (il le garderait pour toujours), keepalive TCP ; connexion
// perdue (erreur, fin, ou vérification périodique en échec : coupure silencieuse d'un équipement
// réseau) : relancée après `retryMs`, puis un tour tout de suite (rattrape ce qui a pu passer pendant
// la coupure). Le tour de 10 s reste le filet.
export const LISTEN_RETRY_MS = 5_000
export const LISTEN_CHECK_MS = 60_000
// Connexion et vérification bornées : une base muette ne bloque ni l'écoute ni l'arrêt (SIGTERM).
const LISTEN_TIMEOUT_MS = 5_000
export function listenPush(db, log, onKick, { retryMs = LISTEN_RETRY_MS, checkMs = LISTEN_CHECK_MS, connectionString = db.options?.connectionString } = {}) {
  let client = null
  let connecting = null
  let stopped = false
  let timer = null
  const drop = (err) => {
    const c = client
    client = null
    if (c) {
      c.removeAllListeners('notification'); c.removeAllListeners('error'); c.removeAllListeners('end')
      c.on('error', () => {})
      c.end().catch(() => {})
      if (err) log.warn({ err: err.message }, 'écoute des notifications push perdue')
    }
    if (!stopped && !timer) { timer = setTimeout(() => { timer = null; connecting = connect() }, retryMs); timer.unref() }
  }
  const connect = async () => {
    if (stopped || client) return
    const c = new pg.Client({ connectionString, keepAlive: true, keepAliveInitialDelayMillis: 30_000, connectionTimeoutMillis: LISTEN_TIMEOUT_MS, query_timeout: LISTEN_TIMEOUT_MS })
    try {
      c.on('error', (e) => { if (client === c) drop(e) })
      c.on('end', () => { if (client === c) drop(new Error('connexion fermée')) })
      await c.connect()
      await c.query('LISTEN akaiky_push')
      if (stopped) { await c.end().catch(() => {}); return }
      client = c
      c.on('notification', () => onKick())
      onKick()
    } catch (e) {
      c.end().catch(() => {})
      log.warn({ err: e.message }, 'écoute des notifications push impossible')
      drop()
    }
  }
  // Vérification périodique, bornée (query_timeout) : une connexion morte sans erreur ne répond plus.
  let checking = false
  const check = setInterval(() => {
    const c = client
    if (!c || checking) return
    checking = true
    c.query('SELECT 1').catch((e) => { if (client === c) drop(e) }).finally(() => { checking = false })
  }, checkMs)
  check.unref()
  connecting = connect()
  return {
    stop: async () => {
      stopped = true
      clearTimeout(timer)
      clearInterval(check)
      await connecting
      const c = client
      client = null
      if (c) { c.removeAllListeners(); c.on('error', () => {}); await c.end().catch(() => {}) }
    },
    // Tests : coupe la connexion comme une panne réseau silencieuse.
    breakConnection: () => { if (client) drop(new Error('coupure simulée')) },
    connected: () => !!client
  }
}

// Démarre les tâches ; renvoie la fonction d'arrêt (SIGTERM), qui attend la fin des tours en
// cours. Les minuteurs ne retiennent pas le processus. `push` : { provider, config } ; absent,
// la file n'est pas traitée. `watch` : veille des téléphones silencieux (NAR-147).
// `push` : la file est traitée toutes les `pushEveryMs` et à chaque NOTIFY (réveils `config` d'abord,
// puis envoi), `listen: false` coupe l'écoute ; `databaseUrl` : base écoutée (par défaut, celle du pool).
export function startJobs(db, log, { everyMs = RETENTION_EVERY_MS, push = null, pushEveryMs = PUSH_EVERY_MS, silentEveryMs = SILENT_EVERY_MS, watch = true, listen = true, databaseUrl, presence = null } = {}) {
  const stops = [every(everyMs, () => runRetention(db, log))]
  if (watch) stops.push(every(silentEveryMs, () => runSilent(db, log)))
  if (presence) {
    presence.start()
    // Le premier tour du démarrage n'écrit rien (table vide) ; le dernier, à l'arrêt, écrit les pings reçus.
    const flushJob = every(FLUSH_EVERY_MS, () => runPresenceFlush(presence, log))
    presence.onKick(flushJob.kick)
    stops.push(async () => { await flushJob(); await runPresenceFlush(presence, log) })
    if (watch) stops.push(every(PRESENCE_WATCH_EVERY_MS, () => runPresence(db, presence, log)))
  }
  if (push) {
    // La file d'abord (SOS, alertes et messages n'attendent jamais les réveils), puis les réveils
    // `config`, envoyés aussitôt s'il y en a.
    const pushJob = every(pushEveryMs, async () => {
      await runPush(db, push.provider, push.config, log)
      const wake = await runConfig(db, log)
      if (wake?.woken) await runPush(db, push.provider, push.config, log)
    })
    stops.push(pushJob)
    const connectionString = databaseUrl ?? db.options?.connectionString
    if (listen && connectionString) {
      const listener = listenPush(db, log, pushJob.kick, { connectionString })
      stops.unshift(listener.stop)
    } else if (listen) log.error('écoute des notifications push impossible : adresse de la base inconnue (tour de 10 s seulement)')
  }
  return async () => { await Promise.all(stops.map((stop) => stop())) }
}
