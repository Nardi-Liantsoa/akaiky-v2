// SOS en ligne (NAR-248) : alerte, annulation, positions, prise en charge, isolation, push.
import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { startDb, startApp, call, native, newUser, tokenIn } from './helpers.js'
import { createFakeProvider, runPushWorker } from '../src/push.js'

const APK = { DEVICE_APK_URL: 'https://akaiky.test/downloads/akaiky-enfant.apk', DEVICE_APK_SIGNATURE_SHA256: 'A'.repeat(43) }
let dbh, ctx
before(async () => { dbh = await startDb(); ctx = await startApp(dbh.url, { API_RATE_LIMIT: '100000', INVITATION_EMAILS_PER_HOUR: '100000', ...APK }) })
after(async () => { await ctx.close(); dbh.stop() })

const BUNDLE = 'android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE'
const family = (u) => call(ctx.app, 'POST', '/api/families', { cookie: u.cookie, body: { name: 'Famille' } })
const open = (device, clientId = randomUUID()) => native(ctx.app, 'POST', '/api/device/sos', { token: device.accessToken, body: { clientId } })
const cancel = (device, id) => native(ctx.app, 'POST', `/api/device/sos/${id}/cancel`, { token: device.accessToken })
const position = (device, id, body = { lat: -18.914561, lng: 47.531234, accuracyM: 12, ageS: 3 }) =>
  native(ctx.app, 'POST', `/api/device/sos/${id}/positions`, { token: device.accessToken, body })
const read = (u, id) => call(ctx.app, 'GET', `/api/sos/${id}`, { cookie: u.cookie })
const act = (u, id, kind) => call(ctx.app, 'POST', `/api/sos/${id}/${kind}`, { cookie: u.cookie })
const pushToken = (u) => call(ctx.app, 'PUT', '/api/push/token', { cookie: u.cookie, body: { token: `fcm-${randomUUID()}`, platform: 'android', lang: 'fr' } })
const outbox = async (ref, event = 'sos') => (await ctx.db.query('SELECT owner_key, kind FROM push_outbox WHERE ref = $1 AND event = $2 ORDER BY owner_key', [ref, event])).rows

async function join(owner, role) {
  const guest = await newUser(ctx)
  await call(ctx.app, 'POST', '/api/families/me/invitations', { cookie: owner.cookie, body: { email: guest.email, role } })
  const token = tokenIn(ctx.sent.findLast((m) => m.to === guest.email && m.text.includes('#invite=')), 'invite')
  await call(ctx.app, 'POST', '/api/invitations/accept', { cookie: guest.cookie, body: { token } })
  return guest
}
async function pairedChild(owner, firstName = 'Fy') {
  const kid = (await call(ctx.app, 'POST', '/api/children', { cookie: owner.cookie, body: { parentalConsent: true, firstName } })).json()
  const qr = await call(ctx.app, 'POST', `/api/children/${kid.id}/pairing`, { cookie: owner.cookie })
  const res = await native(ctx.app, 'POST', '/api/device/pair', { body: { token: qr.json().provisioning[BUNDLE]['akaiky.pairing'], model: 'Pixel 3a', osVersion: '14', appVersion: '1.0' } })
  assert.equal(res.statusCode, 201, res.body)
  return { kid, device: res.json() }
}
async function famille() {
  const owner = await newUser(ctx)
  await family(owner)
  const manager = await join(owner, 'manager')
  const member = await join(owner, 'member')
  const fy = await pairedChild(owner)
  return { owner, manager, member, fy }
}

test('SOS ouvert : une alerte de 15 min, notification `sos` à chaque membre (member compris), renvoi idempotent', async () => {
  const { owner, manager, member, fy } = await famille()
  for (const u of [owner, manager, member]) assert.equal((await pushToken(u)).statusCode, 200)
  const clientId = randomUUID()
  const t0 = Date.now()
  const res = await open(fy.device, clientId)
  assert.equal(res.statusCode, 201, res.body)
  const a = res.json()
  assert.equal(a.status, 'active')
  assert.equal(a.childId, fy.kid.id)
  assert.ok(Math.abs(Date.parse(a.endsAt) - (t0 + 15 * 60_000)) < 10_000)
  const queued = await outbox(a.id)
  assert.equal(queued.length, 3)
  assert.ok(queued.every((q) => q.owner_key.endsWith(':sos') && q.kind === 'notification'), 'plafond horaire à part')

  // Renvoi (réponse perdue) : même alerte, aucune notification de plus.
  const again = await open(fy.device, clientId.toUpperCase())
  assert.equal(again.statusCode, 200)
  assert.equal(again.json().id, a.id)
  assert.equal((await outbox(a.id)).length, 3)
  assert.equal((await ctx.db.query('SELECT 1 FROM sos_alerts WHERE child_id = $1', [fy.kid.id])).rows.length, 1)
})

test('SOS : champs inconnus ou mal formés refusés ; session de compte refusée', async () => {
  const { owner, fy } = await famille()
  for (const body of [{}, { clientId: 'x' }, { clientId: randomUUID(), childId: randomUUID() }, { clientId: randomUUID(), familyId: randomUUID() }]) {
    assert.equal((await native(ctx.app, 'POST', '/api/device/sos', { token: fy.device.accessToken, body })).statusCode, 400, JSON.stringify(body))
  }
  assert.ok([401, 403].includes((await call(ctx.app, 'POST', '/api/device/sos', { cookie: owner.cookie, body: { clientId: randomUUID() } })).statusCode))
})

test('annulation : dans les 10 s, notifiée (même à 8 s) ; après 10 s, refusée et l’alerte reste ouverte', async () => {
  const { owner, fy } = await famille()
  assert.equal((await pushToken(owner)).statusCode, 200)
  const a = (await open(fy.device)).json()
  const res = await cancel(fy.device, a.id)
  assert.equal(res.statusCode, 200, res.body)
  assert.equal(res.json().status, 'cancelled')
  assert.equal((await outbox(a.id, 'sos_cancelled')).length, 1)
  assert.equal((await cancel(fy.device, a.id)).statusCode, 200, 'idempotente')
  assert.equal((await position(fy.device, a.id)).statusCode, 409, 'plus de position après annulation')

  // Boutons du téléphone actifs à 5 s (NAR-341) : une annulation à 8 s passe encore.
  const c = (await open(fy.device)).json()
  await ctx.db.query("UPDATE sos_alerts SET started_at = now() - interval '8 seconds' WHERE id = $1", [c.id])
  assert.equal((await cancel(fy.device, c.id)).json().status, 'cancelled')

  const b = (await open(fy.device)).json()
  await ctx.db.query("UPDATE sos_alerts SET started_at = now() - interval '11 seconds' WHERE id = $1", [b.id])
  const late = await cancel(fy.device, b.id)
  assert.equal(late.statusCode, 409)
  assert.equal(late.json().code, 'sos_too_late')
  assert.equal((await read(owner, b.id)).json().status, 'active')
})

test('positions : pendant l’alerte ouverte seulement, chiffrées, montrées aux membres ; jamais l’alerte d’un autre téléphone', async () => {
  const { owner, member, fy } = await famille()
  const a = (await open(fy.device)).json()
  assert.equal((await read(member, a.id)).json().position, null)
  assert.equal((await position(fy.device, a.id)).statusCode, 200)
  const seen = (await read(member, a.id)).json()
  assert.equal(seen.position.lat, -18.914561)
  assert.equal(seen.position.accuracyM, 12)
  const { rows: [stored] } = await ctx.db.query('SELECT source, sos_id, lat_enc FROM positions WHERE sos_id = $1', [a.id])
  assert.equal(stored.source, 'sos')
  assert.ok(!stored.lat_enc.toString('latin1').includes('18.914'), 'chiffrée')
  for (const body of [{ lat: 1, lng: 1, accuracyM: 1 }, { lat: 91, lng: 1, accuracyM: 1, ageS: 0 }, { lat: 1, lng: 1, accuracyM: 1, ageS: 0, sosId: a.id }]) {
    assert.equal((await position(fy.device, a.id, body)).statusCode, 400)
  }
  // Un autre téléphone (autre famille) ne peut pas écrire dans cette alerte.
  const other = await newUser(ctx)
  await family(other)
  const koto = await pairedChild(other, 'Koto')
  assert.equal((await position(koto.device, a.id)).statusCode, 404)
  assert.equal((await cancel(koto.device, a.id)).statusCode, 404)
  // 15 minutes passées : plus de position.
  await ctx.db.query("UPDATE sos_alerts SET started_at = now() - interval '16 minutes', ends_at = now() - interval '1 minute' WHERE id = $1", [a.id])
  const closed = await position(fy.device, a.id)
  assert.equal(closed.statusCode, 409)
  assert.equal(closed.json().code, 'sos_closed')
  assert.equal((await read(owner, a.id)).json().status, 'ended')
})

test('prise en charge : la première gagne, un member la prend, les autres la voient ; vu et « j’arrive » une fois', async () => {
  const { owner, manager, member, fy } = await famille()
  const a = (await open(fy.device)).json()
  assert.equal((await act(owner, a.id, 'seen')).statusCode, 200)
  assert.equal((await act(owner, a.id, 'seen')).statusCode, 200)
  assert.equal((await act(manager, a.id, 'coming')).statusCode, 200)
  const taken = await act(member, a.id, 'handle')
  assert.equal(taken.statusCode, 200, taken.body)
  assert.equal(taken.json().status, 'handled')
  assert.equal(taken.json().handledBy.isMe, true)
  const refused = await act(owner, a.id, 'handle')
  assert.equal(refused.statusCode, 409)
  assert.equal(refused.json().code, 'sos_already_handled')
  const view = (await read(owner, a.id)).json()
  assert.equal(view.handledBy.name, (await ctx.db.query('SELECT name FROM users WHERE email = $1', [member.email])).rows[0].name)
  assert.equal(view.handledBy.isMe, false)
  assert.deepEqual(view.events.map((e) => e.kind), ['seen', 'coming', 'handled'])
  assert.equal(view.events.filter((e) => e.isMe).length, 1)
  // Prise en charge : la position continue (« En direct » pour qui arrive) jusqu'à « en sécurité » ou 15 min.
  assert.equal((await position(fy.device, a.id)).statusCode, 200)
  // Simultanées : une seule gagne.
  const b = (await open(fy.device)).json()
  const results = await Promise.all([act(owner, b.id, 'handle'), act(manager, b.id, 'handle')])
  assert.deepEqual(results.map((r) => r.statusCode).sort(), [200, 409])
  // Annulée : pas de prise en charge.
  const c = (await open(fy.device)).json()
  await cancel(fy.device, c.id)
  assert.equal((await act(owner, c.id, 'handle')).json().code, 'sos_cancelled')
  assert.equal((await act(owner, c.id, 'coming')).json().code, 'sos_closed')
  // Échue (15 min sans prise en charge) : ni prise en charge ni « j'arrive » après coup ; « vu » reste possible.
  const e = (await open(fy.device)).json()
  await ctx.db.query("UPDATE sos_alerts SET started_at = now() - interval '16 minutes', ends_at = now() - interval '1 minute' WHERE id = $1", [e.id])
  assert.equal((await act(owner, e.id, 'handle')).json().code, 'sos_closed')
  assert.equal((await act(owner, e.id, 'coming')).json().code, 'sos_closed')
  assert.equal((await act(owner, e.id, 'seen')).statusCode, 200)
})

test('isolation : une autre famille ne voit ni ne touche l’alerte (404) ; dernière alerte de l’enfant pour ses membres', async () => {
  const { owner, member, fy } = await famille()
  const a = (await open(fy.device)).json()
  const stranger = await newUser(ctx)
  await family(stranger)
  for (const kind of ['seen', 'coming', 'handle']) assert.equal((await act(stranger, a.id, kind)).statusCode, 404)
  assert.equal((await read(stranger, a.id)).statusCode, 404)
  assert.equal((await read(owner, randomUUID())).statusCode, 404)
  assert.equal((await read(owner, 'pas-un-uuid')).statusCode, 404)
  assert.equal((await call(ctx.app, 'GET', `/api/children/${fy.kid.id}/sos`, { cookie: stranger.cookie })).statusCode, 404)
  const latest = (await call(ctx.app, 'GET', `/api/children/${fy.kid.id}/sos`, { cookie: member.cookie })).json()
  assert.equal(latest.sos.id, a.id)
  // Sans session : 401. Corps envoyé sur une action : 400.
  assert.equal((await call(ctx.app, 'GET', `/api/sos/${a.id}`)).statusCode, 401)
  assert.equal((await call(ctx.app, 'POST', `/api/sos/${a.id}/seen`, { cookie: owner.cookie, body: { userId: randomUUID() } })).statusCode, 400)
  // Ni position ni prénom dans l'audit.
  const audits = JSON.stringify((await ctx.db.query("SELECT action, details FROM audit_log WHERE action LIKE 'sos_%'")).rows)
  assert.ok(!audits.includes('18.9') && !audits.includes('Fy'))
})

const silent = { info() {}, warn() {}, error() {} }

test('notification `sos` : titre avec le prénom seul ; plus envoyée une fois l’alerte annulée (file en retard)', async () => {
  const { owner, fy } = await famille()
  assert.equal((await pushToken(owner)).statusCode, 200)
  await ctx.db.query("UPDATE push_outbox SET status = 'failed' WHERE status = 'pending'")
  const fake = createFakeProvider()
  const a = (await open(fy.device)).json()
  await position(fy.device, a.id)
  await runPushWorker(ctx.db, fake, ctx.app.config, silent)
  const sent = fake.sent.filter((m) => m.message.data.id === a.id)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].message.notification.title, 'SOS : Fy a besoin d’aide')
  assert.deepEqual(sent[0].message.data, { type: 'sos', id: a.id })
  assert.ok(!JSON.stringify(sent[0].message).includes('18.9'), 'jamais de position')

  // Annulée avant l'envoi de sa notification : `sos` abandonnée, `sos_cancelled` part.
  const b = (await open(fy.device)).json()
  await cancel(fy.device, b.id)
  await runPushWorker(ctx.db, fake, ctx.app.config, silent)
  assert.deepEqual(fake.sent.filter((m) => m.message.data.id === b.id).map((m) => m.message.data.type), ['sos_cancelled'])
  const { rows } = await ctx.db.query("SELECT status, last_error FROM push_outbox WHERE ref = $1 AND event = 'sos'", [b.id])
  assert.deepEqual(rows, [{ status: 'failed', last_error: 'expired' }])
})

test('plafond d’ouverture : 5 alertes non annulées par 10 min ; des appuis annulés n’en privent pas', async () => {
  const { fy } = await famille()
  for (let i = 0; i < 6; i++) {
    const a = (await open(fy.device)).json()
    assert.equal((await cancel(fy.device, a.id)).statusCode, 200)
  }
  for (let i = 0; i < 5; i++) assert.equal((await open(fy.device)).statusCode, 201)
  const refused = await open(fy.device)
  assert.equal(refused.statusCode, 429)
  assert.equal(refused.json().code, 'sos_rate_limited')
})

test('prise en charge par un membre parti : son nom n’est plus montré', async () => {
  const { owner, manager, fy } = await famille()
  const a = (await open(fy.device)).json()
  assert.equal((await act(manager, a.id, 'handle')).statusCode, 200)
  // Le gestionnaire quitte la famille (route de départ couverte par families.test.js).
  await ctx.db.query('DELETE FROM memberships WHERE user_id = (SELECT id FROM users WHERE email = $1)', [manager.email])
  const view = (await read(owner, a.id)).json()
  assert.equal(view.status, 'handled')
  assert.equal(view.handledBy.name, null)
  assert.equal(view.events.length, 0)
})

test('alertes en cours de la famille : ouvertes et prises en charge, jamais annulées ni échues ni d’une autre famille', async () => {
  const { owner, member, fy } = await famille()
  const list = async (u) => (await call(ctx.app, 'GET', '/api/families/me/sos', { cookie: u.cookie })).json().alerts
  assert.deepEqual(await list(member), [])
  const a = (await open(fy.device)).json()
  const b = (await open(fy.device)).json()
  await cancel(fy.device, b.id)
  const c = (await open(fy.device)).json()
  await ctx.db.query("UPDATE sos_alerts SET started_at = now() - interval '20 minutes', ends_at = now() - interval '5 minutes' WHERE id = $1", [c.id])
  const d = (await open(fy.device)).json()
  assert.equal((await act(owner, d.id, 'handle')).statusCode, 200)
  const seen = await list(member)
  assert.deepEqual(seen.map((x) => [x.id, x.status]).sort(), [[a.id, 'active'], [d.id, 'handled']].sort())
  assert.deepEqual(Object.keys(seen[0]).sort(), ['cancelledAt', 'childId', 'coming', 'endsAt', 'handledAt', 'id', 'resolvedAt', 'startedAt', 'status'])
  // « Papa arrive » : le premier membre actuel qui a dit « J'arrive », vu par chacun (isMe pour lui seul).
  assert.equal(seen.find((x) => x.id === a.id).coming, null)
  assert.equal((await act(owner, a.id, 'coming')).statusCode, 200)
  assert.equal((await act(member, a.id, 'coming')).statusCode, 200)
  const comingOf = async (u) => (await list(u)).find((x) => x.id === a.id).coming
  const byMember = await comingOf(member)
  assert.equal(byMember.isMe, false)
  assert.equal(typeof byMember.name, 'string')
  assert.equal((await comingOf(owner)).isMe, true)
  const other = await newUser(ctx)
  await family(other)
  assert.deepEqual(await list(other), [])
})

// NAR-254 : le téléphone de l'alerte lit son état (arrêt de la cascade sur prise en charge).
const deviceRead = (device, id) => native(ctx.app, 'GET', `/api/device/sos/${id}`, { token: device.accessToken })
test('état de l’alerte pour son téléphone : active puis handled, sans nom ni position ; autre téléphone 404 ; session de compte refusée ; limite', async () => {
  const { owner, fy } = await famille()
  const a = (await open(fy.device)).json()
  let res = await deviceRead(fy.device, a.id)
  assert.equal(res.statusCode, 200, res.body)
  assert.deepEqual(res.json(), { status: 'active', coming: null })
  await position(fy.device, a.id)
  assert.equal((await act(owner, a.id, 'handle')).statusCode, 200)
  res = await deviceRead(fy.device, a.id)
  assert.deepEqual(res.json(), { status: 'handled', tracking: true, coming: { name: null } })
  // Jamais de position ni le nom du compte (seulement le nom de contact connu de l'enfant, ici aucun).
  assert.doesNotMatch(res.body, /lat|lng|Utilisateur/)
  // « En sécurité » : lu « handled » par une coque antérieure, `resolved` arrête la position.
  assert.equal((await act(owner, a.id, 'resolve')).statusCode, 200)
  assert.deepEqual((await deviceRead(fy.device, a.id)).json(), { status: 'handled', resolved: true })

  // Autre téléphone (même famille, autre enfant) : 404, comme une alerte inconnue.
  const mia = await pairedChild(owner, 'Mia')
  assert.equal((await deviceRead(mia.device, a.id)).statusCode, 404)
  assert.equal((await deviceRead(fy.device, randomUUID())).statusCode, 404)
  assert.equal((await deviceRead(fy.device, 'pas-un-uuid')).statusCode, 404)
  assert.ok([401, 403, 404].includes((await call(ctx.app, 'GET', `/api/device/sos/${a.id}`, { cookie: owner.cookie })).statusCode))

  // Limite : relu toutes les 5 s, 30 par minute au plus.
  let limited = false
  for (let i = 0; i < 40 && !limited; i++) limited = (await deviceRead(fy.device, a.id)).statusCode === 429
  assert.ok(limited)
})

// NAR-255 : déroulé du SOS natif envoyé au retour du réseau, lu par les membres sur l'alerte.
const putRun = (device, id, body) => native(ctx.app, 'PUT', `/api/device/sos-runs/${id}`, { token: device.accessToken, body })
test('déroulé du SOS natif : envoyé par le téléphone (idempotent), rattaché à son alerte, noms des contacts, jamais de position', async () => {
  const { owner, member, fy } = await famille()
  const maman = (await call(ctx.app, 'POST', `/api/children/${fy.kid.id}/contacts`, { cookie: owner.cookie, body: { name: 'Maman', phone: '034 12 345 67' } })).json()
  const papa = (await call(ctx.app, 'POST', `/api/children/${fy.kid.id}/contacts`, { cookie: owner.cookie, body: { name: 'Papa', phone: '033 12 345 67' } })).json()
  const a = (await open(fy.device)).json()
  const runId = randomUUID()
  const body = {
    alertId: a.id, ageS: 120, outcome: 'answered',
    steps: [
      { atS: 4, kind: 'sms', contactId: maman.id, result: 'sent' },
      { atS: 5, kind: 'sms', contactId: papa.id, result: 'failed' },
      { atS: 6, kind: 'call', contactId: maman.id, result: 'noAnswer' },
      { atS: 40, kind: 'call', contactId: papa.id, result: 'answered' }
    ]
  }
  let res = await putRun(fy.device, runId, body)
  assert.equal(res.statusCode, 200, res.body)
  // Renvoi (réseau coupé avant la réponse) : même déroulé, jamais deux.
  assert.equal((await putRun(fy.device, runId, body)).statusCode, 200)
  assert.equal((await ctx.db.query('SELECT count(*)::int AS n FROM sos_runs WHERE id = $1', [runId])).rows[0].n, 1)

  res = await read(member, a.id)
  assert.equal(res.statusCode, 200, res.body)
  const [run] = res.json().runs
  assert.equal(run.outcome, 'answered')
  assert.ok(Math.abs(Date.parse(run.startedAt) - (Date.now() - 120_000)) < 10_000)
  assert.deepEqual(run.steps, [
    { atS: 4, kind: 'sms', contact: 'Maman', result: 'sent' },
    { atS: 5, kind: 'sms', contact: 'Papa', result: 'failed' },
    { atS: 6, kind: 'call', contact: 'Maman', result: 'noAnswer' },
    { atS: 40, kind: 'call', contact: 'Papa', result: 'answered' }
  ])
  assert.doesNotMatch(JSON.stringify(run), /\+261|lat|lng/)

  // Contact retiré depuis : étape gardée, sans nom.
  assert.equal((await call(ctx.app, 'DELETE', `/api/contacts/${papa.id}`, { cookie: owner.cookie })).statusCode, 200)
  assert.equal((await read(owner, a.id)).json().runs[0].steps[1].contact, null)
})

test('déroulé du SOS natif : corps refusé (position, champ inconnu, étape mal formée), autre téléphone 409, alerte d’un autre téléphone ignorée, autre famille 404', async () => {
  const { owner, fy } = await famille()
  const mia = await pairedChild(owner, 'Mia')
  const a = (await open(fy.device)).json()
  const ok = { ageS: 10, outcome: 'emergency', steps: [{ atS: 1, kind: 'emergency' }] }
  for (const bad of [
    { ...ok, lat: -18.9 },
    { ...ok, steps: [{ atS: 1, kind: 'emergency', lat: -18.9 }] },
    { ...ok, steps: [{ atS: 1, kind: 'call', result: 'answered' }] },
    { ...ok, steps: [{ atS: 1, kind: 'sms', contactId: randomUUID(), result: 'answered' }] },
    { ...ok, outcome: 'calling' },
    { ...ok, steps: [{ atS: 1, kind: 'call', contactId: randomUUID(), result: 'pending' }] },
    { ...ok, steps: Array.from({ length: 61 }, () => ({ atS: 1, kind: 'emergency' })) }
  ]) assert.equal((await putRun(fy.device, randomUUID(), bad)).statusCode, 400, JSON.stringify(bad).slice(0, 80))
  assert.equal((await putRun(fy.device, 'pas-un-uuid', ok)).statusCode, 404)

  // SMS sans résultat à la fin du SOS : « pending » accepté.
  assert.equal((await putRun(fy.device, randomUUID(), { ...ok, steps: [{ atS: 2, kind: 'sms', contactId: randomUUID(), result: 'pending' }] })).statusCode, 200)
  const runId = randomUUID()
  assert.equal((await putRun(fy.device, runId, ok)).statusCode, 200)
  assert.equal((await putRun(mia.device, runId, ok)).statusCode, 409)
  // Alerte d'un autre téléphone : le déroulé n'y est pas rattaché.
  const runMia = randomUUID()
  assert.equal((await putRun(mia.device, runMia, { ...ok, alertId: a.id })).statusCode, 200)
  assert.equal((await ctx.db.query('SELECT alert_id FROM sos_runs WHERE id = $1', [runMia])).rows[0].alert_id, null)
  assert.deepEqual((await read(owner, a.id)).json().runs, [])

  const other = await newUser(ctx)
  await family(other)
  assert.equal((await read(other, a.id)).statusCode, 404)
  // Session de compte : jamais la route du téléphone.
  assert.ok([401, 403].includes((await call(ctx.app, 'PUT', `/api/device/sos-runs/${randomUUID()}`, { cookie: owner.cookie, body: ok })).statusCode))
})

// NAR-256 : SOS resté hors ligne (déroulé sans alerte en ligne) au journal de l'enfant et ouvert seul.
const journal = (u, childId, q = 'kind=all&include=sos&offline=1&counts=1') => call(ctx.app, 'GET', `/api/children/${childId}/journal?${q}`, { cookie: u.cookie })
const readRun = (u, id) => call(ctx.app, 'GET', `/api/sos-runs/${id}`, { cookie: u.cookie })
test('SOS hors ligne : au journal avec son issue et qui a décroché, compté du jour, déroulé lisible par tout membre, sans position', async () => {
  const { owner, member, fy } = await famille()
  const maman = (await call(ctx.app, 'POST', `/api/children/${fy.kid.id}/contacts`, { cookie: owner.cookie, body: { name: 'Maman', phone: '034 12 345 67' } })).json()
  const answered = randomUUID()
  assert.equal((await putRun(fy.device, answered, {
    ageS: 60, outcome: 'answered',
    steps: [{ atS: 3, kind: 'sms', contactId: maman.id, result: 'sent' }, { atS: 20, kind: 'call', contactId: maman.id, result: 'answered' }]
  })).statusCode, 200)
  const cancelled = randomUUID()
  assert.equal((await putRun(fy.device, cancelled, { ageS: 30, outcome: 'cancelled', steps: [{ atS: 2, kind: 'cancelled' }] })).statusCode, 200)
  // Déroulé rattaché à une alerte en ligne : jamais en double (l'alerte a déjà sa ligne).
  const a = (await open(fy.device)).json()
  const linked = randomUUID()
  assert.equal((await putRun(fy.device, linked, { alertId: a.id, ageS: 5, outcome: 'emergency', steps: [{ atS: 1, kind: 'emergency' }] })).statusCode, 200)

  let res = await journal(member, fy.kid.id)
  assert.equal(res.statusCode, 200, res.body)
  const sos = res.json().items.filter((i) => i.kind === 'sos')
  assert.deepEqual(sos.map((i) => i.id), [a.id, cancelled, answered])
  assert.deepEqual(sos.find((i) => i.id === answered), { id: answered, kind: 'sos', at: sos.find((i) => i.id === answered).at, offline: true, outcome: 'answered', answeredBy: 'Maman' })
  assert.equal(sos.find((i) => i.id === cancelled).answeredBy, null)
  // Alerte en ligne + SOS hors ligne répondu ; l'annulé n'est pas compté. Le répondu a commencé il y a
  // 60 s : juste après minuit à Madagascar (21:00 UTC), il est d'hier et n'entre pas dans le jour.
  const answeredToday = (await ctx.db.query("SELECT (now() - interval '60 seconds') AT TIME ZONE 'Indian/Antananarivo' >= date_trunc('day', now() AT TIME ZONE 'Indian/Antananarivo') AS t")).rows[0].t
  assert.equal(res.json().today.sos, answeredToday ? 2 : 1)
  assert.doesNotMatch(res.body, /\+261|"lat|"lng/)
  // Filtre SOS : aussi ; bundle antérieur (sans « offline ») : ni ligne ni compte.
  assert.equal((await journal(member, fy.kid.id, 'kind=sos&offline=1')).json().items.length, 3)
  res = await journal(member, fy.kid.id, 'kind=all&include=sos&counts=1')
  assert.deepEqual(res.json().items.filter((i) => i.kind === 'sos').map((i) => i.id), [a.id])
  assert.equal(res.json().today.sos, 1)
  assert.equal((await journal(member, fy.kid.id, 'kind=sos')).json().items.length, 1)

  res = await readRun(member, answered)
  assert.equal(res.statusCode, 200, res.body)
  assert.deepEqual({ ...res.json(), startedAt: undefined }, {
    id: answered, childId: fy.kid.id, alertId: null, outcome: 'answered', startedAt: undefined,
    steps: [{ atS: 3, kind: 'sms', contact: 'Maman', result: 'sent' }, { atS: 20, kind: 'call', contact: 'Maman', result: 'answered' }]
  })
  assert.equal(res.json().alertId, null)
  assert.equal((await readRun(owner, linked)).json().alertId, a.id)

  // Cascade arrêtée par un contact qui appelle après un décroché coupé : personne de nommé.
  const incoming = randomUUID()
  assert.equal((await putRun(fy.device, incoming, {
    ageS: 20, outcome: 'answered',
    steps: [{ atS: 3, kind: 'call', contactId: maman.id, result: 'answered' }, { atS: 40, kind: 'incoming' }]
  })).statusCode, 200)
  assert.equal((await journal(member, fy.kid.id)).json().items.find((i) => i.id === incoming).answeredBy, null)
  // Alerte purgée (alert_id remis à NULL) : son déroulé ne devient jamais un « SOS sans Internet ».
  const purged = randomUUID()
  assert.equal((await putRun(fy.device, purged, { ageS: 90 * 86_400 - 60, outcome: 'emergency', steps: [] })).statusCode, 200)
  assert.equal((await journal(member, fy.kid.id)).json().items.some((i) => i.id === purged), false)

  // Contact retiré depuis : sans nom, au journal comme au déroulé.
  assert.equal((await call(ctx.app, 'DELETE', `/api/contacts/${maman.id}`, { cookie: owner.cookie })).statusCode, 200)
  assert.equal((await journal(owner, fy.kid.id)).json().items.find((i) => i.id === answered).answeredBy, null)
  assert.equal((await readRun(owner, answered)).json().steps[1].contact, null)
})

test('SOS hors ligne : autre famille 404 (journal et déroulé), inconnu ou mal formé 404, sans session 401, admin sans accès', async () => {
  const { fy } = await famille()
  const runId = randomUUID()
  assert.equal((await putRun(fy.device, runId, { ageS: 10, outcome: 'interrupted', steps: [] })).statusCode, 200)
  const other = await newUser(ctx)
  await family(other)
  assert.equal((await readRun(other, runId)).statusCode, 404)
  assert.equal((await journal(other, fy.kid.id)).statusCode, 404)
  assert.equal((await readRun(other, randomUUID())).statusCode, 404)
  assert.equal((await readRun(other, 'pas-un-uuid')).statusCode, 404)
  assert.equal((await call(ctx.app, 'GET', `/api/sos-runs/${runId}`)).statusCode, 401)
  const admin = await newUser(ctx, { admin: true })
  assert.ok([403, 404].includes((await readRun(admin, runId)).statusCode))
  // Le téléphone ne lit pas les déroulés par la route des membres.
  assert.ok([401, 403].includes((await native(ctx.app, 'GET', `/api/sos-runs/${runId}`, { token: fy.device.accessToken })).statusCode))
})

// Revue « SOS pris en charge » (12/12/2026) : « Rasoa est en sécurité », un mot pour les autres, rouvrir.
const note = (u, id, text) => call(ctx.app, 'PUT', `/api/sos/${id}/note`, { cookie: u.cookie, body: { text } })
test('en sécurité : tout membre termine ; position refusée, plus au bandeau, famille prévenue ; mot et rouvrir réservés à son auteur', async () => {
  const { owner, manager, member, fy } = await famille()
  await pushToken(owner)
  await pushToken(manager)
  const a = (await open(fy.device)).json()
  assert.equal((await act(manager, a.id, 'handle')).statusCode, 200)
  const done = await act(manager, a.id, 'resolve')
  assert.equal(done.statusCode, 200, done.body)
  const view = done.json()
  assert.equal(view.status, 'resolved')
  assert.equal(view.resolvedBy.isMe, true)
  assert.equal(view.canReopen, true)
  assert.equal(view.note, null)
  // Rejoué : rendu tel quel, rien d'écrit deux fois.
  assert.equal((await act(owner, a.id, 'resolve')).json().resolvedBy.isMe, false)
  assert.equal((await act(owner, a.id, 'resolve')).json().canReopen, false)
  const pos = await position(fy.device, a.id)
  assert.equal(pos.statusCode, 409)
  assert.equal(pos.json().code, 'sos_closed')
  assert.deepEqual((await call(ctx.app, 'GET', '/api/families/me/sos', { cookie: member.cookie })).json().alerts, [])
  assert.equal((await act(member, a.id, 'coming')).json().code, 'sos_closed')
  assert.equal((await outbox(a.id, 'sos_resolved')).length, 2)
  // Le mot : son auteur seul, 140 caractères, chiffré, effacé par null.
  assert.equal((await note(owner, a.id, 'Coucou')).statusCode, 409)
  assert.equal((await note(manager, a.id, 'x'.repeat(141))).statusCode, 400)
  assert.equal((await call(ctx.app, 'PUT', `/api/sos/${a.id}/note`, { cookie: manager.cookie, body: { text: 'a', other: 1 } })).statusCode, 400)
  const written = await note(manager, a.id, '  Téléphone tombé, tout va bien  ')
  assert.equal(written.statusCode, 200, written.body)
  assert.equal(written.json().note, 'Téléphone tombé, tout va bien')
  assert.equal((await read(member, a.id)).json().note, 'Téléphone tombé, tout va bien')
  const { rows: [row] } = await ctx.db.query('SELECT note_enc FROM sos_alerts WHERE id = $1', [a.id])
  assert.ok(!String(row.note_enc).includes('tombé'), 'chiffré')
  // Au journal : lue « prise en charge » (bundle antérieur), par qui l'a prise.
  const log = (await call(ctx.app, 'GET', `/api/children/${fy.kid.id}/journal?kind=sos`, { cookie: owner.cookie })).json().items
  assert.equal(log.find((i) => i.id === a.id).status, 'handled')
  // Rouvrir : un autre membre non ; son auteur oui, le mot effacé ; après 10 min, non.
  assert.equal((await act(owner, a.id, 'reopen')).json().code, 'sos_reopen_refused')
  const back = await act(manager, a.id, 'reopen')
  assert.equal(back.statusCode, 200, back.body)
  assert.equal(back.json().status, 'handled')
  assert.equal(back.json().note, null)
  assert.equal((await act(manager, a.id, 'reopen')).json().code, 'sos_not_resolved')
  await act(manager, a.id, 'resolve')
  await ctx.db.query("UPDATE sos_alerts SET resolved_at = now() - interval '11 minutes' WHERE id = $1", [a.id])
  assert.equal((await read(manager, a.id)).json().canReopen, false)
  assert.equal((await act(manager, a.id, 'reopen')).json().code, 'sos_reopen_refused')
  // Annulée par l'enfant : pas de « en sécurité » ; autre famille : 404.
  const c = (await open(fy.device)).json()
  await cancel(fy.device, c.id)
  assert.equal((await act(owner, c.id, 'resolve')).json().code, 'sos_cancelled')
  const other = await newUser(ctx)
  await family(other)
  for (const kind of ['resolve', 'reopen']) assert.equal((await act(other, a.id, kind)).statusCode, 404)
  assert.equal((await note(other, a.id, 'x')).statusCode, 404)
})

// Revue « SOS pris en charge » : « Je ne peux plus y aller » et « Papa arrive » sur le téléphone de l'enfant.
test('je ne peux plus y aller : prise en charge levée, famille prévenue, bandeau sans lui ; revenir remet l’heure', async () => {
  const { owner, manager, member, fy } = await famille()
  await pushToken(owner)
  const a = (await open(fy.device)).json()
  assert.equal((await act(member, a.id, 'release')).json().code, 'sos_not_coming')
  assert.equal((await act(manager, a.id, 'coming')).statusCode, 200)
  assert.equal((await act(manager, a.id, 'handle')).statusCode, 200)
  const out = await act(manager, a.id, 'release')
  assert.equal(out.statusCode, 200, out.body)
  assert.equal(out.json().status, 'active')
  assert.equal(out.json().handledBy, null)
  assert.ok(out.json().events.some((e) => e.kind === 'released' && e.isMe))
  assert.equal((await outbox(a.id, 'sos_released')).length, 1)
  const list = (await call(ctx.app, 'GET', '/api/families/me/sos', { cookie: owner.cookie })).json().alerts
  assert.equal(list.find((x) => x.id === a.id).coming, null)
  // Un autre peut la prendre ; lui peut revenir (« J'arrive » à nouveau compté).
  assert.equal((await act(owner, a.id, 'handle')).statusCode, 200)
  await new Promise((r) => setTimeout(r, 20))
  assert.equal((await act(manager, a.id, 'coming')).statusCode, 200)
  assert.equal((await call(ctx.app, 'GET', '/api/families/me/sos', { cookie: owner.cookie })).json().alerts.find((x) => x.id === a.id).coming.isMe, false)
  // Terminée : plus de retrait.
  await act(owner, a.id, 'resolve')
  assert.equal((await act(manager, a.id, 'release')).json().code, 'sos_closed')
  const other = await newUser(ctx)
  await family(other)
  assert.equal((await act(other, a.id, 'release')).statusCode, 404)
})

test('téléphone de l’enfant : qui arrive, nommé par son contact lié (sinon null), jamais après un retrait', async () => {
  const { owner, manager, fy } = await famille()
  const a = (await open(fy.device)).json()
  assert.deepEqual((await deviceRead(fy.device, a.id)).json(), { status: 'active', coming: null })
  assert.equal((await act(manager, a.id, 'coming')).statusCode, 200)
  assert.deepEqual((await deviceRead(fy.device, a.id)).json(), { status: 'active', coming: { name: null } })
  // Contact lié au gestionnaire dans la liste de l'enfant : son nom de contact.
  const { rows: [m] } = await ctx.db.query('SELECT id FROM users WHERE email = $1', [manager.email])
  const added = await call(ctx.app, 'POST', `/api/children/${fy.kid.id}/contacts`, { cookie: owner.cookie, body: { name: 'Papa', phone: '+261341111111', memberUserId: m.id } })
  assert.equal(added.statusCode, 201, added.body)
  const res = await deviceRead(fy.device, a.id)
  assert.deepEqual(res.json(), { status: 'active', coming: { name: 'Papa' } })
  assert.doesNotMatch(res.body, /261|@/)
  await act(manager, a.id, 'release')
  assert.deepEqual((await deviceRead(fy.device, a.id)).json(), { status: 'active', coming: null })
  // Prise en charge puis retrait (NAR-338) : l'alerte redevient « en cours » pour le téléphone, personne n'arrive.
  assert.equal((await act(manager, a.id, 'handle')).statusCode, 200)
  assert.deepEqual((await deviceRead(fy.device, a.id)).json(), { status: 'handled', tracking: true, coming: { name: 'Papa' } })
  await act(manager, a.id, 'release')
  assert.deepEqual((await deviceRead(fy.device, a.id)).json(), { status: 'active', coming: null })
})

test('localisation coupée sur le téléphone (NAR-332) : `locationOff` d’après le dernier relevé, inconnu = null ; autre famille 404', async () => {
  const { owner, member, fy } = await famille()
  const a = (await open(fy.device)).json()
  const beat = (body) => native(ctx.app, 'POST', '/api/device/heartbeat', { token: fy.device.accessToken, body: { batteryPct: 80, charging: false, network: 'wifi', simState: 'ready', ...body } })
  // Aucun relevé de la localisation (coque antérieure) : inconnu.
  assert.equal((await read(owner, a.id)).json().locationOff, null)
  assert.equal((await beat({ locationEnabled: false })).statusCode, 200)
  assert.equal((await read(member, a.id)).json().locationOff, true)
  assert.equal((await call(ctx.app, 'GET', `/api/children/${fy.kid.id}/sos`, { cookie: owner.cookie })).json().sos.locationOff, true)
  // Rallumée : faux. Relevé sans le champ (coque antérieure) : la valeur gardée ne change pas.
  await beat({ locationEnabled: true })
  assert.equal((await read(owner, a.id)).json().locationOff, false)
  await beat({})
  assert.equal((await read(owner, a.id)).json().locationOff, false)
  const stranger = await newUser(ctx)
  await family(stranger)
  const res = await read(stranger, a.id)
  assert.equal(res.statusCode, 404)
  assert.ok(!res.body.includes('locationOff'))
})
