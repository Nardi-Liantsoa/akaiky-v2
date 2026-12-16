// Mode simple (NAR-316) : ping de 30 s gardé en mémoire et écrit par lots, veille « injoignable » de 2 min.
import test, { before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { startDb, startApp, call, native, newUser } from './helpers.js'
import { createPresence, PING_EVERY_MS } from '../src/presence.js'
import { runPresenceWatch } from '../src/device-status.js'
import { runPresence } from '../src/jobs.js'

const APK = { DEVICE_APK_URL: 'https://akaiky.test/downloads/akaiky-enfant.apk', DEVICE_APK_SIGNATURE_SHA256: 'A'.repeat(43) }
const BUNDLE = 'android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE'
const quiet = { info() {}, warn() {}, error() {} }
let dbh, ctx
before(async () => { dbh = await startDb(); ctx = await startApp(dbh.url, { API_RATE_LIMIT: '1000000', ...APK }) })
after(async () => { await ctx.close(); dbh.stop() })
beforeEach(async () => { await ctx.db.query('DELETE FROM push_outbox') })

const OK = { batteryPct: 80, charging: false, network: 'wifi', simState: 'ready' }
const beat = (device, body) => native(ctx.app, 'POST', '/api/device/heartbeat', { token: device.accessToken, body })
const ping = (device, opts = {}) => native(ctx.app, 'POST', '/api/device/ping', { token: device.accessToken, ...opts })
const heartbeatPing = (token) => ctx.app.inject({ method: 'POST', url: '/api/device/ping', headers: { authorization: `Heartbeat ${token}` } })
const row = async (id) => (await ctx.db.query('SELECT protection, presence_at, last_seen_at FROM child_devices WHERE id = $1', [id])).rows[0]
const alertsOf = async (id) => (await ctx.db.query("SELECT kind, closed_at FROM device_alerts WHERE device_id = $1 AND kind = 'unreachable' ORDER BY opened_at", [id])).rows
const outbox = async () => (await ctx.db.query("SELECT event, ref::text, owner_key FROM push_outbox WHERE event LIKE 'unreachable%' ORDER BY created_at")).rows
const age = (id, seconds) => ctx.db.query(`UPDATE child_devices SET presence_at = now() - make_interval(secs => $2) WHERE id = $1`, [id, seconds])

async function familyWithDevice(firstName = 'Fy') {
  const owner = await newUser(ctx)
  await call(ctx.app, 'POST', '/api/families', { cookie: owner.cookie, body: { name: 'Famille' } })
  const kid = (await call(ctx.app, 'POST', '/api/children', { cookie: owner.cookie, body: { parentalConsent: true, firstName } })).json()
  await call(ctx.app, 'PUT', '/api/push/token', { cookie: owner.cookie, body: { token: `fcm-${randomUUID()}`, platform: 'android', lang: 'fr' } })
  const qr = await call(ctx.app, 'POST', `/api/children/${kid.id}/pairing`, { cookie: owner.cookie })
  const res = await native(ctx.app, 'POST', '/api/device/pair', { body: { token: qr.json().provisioning[BUNDLE]['akaiky.pairing'], model: 'Pixel 3a' } })
  assert.equal(res.statusCode, 201, res.body)
  return { owner, kid, device: res.json() }
}
// Compte les requêtes envoyées au pool (écritures comprises).
function countQueries(db) {
  const orig = db.query.bind(db)
  const seen = []
  db.query = (text, ...rest) => { seen.push(typeof text === 'string' ? text : text.text); return orig(text, ...rest) }
  return { seen, restore: () => { db.query = orig } }
}

test('1 000 pings : aucune écriture en base avant le lot, puis une seule requête au lot', async () => {
  const { kid } = await familyWithDevice()
  const id = (await ctx.db.query('SELECT id FROM child_devices WHERE child_id = $1', [kid.id])).rows[0].id
  const presence = createPresence(ctx.db)
  const ids = [id, ...Array.from({ length: 999 }, () => randomUUID())]
  const spy = countQueries(ctx.db)
  try {
    for (const d of ids) presence.touch(d)
    assert.equal(spy.seen.length, 0, 'aucune requête avant le lot')
    assert.equal(presence.size(), 1000)
    await presence.flush()
    assert.equal(spy.seen.length, 1, 'une seule requête au lot')
    assert.match(spy.seen[0], /UPDATE child_devices/)
  } finally { spy.restore() }
  assert.ok((await row(id)).presence_at, 'présence écrite')
  assert.equal(presence.size(), 0, 'table vidée')
})

test('route du ping : 204, aucune écriture en base (ni présence ni « vu à »), corps refusé, jeton « signal de vie » accepté', async () => {
  const { device } = await familyWithDevice()
  const id = (await ctx.db.query('SELECT id FROM child_devices ORDER BY created_at DESC LIMIT 1')).rows[0].id
  await ctx.db.query("UPDATE child_devices SET last_seen_at = now() - interval '1 hour', presence_at = NULL WHERE id = $1", [id])
  const spy = countQueries(ctx.db)
  let r
  try { r = await ping(device) } finally { spy.restore() }
  assert.equal(r.statusCode, 204, r.body)
  assert.ok(spy.seen.every((q) => /^\s*SELECT/i.test(q) && !/FOR (SHARE|UPDATE)/i.test(q)), `lecture seule : ${spy.seen.join(' | ')}`)
  const after1 = await row(id)
  assert.equal(after1.presence_at, null, 'rien d’écrit avant le lot')
  assert.ok(after1.last_seen_at < new Date(Date.now() - 30 * 60_000), '« vu à » non rafraîchi par le ping')
  await ctx.app.presence.flush()
  assert.ok((await row(id)).presence_at, 'écrit au lot')
  assert.equal((await ping(device, { body: { at: 1 } })).statusCode, 400, 'corps refusé')
  const { token } = (await native(ctx.app, 'POST', '/api/device/heartbeat-token', { token: device.accessToken, body: {} })).json()
  assert.equal((await heartbeatPing(token)).statusCode, 204)
  assert.equal((await heartbeatPing('x'.repeat(43))).statusCode, 401)
})

test('ping plafonné à 4 par minute et par téléphone', async () => {
  const { device } = await familyWithDevice()
  for (let i = 0; i < 4; i++) assert.equal((await ping(device)).statusCode, 204)
  assert.equal((await ping(device)).statusCode, 429)
})

test('téléphone révoqué : ping refusé', async () => {
  const { owner, kid, device } = await familyWithDevice()
  const { token } = (await native(ctx.app, 'POST', '/api/device/heartbeat-token', { token: device.accessToken, body: {} })).json()
  const id = (await ctx.db.query('SELECT id FROM child_devices WHERE child_id = $1', [kid.id])).rows[0].id
  assert.equal((await call(ctx.app, 'POST', `/api/devices/${id}/revoke`, { cookie: owner.cookie })).statusCode, 200)
  assert.equal((await ping(device)).statusCode, 401)
  assert.equal((await heartbeatPing(token)).statusCode, 401)
})

test('veille : un téléphone partial muet depuis 2 min est alerté (une fois), jamais un téléphone full ; le ping suivant ferme l’alerte', async () => {
  const a = await familyWithDevice('Fy')
  const b = await familyWithDevice('Rasoa')
  const idA = (await ctx.db.query('SELECT id FROM child_devices WHERE child_id = $1', [a.kid.id])).rows[0].id
  const idB = (await ctx.db.query('SELECT id FROM child_devices WHERE child_id = $1', [b.kid.id])).rows[0].id
  assert.equal((await beat(a.device, { ...OK, protection: 'partial' })).statusCode, 200)
  assert.equal((await beat(b.device, OK)).statusCode, 200)
  assert.equal((await row(idA)).protection, 'partial')
  assert.equal((await row(idB)).protection, 'full')
  await age(idA, 60); await age(idB, 600)
  assert.deepEqual(await runPresenceWatch(ctx.db), [], 'muet depuis 1 min : rien')
  await age(idA, 130)
  assert.deepEqual(await runPresenceWatch(ctx.db), [idA])
  assert.deepEqual(await runPresenceWatch(ctx.db), [], 'une seule alerte ouverte')
  assert.deepEqual(await outbox(), [{ event: 'unreachable', ref: a.kid.id, owner_key: `user:${a.owner.id}:escape` }])
  assert.equal((await alertsOf(idB)).length, 0, 'téléphone full jamais alerté')
  // Le ping suivant ferme l'alerte au lot.
  assert.equal((await ping(a.device)).statusCode, 204)
  await ctx.app.presence.flush()
  assert.ok((await alertsOf(idA))[0].closed_at, 'alerte fermée par le ping')
})

test('batterie à 3 % au dernier relevé : « batterie vide probable »', async () => {
  const { kid, device } = await familyWithDevice()
  const id = (await ctx.db.query('SELECT id FROM child_devices WHERE child_id = $1', [kid.id])).rows[0].id
  assert.equal((await beat(device, { ...OK, batteryPct: 3, protection: 'partial' })).statusCode, 200)
  await age(id, 200)
  await runPresenceWatch(ctx.db)
  assert.deepEqual((await outbox()).map((o) => o.event), ['unreachable_battery'])
})

test('relevé complet : ferme l’alerte « injoignable » et compte comme signe de vie', async () => {
  const { kid, device } = await familyWithDevice()
  const id = (await ctx.db.query('SELECT id FROM child_devices WHERE child_id = $1', [kid.id])).rows[0].id
  await beat(device, { ...OK, protection: 'partial' })
  await age(id, 200)
  await runPresenceWatch(ctx.db)
  assert.equal((await beat(device, OK)).statusCode, 200)
  assert.ok((await alertsOf(id))[0].closed_at)
  assert.ok((await row(id)).presence_at > new Date(Date.now() - 10_000))
  assert.equal((await row(id)).protection, 'partial', 'absent : inchangé')
  assert.equal((await beat(device, { ...OK, protection: 'maybe' })).statusCode, 400)
})

test('après un redémarrage : aucune alerte avant un lot complet', async () => {
  const { kid, device } = await familyWithDevice()
  const id = (await ctx.db.query('SELECT id FROM child_devices WHERE child_id = $1', [kid.id])).rows[0].id
  await beat(device, { ...OK, protection: 'partial' })
  await age(id, 300)
  let t = 0
  const presence = createPresence(ctx.db, { now: () => t })
  assert.equal(await runPresence(ctx.db, presence, quiet), null, 'pas prêt au démarrage')
  await presence.flush()
  assert.equal(presence.ready(), false, 'lot trop tôt (moins d’une période de ping)')
  t = PING_EVERY_MS
  await presence.flush()
  assert.equal(presence.ready(), true)
  assert.deepEqual(await runPresence(ctx.db, presence, quiet), [id])
})

test('lot en échec : les pings restent en attente', async () => {
  const presence = createPresence({ query: async () => { throw new Error('base coupée') } })
  presence.touch(randomUUID())
  await assert.rejects(presence.flush())
  assert.equal(presence.size(), 1)
})
