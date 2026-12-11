// « La semaine de Rasoa » (NAR-311) : bilan d'une semaine du lundi au dimanche, jour de Madagascar.
import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { startDb, startApp, call, native, newUser, tokenIn } from './helpers.js'

const APK = { DEVICE_APK_URL: 'https://akaiky.test/downloads/akaiky-enfant.apk', DEVICE_APK_SIGNATURE_SHA256: 'A'.repeat(43) }
const BUNDLE = 'android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE'
let dbh, ctx
before(async () => { dbh = await startDb(); ctx = await startApp(dbh.url, { API_RATE_LIMIT: '100000', INVITATION_EMAILS_PER_HOUR: '100000', ...APK }) })
after(async () => { await ctx.close(); dbh.stop() })

const family = (u) => call(ctx.app, 'POST', '/api/families', { cookie: u.cookie, body: { name: 'Famille' } })
const events = (device, list) => native(ctx.app, 'POST', '/api/device/events', { token: device.accessToken, body: { events: list } })
const message = (device, slot) => native(ctx.app, 'POST', '/api/device/messages', { token: device.accessToken, body: { id: randomUUID(), slot, sentAt: new Date().toISOString() } })
const openSos = (device) => native(ctx.app, 'POST', '/api/device/sos', { token: device.accessToken, body: { clientId: randomUUID() } })
const shift = (key, n) => new Date(Date.parse(`${key}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)
// Heure de Madagascar (UTC+3, sans heure d'été) d'un jour donné.
const mg = (key, hour) => new Date(Date.parse(`${key}T00:00:00Z`) + (hour - 3) * 3600_000).toISOString()

async function join(owner, role) {
  const guest = await newUser(ctx)
  await call(ctx.app, 'POST', '/api/families/me/invitations', { cookie: owner.cookie, body: { email: guest.email, role } })
  const token = tokenIn(ctx.sent.findLast((m) => m.to === guest.email && m.text.includes('#invite=')), 'invite')
  await call(ctx.app, 'POST', '/api/invitations/accept', { cookie: guest.cookie, body: { token } })
  return guest
}
async function pairedChild(owner, firstName) {
  const kid = (await call(ctx.app, 'POST', '/api/children', { cookie: owner.cookie, body: { parentalConsent: true, firstName } })).json()
  const qr = await call(ctx.app, 'POST', `/api/children/${kid.id}/pairing`, { cookie: owner.cookie })
  const res = await native(ctx.app, 'POST', '/api/device/pair', { body: { token: qr.json().provisioning[BUNDLE]['akaiky.pairing'], model: 'Pixel 3a', osVersion: '14', appVersion: '1.0' } })
  assert.equal(res.statusCode, 201, res.body)
  return { kid, device: res.json() }
}

test('semaine (NAR-311) : 7 jours du lundi au dimanche, totaux, SOS et son jour, jour le plus actif, bouton préféré, sorties ; nombres seuls', async () => {
  const owner = await newUser(ctx)
  await family(owner)
  const member = await join(owner, 'member')
  const fy = await pairedChild(owner, 'Fy')
  const maman = (await call(ctx.app, 'POST', `/api/children/${fy.kid.id}/contacts`, { cookie: owner.cookie, body: { name: 'Maman', phone: '034 12 345 67' } })).json()
  const { rows: [{ today }] } = await ctx.db.query("SELECT to_char(now() AT TIME ZONE 'Indian/Antananarivo', 'YYYY-MM-DD') AS today")
  const dow = new Date(`${today}T00:00:00Z`).getUTCDay()
  // Semaine précédente, complète : du lundi au dimanche.
  const mon = shift(today, -((dow + 6) % 7) - 7)
  const [tue, wed, thu, fri, sat, sun] = [1, 2, 3, 4, 5, 6].map((n) => shift(mon, n))
  const call1 = (kind, at, durationS = 30) => ({ id: randomUUID(), kind, contactId: maman.id, name: 'Maman', phone: '+261341234567', startedAt: at, durationS })
  const list = [
    call1('call_out', mg(mon, 10)),
    { id: randomUUID(), kind: 'call_blocked', phone: '+261329876543', startedAt: mg(wed, 9) },
    call1('call_in', mg(fri, 9)), call1('call_out', mg(fri, 15)), call1('call_out', mg(fri, 16)),
    { id: randomUUID(), kind: 'unlock', source: 'code', startedAt: mg(fri, 18), durationS: 600 },
    { id: randomUUID(), kind: 'unlock', source: 'remote', startedAt: mg(sat, 11), durationS: 300 },
    // Lundi suivant à 00:30, heure de Madagascar (dimanche 21:30 UTC) : hors de la semaine.
    call1('call_out', mg(shift(sun, 1), 0.5)),
    // Dimanche précédent à 23:30 : hors de la semaine.
    call1('call_out', mg(shift(mon, -1), 23.5))
  ]
  assert.equal((await events(fy.device, list)).json().accepted.length, list.length)
  for (const slot of [3, 1, 3]) assert.equal((await message(fy.device, slot)).statusCode, 200)
  await ctx.db.query('UPDATE quick_messages SET created_at = $2 WHERE child_id = $1', [fy.kid.id, mg(tue, 8)])
  // SOS du jeudi pris en charge ; un autre, annulé, ne compte pas.
  const sos = (await openSos(fy.device)).json()
  assert.equal((await call(ctx.app, 'POST', `/api/sos/${sos.id}/handle`, { cookie: member.cookie })).statusCode, 200)
  const cancelled = (await openSos(fy.device)).json()
  assert.equal((await native(ctx.app, 'POST', `/api/device/sos/${cancelled.id}/cancel`, { token: fy.device.accessToken })).statusCode, 200)
  await ctx.db.query("UPDATE sos_alerts SET started_at = $2, ends_at = $2::timestamptz + interval '15 minutes' WHERE child_id = $1", [fy.kid.id, mg(thu, 11)])

  const week = (u, q = '', id = fy.kid.id) => call(ctx.app, 'GET', `/api/children/${id}/week${q}`, { cookie: u.cookie })
  const res = await week(member, `?end=${sun}`)
  assert.equal(res.statusCode, 200, res.body)
  const body = res.json()
  assert.equal(body.start, mon)
  assert.equal(body.end, sun)
  assert.deepEqual(body.days, [
    { day: mon, count: 1, sos: 0 }, { day: tue, count: 3, sos: 0 }, { day: wed, count: 1, sos: 0 }, { day: thu, count: 1, sos: 1 },
    { day: fri, count: 4, sos: 0 }, { day: sat, count: 1, sos: 0 }, { day: sun, count: 0, sos: 0 }
  ])
  assert.deepEqual(body.totals, { calls: 4, messages: 3, sos: 1, sosHandled: 1, blocked: 1, unlocks: 2 })
  assert.deepEqual(body.sosDays, [thu])
  assert.equal(body.busiestDay, fri)
  assert.equal(body.favouriteSlot, 3)
  assert.equal(body.unlockMinutes, 15)
  // Des nombres et des jours : ni nom, ni numéro, ni texte, ni position.
  assert.doesNotMatch(res.body, /Maman|\+261|lat|lng|text|name|phone/)
  // N'importe quel jour de la semaine désigne la même semaine.
  assert.deepEqual((await week(owner, `?end=${wed}`)).json(), body)

  // Sans end : la semaine qui finit le dimanche le plus récent (aujourd'hui si c'est dimanche).
  const latest = (await week(member)).json()
  assert.equal(latest.end, shift(today, -dow))
  assert.equal(latest.start, shift(latest.end, -6))
  assert.equal(latest.days.length, 7)

  // Semaine vide : zéros, ni jour le plus actif ni bouton préféré.
  const empty = (await week(member, `?end=${shift(mon, -14)}`)).json()
  assert.deepEqual([empty.busiestDay, empty.favouriteSlot, empty.unlockMinutes, empty.sosDays], [null, null, 0, []])

  // Paramètre inconnu ou jour invalide : 400 ; autre famille ou enfant inconnu : 404 ; sans session : 401.
  for (const q of ['?end=2026-02-30', '?end=demain', `?end=${sun}&days=14`, '?from=2026-01-01']) {
    const bad = await week(member, q)
    assert.equal(bad.statusCode, 400, q)
    assert.equal(bad.json().code, 'invalid_week', q)
  }
  const stranger = await newUser(ctx)
  await family(stranger)
  assert.equal((await week(stranger)).statusCode, 404)
  assert.equal((await week(member, '', randomUUID())).statusCode, 404)
  assert.equal((await week(member, '', 'pas-un-id')).statusCode, 404)
  assert.equal((await call(ctx.app, 'GET', `/api/children/${fy.kid.id}/week`)).statusCode, 401)
})
