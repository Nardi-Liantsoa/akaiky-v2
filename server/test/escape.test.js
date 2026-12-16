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
