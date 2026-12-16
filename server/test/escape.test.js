// Mode simple (NAR-316) : contournements vus par le téléphone, notés et notifiés aussitôt.
import test, { before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { startDb, startApp, call, native, newUser } from './helpers.js'
import { ESCAPE_KINDS } from '../src/device-status.js'
import { ESCAPE_MAX } from '../src/routes/device-status.js'
import { buildPayload } from '../src/push-texts.js'

const APK = { DEVICE_APK_URL: 'https://akaiky.test/downloads/akaiky-enfant.apk', DEVICE_APK_SIGNATURE_SHA256: 'A'.repeat(43) }
const BUNDLE = 'android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE'
let dbh, ctx
before(async () => { dbh = await startDb(); ctx = await startApp(dbh.url, { API_RATE_LIMIT: '1000000', ...APK }) })
after(async () => { await ctx.close(); dbh.stop() })
beforeEach(async () => { await ctx.db.query('DELETE FROM push_outbox') })

const escape = (device, body) => native(ctx.app, 'POST', '/api/device/escape', { token: device.accessToken, body })
const events = async (childId) => (await ctx.db.query('SELECT kind, notified, family_id::text, device_id::text FROM device_escape_events WHERE child_id = $1 ORDER BY at, id', [childId])).rows
const outbox = async () => (await ctx.db.query("SELECT event, ref::text, owner_key FROM push_outbox WHERE event LIKE 'escape_%' ORDER BY created_at")).rows

async function familyWithDevice(firstName = 'Fy') {
  const owner = await newUser(ctx)
  await call(ctx.app, 'POST', '/api/families', { cookie: owner.cookie, body: { name: 'Famille' } })
  const kid = (await call(ctx.app, 'POST', '/api/children', { cookie: owner.cookie, body: { parentalConsent: true, firstName } })).json()
  await call(ctx.app, 'PUT', '/api/push/token', { cookie: owner.cookie, body: { token: `fcm-${randomUUID()}`, platform: 'android', lang: 'fr' } })
  const qr = await call(ctx.app, 'POST', `/api/children/${kid.id}/pairing`, { cookie: owner.cookie })
  const res = await native(ctx.app, 'POST', '/api/device/pair', { body: { token: qr.json().provisioning[BUNDLE]['akaiky.pairing'], model: 'Pixel 3a' } })
  assert.equal(res.statusCode, 201, res.body)
  const id = (await ctx.db.query('SELECT id FROM child_devices WHERE child_id = $1', [kid.id])).rows[0].id
  return { owner, kid, device: res.json(), id }
}

test('contournement : noté, en file de notifications en moins de 500 ms, une seule notification par type en 5 min', async () => {
  const { kid } = await familyWithDevice()
  const f = await familyWithDevice('Rasoa')
  const t0 = performance.now()
  const r = await escape(f.device, { kind: 'unpinned' })
  const ms = performance.now() - t0
  assert.equal(r.statusCode, 200, r.body)
  assert.deepEqual(r.json(), { ok: true, notified: true })
  assert.ok(ms < 500, `en file en ${ms.toFixed(0)} ms`)
  assert.deepEqual(await outbox(), [{ event: 'escape_unpinned', ref: f.kid.id, owner_key: `user:${f.owner.id}:escape` }])
  assert.deepEqual((await escape(f.device, { kind: 'unpinned' })).json(), { ok: true, notified: false }, 'même type en 5 min : noté sans notification')
  assert.deepEqual((await escape(f.device, { kind: 'power_menu' })).json(), { ok: true, notified: true }, 'autre type : notifié')
  assert.deepEqual((await events(f.kid.id)).map((e) => [e.kind, e.notified, e.device_id]), [['unpinned', true, f.id], ['unpinned', false, f.id], ['power_menu', true, f.id]])
  // Cinq minutes plus tard : de nouveau notifié.
  await ctx.db.query("UPDATE device_escape_events SET at = at - interval '6 minutes' WHERE child_id = $1", [f.kid.id])
  assert.equal((await escape(f.device, { kind: 'unpinned' })).json().notified, true)
  // Un téléphone n'écrit jamais pour un autre : rien chez la première famille.
  assert.deepEqual(await events(kid.id), [])
})

test('type inconnu, champ inconnu, corps absent : 400 ; chaque type connu accepté', async () => {
  const { device, kid } = await familyWithDevice()
  assert.equal((await escape(device, { kind: 'jailbreak' })).statusCode, 400)
  assert.equal((await escape(device, { kind: 'unpinned', childId: kid.id })).statusCode, 400)
  assert.equal((await escape(device, {})).statusCode, 400)
  for (const kind of ESCAPE_KINDS) assert.equal((await escape(device, { kind })).statusCode, 200, kind)
})

test('jeton « signal de vie » accepté ; téléphone révoqué refusé ; session de compte refusée', async () => {
  const { owner, device, id } = await familyWithDevice()
  const { token } = (await native(ctx.app, 'POST', '/api/device/heartbeat-token', { token: device.accessToken, body: {} })).json()
  const viaToken = () => ctx.app.inject({ method: 'POST', url: '/api/device/escape', payload: { kind: 'shutdown' }, headers: { authorization: `Heartbeat ${token}` } })
  assert.equal((await viaToken()).statusCode, 200)
  assert.equal((await call(ctx.app, 'POST', '/api/device/escape', { cookie: owner.cookie, body: { kind: 'shutdown' } })).statusCode, 403)
  assert.equal((await call(ctx.app, 'POST', `/api/devices/${id}/revoke`, { cookie: owner.cookie })).statusCode, 200)
  assert.equal((await viaToken()).statusCode, 401)
  assert.equal((await escape(device, { kind: 'shutdown' })).statusCode, 401)
})

test(`plafond : ${ESCAPE_MAX} par heure et par téléphone`, async () => {
  const { device } = await familyWithDevice()
  for (let i = 0; i < ESCAPE_MAX; i++) assert.equal((await escape(device, { kind: 'power_menu' })).statusCode, 200)
  assert.equal((await escape(device, { kind: 'power_menu' })).statusCode, 429)
})

test('textes : prénom seul, trois langues, notification ordinaire privée (pas encore construite par la coque)', () => {
  for (const kind of [...ESCAPE_KINDS.map((k) => `escape_${k}`), 'unreachable', 'unreachable_battery']) {
    for (const lang of ['mg', 'fr', 'en']) {
      const m = buildPayload({ event: kind, ref: randomUUID(), lang, name: 'Fy' })
      assert.ok(m.notification.title.includes('Fy'), `${kind}/${lang}`)
      assert.ok(!/\d+\s?%/.test(m.notification.body), `${kind}/${lang} : jamais de pourcentage`)
      assert.equal(m.android.notification.visibility, 'PRIVATE')
      assert.equal(m.android.notification.channel_id, 'alertes')
    }
  }
})

// Lecture côté parent (NAR-318) : « Aujourd'hui » de « Son téléphone » et badge du mode.
const phoneEvents = (u, childId, qs = '') => call(ctx.app, 'GET', `/api/children/${childId}/phone-events${qs}`, { cookie: u.cookie })
const status = (u, childId) => call(ctx.app, 'GET', `/api/children/${childId}/status`, { cookie: u.cookie })

test('phone-events : contournements du jour, plus récents d\'abord, type et heure seuls ; autre famille 404', async () => {
  const f = await familyWithDevice()
  const other = await familyWithDevice('Rasoa')
  await escape(f.device, { kind: 'unpinned' })
  await escape(f.device, { kind: 'safe_mode_attempt' })
  await escape(other.device, { kind: 'shutdown' })
  // Un contournement d'hier n'apparaît pas dans « today ».
  await ctx.db.query(
    `INSERT INTO device_escape_events(family_id, child_id, device_id, kind, notified, at, day)
     SELECT family_id, child_id, id, 'guard_off', true, now() - interval '1 day', ((now() - interval '1 day') AT TIME ZONE 'Indian/Antananarivo')::date
       FROM child_devices WHERE id = $1`, [f.id])
  const res = await phoneEvents(f.owner, f.kid.id)
  assert.equal(res.statusCode, 200, res.body)
  const { escapes, events: ev } = res.json()
  assert.deepEqual(escapes.map((e) => e.kind), ['safe_mode_attempt', 'unpinned'])
  for (const e of escapes) assert.deepEqual(Object.keys(e).sort(), ['at', 'kind'])
  assert.ok(Array.isArray(ev))
  // Le jour d'hier les rend.
  const yesterday = new Date(Date.parse(`${res.json().day}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10)
  assert.deepEqual((await phoneEvents(f.owner, f.kid.id, `?day=${yesterday}`)).json().escapes.map((e) => e.kind), ['guard_off'])
  // Un membre d'une autre famille ne les lit jamais.
  assert.equal((await phoneEvents(other.owner, f.kid.id)).statusCode, 404)
  assert.deepEqual((await phoneEvents(other.owner, other.kid.id)).json().escapes.map((e) => e.kind), ['shutdown'])
})

test('phone-events : lus par tout membre (contact compris)', async () => {
  const f = await familyWithDevice()
  await escape(f.device, { kind: 'power_menu' })
  const member = await newUser(ctx)
  const familyId = (await ctx.db.query('SELECT family_id FROM children WHERE id = $1', [f.kid.id])).rows[0].family_id
  await ctx.db.query(`INSERT INTO memberships(family_id, user_id, role) VALUES ($1, $2, 'member')`, [familyId, member.id])
  const res = await phoneEvents(member, f.kid.id)
  assert.equal(res.statusCode, 200, res.body)
  assert.deepEqual(res.json().escapes.map((e) => e.kind), ['power_menu'])
})

test('status : mode de protection et nombre de contournements du jour par téléphone', async () => {
  const f = await familyWithDevice()
  let d = (await status(f.owner, f.kid.id)).json().devices[0]
  assert.equal(d.protection, 'full')
  assert.equal(d.escapesToday, 0)
  await ctx.db.query(`UPDATE child_devices SET protection = 'partial' WHERE id = $1`, [f.id])
  await escape(f.device, { kind: 'unpinned' })
  await escape(f.device, { kind: 'unpinned' })
  await escape(f.device, { kind: 'power_menu' })
  d = (await status(f.owner, f.kid.id)).json().devices[0]
  assert.equal(d.protection, 'partial')
  assert.equal(d.escapesToday, 2, 'le menu d\'arrêt refermé n\'est pas une sortie')
})

test('phone-days : une alerte « injoignable » du jour compte comme coupure', async () => {
  const f = await familyWithDevice()
  const beat = await native(ctx.app, 'POST', '/api/device/heartbeat', { token: f.device.accessToken, body: { batteryPct: 80, charging: false, network: 'wifi', simState: 'ready' } })
  assert.equal(beat.statusCode, 200, beat.body)
  const last = async () => (await call(ctx.app, 'GET', `/api/children/${f.kid.id}/phone-days`, { cookie: f.owner.cookie })).json().days.at(-1).state
  assert.equal(await last(), 'reachable')
  await ctx.db.query(
    `INSERT INTO device_alerts(family_id, child_id, device_id, kind, opened_at, closed_at)
     SELECT family_id, child_id, id, 'unreachable', now() - interval '10 minutes', now() FROM child_devices WHERE id = $1`, [f.id])
  assert.equal(await last(), 'gaps')
})
