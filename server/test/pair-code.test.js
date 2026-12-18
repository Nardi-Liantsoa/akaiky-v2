// Appairage par code saisi (mode simple) : le code affiché au parent remplace le QR scanné par l'enfant.
import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { startDb, startApp, call, newUser, NATIVE } from './helpers.js'
import { PAIR_CODE_ALPHABET, normalizePairCode } from '../src/pair-code.js'

const APK = { DEVICE_APK_URL: 'https://akaiky.test/downloads/akaiky-enfant.apk', DEVICE_APK_SIGNATURE_SHA256: 'A'.repeat(43) }
let dbh, ctx
before(async () => { dbh = await startDb(); ctx = await startApp(dbh.url, { API_RATE_LIMIT: '100000', ...APK }) })
after(async () => { await ctx.close(); dbh.stop() })

const BUNDLE = 'android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE'
let ipSeq = 0
const freshIp = () => `10.9.${Math.floor(++ipSeq / 250)}.${ipSeq % 250 + 1}`
const pairing = (u, childId, body = { code: true }) => call(ctx.app, 'POST', `/api/children/${childId}/pairing`, { cookie: u.cookie, body })
const pair = (body, ip = freshIp()) => ctx.app.inject({
  method: 'POST', url: '/api/device/pair', remoteAddress: ip,
  headers: { origin: NATIVE }, payload: { model: 'Pixel 3a', osVersion: '14', appVersion: '1.0', ...body }
})
const devices = (u, childId) => call(ctx.app, 'GET', `/api/children/${childId}/devices`, { cookie: u.cookie })

async function owned(name = 'Fy') {
  const owner = await newUser(ctx)
  await call(ctx.app, 'POST', '/api/families', { cookie: owner.cookie, body: { name: 'Famille' } })
  const fy = (await call(ctx.app, 'POST', '/api/children', { cookie: owner.cookie, body: { parentalConsent: true, firstName: name } })).json()
  return { owner, fy }
}
// Un code du bon format qui n'a pas été émis : le dernier signe d'un code réel changé.
const otherCode = (code) => code.slice(0, 7) + PAIR_CODE_ALPHABET[(PAIR_CODE_ALPHABET.indexOf(code[7]) + 1) % PAIR_CODE_ALPHABET.length]

test('avec réinitialisation (sans `code: true`) : aucun code émis ni gardé ; champ inconnu → 400', async () => {
  const { owner, fy } = await owned()
  const res = await pairing(owner, fy.id, {})
  assert.equal(res.statusCode, 201, res.body)
  assert.equal(res.json().code, undefined)
  const { rows: [row] } = await ctx.db.query('SELECT code_hash FROM pairing_tokens WHERE child_id = $1 AND used_at IS NULL', [fy.id])
  assert.equal(row.code_hash, null)
  assert.equal((await pairing(owner, fy.id, { simple: true })).statusCode, 400)
})

test('le QR porte aussi un code de 8 caractères sans ambiguïté ; le jeton reste valable', async () => {
  const { owner, fy } = await owned()
  const res = await pairing(owner, fy.id)
  assert.equal(res.statusCode, 201, res.body)
  const { code } = res.json()
  assert.match(code, new RegExp(`^[${PAIR_CODE_ALPHABET}]{8}$`))
  assert.doesNotMatch(code, /[01ILO]/)
  assert.equal((await pair({ token: res.json().provisioning[BUNDLE]['akaiky.pairing'] })).statusCode, 201)
})

test('code saisi : relie SON enfant, même réponse que le jeton ; casse, espaces et tirets ignorés', async () => {
  const { owner, fy } = await owned()
  const other = await owned('Rasoa')
  await pairing(other.owner, other.fy.id)
  const { code } = (await pairing(owner, fy.id)).json()
  const typed = `${code.slice(0, 4).toLowerCase()} - ${code.slice(4)}`
  const ok = await pair({ code: typed })
  assert.equal(ok.statusCode, 201, ok.body)
  assert.deepEqual(Object.keys(ok.json()).sort(), ['accessToken', 'child', 'device', 'expiresIn', 'refreshToken'])
  assert.equal(ok.json().child.id, fy.id)
  assert.equal((await devices(owner, fy.id)).json().length, 1)
  assert.equal((await devices(other.owner, other.fy.id)).json().length, 0)
  assert.doesNotMatch(ok.body, new RegExp(code))
})

test('code rejoué, code faux, expiré ou mal formé → 401 identique ; le jeton de la même ligne est consommé aussi', async () => {
  const { owner, fy } = await owned()
  const res = await pairing(owner, fy.id)
  const { code } = res.json()
  assert.equal((await pair({ code })).statusCode, 201)
  const replay = await pair({ code })
  assert.equal(replay.statusCode, 401)
  assert.equal(replay.json().code, 'pairing_invalid')
  assert.deepEqual((await pair({ token: res.json().provisioning[BUNDLE]['akaiky.pairing'] })).json(), replay.json())
  const fresh = (await pairing(owner, fy.id)).json().code
  assert.deepEqual((await pair({ code: otherCode(fresh) })).json(), replay.json())
  assert.deepEqual((await pair({ code: 'OOOO0000' })).json(), replay.json())
  assert.deepEqual((await pair({ code: 'ABC' })).json(), replay.json())
  await ctx.db.query("UPDATE pairing_tokens SET expires_at = now() - interval '1 second' WHERE child_id = $1 AND used_at IS NULL", [fy.id])
  assert.deepEqual((await pair({ code: fresh })).json(), replay.json())
})

test('un nouveau code remplace le précédent', async () => {
  const { owner, fy } = await owned()
  const first = (await pairing(owner, fy.id)).json().code
  const second = (await pairing(owner, fy.id)).json().code
  assert.equal((await pair({ code: first })).statusCode, 401)
  assert.equal((await pair({ code: second })).statusCode, 201)
})

test('deux saisies simultanées du même code : un seul téléphone', async () => {
  const { owner, fy } = await owned()
  const { code } = (await pairing(owner, fy.id)).json()
  const results = await Promise.all(Array.from({ length: 4 }, () => pair({ code })))
  assert.deepEqual(results.map((r) => r.statusCode).sort(), [201, 401, 401, 401])
  assert.equal((await devices(owner, fy.id)).json().length, 1)
})

test('10 échecs par réseau et par 15 min : le 11e essai est refusé, même juste ; un appairage réussi ne compte pas', async () => {
  const { owner, fy } = await owned()
  const ip = '10.200.0.1'
  const first = (await pairing(owner, fy.id)).json().code
  for (let i = 0; i < 9; i++) assert.equal((await pair({ code: otherCode(first) }, ip)).statusCode, 401)
  assert.equal((await pair({ code: first }, ip)).statusCode, 201)
  const { code } = (await pairing(owner, fy.id)).json()
  assert.equal((await pair({ code: otherCode(code) }, ip)).statusCode, 401)
  const blocked = await pair({ code }, ip)
  assert.equal(blocked.statusCode, 429)
  assert.equal(blocked.json().code, 'pair_code_rate_limited')
  assert.equal((await pair({ code }, '10.200.0.2')).statusCode, 201)
  // Aucune IP en clair dans les compteurs.
  const { rows } = await ctx.db.query("SELECT name FROM security_quotas WHERE name LIKE 'pair_code_ip:%'")
  assert.ok(rows.length > 0 && rows.every((r) => !r.name.includes('10.200')))
})

test('IPv6 : la limite vaut pour tout le /48, pas seulement le /64', async () => {
  const { owner, fy } = await owned()
  const { code } = (await pairing(owner, fy.id)).json()
  for (let i = 0; i < 10; i++) assert.equal((await pair({ code: otherCode(code) }, `2001:db8:77:${i.toString(16)}::1`)).statusCode, 401)
  assert.equal((await pair({ code }, '2001:db8:77:ff::1')).statusCode, 429)
  assert.equal((await pair({ code }, '2001:db8:78::1')).statusCode, 201)
})

test('quota global des échecs atteint : 429 pour tous, alerte notée ; le jeton du QR passe toujours', async () => {
  const { owner, fy } = await owned()
  const res = await pairing(owner, fy.id)
  await ctx.db.query(`INSERT INTO security_quotas(name, hits, expires_at) VALUES ('pair_code', 3000, now() + interval '1 hour')
    ON CONFLICT (name) DO UPDATE SET hits = 3000, expires_at = now() + interval '1 hour'`)
  const blocked = await pair({ code: res.json().code })
  assert.equal(blocked.statusCode, 429)
  assert.equal(blocked.json().code, 'pair_code_rate_limited')
  const { rows: [alert] } = await ctx.db.query("SELECT occurrences FROM security_alerts WHERE kind = 'pair_code_quota'")
  assert.ok(alert)
  assert.equal((await pair({ token: res.json().provisioning[BUNDLE]['akaiky.pairing'] })).statusCode, 201)
  await ctx.db.query("DELETE FROM security_quotas WHERE name = 'pair_code'")
})

test('jeton ET code, ni l’un ni l’autre, champ inconnu → 400', async () => {
  const { owner, fy } = await owned()
  const res = (await pairing(owner, fy.id)).json()
  const token = res.provisioning[BUNDLE]['akaiky.pairing']
  assert.equal((await pair({ token, code: res.code })).statusCode, 400)
  assert.equal((await pair({})).statusCode, 400)
  assert.equal((await pair({ code: res.code, childId: fy.id })).statusCode, 400)
  assert.equal((await pair({ code: 'x'.repeat(40) })).statusCode, 400)
})

test('code stocké haché, jamais en clair', async () => {
  const { owner, fy } = await owned()
  const { code } = (await pairing(owner, fy.id)).json()
  const { rows: [row] } = await ctx.db.query('SELECT code_hash FROM pairing_tokens WHERE child_id = $1 AND used_at IS NULL', [fy.id])
  assert.equal(row.code_hash.length, 32)
  assert.ok(!row.code_hash.toString('latin1').includes(code))
})

test('normalisation : tirets, espaces, casse ; signes ambigus et longueur refusés', () => {
  assert.equal(normalizePairCode('abcd-efgh'), 'ABCDEFGH')
  assert.equal(normalizePairCode(' 2345 6789 '), '23456789')
  assert.equal(normalizePairCode('ABCDEFG0'), null)
  assert.equal(normalizePairCode('ABCDEFGI'), null)
  assert.equal(normalizePairCode('ABCDEFG'), null)
  assert.equal(normalizePairCode(42), null)
})
