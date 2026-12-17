// « Arrivé sur son téléphone » (NAR-311) : version de la configuration relue par le téléphone actif.
import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { startDb, startApp, call, native, newUser } from './helpers.js'

const APK = { DEVICE_APK_URL: 'https://akaiky.test/downloads/akaiky-enfant.apk', DEVICE_APK_SIGNATURE_SHA256: 'A'.repeat(43) }
const BUNDLE = 'android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE'
let dbh, ctx
before(async () => { dbh = await startDb(); ctx = await startApp(dbh.url, { API_RATE_LIMIT: '100000', ...APK }) })
after(async () => { await ctx.close(); dbh.stop() })

async function setup() {
  const owner = await newUser(ctx)
  await call(ctx.app, 'POST', '/api/families', { cookie: owner.cookie, body: { name: 'Famille' } })
  const kid = (await call(ctx.app, 'POST', '/api/children', { cookie: owner.cookie, body: { parentalConsent: true, firstName: 'Fy' } })).json()
  return { owner, kid }
}
async function pair(owner, kid) {
  const qr = await call(ctx.app, 'POST', `/api/children/${kid.id}/pairing`, { cookie: owner.cookie })
  const res = await native(ctx.app, 'POST', '/api/device/pair', { body: { token: qr.json().provisioning[BUNDLE]['akaiky.pairing'], model: 'Pixel 3a' } })
  assert.equal(res.statusCode, 201, res.body)
  return res.json()
}
const childOf = async (u, id) => (await call(ctx.app, 'GET', '/api/children', { cookie: u.cookie })).json().find((c) => c.id === id)

test('synchro des réglages (NAR-311) : version servie notée à la lecture complète, au 304 et au jeton « signal de vie », jamais en arrière', async () => {
  const { owner, kid } = await setup()
  // Sans téléphone : rien de relu.
  let c = await childOf(owner, kid.id)
  assert.equal(typeof c.configVersion, 'number')
  assert.deepEqual([c.configAppliedVersion, c.configAppliedAt], [null, null])

  const device = await pair(owner, kid)
  const deviceId = device.device.id
  c = await childOf(owner, kid.id)
  assert.equal(c.configAppliedVersion, null, 'appairé mais rien relu')

  const full = await native(ctx.app, 'GET', '/api/device/config', { token: device.accessToken })
  assert.equal(full.statusCode, 200, full.body)
  c = await childOf(owner, kid.id)
  assert.equal(c.configAppliedVersion, full.json().version)
  assert.equal(c.configAppliedVersion, c.configVersion)
  assert.ok(Date.parse(c.configAppliedAt) <= Date.now())

  // Un réglage : la version avance, le téléphone ne l'a pas encore relue.
  assert.equal((await call(ctx.app, 'POST', `/api/children/${kid.id}/contacts`, { cookie: owner.cookie, body: { name: 'Maman', phone: '034 12 345 67' } })).statusCode, 201)
  c = await childOf(owner, kid.id)
  assert.ok(c.configVersion > c.configAppliedVersion)

  // Jeton « signal de vie » (réveil natif, NAR-257) : relu par le natif, pas par l'écran → pas « appliqué » (NAR-328).
  const hb = (await native(ctx.app, 'POST', '/api/device/heartbeat-token', { token: device.accessToken, body: {} })).json().token
  const before = c.configAppliedVersion
  const reduced = await ctx.app.inject({ method: 'GET', url: '/api/device/config', headers: { authorization: `Heartbeat ${hb}` } })
  assert.equal(reduced.statusCode, 200, reduced.body)
  // 304 au natif non plus (ETag pris d'une lecture de l'écran, puis la version notée remise en arrière).
  const tag = (await native(ctx.app, 'GET', '/api/device/config', { token: device.accessToken })).headers.etag
  await ctx.db.query('UPDATE child_devices SET config_applied_version = $2 WHERE id = $1', [deviceId, before])
  const viaNative = await ctx.app.inject({ method: 'GET', url: '/api/device/config', headers: { authorization: `Heartbeat ${hb}`, 'if-none-match': tag } })
  assert.equal(viaNative.statusCode, 304)
  c = await childOf(owner, kid.id)
  assert.equal(c.configAppliedVersion, before)
  assert.ok(c.configVersion > c.configAppliedVersion)
  // L'écran la relit : notée.
  await native(ctx.app, 'GET', '/api/device/config', { token: device.accessToken })
  c = await childOf(owner, kid.id)
  assert.equal(c.configAppliedVersion, c.configVersion)

  // 304 : la version de l'ETag est celle de l'enfant, donc relue elle aussi.
  const fresh = await native(ctx.app, 'GET', '/api/device/config', { token: device.accessToken })
  await ctx.db.query('UPDATE child_devices SET config_applied_version = 0 WHERE id = $1', [deviceId])
  assert.equal((await native(ctx.app, 'GET', '/api/device/config', { token: device.accessToken, headers: { 'if-none-match': fresh.headers.etag } })).statusCode, 304)
  c = await childOf(owner, kid.id)
  assert.equal(c.configAppliedVersion, c.configVersion)

  // Jamais en arrière : une version plus haute déjà notée reste.
  await ctx.db.query('UPDATE child_devices SET config_applied_version = 999999 WHERE id = $1', [deviceId])
  await native(ctx.app, 'GET', '/api/device/config', { token: device.accessToken })
  assert.equal((await childOf(owner, kid.id)).configAppliedVersion, 999999)

  // Téléphone retiré : plus de version relue rendue.
  assert.equal((await call(ctx.app, 'POST', `/api/devices/${deviceId}/revoke`, { cookie: owner.cookie })).statusCode, 200)
  c = await childOf(owner, kid.id)
  assert.deepEqual([c.configAppliedVersion, c.configAppliedAt], [null, null])

  // Autre famille : l'enfant n'est jamais listé.
  const stranger = (await setup()).owner
  assert.equal(await childOf(stranger, kid.id), undefined)
})
