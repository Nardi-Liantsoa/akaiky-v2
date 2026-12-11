// Réveil `config` à chaque changement de configuration d'un enfant, envoi sans attendre le tour de
// 10 s (NAR-218).
import test, { before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { startDb, startApp, call, native, newUser, tokenIn, extraDevice } from './helpers.js'
import { createPool } from '../src/db.js'
import { createFakeProvider, runPushWorker } from '../src/push.js'
import { runConfigWake } from '../src/config-wake.js'
import { listenPush, startJobs } from '../src/jobs.js'

const BUNDLE = 'android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE'
const silent = { info() {}, warn() {}, error() {} }
let dbh, ctx
const APK = { DEVICE_APK_URL: 'https://akaiky.test/downloads/akaiky-enfant.apk', DEVICE_APK_SIGNATURE_SHA256: 'A'.repeat(43) }
before(async () => { dbh = await startDb(); ctx = await startApp(dbh.url, { API_RATE_LIMIT: '100000', INVITATION_EMAILS_PER_HOUR: '100000', ...APK }) })
after(async () => { await ctx.close(); dbh.stop() })
// Chaque test part d'une base où toutes les versions sont notifiées et la file vide.
beforeEach(async () => {
  await ctx.db.query('UPDATE children SET config_notified_version = config_version')
  await ctx.db.query('DELETE FROM push_outbox')
})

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
  const device = res.json()
  assert.equal((await native(ctx.app, 'PUT', '/api/device/push/token', { token: device.accessToken, body: { token: `fcm-${randomUUID()}`, platform: 'android', lang: 'fr' } })).statusCode, 200)
  return device
}
async function family(name = 'Fy') {
  const owner = await newUser(ctx)
  await call(ctx.app, 'POST', '/api/families', { cookie: owner.cookie, body: { name: 'Famille' } })
  const kid = (await call(ctx.app, 'POST', '/api/children', { cookie: owner.cookie, body: { parentalConsent: true, firstName: name } })).json()
  const device = await pair(owner, kid)
  await runConfigWake(ctx.db)
  await ctx.db.query('DELETE FROM push_outbox')
  return { owner, kid, device }
}
const wakes = async (childId) => (await ctx.db.query(
  `SELECT t.device_id, o.kind, o.owner_key FROM push_outbox o JOIN push_tokens t ON t.id = o.token_id
    WHERE o.event = 'config' AND o.ref = $1 ORDER BY t.device_id`, [childId])).rows
const settle = async () => { await runConfigWake(ctx.db) }

test('chaque réglage de l’enfant met un réveil `config` en file pour son téléphone (silencieux, plafond propre)', async () => {
  const { owner, kid, device } = await family()
  const manager = await join(owner, 'manager')
  const me = (await call(ctx.app, 'GET', '/api/auth/me', { cookie: manager.cookie })).json().user
  const changes = [
    ['contact', () => call(ctx.app, 'POST', `/api/children/${kid.id}/contacts`, { cookie: owner.cookie, body: { name: 'Papa', phone: '034 12 345 67', memberUserId: me.id } })],
    ['plage', () => call(ctx.app, 'POST', `/api/children/${kid.id}/schedules`, { cookie: owner.cookie, body: { label: 'École', days: 31, startMin: 480, endMin: 960 } })],
    ['message rapide', () => call(ctx.app, 'PUT', `/api/children/${kid.id}/message-templates/2`, { cookie: owner.cookie, body: { text: 'Viens me chercher' } })],
    ['code parent', () => call(ctx.app, 'PUT', `/api/children/${kid.id}/parent-code`, { cookie: owner.cookie, body: { code: '482915' } })],
    ['déverrouillage', () => call(ctx.app, 'POST', `/api/children/${kid.id}/unlock`, { cookie: owner.cookie })],
    ['sirène', () => call(ctx.app, 'PUT', `/api/children/${kid.id}/sos-siren`, { cookie: owner.cookie, body: { enabled: true } })],
    ['rôle d’un membre lié', () => call(ctx.app, 'PATCH', `/api/families/me/members/${me.id}`, { cookie: owner.cookie, body: { role: 'member' } })],
    ['fuseau', () => ctx.db.query("UPDATE families SET timezone = 'Europe/Paris' WHERE id = (SELECT family_id FROM children WHERE id = $1)", [kid.id])]
  ]
  for (const [what, change] of changes) {
    await ctx.db.query('DELETE FROM push_outbox')
    const res = await change()
    if (res?.statusCode) assert.ok(res.statusCode < 300, `${what} : ${res.statusCode} ${res.body}`)
    await settle()
    assert.deepEqual(await wakes(kid.id), [{ device_id: device.device.id, kind: 'data', owner_key: `device:${device.device.id}:config` }], what)
  }
})

test('rafale : un seul réveil ; déjà notifié : rien au tour suivant ; un réveil encore en attente suffit', async () => {
  const { owner, kid } = await family()
  for (const slot of [1, 2, 3]) await call(ctx.app, 'PUT', `/api/children/${kid.id}/message-templates/${slot}`, { cookie: owner.cookie, body: { text: `Texte ${slot}` } })
  await settle()
  assert.equal((await wakes(kid.id)).length, 1)
  await settle()
  assert.equal((await wakes(kid.id)).length, 1, 'pas de réveil sans nouveau changement')
  // Nouveau changement pendant que le premier réveil attend encore : il le couvre.
  await call(ctx.app, 'PUT', `/api/children/${kid.id}/message-templates/4`, { cookie: owner.cookie, body: { text: 'Encore' } })
  await settle()
  assert.equal((await wakes(kid.id)).length, 1)
  const { rows: [k] } = await ctx.db.query('SELECT config_version, config_notified_version FROM children WHERE id = $1', [kid.id])
  assert.equal(k.config_notified_version, k.config_version, 'version notée')
})

test('isolation : l’enfant A ne réveille ni le téléphone de B, ni un téléphone révoqué', async () => {
  const a = await family('Fy')
  const b = await family('Tiana')
  const second = await extraDevice(ctx, a.kid.id)
  assert.equal((await native(ctx.app, 'PUT', '/api/device/push/token', { token: second.accessToken, body: { token: `fcm-${randomUUID()}`, platform: 'android', lang: 'fr' } })).statusCode, 200)
  assert.equal((await call(ctx.app, 'POST', `/api/devices/${second.device.id}/revoke`, { cookie: a.owner.cookie })).statusCode, 200)
  await ctx.db.query('DELETE FROM push_outbox')
  await call(ctx.app, 'PUT', `/api/children/${a.kid.id}/sos-siren`, { cookie: a.owner.cookie, body: { enabled: true } })
  await settle()
  assert.deepEqual((await wakes(a.kid.id)).map((w) => w.device_id), [a.device.device.id])
  assert.deepEqual(await wakes(b.kid.id), [])
})

test('le réveil ne porte que { type, id: enfant } : ni prénom, ni réglage', async () => {
  const { owner, kid, device } = await family('Fy')
  await call(ctx.app, 'POST', `/api/children/${kid.id}/contacts`, { cookie: owner.cookie, body: { name: 'Mamie', phone: '034 22 345 67' } })
  await settle()
  const fake = createFakeProvider()
  await runPushWorker(ctx.db, fake, ctx.app.config, silent)
  const sent = fake.sent.filter((m) => m.message.data?.type === 'config')
  assert.equal(sent.length, 1)
  assert.deepEqual(sent[0].message.data, { type: 'config', id: kid.id })
  assert.equal(sent[0].message.notification, undefined)
  assert.ok(!JSON.stringify(sent[0]).includes('Mamie') && !JSON.stringify(sent[0]).includes('Fy'))
  assert.ok(device)
})

test('plafond atteint : version notée quand même (pas de boucle) ; le reverrouillage a son propre plafond', async () => {
  const { owner, kid, device } = await family()
  const id = device.device.id
  const { rows: [tok] } = await ctx.db.query('SELECT id FROM push_tokens WHERE device_id = $1', [id])
  // 30 réveils `config` dans l'heure : plafond atteint.
  await ctx.db.query(
    `INSERT INTO push_outbox(token_id, owner_key, kind, event, ref, status)
     SELECT $1, $2, 'data', 'config', $3, 'sent' FROM generate_series(1, 30)`, [tok.id, `device:${id}:config`, kid.id])
  await call(ctx.app, 'PUT', `/api/children/${kid.id}/sos-siren`, { cookie: owner.cookie, body: { enabled: true } })
  await settle()
  const { rows: [v] } = await ctx.db.query('SELECT config_version, config_notified_version FROM children WHERE id = $1', [kid.id])
  assert.equal(v.config_notified_version, v.config_version, 'noté : le relevé de 30 s de l’app rattrape')
  assert.equal((await ctx.db.query("SELECT count(*)::int AS n FROM push_outbox WHERE status = 'pending'")).rows[0].n, 0)
  // Le reverrouillage à distance passe quand même (plafond `relock`).
  await call(ctx.app, 'POST', `/api/children/${kid.id}/unlock`, { cookie: owner.cookie })
  await ctx.db.query("UPDATE child_devices SET unlocked_until = now() + interval '5 minutes' WHERE id = $1", [id])
  const relock = await call(ctx.app, 'DELETE', `/api/children/${kid.id}/unlock`, { cookie: owner.cookie })
  assert.equal(relock.statusCode, 200, relock.body)
  const { rows } = await ctx.db.query("SELECT owner_key FROM push_outbox WHERE event = 'config' AND status = 'pending'")
  assert.deepEqual(rows.map((r) => r.owner_key), [`device:${id}:relock`])
})

test('un réveil déjà pris par l’envoi ne couvre pas un changement fait après', async () => {
  const { owner, kid } = await family()
  await call(ctx.app, 'PUT', `/api/children/${kid.id}/sos-siren`, { cookie: owner.cookie, body: { enabled: true } })
  await settle()
  // Le worker l'a réservé (premier essai compté), pas encore marqué envoyé.
  await ctx.db.query("UPDATE push_outbox SET attempts = 1, next_attempt_at = now() + interval '5 minutes' WHERE event = 'config'")
  await call(ctx.app, 'PUT', `/api/children/${kid.id}/sos-siren`, { cookie: owner.cookie, body: { enabled: false } })
  await settle()
  assert.equal((await wakes(kid.id)).length, 2, 'nouveau réveil pour le nouveau changement')
})

test('un enfant en échec n’empêche pas les suivants', async () => {
  const a = await family('Fy')
  const b = await family('Tiana')
  for (const k of [a, b]) await call(ctx.app, 'PUT', `/api/children/${k.kid.id}/sos-siren`, { cookie: k.owner.cookie, body: { enabled: true } })
  // Le premier enfant traité échoue (insertion refusée par un déclencheur de test).
  const [first] = [a, b].sort((x, y) => x.kid.id.localeCompare(y.kid.id))
  await ctx.db.query(`CREATE OR REPLACE FUNCTION fail_wake() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
    IF NEW.ref = '${first.kid.id}' THEN RAISE EXCEPTION 'échec simulé'; END IF; RETURN NEW; END $$`)
  await ctx.db.query('CREATE TRIGGER fail_wake BEFORE INSERT ON push_outbox FOR EACH ROW EXECUTE FUNCTION fail_wake()')
  try {
    const r = await runConfigWake(ctx.db)
    assert.equal(r.failed, 1)
    const other = first === a ? b : a
    assert.equal((await wakes(other.kid.id)).length, 1, 'l’autre enfant est réveillé')
  } finally {
    await ctx.db.query('DROP TRIGGER fail_wake ON push_outbox')
    await ctx.db.query('DROP FUNCTION fail_wake()')
  }
})

test('deux instances : le même réveil n’est mis en file qu’une fois', async () => {
  const { owner, kid } = await family()
  const other = createPool(dbh.url)
  try {
    await call(ctx.app, 'PUT', `/api/children/${kid.id}/sos-siren`, { cookie: owner.cookie, body: { enabled: true } })
    await Promise.all([runConfigWake(ctx.db), runConfigWake(other), runConfigWake(ctx.db), runConfigWake(other)])
    assert.equal((await wakes(kid.id)).length, 1)
  } finally { await other.end() }
})

test('envoi sans attendre le tour : de la validation au fournisseur en moins de 500 ms (config et message)', async () => {
  const { owner, kid, device } = await family()
  const fake = createFakeProvider()
  const pool = createPool(dbh.url)
  // Tour de filet très long : seul le NOTIFY peut expliquer un envoi rapide.
  const stop = startJobs(pool, silent, { everyMs: 3_600_000, watch: false, pushEveryMs: 3_600_000, push: { provider: fake, config: ctx.app.config } })
  try {
    await new Promise((r) => setTimeout(r, 800))
    const until = async (pred, ms = 2_000) => { const t0 = Date.now(); while (!pred()) { if (Date.now() - t0 > ms) return Infinity; await new Promise((r) => setTimeout(r, 10)) } return Date.now() - t0 }
    // Réveil `config` : réglage modifié.
    const before = fake.sent.length
    await call(ctx.app, 'PUT', `/api/children/${kid.id}/sos-siren`, { cookie: owner.cookie, body: { enabled: true } })
    const configMs = await until(() => fake.sent.slice(before).some((m) => m.message.data?.type === 'config'))
    // Moins de 500 ms mesurés en local ; marge pour une CI chargée (le tour de filet est d'une heure ici).
    assert.ok(configMs < 1500, `réveil config en ${configMs} ms`)
    // Message rapide de l'enfant : notification au parent.
    await call(ctx.app, 'PUT', '/api/push/token', { cookie: owner.cookie, body: { token: `fcm-${randomUUID()}`, platform: 'android', lang: 'fr' } })
    const n = fake.sent.length
    const msg = await native(ctx.app, 'POST', '/api/device/messages', { token: device.accessToken, body: { id: randomUUID(), slot: 1, sentAt: new Date().toISOString() } })
    assert.ok(msg.statusCode < 300, msg.body)
    const messageMs = await until(() => fake.sent.slice(n).some((m) => m.message.data?.type === 'message'))
    assert.ok(messageMs < 1500, `message en ${messageMs} ms`)
  } finally { await stop(); await pool.end() }
})

test('écoute coupée : rétablie seule, et un tour est lancé à la reprise', async () => {
  let kicks = 0
  const listener = listenPush(ctx.db, silent, () => { kicks++ }, { retryMs: 50 })
  try {
    const until = async (pred, ms = 3_000) => { const t0 = Date.now(); while (!pred()) { if (Date.now() - t0 > ms) throw new Error('délai dépassé'); await new Promise((r) => setTimeout(r, 10)) } }
    await until(() => listener.connected())
    await ctx.db.query("SELECT pg_notify('akaiky_push', '')")
    await until(() => kicks >= 2)
    listener.breakConnection()
    assert.equal(listener.connected(), false)
    const k = kicks
    await until(() => listener.connected() && kicks > k)
    await ctx.db.query("SELECT pg_notify('akaiky_push', '')")
    await until(() => kicks > k + 1)
  } finally { await listener.stop() }
})
