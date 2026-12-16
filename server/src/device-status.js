// État du téléphone de l'enfant (NAR-147) : relevés envoyés par le téléphone (batterie,
// réseau, carte SIM) et alertes de la famille.
//
// Règles (une alerte ouverte au plus par téléphone et par type, index unique partiel de
// 020_device_status.sql ; la famille est prévenue à l'ouverture seulement) :
//   battery_low  batterie < 15 % hors charge → ouverte ; ≥ 20 % → fermée (hystérésis :
//                entre 15 et 19 %, rien ne change ; la charge seule ne la ferme pas, elle
//                empêche seulement d'en ouvrir une). Fermée depuis moins de 60 minutes sur
//                ce téléphone : aucune nouvelle alerte ni notification (batterie qui oscille
//                autour du seuil). À la fin de cette pause, la tâche de jobs.js l'ouvre
//                d'après le dernier relevé s'il est encore bas (NAR-260 : le téléphone
//                n'envoie qu'au passage sous 15 %, sinon jusqu'à 15 min de retard) ;
//   sim_absent   carte SIM absente → ouverte ; prête → fermée (verrouillée ou inconnue :
//                rien ne change) ;
//   silent       aucun signal depuis 60 minutes (tâche de jobs.js) → ouverte ; le signal
//                suivant la ferme, sans notification. Seuls les téléphones dont le dernier
//                signal vient de la surveillance native en arrière-plan (background = true,
//                NAR-180) sont surveillés : l'app au premier plan seule s'arrête dès que
//                l'enfant la quitte, ce serait une fausse alerte.
// Un téléphone qui n'a jamais envoyé de signal (status_at NULL) n'est jamais « silencieux ».
import { HttpError } from './lib.js'
import { withTransaction } from './db.js'
import { notifyFamily, notifyMember } from './push.js'

export const BATTERY_LOW = 15
export const BATTERY_OK = 20
export const SILENT_MINUTES = 60
export const BATTERY_COOLDOWN_MINUTES = 60
// Âge maximal du relevé lu par la tâche batterie (NAR-260) : une période du signal natif
// (15 min) plus une marge ; au-delà, le téléphone a pu être branché sans rien envoyer.
export const BATTERY_WATCH_FRESH_MINUTES = 20
export const SILENT_EVERY_MS = 5 * 60_000
export const NETWORKS = ['wifi', 'mobile', 'none', 'unknown']
export const SIM_STATES = ['ready', 'absent', 'locked', 'unknown']
// Relevés détaillés (NAR-313), tous facultatifs : absent = coque antérieure (la valeur gardée ne
// change pas) ; null = relevé indisponible sur ce téléphone (effacé). Jamais le nom du Wi-Fi, jamais
// d'usage par application ; seul texte libre : le nom de l'opérateur, nettoyé et coupé à 40 caractères.
export const CHARGING_SOURCES = ['ac', 'usb', 'wireless']
export const WIFI_QUALITIES = ['good', 'fair', 'weak']
export const MOBILE_GENS = ['2G', '3G', '4G', '5G']
export const RINGER_MODES = ['normal', 'vibrate', 'silent']
// Stockage : 1 Po au plus (bien au-delà de tout téléphone), entier d'octets.
export const STORAGE_MAX_BYTES = 2 ** 50
// Deux signaux séparés de plus de 20 minutes (période de 15 min et sa marge) : un trou (`gap`).
export const GAP_MINUTES = 20
const EXTRA = {
  chargingSource: 'charging_source', batteryFull: 'battery_full', wifiQuality: 'wifi_quality', carrier: 'carrier',
  mobileGen: 'mobile_gen', signalBars: 'signal_bars', ringerMode: 'ringer_mode', airplaneMode: 'airplane_mode',
  storageFreeBytes: 'storage_free_bytes', storageTotalBytes: 'storage_total_bytes', powerSaver: 'power_saver',
  locationEnabled: 'location_enabled'
}
const FIELDS = ['batteryPct', 'charging', 'network', 'simState', 'background', 'protection', ...Object.keys(EXTRA), 'appVersion', 'osVersion']
// Mode du verrou (NAR-316) : 'full' (Device Owner) ou 'partial' (mode simple). Absent : inchangé.
export const PROTECTIONS = ['full', 'partial']
// Mode simple : un téléphone muet depuis 2 minutes est « injoignable » (veille de jobs.js, toutes les 30 s).
export const UNREACHABLE_SECONDS = 120
export const PRESENCE_WATCH_EVERY_MS = 30_000
// Batterie au dernier relevé à 3 % ou moins : « batterie vide probable » dans la notification.
export const UNREACHABLE_BATTERY_PCT = 3
// Même nettoyage que les versions de l'appairage (routes/devices.js) ; l'opérateur garde aussi « & ».
const cleanText = (v, max) => v.replace(/[^\p{L}\p{N} ._()+&'/-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, max) || null

// Corps du signal, vérifié champ par champ : les quatre champs exigés, `background`
// facultatif (faux par défaut), rien d'autre (aucun identifiant de téléphone ni d'enfant :
// ils viennent de la session). Batterie et charge peuvent être inconnues (null), le réseau
// et la carte SIM 'unknown'.
export function parseHeartbeat(b) {
  const invalid = (field) => new HttpError(400, `${field} invalide.`, 'invalid_heartbeat')
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw new HttpError(400, 'Requête invalide.', 'invalid_heartbeat')
  const unknown = Object.keys(b).filter((k) => !FIELDS.includes(k))
  if (unknown.length) throw new HttpError(400, `Champ non accepté : ${unknown.join(', ')}`, 'invalid_heartbeat')
  const { batteryPct, charging, network, simState, background = false } = b
  if (batteryPct !== null && !(Number.isInteger(batteryPct) && batteryPct >= 0 && batteryPct <= 100)) throw invalid('batteryPct')
  if (charging !== null && typeof charging !== 'boolean') throw invalid('charging')
  if (!NETWORKS.includes(network)) throw invalid('network')
  if (!SIM_STATES.includes(simState)) throw invalid('simState')
  if (typeof background !== 'boolean') throw invalid('background')
  if ('protection' in b && !PROTECTIONS.includes(b.protection)) throw invalid('protection')
  const extra = {}
  const oneOf = (k, list) => { if (b[k] !== null && !list.includes(b[k])) throw invalid(k) }
  const bool = (k) => { if (b[k] !== null && typeof b[k] !== 'boolean') throw invalid(k) }
  const int = (k, min, max) => { if (b[k] !== null && !(Number.isSafeInteger(b[k]) && b[k] >= min && b[k] <= max)) throw invalid(k) }
  const text = (k, max) => {
    if (b[k] === null) return null
    if (typeof b[k] !== 'string' || b[k].length > 64) throw invalid(k)
    return cleanText(b[k], max)
  }
  for (const k of [...Object.keys(EXTRA), 'appVersion', 'osVersion']) {
    if (!(k in b)) continue
    if (k === 'chargingSource') oneOf(k, CHARGING_SOURCES)
    else if (k === 'wifiQuality') oneOf(k, WIFI_QUALITIES)
    else if (k === 'mobileGen') oneOf(k, MOBILE_GENS)
    else if (k === 'ringerMode') oneOf(k, RINGER_MODES)
    else if (k === 'signalBars') int(k, 0, 4)
    else if (k === 'storageFreeBytes') int(k, 0, STORAGE_MAX_BYTES)
    else if (k === 'storageTotalBytes') int(k, 1, STORAGE_MAX_BYTES)
    else if (['batteryFull', 'airplaneMode', 'powerSaver', 'locationEnabled'].includes(k)) bool(k)
    extra[k] = k === 'carrier' ? text(k, 40) : k === 'appVersion' || k === 'osVersion' ? text(k, 40) : b[k]
  }
  if (Number.isSafeInteger(extra.storageFreeBytes) && Number.isSafeInteger(extra.storageTotalBytes) &&
      extra.storageFreeBytes > extra.storageTotalBytes) throw invalid('storageFreeBytes')
  // Versions : jamais effacées (posées à l'appairage), seulement remplacées.
  for (const k of ['appVersion', 'osVersion']) if (extra[k] === null) delete extra[k]
  return { batteryPct, charging, network, simState, background, protection: b.protection, extra }
}

// Ouvre l'alerte si aucune n'est ouverte pour ce téléphone et ce type ; renvoie vrai si
// elle vient d'être ouverte (la famille est alors prévenue, une seule fois).
async function openAlert(conn, device, kind) {
  const { rowCount } = await conn.query(
    `INSERT INTO device_alerts(family_id, child_id, device_id, kind) VALUES ($1, $2, $3, $4)
     ON CONFLICT (device_id, kind) WHERE closed_at IS NULL DO NOTHING`,
    [device.familyId, device.childId, device.id, kind])
  if (rowCount) await notifyFamily(conn, device.familyId, kind, device.childId)
  return rowCount > 0
}
// Alerte de ce type fermée sur ce téléphone depuis moins de 60 minutes (batterie).
async function recentlyClosed(conn, deviceId, kind) {
  const { rows } = await conn.query(
    `SELECT 1 FROM device_alerts WHERE device_id = $1 AND kind = $2
        AND closed_at > now() - make_interval(mins => $3) LIMIT 1`, [deviceId, kind, BATTERY_COOLDOWN_MINUTES])
  return rows.length > 0
}
const closeAlerts = (conn, deviceId, kinds) => conn.query(
  'UPDATE device_alerts SET closed_at = now() WHERE device_id = $1 AND kind = ANY($2::text[]) AND closed_at IS NULL', [deviceId, kinds])

// Enregistre le signal et applique les règles, en une transaction. `device` : la session
// d'appareil (id, familyId, childId), jamais un identifiant envoyé par le téléphone.
export function applyHeartbeat(db, device, s) {
  return withTransaction(db, async (conn) => {
    // Téléphone verrouillé : deux signaux simultanés (ou la tâche « silence ») passent
    // l'un après l'autre. Révoqué entre-temps : refusé.
    // `background_status` ne fait que passer à vrai : un signal de premier plan (sans
    // `background`) ne lève jamais la surveillance posée par le signal natif (NAR-180),
    // sinon l'app ouverte une fois suffirait à couper l'alerte « silence ». Il ne repart à
    // faux qu'au réappairage : chaque appairage crée une nouvelle ligne child_devices, à faux.
    const { rows: [prev] } = await conn.query(
      `SELECT battery_pct, charging, network, sim_state, status_at, background_status, charging_source, carrier,
              airplane_mode, airplane_since, ringer_mode,
              round(extract(epoch FROM now() - status_at) / 60)::int AS gap_min
         FROM child_devices WHERE id = $1 AND family_id = $2 AND child_id = $3 AND revoked_at IS NULL FOR UPDATE`,
      [device.id, device.familyId, device.childId])
    if (!prev) throw new HttpError(401, 'Session de l’appareil expirée.')
    // Relevés détaillés (NAR-313) : seuls les champs envoyés sont écrits (coque antérieure : rien ne change).
    const extra = s.extra ?? {}
    const sets = []
    const params = [device.id, s.batteryPct, s.charging, s.network, s.simState, s.background]
    for (const [k, col] of [...Object.entries(EXTRA), ['appVersion', 'app_version'], ['osVersion', 'os_version']]) {
      if (!(k in extra)) continue
      params.push(extra[k])
      sets.push(`${col} = $${params.length}`)
    }
    // Mode du verrou (NAR-316) : absent, inchangé. Tout relevé est aussi un signe de vie (présence).
    if (s.protection) { params.push(s.protection); sets.push(`protection = $${params.length}`) }
    sets.push('presence_at = GREATEST(presence_at, now())')
    // Mode avion : depuis la première fois qu'il est vu actif (heure du serveur), effacé dès qu'il est vu coupé.
    if ('airplaneMode' in extra) {
      sets.push(extra.airplaneMode === true ? 'airplane_since = COALESCE(CASE WHEN airplane_mode THEN airplane_since END, now())'
        : extra.airplaneMode === false ? 'airplane_since = NULL' : 'airplane_since = airplane_since')
    }
    await conn.query(
      `UPDATE child_devices SET battery_pct = $2, charging = $3, network = $4, sim_state = $5, background_status = background_status OR $6, status_at = now()${sets.map((x) => `, ${x}`).join('')}
        WHERE id = $1`, params)
    await recordEvents(conn, device, prev, s)
    const opened = []
    const close = ['silent', 'unreachable']
    if (s.batteryPct !== null && s.batteryPct < BATTERY_LOW && s.charging !== true) {
      if (!await recentlyClosed(conn, device.id, 'battery_low') && await openAlert(conn, device, 'battery_low')) opened.push('battery_low')
    } else if (s.batteryPct !== null && s.batteryPct >= BATTERY_OK) close.push('battery_low')
    if (s.simState === 'absent') {
      if (await openAlert(conn, device, 'sim_absent')) opened.push('sim_absent')
    } else if (s.simState === 'ready') close.push('sim_absent')
    await closeAlerts(conn, device.id, close)
    await consumeBackOnline(conn, device)
    return opened
  })
}

// Événements de l'état du téléphone (NAR-313), déduits en comparant le signal au précédent (ligne
// verrouillée : deux signaux simultanés passent l'un après l'autre). Une valeur inconnue (null, ou
// absente d'une coque antérieure) ne compte jamais comme un changement. Un repère `seen` par jour de
// Madagascar (« Toujours joignable ? »). `gap` : plus de 20 min depuis le signal précédent, pour un
// téléphone surveillé en arrière-plan seulement (l'app au premier plan seule s'arrête dès que
// l'enfant la quitte : ce ne serait pas un trou).
async function recordEvents(conn, device, prev, s) {
  const extra = s.extra ?? {}
  const events = []
  const add = (kind, detail = {}) => events.push({ kind, ...detail })
  if (prev.status_at && prev.gap_min > GAP_MINUTES && (prev.background_status || s.background)) add('gap', { minutes: prev.gap_min })
  if (prev.charging === false && s.charging === true) add('plugged', { source: extra.chargingSource ?? null })
  if (prev.charging === true && s.charging === false) add('unplugged', { source: prev.charging_source })
  if (prev.battery_pct !== null && prev.battery_pct >= BATTERY_LOW && s.batteryPct !== null && s.batteryPct < BATTERY_LOW && s.charging !== true) {
    add('battery_low', { pct: s.batteryPct })
  }
  const offWifi = ['mobile', 'none']
  if (prev.network === 'wifi' && offWifi.includes(s.network)) add('wifi_lost')
  if (offWifi.includes(prev.network) && s.network === 'wifi') {
    const { rows: [last] } = await conn.query(
      `SELECT kind, round(extract(epoch FROM now() - at) / 60)::int AS min FROM device_status_events
        WHERE device_id = $1 AND kind IN ('wifi_lost', 'wifi_back') AND at > now() - interval '1 day'
        ORDER BY at DESC LIMIT 1`, [device.id])
    add('wifi_back', { minutes: last?.kind === 'wifi_lost' ? last.min : null })
  }
  if (prev.sim_state === 'ready' && s.simState === 'absent') add('sim_removed')
  if (prev.sim_state === 'absent' && s.simState === 'ready') add('sim_back', { carrier: 'carrier' in extra ? extra.carrier : prev.carrier })
  if ('airplaneMode' in extra && typeof prev.airplane_mode === 'boolean' && typeof extra.airplaneMode === 'boolean' && prev.airplane_mode !== extra.airplaneMode) {
    add(extra.airplaneMode ? 'airplane_on' : 'airplane_off')
  }
  if ('ringerMode' in extra && prev.ringer_mode && extra.ringerMode && (prev.ringer_mode === 'silent') !== (extra.ringerMode === 'silent')) {
    add(extra.ringerMode === 'silent' ? 'silent_on' : 'silent_off')
  }
  await conn.query(
    `INSERT INTO device_status_events(family_id, child_id, device_id, kind) VALUES ($1, $2, $3, 'seen')
     ON CONFLICT (device_id, day) WHERE kind = 'seen' DO NOTHING`, [device.familyId, device.childId, device.id])
  for (const e of events) {
    await conn.query(
      `INSERT INTO device_status_events(family_id, child_id, device_id, kind, pct, minutes, carrier, source)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [device.familyId, device.childId, device.id, e.kind, e.pct ?? null, e.minutes ?? null, e.carrier ?? null, e.source ?? null])
  }
}

// « Me prévenir quand il revient » (NAR-311) : le signal d'un téléphone actif de l'enfant consomme
// toutes les demandes posées pour cet enfant (usage unique) et prévient chaque demandeur, lui seul,
// s'il est encore membre (notifyMember). Une demande de plus de BACK_ONLINE_MAX_DAYS jours est
// effacée sans notification.
export const BACK_ONLINE_MAX_DAYS = 7
export async function consumeBackOnline(conn, device) {
  const { rows } = await conn.query(
    `DELETE FROM back_online_watches WHERE child_id = $1 AND family_id = $2
      RETURNING user_id, created_at > now() - make_interval(days => $3) AS fresh`,
    [device.childId, device.familyId, BACK_ONLINE_MAX_DAYS])
  for (const r of rows) if (r.fresh) await notifyMember(conn, device.familyId, r.user_id, 'back_online', device.childId)
}

// Tâche « batterie » (NAR-260, jobs.js, toutes les 5 minutes) : alerte ouverte d'après le
// dernier relevé, pour un téléphone actif dont la batterie était < 15 % hors charge (charge
// inconnue comprise, comme au signal) il y a moins de 20 minutes, sans alerte ouverte ni
// alerte batterie fermée dans les 60 dernières minutes : la pause qui avait retenu le
// signal est finie. Un relevé plus ancien ne décrit plus le téléphone : rien. Verrou
// consultatif à part ; renvoie le nombre d'alertes ouvertes, ou null si le tour est passé.
export function runBatteryWatch(db) {
  return withTransaction(db, async (conn) => {
    const { rows: [lock] } = await conn.query("SELECT pg_try_advisory_xact_lock(hashtext('akaiky:battery')) AS ok")
    if (!lock.ok) return null
    const { rows } = await conn.query(
      `INSERT INTO device_alerts(family_id, child_id, device_id, kind)
       SELECT d.family_id, d.child_id, d.id, 'battery_low' FROM child_devices d
        WHERE d.revoked_at IS NULL AND d.battery_pct IS NOT NULL AND d.battery_pct < $1
          AND d.charging IS DISTINCT FROM true
          AND d.status_at > now() - make_interval(mins => $3)
          AND NOT EXISTS (SELECT 1 FROM device_alerts a WHERE a.device_id = d.id AND a.kind = 'battery_low'
                           AND (a.closed_at IS NULL OR a.closed_at > now() - make_interval(mins => $2)))
        ORDER BY d.id
        -- Signal en cours d'écriture : passé (il applique lui-même la règle).
        FOR UPDATE OF d SKIP LOCKED
       ON CONFLICT (device_id, kind) WHERE closed_at IS NULL DO NOTHING
       RETURNING family_id, child_id`, [BATTERY_LOW, BATTERY_COOLDOWN_MINUTES, BATTERY_WATCH_FRESH_MINUTES])
    for (const r of rows) await notifyFamily(conn, r.family_id, 'battery_low', r.child_id)
    return rows.length
  })
}

// Tâche « silence » (jobs.js, toutes les 5 minutes) : une alerte par téléphone actif,
// surveillé en arrière-plan (background_status), dont le dernier signal date de plus de
// 60 minutes, et qui n'en a pas déjà une ouverte. Une seule instance à la fois (verrou
// consultatif de transaction : une autre instance passe son tour). Renvoie le nombre d'alertes ouvertes, ou null si le tour est passé.
export function runSilentWatch(db) {
  return withTransaction(db, async (conn) => {
    const { rows: [lock] } = await conn.query("SELECT pg_try_advisory_xact_lock(hashtext('akaiky:silent')) AS ok")
    if (!lock.ok) return null
    const { rows } = await conn.query(
      `INSERT INTO device_alerts(family_id, child_id, device_id, kind)
       SELECT d.family_id, d.child_id, d.id, 'silent' FROM child_devices d
        WHERE d.revoked_at IS NULL AND d.status_at IS NOT NULL AND d.background_status
          AND d.status_at < now() - make_interval(mins => $1)
          AND NOT EXISTS (SELECT 1 FROM device_alerts a WHERE a.device_id = d.id AND a.kind = 'silent' AND a.closed_at IS NULL)
        ORDER BY d.id
        -- Signal en cours d'écriture : passé (il ferme l'alerte de toute façon) ; sinon la
        -- ligne verrouillée est relue, jamais d'alerte sur un signal tout juste arrivé.
        FOR UPDATE OF d SKIP LOCKED
       ON CONFLICT (device_id, kind) WHERE closed_at IS NULL DO NOTHING
       RETURNING family_id, child_id`, [SILENT_MINUTES])
    for (const r of rows) await notifyFamily(conn, r.family_id, 'silent', r.child_id)
    return rows.length
  })
}

// Veille « injoignable » (NAR-316, jobs.js, toutes les 30 s) : une alerte par téléphone actif en mode
// simple ('partial') dont le dernier signe de vie (presence_at, écrit par lots) date de plus de 2 minutes,
// sans alerte ouverte. Jamais un téléphone 'full' (Device Owner) ni un téléphone qui n'a jamais donné
// signe de vie. Batterie à 3 % ou moins au dernier relevé : « batterie vide probable ». Une instance à
// la fois (verrou consultatif) ; renvoie les téléphones alertés, ou null si le tour est passé.
export function runPresenceWatch(db) {
  return withTransaction(db, async (conn) => {
    const { rows: [lock] } = await conn.query("SELECT pg_try_advisory_xact_lock(hashtext('akaiky:presence')) AS ok")
    if (!lock.ok) return null
    const { rows } = await conn.query(
      `WITH due AS (
         SELECT d.id, d.family_id, d.child_id, d.battery_pct FROM child_devices d
          WHERE d.revoked_at IS NULL AND d.protection = 'partial' AND d.presence_at IS NOT NULL
            AND d.presence_at < now() - make_interval(secs => $1)
            AND NOT EXISTS (SELECT 1 FROM device_alerts a WHERE a.device_id = d.id AND a.kind = 'unreachable' AND a.closed_at IS NULL)
          ORDER BY d.id
          -- Relevé en cours d'écriture : passé (il ferme l'alerte de toute façon).
          FOR UPDATE OF d SKIP LOCKED
       ), ins AS (
         INSERT INTO device_alerts(family_id, child_id, device_id, kind)
         SELECT family_id, child_id, id, 'unreachable' FROM due
         ON CONFLICT (device_id, kind) WHERE closed_at IS NULL DO NOTHING
         RETURNING device_id
       )
       SELECT due.* FROM due JOIN ins ON ins.device_id = due.id`, [UNREACHABLE_SECONDS])
    for (const r of rows) {
      const event = r.battery_pct !== null && r.battery_pct <= UNREACHABLE_BATTERY_PCT ? 'unreachable_battery' : 'unreachable'
      await notifyFamily(conn, r.family_id, event, r.child_id)
    }
    return rows.map((r) => r.id)
  })
}

// Contournements vus par le téléphone en mode simple (NAR-316), liste fermée.
export const ESCAPE_KINDS = ['unpinned', 'launcher_changed', 'guard_off', 'admin_off', 'power_menu',
  'safe_mode_attempt', 'shutdown', 'unseen_boot', 'permission_lost', 'role_lost']
// Une notification par type et par téléphone en 5 minutes ; chaque contournement reste noté.
export const ESCAPE_NOTIFY_GAP_S = 5 * 60

// Note le contournement (heure du serveur) et prévient la famille aussitôt, sauf si le même type a déjà
// été notifié pour ce téléphone dans les 5 minutes. `device` : la session d'appareil (jamais un
// identifiant envoyé). Ligne du téléphone verrouillée : deux envois simultanés du même type ne
// préviennent qu'une fois. Renvoie { notified }.
export function recordEscape(db, device, kind) {
  return withTransaction(db, async (conn) => {
    const { rows: [d] } = await conn.query(
      'SELECT id FROM child_devices WHERE id = $1 AND family_id = $2 AND child_id = $3 AND revoked_at IS NULL FOR UPDATE',
      [device.id, device.familyId, device.childId])
    if (!d) throw new HttpError(401, 'Session de l’appareil expirée.')
    const { rowCount: recent } = await conn.query(
      `SELECT 1 FROM device_escape_events WHERE device_id = $1 AND kind = $2 AND notified
          AND at > now() - make_interval(secs => $3) LIMIT 1`, [device.id, kind, ESCAPE_NOTIFY_GAP_S])
    const notified = recent === 0
    await conn.query(
      `INSERT INTO device_escape_events(family_id, child_id, device_id, kind, notified) VALUES ($1, $2, $3, $4, $5)`,
      [device.familyId, device.childId, device.id, kind, notified])
    if (notified) await notifyFamily(conn, device.familyId, `escape_${kind}`, device.childId)
    return { notified }
  })
}
