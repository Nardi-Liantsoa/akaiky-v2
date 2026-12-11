// « Me prévenir quand il revient » (NAR-311) : demande à usage unique d'un membre, consommée par le
// prochain signal d'un téléphone actif de l'enfant, notification `back_online` au seul demandeur.
import test, { before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { startDb, startApp, call, native, newUser, tokenIn } from './helpers.js'
import { createFakeProvider, runPushWorker } from '../src/push.js'
import { BACK_ONLINE_MAX } from '../src/routes/device-status.js'

const APK = { DEVICE_APK_URL: 'https://akaiky.test/downloads/akaiky-enfant.apk', DEVICE_APK_SIGNATURE_SHA256: 'A'.repeat(43) }
let dbh, ctx, fake
before(async () => { dbh = await startDb(); ctx = await startApp(dbh.url, { API_RATE_LIMIT: '100000', INVITATION_EMAILS_PER_HOUR: '100000', ...APK }) })
after(async () => { await ctx.close(); dbh.stop() })
beforeEach(async () => { await ctx.db.query('DELETE FROM push_outbox'); fake = createFakeProvider() })

const BUNDLE = 'android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE'
const quiet = { info() {}, warn() {}, error() {} }
const work = () => runPushWorker(ctx.db, fake, ctx.app.config, quiet)
const OK = { batteryPct: 80, charging: false, network: 'wifi', simState: 'ready' }
const beat = (device, body = OK) => native(ctx.app, 'POST', '/api/device/heartbeat', { token: device.accessToken, body })
const watch = (u, childId, body) => call(ctx.app, 'PUT', `/api/children/${childId}/back-online`, { cookie: u.cookie, body: body ?? {} })
const unwatch = (u, childId) => call(ctx.app, 'DELETE', `/api/children/${childId}/back-online`, { cookie: u.cookie })
const status = (u, childId) => call(ctx.app, 'GET', `/api/children/${childId}/status`, { cookie: u.cookie })
const putToken = (u, lang = 'fr') => call(ctx.app, 'PUT', '/api/push/token', { cookie: u.cookie, body: { token: `fcm-${randomUUID()}`, platform: 'android', lang } })
const outbox = async () => (await ctx.db.query("SELECT event, ref, owner_key FROM push_outbox WHERE event = 'back_online' ORDER BY created_at")).rows

async function join(owner, role) {
  const guest = await newUser(ctx)
  await call(ctx.app, 'POST', '/api/families/me/invitations', { cookie: owner.cookie, body: { email: guest.email, role } })
  const token = tokenIn(ctx.sent.findLast((m) => m.to === guest.email && m.text.includes('#invite=')), 'invite')
  await call(ctx.app, 'POST', '/api/invitations/accept', { cookie: guest.cookie, body: { token } })
  return guest
}
async function pair(owner, kid) {
  const qr = await call(ctx.app, 'POST', `/api/children/${kid.id}/pairing`, { cookie: owner.cookie })
  const res = await native(ctx.app, 'POST', '/api/device/pair', { body: { token: qr.json().provisioning[BUNDLE]['akaiky.pairing'], model: 'Pixel 3a' } })
  assert.equal(res.statusCode, 201, res.body)
  return res.json()
}
async function familyWithChild(firstName = 'Fy') {
  const owner = await newUser(ctx)
  await call(ctx.app, 'POST', '/api/families', { cookie: owner.cookie, body: { name: 'Famille' } })
  const kid = (await call(ctx.app, 'POST', '/api/children', { cookie: owner.cookie, body: { parentalConsent: true, firstName } })).json()
  return { owner, kid, device: await pair(owner, kid) }
}

test('demande d’un membre : lue dans l’état, consommée par le signal suivant, notification au seul demandeur (prénom seul)', async () => {
  const { owner, kid, device } = await familyWithChild('Fy')
  const member = await join(owner, 'member')
  await putToken(owner)
  await putToken(member, 'en')
  assert.equal((await status(member, kid.id)).json().backOnlineWatch, false)
  const r = await watch(member, kid.id)
  assert.equal(r.statusCode, 200, r.body)
  assert.deepEqual(r.json(), { watching: true })
  assert.equal((await watch(member, kid.id)).statusCode, 200, 'idempotent')
  assert.equal((await status(member, kid.id)).json().backOnlineWatch, true)
  assert.equal((await status(owner, kid.id)).json().backOnlineWatch, false, 'la demande d’un autre membre ne se voit pas')

  assert.equal((await beat(device)).statusCode, 200)
  const rows = await outbox()
  assert.equal(rows.length, 1)
  assert.deepEqual([rows[0].ref, rows[0].owner_key], [kid.id, `user:${member.id}`])
  await work()
  assert.equal(fake.sent.length, 1)
  assert.deepEqual(fake.sent[0].message.notification, { title: 'Fy’s phone is responding again', body: 'Open Akaiky to check it.' })
  assert.deepEqual(fake.sent[0].message.data, { type: 'back_online', id: kid.id })
  assert.equal((await status(member, kid.id)).json().backOnlineWatch, false, 'usage unique')

  // Signal suivant : plus rien.
  await beat(device)
  assert.equal((await outbox()).length, 1)
})

test('retirer la demande : aucun envoi ; textes en français et malgache', async () => {
  const { owner, kid, device } = await familyWithChild('Rado')
  await putToken(owner, 'fr')
  await watch(owner, kid.id)
  const d = await unwatch(owner, kid.id)
  assert.equal(d.statusCode, 200, d.body)
  assert.deepEqual(d.json(), { watching: false })
  await beat(device)
  assert.deepEqual(await outbox(), [])

  await watch(owner, kid.id)
  await beat(device)
  await work()
  assert.deepEqual(fake.sent[0].message.notification, { title: 'Le téléphone de Rado répond à nouveau', body: 'Ouvrez Akaiky pour voir son état.' })
})

test('demande de plus de 7 jours : effacée sans notification ; membre parti : rien ne part', async () => {
  const { owner, kid, device } = await familyWithChild()
  const member = await join(owner, 'member')
  await putToken(owner)
  await putToken(member)
  await watch(owner, kid.id)
  await ctx.db.query("UPDATE back_online_watches SET created_at = now() - interval '8 days' WHERE user_id = $1", [owner.id])
  await watch(member, kid.id)
  // Départ de la famille après la demande (la ligne reste, consommée sans envoi).
  await ctx.db.query('DELETE FROM memberships WHERE user_id = $1', [member.id])
  await beat(device)
  assert.deepEqual(await outbox(), [])
  assert.equal((await ctx.db.query('SELECT count(*)::int AS n FROM back_online_watches WHERE child_id = $1', [kid.id])).rows[0].n, 0, 'toutes consommées')
})

test('autre famille ou inconnu → 404 ; champ ou paramètre → 400 ; sans session → 401 ; plafond par membre et par enfant', async () => {
  const { owner, kid } = await familyWithChild()
  const stranger = await familyWithChild()
  assert.equal((await watch(stranger.owner, kid.id)).statusCode, 404)
  assert.equal((await unwatch(stranger.owner, kid.id)).statusCode, 404)
  assert.equal((await watch(owner, randomUUID())).statusCode, 404)
  assert.equal((await watch(owner, 'pas-un-id')).statusCode, 404)
  assert.equal((await watch(owner, kid.id, { userId: stranger.owner.id })).statusCode, 400)
  assert.equal((await call(ctx.app, 'PUT', `/api/children/${kid.id}/back-online?userId=${owner.id}`, { cookie: owner.cookie, body: {} })).statusCode, 400)
  assert.equal((await call(ctx.app, 'PUT', `/api/children/${kid.id}/back-online`, { body: {} })).statusCode, 401)
  assert.equal((await ctx.db.query('SELECT count(*)::int AS n FROM back_online_watches WHERE child_id = $1', [kid.id])).rows[0].n, 0)

  for (let i = 0; i < BACK_ONLINE_MAX; i++) assert.equal((await (i % 2 ? unwatch : watch)(owner, kid.id)).statusCode, 200)
  const over = await watch(owner, kid.id)
  assert.equal(over.statusCode, 429)
  assert.equal(over.json().code, 'back_online_rate_limited')
  assert.equal((await watch(stranger.owner, stranger.kid.id)).statusCode, 200, 'un autre membre ou enfant n’est pas freiné')
})

test('suppression de l’enfant : demandes effacées (cascade)', async () => {
  const { owner, kid } = await familyWithChild()
  await watch(owner, kid.id)
  assert.equal((await call(ctx.app, 'DELETE', `/api/children/${kid.id}`, { cookie: owner.cookie })).statusCode, 200)
  assert.equal((await ctx.db.query('SELECT count(*)::int AS n FROM back_online_watches WHERE child_id = $1', [kid.id])).rows[0].n, 0)
})
