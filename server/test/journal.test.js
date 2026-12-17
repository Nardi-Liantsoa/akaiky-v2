import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { startDb, startApp, call, native, newUser, tokenIn } from './helpers.js'

const APK = { DEVICE_APK_URL: 'https://akaiky.test/downloads/akaiky-enfant.apk', DEVICE_APK_SIGNATURE_SHA256: 'A'.repeat(43) }
let dbh, ctx
before(async () => { dbh = await startDb(); ctx = await startApp(dbh.url, { API_RATE_LIMIT: '100000', INVITATION_EMAILS_PER_HOUR: '100000', ...APK }) })
after(async () => { await ctx.close(); dbh.stop() })

const BUNDLE = 'android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE'
const family = (u) => call(ctx.app, 'POST', '/api/families', { cookie: u.cookie, body: { name: 'Famille' } })
const events = (device, list) => native(ctx.app, 'POST', '/api/device/events', { token: device.accessToken, body: { events: list } })
const message = (device, slot) => native(ctx.app, 'POST', '/api/device/messages', { token: device.accessToken, body: { id: randomUUID(), slot, sentAt: new Date().toISOString() } })
const journal = (u, childId, query = '') => call(ctx.app, 'GET', `/api/children/${childId}/journal${query}`, { cookie: u.cookie })
const at = (minutesAgo) => new Date(Date.now() - minutesAgo * 60_000).toISOString()
// Quelques secondes avant maintenant : toujours « aujourd'hui », sauf dans les 6 premières
// secondes après minuit à Antananarivo.
const secondsAgo = (s) => new Date(Date.now() - s * 1000).toISOString()

// Aucune position dans une réponse : jamais de clé de position, jamais les coordonnées du test
// comme nombre ni dans un texte. Parcours du JSON plutôt qu'un motif sur le texte brut : une heure
// comme « …:47.531Z » contient les chiffres de la longitude sans être une position (NAR-322).
const POSITION_KEY = /^(lat|lng|lon|latitude|longitude|accuracy\w*)$/i
const POSITION_TEXT = /(?<![\d:.])-?(18\.914|47\.531)/
function assertNoPosition(value, path = '$') {
  if (Array.isArray(value)) return value.forEach((v, i) => assertNoPosition(v, `${path}[${i}]`))
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      assert.doesNotMatch(k, POSITION_KEY, `clé de position ${path}.${k}`)
      assertNoPosition(v, `${path}.${k}`)
    }
    return
  }
  if (typeof value === 'number') assert.ok(Math.abs(Math.abs(value) - 18.914561) > 0.01 && Math.abs(value - 47.531234) > 0.01, `coordonnée ${path}`)
  if (typeof value === 'string') assert.doesNotMatch(value, POSITION_TEXT, `coordonnée dans ${path}`)
}

test('assertNoPosition : une heure aux chiffres de la longitude passe, une position échoue', () => {
  assertNoPosition({ items: [{ id: randomUUID(), at: '2026-12-17T05:12:47.531Z', startedAt: '2026-12-17T05:18:18.914Z' }] })
  assert.throws(() => assertNoPosition({ items: [{ lat: 1 }] }))
  assert.throws(() => assertNoPosition({ items: [{ accuracyM: 12 }] }))
  assert.throws(() => assertNoPosition({ x: -18.914561 }))
  assert.throws(() => assertNoPosition({ x: 47.531234 }))
  assert.throws(() => assertNoPosition({ text: 'geo:-18.91456,47.53123' }))
})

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

test('journal : appels, bloqués, déverrouillages et messages, du plus récent au plus ancien, filtres et compteur', async () => {
  const owner = await newUser(ctx)
  await family(owner)
  const member = await join(owner, 'member')
  const fy = await pairedChild(owner, 'Fy')
  const maman = (await call(ctx.app, 'POST', `/api/children/${fy.kid.id}/contacts`, { cookie: owner.cookie, body: { name: 'Maman', phone: '034 12 345 67' } })).json()
  const out = { id: randomUUID(), kind: 'call_out', contactId: maman.id, name: 'Maman', phone: '+261341234567', startedAt: secondsAgo(6), durationS: 42 }
  const inc = { id: randomUUID(), kind: 'call_in', contactId: maman.id, name: 'Maman', phone: '+261341234567', startedAt: secondsAgo(5), durationS: 10 }
  const b1 = { id: randomUUID(), kind: 'call_blocked', phone: '+261329876543', startedAt: secondsAgo(4) }
  const b2 = { id: randomUUID(), kind: 'call_blocked', startedAt: secondsAgo(3) }
  const unlock = { id: randomUUID(), kind: 'unlock', source: 'code', startedAt: secondsAgo(2), durationS: 900 }
  assert.equal((await events(fy.device, [out, inc, b1, b2, unlock])).json().accepted.length, 5)
  assert.equal((await message(fy.device, 2)).statusCode, 200)

  const all = await journal(member, fy.kid.id, '?counts=1')
  assert.equal(all.statusCode, 200, all.body)
  assert.deepEqual(all.json().items.map((i) => i.kind), ['message', 'unlock', 'call_blocked', 'call_blocked', 'call_in', 'call_out'])
  // Tuiles du jour (heure de Madagascar) : 2 appels, 2 bloqués, 1 message, 1 déverrouillage.
  assert.deepEqual(all.json().today, { calls: 2, blocked: 2, messages: 1, unlocks: 1, sos: 0 })
  const [msg, unl, hidden, blocked] = all.json().items
  assert.equal(msg.slot, 2)
  assert.deepEqual(msg.readBy, [])
  assert.equal(unl.source, 'code')
  assert.equal(hidden.phone, null)
  assert.equal(blocked.phone, '+261329876543')
  assert.equal(all.json().items[4].name, 'Maman')

  assert.deepEqual((await journal(owner, fy.kid.id, '?kind=calls')).json().items.map((i) => i.kind), ['call_in', 'call_out'])
  assert.deepEqual((await journal(owner, fy.kid.id, '?kind=blocked')).json().items.map((i) => i.id), [b2.id, b1.id])
  assert.deepEqual((await journal(owner, fy.kid.id, '?kind=messages')).json().items.map((i) => i.kind), ['message'])
  assert.deepEqual((await journal(owner, fy.kid.id, '?kind=unlocks')).json().items.map((i) => i.kind), ['unlock'])
  assert.equal((await journal(owner, fy.kid.id)).json().today, undefined, 'nombres sur demande seulement')
})

test('tuiles du jour : un événement d’hier (heure de Madagascar) ne compte pas aujourd’hui', async () => {
  const owner = await newUser(ctx)
  await family(owner)
  const fy = await pairedChild(owner, 'Fy')
  // Minuit à Antananarivo (UTC+3) = 21:00 UTC la veille : 22:00 UTC « hier » est déjà aujourd'hui.
  const { rows: [{ start }] } = await ctx.db.query("SELECT date_trunc('day', now() AT TIME ZONE 'Indian/Antananarivo') AT TIME ZONE 'Indian/Antananarivo' AS start")
  const before = new Date(start.getTime() - 60_000).toISOString(), after = new Date(start.getTime() + 60_000).toISOString()
  const ok = [{ id: randomUUID(), kind: 'call_blocked', phone: '+261329876543', startedAt: before }]
  if (Date.parse(after) < Date.now()) ok.push({ id: randomUUID(), kind: 'call_blocked', phone: '+261329876543', startedAt: after })
  await events(fy.device, ok)
  const res = (await journal(owner, fy.kid.id, '?counts=1')).json()
  assert.equal(res.today.blocked, ok.length - 1)
})

test('cloisonnement : autre famille 404, sans session 401, admin sans accès', async () => {
  const a = await newUser(ctx)
  await family(a)
  const x = await pairedChild(a, 'Fy')
  await events(x.device, [{ id: randomUUID(), kind: 'call_blocked', phone: '+261329876543', startedAt: at(1) }])
  const b = await newUser(ctx)
  await family(b)
  assert.equal((await journal(b, x.kid.id)).statusCode, 404)
  assert.equal((await journal(b, randomUUID())).statusCode, 404)
  assert.equal((await journal(b, 'pas-un-uuid')).statusCode, 404)
  assert.equal((await journal(a, x.kid.id, '?before=abime')).statusCode, 400)
  assert.equal((await call(ctx.app, 'GET', `/api/children/${x.kid.id}/journal`)).statusCode, 401)
  const admin = await newUser(ctx, { admin: true })
  assert.ok([403, 404].includes((await journal(admin, x.kid.id)).statusCode))
})

test('pagination stable : ni doublon ni trou quand des événements arrivent entre deux pages', async () => {
  const owner = await newUser(ctx)
  await family(owner)
  const fy = await pairedChild(owner, 'Fy')
  const batch = Array.from({ length: 25 }, (_, i) => ({ id: randomUUID(), kind: 'call_blocked', phone: '+261329876543', startedAt: at(200 - i) }))
  await events(fy.device, batch)
  // Messages reçus dans la même milliseconde ou presque : départagés par l'identifiant.
  for (let i = 0; i < 6; i++) await message(fy.device, 1 + (i % 4))
  const first = (await journal(owner, fy.kid.id, '?limit=10')).json()
  assert.equal(first.items.length, 10)
  await message(fy.device, 3)
  await events(fy.device, [{ id: randomUUID(), kind: 'call_blocked', startedAt: at(0) }])
  const seen = [...first.items]
  let next = first.next
  while (next) {
    const page = (await journal(owner, fy.kid.id, `?limit=10&before=${encodeURIComponent(next)}`)).json()
    seen.push(...page.items)
    next = page.next
  }
  assert.equal(seen.length, 31)
  assert.equal(new Set(seen.map((i) => i.id)).size, 31)
})

// NAR-233 : un seul jour (heure de Madagascar), liste et nombres ; jour mal formé refusé.
test('jour choisi : liste et nombres de ce jour seul, bornes du fuseau, jour invalide, autre famille', async () => {
  const owner = await newUser(ctx)
  await family(owner)
  const fy = await pairedChild(owner, 'Fy')
  const { rows: [{ start, today, yesterday }] } = await ctx.db.query(
    `SELECT date_trunc('day', now() AT TIME ZONE 'Indian/Antananarivo') AT TIME ZONE 'Indian/Antananarivo' AS start,
            to_char(now() AT TIME ZONE 'Indian/Antananarivo', 'YYYY-MM-DD') AS today,
            to_char((now() AT TIME ZONE 'Indian/Antananarivo') - interval '1 day', 'YYYY-MM-DD') AS yesterday`)
  // Une minute avant minuit à Antananarivo (hier) et une minute après (aujourd'hui, si déjà passé).
  const late = { id: randomUUID(), kind: 'call_blocked', phone: '+261329876543', startedAt: new Date(start.getTime() - 60_000).toISOString() }
  const early = { id: randomUUID(), kind: 'call_in', name: 'Maman', phone: '+261341234567', startedAt: new Date(start.getTime() + 60_000).toISOString(), durationS: 5 }
  const list = [late]
  if (Date.parse(early.startedAt) < Date.now()) list.push(early)
  await events(fy.device, list)

  const y = (await journal(owner, fy.kid.id, `?day=${yesterday}&counts=1`)).json()
  assert.deepEqual(y.items.map((i) => i.id), [late.id])
  assert.deepEqual(y.today, { calls: 0, blocked: 1, messages: 0, unlocks: 0, sos: 0 })
  const d = (await journal(owner, fy.kid.id, `?day=${today}&counts=1`)).json()
  assert.ok(!d.items.some((i) => i.id === late.id), 'hier n’apparaît jamais aujourd’hui')
  assert.equal(d.today.blocked, 0)
  assert.equal(d.today.calls, list.length - 1)
  // Filtre et jour ensemble.
  assert.deepEqual((await journal(owner, fy.kid.id, `?day=${yesterday}&kind=calls`)).json().items, [])
  // Sans jour : tous les jours, comme avant.
  assert.ok((await journal(owner, fy.kid.id)).json().items.some((i) => i.id === late.id))

  for (const bad of ['2026-02-30', '2026-1-05', 'hier', '2026-11-25T00:00', '', '0000-01-01', '1999-12-31']) {
    const r = await journal(owner, fy.kid.id, `?day=${encodeURIComponent(bad)}`)
    assert.equal(r.statusCode, 400, bad)
    assert.equal(r.json().code, 'invalid_day')
  }
  const other = await newUser(ctx)
  await family(other)
  assert.equal((await journal(other, fy.kid.id, `?day=${yesterday}`)).statusCode, 404)
})

// NAR-244 : « day=today » = le jour du serveur (Madagascar) ; jamais hier. Sans day : tous les jours.
test('day=today : seulement aujourd’hui (liste et nombres), sans day : tous les jours', async () => {
  const owner = await newUser(ctx)
  await family(owner)
  const fy = await pairedChild(owner, 'Fy')
  const { rows: [{ start }] } = await ctx.db.query("SELECT date_trunc('day', now() AT TIME ZONE 'Indian/Antananarivo') AT TIME ZONE 'Indian/Antananarivo' AS start")
  const yesterday = { id: randomUUID(), kind: 'call_blocked', phone: '+261329876543', startedAt: new Date(start.getTime() - 60_000).toISOString() }
  const now = { id: randomUUID(), kind: 'call_blocked', phone: '+261329876543', startedAt: secondsAgo(2) }
  await events(fy.device, [yesterday, now])
  const today = await journal(owner, fy.kid.id, '?day=today&counts=1')
  assert.equal(today.statusCode, 200, today.body)
  const ids = today.json().items.map((i) => i.id)
  assert.ok(!ids.includes(yesterday.id), 'hier n’apparaît jamais dans « aujourd’hui »')
  if (Date.parse(now.startedAt) >= start.getTime()) {
    assert.ok(ids.includes(now.id))
    assert.ok(ids.length > 0)
  }
  // La date retenue est rendue : l'app la redemande pour les pages suivantes.
  assert.match(today.json().day, /^\d{4}-\d{2}-\d{2}$/)
  assert.equal(today.json().today.blocked, ids.length)
  assert.ok((await journal(owner, fy.kid.id)).json().items.some((i) => i.id === yesterday.id), 'sans day : tous les jours (accueil)')
  assert.equal((await journal(owner, fy.kid.id, '?day=Today')).statusCode, 400)
  // « Voir plus » : pages d'une seule ligne, curseur suivi ; jamais d'événement d'hier.
  const extra = [1, 3, 4].map((n) => ({ id: randomUUID(), kind: 'call_blocked', phone: '+261329876543', startedAt: secondsAgo(n) }))
  await events(fy.device, extra)
  const seen = []
  let before = null
  for (let i = 0; i < 10; i++) {
    const page = (await journal(owner, fy.kid.id, `?day=today&limit=1${before ? `&before=${encodeURIComponent(before)}` : ''}`)).json()
    seen.push(...page.items.map((x) => x.id))
    if (!page.next) break
    before = page.next
  }
  assert.ok(!seen.includes(yesterday.id), 'la pagination reste dans le jour')
  assert.equal(new Set(seen).size, seen.length, 'ni doublon')
})

// NAR-253 : la sortie du verrou apparaît dès son ouverture, pas seulement à sa fermeture.
const lock = (device, body) => native(ctx.app, 'PUT', '/api/device/lock', { token: device.accessToken, body })
test('sortie du verrou en cours : au journal dès son ouverture, comptée du jour ; fermée ou échue, remplacée sans doublon', async () => {
  const owner = await newUser(ctx)
  await family(owner)
  const member = await join(owner, 'member')
  const fy = await pairedChild(owner, 'Fy')
  assert.equal((await lock(fy.device, { remainingS: 600, openedAgoS: 300, source: 'remote' })).statusCode, 200)
  // Nombres du jour : jour de Madagascar. Juste après minuit là-bas (21:00 UTC), une sortie ouverte
  // il y a 5 min (ou une ligne datée d'il y a 15 min) est d'hier : comptée 0, pas 1.
  const { rows: [{ start }] } = await ctx.db.query("SELECT date_trunc('day', now() AT TIME ZONE 'Indian/Antananarivo') AT TIME ZONE 'Indian/Antananarivo' AS start")
  const todayCount = (iso) => (Date.parse(iso) >= start.getTime() ? 1 : 0)

  const res = (await journal(member, fy.kid.id, '?counts=1')).json()
  assert.equal(res.items.length, 1)
  const [open] = res.items
  assert.equal(open.kind, 'unlock')
  assert.equal(open.ongoing, true)
  assert.equal(open.source, 'remote')
  assert.equal(open.durationS, null)
  assert.ok(Math.abs(Date.parse(open.until) - (Date.now() + 600_000)) < 10_000, open.until)
  assert.ok(Math.abs(Date.parse(open.at) - (Date.now() - 300_000)) < 10_000, open.at)
  assert.equal(res.today.unlocks, todayCount(open.at))
  assert.deepEqual((await journal(owner, fy.kid.id, '?kind=unlocks')).json().items.map((i) => i.ongoing), [true])
  assert.deepEqual((await journal(owner, fy.kid.id, '?kind=calls')).json().items, [])
  assert.deepEqual((await journal(owner, fy.kid.id, '?day=today')).json().items.map((i) => i.ongoing), todayCount(open.at) ? [true] : [])

  // Fermeture : la ligne définitive arrive (souvent avant le rapport « verrouillé ») ; jamais deux lignes.
  // Horloge du téléphone en retard de 10 minutes : la ligne est reconnue quand même (heure du serveur).
  const closed = { id: randomUUID(), kind: 'unlock', source: 'remote', startedAt: at(15), durationS: 300 }
  assert.equal((await events(fy.device, [closed])).json().accepted.length, 1)
  const between = (await journal(owner, fy.kid.id, '?counts=1')).json()
  assert.deepEqual(between.items.map((i) => [i.id, i.ongoing ?? false]), [[closed.id, false]])
  assert.equal(between.today.unlocks, todayCount(closed.startedAt))
  assert.equal((await lock(fy.device, { remainingS: 0 })).statusCode, 200)
  assert.deepEqual((await journal(owner, fy.kid.id)).json().items.map((i) => i.id), [closed.id])

  // Nouvelle sortie ; la ligne d'une sortie précédente arrivée en retard (3 min, téléphone hors
  // ligne) ne l'efface pas.
  assert.equal((await lock(fy.device, { remainingS: 900, openedAgoS: 60, source: 'remote' })).statusCode, 200)
  const late = { id: randomUUID(), kind: 'unlock', source: 'remote', startedAt: at(4), durationS: 180 }
  assert.equal((await events(fy.device, [late])).json().accepted.length, 1)
  assert.deepEqual((await journal(owner, fy.kid.id)).json().items.map((i) => i.ongoing ?? false), [true, false, false])
  // Échue sans rapport (téléphone éteint) : disparue du journal.
  await ctx.db.query("UPDATE child_devices SET unlocked_until = now() - interval '1 second' WHERE child_id = $1", [fy.kid.id])
  assert.deepEqual((await journal(owner, fy.kid.id)).json().items.map((i) => i.id), [late.id, closed.id])

  // Autre famille : 404.
  const other = await newUser(ctx)
  await family(other)
  assert.equal((await journal(other, fy.kid.id)).statusCode, 404)
})

// NAR-252 : les SOS en ligne au journal (issue, filtre, nombre du jour), jamais leur position.
const openSos = (device) => native(ctx.app, 'POST', '/api/device/sos', { token: device.accessToken, body: { clientId: randomUUID() } })
test('SOS au journal : issue (pris en charge par qui, annulé, sans prise en charge), filtre, ordre, curseur, nombre du jour, sans position, autre famille 404', async () => {
  const owner = await newUser(ctx)
  await family(owner)
  const member = await join(owner, 'member')
  const fy = await pairedChild(owner, 'Fy')
  const call1 = { id: randomUUID(), kind: 'call_blocked', phone: '+261329876543', startedAt: secondsAgo(40) }
  assert.equal((await events(fy.device, [call1])).json().accepted.length, 1)
  // Trois SOS : annulé dans les 5 s, pris en charge par le member, échu sans prise en charge.
  const cancelled = (await openSos(fy.device)).json()
  assert.equal((await native(ctx.app, 'POST', `/api/device/sos/${cancelled.id}/cancel`, { token: fy.device.accessToken })).statusCode, 200)
  const handled = (await openSos(fy.device)).json()
  await native(ctx.app, 'POST', `/api/device/sos/${handled.id}/positions`, { token: fy.device.accessToken, body: { lat: -18.914561, lng: 47.531234, accuracyM: 12, ageS: 3 } })
  assert.equal((await call(ctx.app, 'POST', `/api/sos/${handled.id}/handle`, { cookie: member.cookie })).statusCode, 200)
  const missed = (await openSos(fy.device)).json()
  await ctx.db.query("UPDATE sos_alerts SET started_at = now() - interval '20 minutes', ends_at = now() - interval '5 minutes' WHERE id = $1", [missed.id])
  await ctx.db.query("UPDATE sos_alerts SET started_at = now() - interval '2 seconds' WHERE id = $1", [cancelled.id])
  await ctx.db.query("UPDATE sos_alerts SET started_at = now() - interval '1 seconds' WHERE id = $1", [handled.id])

  // App antérieure (sans include=sos) : jamais de ligne SOS dans « Tout ».
  assert.deepEqual((await journal(owner, fy.kid.id)).json().items.map((i) => i.id), [call1.id])
  const all = await journal(owner, fy.kid.id, '?counts=1&include=sos')
  assert.equal(all.statusCode, 200, all.body)
  const body = all.json()
  assert.deepEqual(body.items.map((i) => i.id), [handled.id, cancelled.id, call1.id, missed.id])
  const [h, c, , m] = body.items
  assert.equal(h.kind, 'sos')
  assert.equal(h.status, 'handled')
  assert.match(h.handledBy, /^Utilisateur \d+$/)
  assert.ok(h.handledAt)
  assert.equal(c.status, 'cancelled')
  assert.equal(c.handledBy, null)
  assert.equal(m.status, 'ended')
  // Annulés exclus du nombre du jour ; l'échu (il y a 20 min) compte s'il est d'aujourd'hui.
  const missedToday = (await ctx.db.query("SELECT (now() - interval '20 minutes') AT TIME ZONE 'Indian/Antananarivo' >= date_trunc('day', now() AT TIME ZONE 'Indian/Antananarivo') AS t")).rows[0].t
  assert.equal(body.today.sos, missedToday ? 2 : 1)
  // Jamais de position (ni dans un SOS, ni ailleurs dans la réponse).
  assertNoPosition(body)

  const only = (await journal(member, fy.kid.id, '?kind=sos')).json()
  assert.deepEqual(only.items.map((i) => i.kind), ['sos', 'sos', 'sos'])
  assert.deepEqual((await journal(owner, fy.kid.id, '?kind=blocked')).json().items.map((i) => i.id), [call1.id])

  // Curseur entre un SOS et un appel : ni doublon ni trou.
  const p1 = (await journal(owner, fy.kid.id, '?limit=2&include=sos')).json()
  const p2 = (await journal(owner, fy.kid.id, `?limit=2&include=sos&before=${encodeURIComponent(p1.next)}`)).json()
  assert.deepEqual([...p1.items, ...p2.items].map((i) => i.id), [handled.id, cancelled.id, call1.id, missed.id])

  const other = await newUser(ctx)
  await family(other)
  assert.equal((await journal(other, fy.kid.id, '?kind=sos')).statusCode, 404)
})

test('jours avec activité (NAR-290) : jours seulement, SOS signalé, autre famille 404, plage bornée', async () => {
  const owner = await newUser(ctx)
  await family(owner)
  const member = await join(owner, 'member')
  const fy = await pairedChild(owner, 'Fy')
  assert.equal((await events(fy.device, [{ id: randomUUID(), kind: 'unlock', source: 'code', startedAt: secondsAgo(5), durationS: 60 }])).statusCode, 200)
  const { rows: [{ today, yesterday }] } = await ctx.db.query("SELECT to_char(now() AT TIME ZONE 'Indian/Antananarivo', 'YYYY-MM-DD') AS today, to_char((now() AT TIME ZONE 'Indian/Antananarivo') - interval '1 day', 'YYYY-MM-DD') AS yesterday")
  const days = (q) => call(ctx.app, 'GET', `/api/children/${fy.kid.id}/journal/days${q}`, { cookie: member.cookie })
  const res = await days(`?from=${yesterday}&to=${today}`)
  assert.equal(res.statusCode, 200, res.body)
  assert.deepEqual(res.json(), { days: [{ day: today, sos: false }] })
  // Un SOS en ligne : le jour est marqué SOS.
  assert.equal((await native(ctx.app, 'POST', '/api/device/sos', { token: fy.device.accessToken, body: { clientId: randomUUID() } })).statusCode, 201)
  assert.deepEqual((await days(`?from=${today}&to=${today}`)).json(), { days: [{ day: today, sos: true }] })
  // Activité par heure du jour (toutes pages) : la sortie du verrou et le SOS, dont un SOS.
  const hours = (await journal(member, fy.kid.id, `?counts=1&limit=1&day=${today}`)).json().hours
  assert.deepEqual([hours.reduce((n, x) => n + x.n, 0), hours.reduce((n, x) => n + x.sos, 0)], [2, 1])
  assert.ok(hours.every((x) => Number.isInteger(x.h) && x.h >= 0 && x.h < 24))
  // Plage invalide ou trop longue, paramètre inconnu : 400.
  for (const q of ['', `?from=${today}`, `?from=${today}&to=${yesterday}`, '?from=2026-01-01&to=2026-03-15', `?from=${today}&to=${today}&x=1`]) {
    const bad = await days(q)
    assert.equal(bad.statusCode, 400, q)
    assert.equal(bad.json().code, 'invalid_range', q)
  }
  // Autre famille : 404.
  const stranger = await newUser(ctx)
  await family(stranger)
  assert.equal((await call(ctx.app, 'GET', `/api/children/${fy.kid.id}/journal/days?from=${today}&to=${today}`, { cookie: stranger.cookie })).statusCode, 404)
})

test('comptes d’usage (NAR-299) : messages par bouton, appels par contact, jours actifs ; nombres seuls ; autre famille 404', async () => {
  const owner = await newUser(ctx)
  await family(owner)
  const member = await join(owner, 'member')
  const fy = await pairedChild(owner, 'Fy')
  const maman = (await call(ctx.app, 'POST', `/api/children/${fy.kid.id}/contacts`, { cookie: owner.cookie, body: { name: 'Maman', phone: '034 12 345 67' } })).json()
  const papa = (await call(ctx.app, 'POST', `/api/children/${fy.kid.id}/contacts`, { cookie: owner.cookie, body: { name: 'Papa', phone: '034 76 543 21' } })).json()
  const list = [
    { id: randomUUID(), kind: 'call_out', contactId: maman.id, name: 'Maman', phone: '+261341234567', startedAt: secondsAgo(30), durationS: 42 },
    { id: randomUUID(), kind: 'call_in', contactId: maman.id, name: 'Maman', phone: '+261341234567', startedAt: secondsAgo(20), durationS: 10 },
    { id: randomUUID(), kind: 'call_out', contactId: papa.id, name: 'Papa', phone: '+261347654321', startedAt: secondsAgo(10), durationS: 0 },
    // Hors de la fenêtre de 7 jours : pas compté.
    { id: randomUUID(), kind: 'call_out', contactId: papa.id, name: 'Papa', phone: '+261347654321', startedAt: new Date(Date.now() - 8 * 86_400_000).toISOString(), durationS: 5 },
    { id: randomUUID(), kind: 'call_blocked', phone: '+261329876543', startedAt: secondsAgo(5) }
  ]
  assert.equal((await events(fy.device, list)).statusCode, 200)
  for (const slot of [1, 1, 3]) assert.equal((await message(fy.device, slot)).statusCode, 200)

  const usage = (u, id = fy.kid.id, q = '') => call(ctx.app, 'GET', `/api/children/${id}/usage${q}`, { cookie: u.cookie })
  const res = await usage(member)
  assert.equal(res.statusCode, 200, res.body)
  const body = res.json()
  assert.deepEqual(body.messages, { 1: 2, 3: 1 })
  const byContact = Object.fromEntries(body.calls.map((c) => [c.contactId, c.count]))
  assert.deepEqual(byContact, { [maman.id]: 2, [papa.id]: 1 })
  const { rows: [{ today }] } = await ctx.db.query("SELECT to_char(now() AT TIME ZONE 'Indian/Antananarivo', 'YYYY-MM-DD') AS today")
  assert.ok(body.activeDays.includes(today))
  assert.ok(body.activeDays.length <= 12)
  // Égaux au journal sur les mêmes 7 jours : appels de Maman.
  const calls = (await journal(member, fy.kid.id, '?kind=calls&limit=100')).json().items.filter((i) => i.contactId === maman.id)
  assert.equal(calls.length, byContact[maman.id])
  // Des nombres et des identifiants seulement : ni nom, ni numéro, ni texte, ni position.
  assert.doesNotMatch(res.body, /Maman|Papa|\+261|lat|lng|text/)

  // Paramètre inconnu : 400 ; autre famille ou enfant inconnu : 404.
  assert.equal((await usage(member, fy.kid.id, '?days=30')).statusCode, 400)
  const stranger = await newUser(ctx)
  await family(stranger)
  assert.equal((await usage(stranger)).statusCode, 404)
  assert.equal((await usage(member, randomUUID())).statusCode, 404)
})
