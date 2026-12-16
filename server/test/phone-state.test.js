// État détaillé du téléphone (NAR-313) : relevés facultatifs du signal, événements déduits par le
// serveur, « Aujourd'hui » (phone-events) et « Toujours joignable ? » (phone-days).
import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { startDb, startApp, call, native, newUser, tokenIn } from './helpers.js'
import { runRetention } from '../src/jobs.js'

const APK = { DEVICE_APK_URL: 'https://akaiky.test/downloads/akaiky-enfant.apk', DEVICE_APK_SIGNATURE_SHA256: 'A'.repeat(43) }
let dbh, ctx
before(async () => { dbh = await startDb(); ctx = await startApp(dbh.url, { API_RATE_LIMIT: '100000', INVITATION_EMAILS_PER_HOUR: '100000', ...APK }) })
after(async () => { await ctx.close(); dbh.stop() })

const BUNDLE = 'android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE'
const silent = { info() {}, warn() {}, error() {} }
const OK = { batteryPct: 80, charging: false, network: 'wifi', simState: 'ready' }
const FULL = {
  chargingSource: null, batteryFull: false, wifiQuality: 'good', carrier: 'Telma', mobileGen: '4G', signalBars: 3,
  ringerMode: 'normal', airplaneMode: false, storageFreeBytes: 3e9, storageTotalBytes: 32e9, powerSaver: false,
  locationEnabled: true, appVersion: '1.4.2', osVersion: '14'
}
const beat = (device, body) => native(ctx.app, 'POST', '/api/device/heartbeat', { token: device.accessToken, body })
const status = (u, childId) => call(ctx.app, 'GET', `/api/children/${childId}/status`, { cookie: u.cookie })
const events = (u, childId, qs = '') => call(ctx.app, 'GET', `/api/children/${childId}/phone-events${qs}`, { cookie: u.cookie })
const days = (u, childId, qs = '') => call(ctx.app, 'GET', `/api/children/${childId}/phone-days${qs}`, { cookie: u.cookie })
const kinds = async (u, childId) => (await events(u, childId)).json().events.map((e) => e.kind)
// Recule les horloges du téléphone (signal, événements) de `minutes`.
const age = (deviceId, minutes) => ctx.db.query('UPDATE child_devices SET status_at = now() - make_interval(mins => $2) WHERE id = $1', [deviceId, minutes])

async function join(owner, role) {
  const guest = await newUser(ctx)
  await call(ctx.app, 'POST', '/api/families/me/invitations', { cookie: owner.cookie, body: { email: guest.email, role } })
  const token = tokenIn(ctx.sent.findLast((m) => m.to === guest.email && m.text.includes('#invite=')), 'invite')
  await call(ctx.app, 'POST', '/api/invitations/accept', { cookie: guest.cookie, body: { token } })
  return guest
}
async function familyWithChild() {
  const owner = await newUser(ctx)
  await call(ctx.app, 'POST', '/api/families', { cookie: owner.cookie, body: { name: 'Famille' } })
  const kid = (await call(ctx.app, 'POST', '/api/children', { cookie: owner.cookie, body: { parentalConsent: true, firstName: 'Fy' } })).json()
  const qr = await call(ctx.app, 'POST', `/api/children/${kid.id}/pairing`, { cookie: owner.cookie })
  const res = await native(ctx.app, 'POST', '/api/device/pair', { body: { token: qr.json().provisioning[BUNDLE]['akaiky.pairing'], model: 'Pixel 3a', appVersion: '1.0' } })
  assert.equal(res.statusCode, 201, res.body)
  return { owner, kid, device: res.json() }
}

test('signal détaillé : relevés gardés et rendus champ par champ ; coque antérieure : rien ne change', async () => {
  const { owner, kid, device } = await familyWithChild()
  const member = await join(owner, 'member')
  assert.equal((await beat(device, { ...OK, ...FULL })).statusCode, 200)
  const d = (await status(member, kid.id)).json().devices[0]
  assert.deepEqual({ ...d, id: undefined, statusAt: undefined, alerts: undefined },
    { id: undefined, statusAt: undefined, alerts: undefined, model: 'Pixel 3a', ...OK, ...FULL, airplaneSince: null, protection: 'full', escapesToday: 0 })
  // Coque antérieure (les quatre champs seuls) : les relevés détaillés restent.
  assert.equal((await beat(device, OK)).statusCode, 200)
  const again = (await status(owner, kid.id)).json().devices[0]
  assert.equal(again.carrier, 'Telma')
  assert.equal(again.storageFreeBytes, 3e9)
  // null explicite : relevé indisponible, effacé ; versions jamais effacées.
  assert.equal((await beat(device, { ...OK, carrier: null, wifiQuality: null, appVersion: null })).statusCode, 200)
  const cleared = (await status(owner, kid.id)).json().devices[0]
  assert.deepEqual([cleared.carrier, cleared.wifiQuality, cleared.appVersion], [null, null, '1.4.2'])
})

test('signal détaillé : schéma strict (valeurs hors liste, bornes, champ inconnu, nom du Wi-Fi refusés)', async () => {
  const { device } = await familyWithChild()
  const bad = [
    { wifiQuality: 'excellent' }, { chargingSource: 'solar' }, { mobileGen: '6G' }, { signalBars: 5 }, { signalBars: 1.5 },
    { ringerMode: 'loud' }, { airplaneMode: 'yes' }, { storageFreeBytes: -1 }, { storageTotalBytes: 0 },
    { storageFreeBytes: 10, storageTotalBytes: 5 }, { storageFreeBytes: 2 ** 51 }, { carrier: 'x'.repeat(65) }, { carrier: 12 },
    { ssid: 'Maison' }, { wifiName: 'Maison' }, { appUsage: [] }, { powerSaver: 1 }, { locationEnabled: 'on' }
  ]
  for (const extra of bad) {
    const r = await beat(device, { ...OK, ...extra })
    assert.equal(r.statusCode, 400, JSON.stringify(extra))
  }
  // Opérateur nettoyé (caractères de contrôle et balises retirés) et coupé à 40.
  assert.equal((await beat(device, { ...OK, carrier: '  Orange <b>MG</b>\u0000 ' })).statusCode, 200)
  const { rows: [row] } = await ctx.db.query('SELECT carrier FROM child_devices WHERE id = $1', [device.device.id])
  assert.equal(row.carrier, 'Orange bMG/b')
})

test('événements déduits : branché, débranché, batterie faible, Wi-Fi perdu puis revenu, carte SIM, avion, silencieux', async () => {
  const { owner, kid, device } = await familyWithChild()
  // Premier signal : aucune comparaison possible, aucun événement.
  assert.equal((await beat(device, { ...OK, ...FULL })).statusCode, 200)
  assert.deepEqual(await kinds(owner, kid.id), [])
  await beat(device, { ...OK, ...FULL, batteryPct: 11 })
  await beat(device, { ...OK, ...FULL, batteryPct: 11, charging: true, chargingSource: 'ac' })
  await beat(device, { ...OK, ...FULL, batteryPct: 40, charging: false })
  await beat(device, { ...OK, ...FULL, network: 'mobile' })
  await ctx.db.query(`UPDATE device_status_events SET at = at - interval '38 minutes' WHERE device_id = $1 AND kind = 'wifi_lost'`, [device.device.id])
  await beat(device, { ...OK, ...FULL, network: 'wifi' })
  await beat(device, { ...OK, ...FULL, simState: 'absent' })
  await beat(device, { ...OK, ...FULL, simState: 'ready', carrier: 'Orange MG' })
  await beat(device, { ...OK, ...FULL, airplaneMode: true })
  await beat(device, { ...OK, ...FULL, airplaneMode: false })
  await beat(device, { ...OK, ...FULL, ringerMode: 'vibrate' })
  await beat(device, { ...OK, ...FULL, ringerMode: 'silent' })
  await beat(device, { ...OK, ...FULL, ringerMode: 'normal' })
  // (wifi_lost reculé de 38 min : le plus ancien.)
  // Valeur inconnue : jamais un changement.
  await beat(device, { ...OK, ...FULL, ringerMode: null, airplaneMode: null, network: 'unknown', simState: 'unknown' })
  await beat(device, { ...OK, ...FULL })
  const res = await events(owner, kid.id)
  assert.equal(res.statusCode, 200, res.body)
  const list = res.json().events
  assert.deepEqual(list.map((e) => e.kind), ['silent_off', 'silent_on', 'airplane_off', 'airplane_on', 'sim_back', 'sim_removed', 'wifi_back', 'unplugged', 'plugged', 'battery_low', 'wifi_lost'])
  const by = (k) => list.find((e) => e.kind === k)
  assert.equal(by('battery_low').pct, 11)
  assert.equal(by('plugged').source, 'ac')
  assert.equal(by('wifi_back').minutes, 38)
  assert.equal(by('sim_back').carrier, 'Orange MG')
  assert.deepEqual(Object.keys(list[0]).sort(), ['at', 'carrier', 'kind', 'minutes', 'pct', 'source'])
})

test('mode avion : « depuis » à l\'heure du serveur, gardé tant qu\'il reste actif, effacé à la sortie', async () => {
  const { owner, kid, device } = await familyWithChild()
  await beat(device, { ...OK, ...FULL, airplaneMode: true })
  await ctx.db.query(`UPDATE child_devices SET airplane_since = now() - interval '1 hour' WHERE id = $1`, [device.device.id])
  await beat(device, { ...OK, ...FULL, airplaneMode: true })
  const since = Date.parse((await status(owner, kid.id)).json().devices[0].airplaneSince)
  assert.ok(Math.abs(Date.now() - 3_600_000 - since) < 60_000)
  await beat(device, { ...OK, ...FULL, airplaneMode: false })
  assert.equal((await status(owner, kid.id)).json().devices[0].airplaneSince, null)
})

test('trou de plus de 20 min : `gap` pour un téléphone surveillé en arrière-plan seulement', async () => {
  const { owner, kid, device } = await familyWithChild()
  await beat(device, OK)
  await age(device.device.id, 40)
  await beat(device, OK)
  assert.deepEqual(await kinds(owner, kid.id), [], 'premier plan seul : pas de trou')
  await beat(device, { ...OK, background: true })
  await age(device.device.id, 38)
  await beat(device, { ...OK, background: true })
  await age(device.device.id, 10)
  await beat(device, { ...OK, background: true })
  const list = (await events(owner, kid.id)).json().events
  assert.deepEqual(list.map((e) => [e.kind, e.minutes]), [['gap', 38]])
})

test('phone-events : paramètres, isolation, jour choisi', async () => {
  const { owner, kid, device } = await familyWithChild()
  const other = await familyWithChild()
  await beat(device, OK)
  await beat(device, { ...OK, charging: true })
  assert.equal((await events(other.owner, kid.id)).statusCode, 404, 'autre famille')
  assert.equal((await events(owner, other.kid.id)).statusCode, 404)
  for (const qs of ['?day=hier', '?day=2026-02-31', '?day=2000-01-01', '?from=today', '?day=today&x=1']) {
    assert.equal((await events(owner, kid.id, qs)).statusCode, 400, qs)
  }
  const today = (await events(owner, kid.id, '?day=today')).json()
  assert.deepEqual(today.events.map((e) => e.kind), ['plugged'])
  const yesterday = new Date(Date.parse(`${today.day}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10)
  assert.deepEqual((await events(owner, kid.id, `?day=${yesterday}`)).json(), { day: yesterday, events: [], escapes: [] })
  assert.equal((await events(owner, kid.id, `?day=${today.day}`)).json().events.length, 1)
  // Le repère « seen » n'est jamais rendu.
  const { rows } = await ctx.db.query(`SELECT count(*)::int AS n FROM device_status_events WHERE device_id = $1 AND kind = 'seen'`, [device.device.id])
  assert.equal(rows[0].n, 1, 'un repère par jour')
})

test('phone-days : 12 jours, none avant l\'appairage ou le premier signal, silent sans signal, gaps (trou ou alerte silence), reachable', async () => {
  const { owner, kid, device } = await familyWithChild()
  const other = await familyWithChild()
  assert.equal((await days(other.owner, kid.id)).statusCode, 404)
  assert.equal((await days(owner, kid.id, '?n=30')).statusCode, 400)
  const id = device.device.id
  // Relié il y a 5 jours (heure de Madagascar) ; signaux il y a 4 jours (avec un trou), 3 jours, aujourd'hui.
  await ctx.db.query(`UPDATE child_devices SET created_at = now() - interval '5 days' WHERE id = $1`, [id])
  const mark = (kind, daysAgo) => ctx.db.query(
    `INSERT INTO device_status_events(family_id, child_id, device_id, kind, at, day, minutes)
     SELECT family_id, child_id, id, $2, now() - make_interval(days => $3), ((now() - make_interval(days => $3)) AT TIME ZONE 'Indian/Antananarivo')::date,
            CASE WHEN $2 = 'gap' THEN 40 END FROM child_devices WHERE id = $1`, [id, kind, daysAgo])
  await mark('seen', 4)
  await mark('gap', 4)
  await mark('seen', 3)
  await ctx.db.query(
    `INSERT INTO device_alerts(family_id, child_id, device_id, kind, opened_at, closed_at)
     SELECT family_id, child_id, id, 'silent', now() - interval '3 days', now() - interval '3 days' + interval '1 minute' FROM child_devices WHERE id = $1`, [id])
  await beat(device, OK)
  const res = await days(owner, kid.id)
  assert.equal(res.statusCode, 200, res.body)
  const list = res.json().days
  assert.equal(list.length, 12)
  const states = list.map((d) => d.state)
  // Jours -11 à -6 : pas encore relié ; -5 : relié, avant le premier signal noté (aucune donnée) ; -4 : trou ;
  // -3 : signal et alerte silence d'une minute (coupure, pas muet) ; -2, -1 : aucun signal ; aujourd'hui : joignable.
  assert.deepEqual(states.slice(0, 6), ['none', 'none', 'none', 'none', 'none', 'none'])
  assert.deepEqual(states.slice(6), ['none', 'gaps', 'gaps', 'silent', 'silent', 'reachable'])
  assert.match(list[11].day, /^\d{4}-\d{2}-\d{2}$/)
})

test('phone-days : téléphone relié qui n\'a jamais envoyé de signal, muet chaque jour depuis l\'appairage', async () => {
  const { owner, kid, device } = await familyWithChild()
  await ctx.db.query(`UPDATE child_devices SET created_at = now() - interval '2 days' WHERE id = $1`, [device.device.id])
  const states = (await days(owner, kid.id)).json().days.map((d) => d.state)
  assert.deepEqual(states.slice(8), ['none', 'silent', 'silent', 'silent'])
})

test('rétention : événements de plus de 30 jours purgés, les autres gardés', async () => {
  const { device } = await familyWithChild()
  const insert = async (days) => (await ctx.db.query(
    `INSERT INTO device_status_events(family_id, child_id, device_id, kind, at)
     SELECT family_id, child_id, id, 'plugged', now() - make_interval(days => $2) FROM child_devices WHERE id = $1 RETURNING id`, [device.device.id, days])).rows[0].id
  const old = await insert(31), kept = await insert(29)
  await ctx.db.query(`UPDATE job_runs SET started_at = NULL WHERE job = 'retention'`)
  const result = await runRetention(ctx.db, silent)
  assert.ok(result.statusEvents >= 1, JSON.stringify(result))
  const left = (await ctx.db.query('SELECT id FROM device_status_events WHERE id = ANY($1::uuid[])', [[old, kept]])).rows.map((r) => r.id)
  assert.deepEqual(left, [kept])
})
