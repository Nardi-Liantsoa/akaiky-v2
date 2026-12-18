import { expect, test, type Page, type Route } from '@playwright/test'
import QRCode from 'qrcode'

// Scanner du code parent dans l'app enfant (NAR-333). Pont natif simulé comme dans child-home.spec.ts,
// caméra remplacée par un flux de toile qui montre un vrai QR « akaiky-pair:1:<jeton> » (décodé par jsQR).
// L'échange POST /device/pair ne répond pas : l'écran « Connexion du téléphone… » ne doit jamais attendre
// sans fin, ni montrer l'affiche « lecture » d'une vidéo arrêtée.
// NAR333_SHOTS=<dossier> : captures d'écran écrites dans ce dossier.

const API = 'https://akaiky.a-definir.invalid/api'
const SHOTS = process.env.NAR333_SHOTS
const TOKEN = 'A'.repeat(43)

async function openWaiting(page: Page, hold: { pair: (route: Route) => void, me?: (route: Route) => void }) {
  const qr = await QRCode.toDataURL(`akaiky-pair:1:${TOKEN}`, { margin: 4, width: 480 })
  await page.addInitScript((qrUrl: string) => {
    const store: Record<string, string> = {}
    const secure = ['setSynchronizeKeychain', 'internalGetItem', 'internalSetItem', 'internalRemoveItem', 'internalClearItemsWithPrefix', 'internalGetPrefixedKeys']
    const all = { find: () => ({ name: '*', rtype: 'promise' }) }
    const plugins = ['App', 'StatusBar', 'CapacitorUpdater', 'SecureStorage', 'AkaikyKiosk', 'AkaikyCall', 'AkaikyDevice', 'AkaikySos', 'AkaikyUpdate', 'AkaikyBackground', 'AkaikyLocation']
    const w = window as unknown as Record<string, unknown>
    w.androidBridge = { postMessage() {} }
    w.Capacitor = {
      PluginHeaders: plugins.map((name) => ({ name, methods: name === 'SecureStorage' ? secure.map((m) => ({ name: m, rtype: 'promise' })) : all })),
      nativeCallback: () => 'cb',
      nativePromise: async (plugin: string, method: string, o: Record<string, string> = {}) => {
        if (method === 'addListener') return 'cb'
        switch (`${plugin}.${method}`) {
          case 'App.getInfo': return { id: 'mg.nosytech.akaiky.enfant', name: 'Akaiky Enfant', build: '1', version: '1.0.0' }
          case 'App.getState': return { isActive: true }
          case 'SecureStorage.internalGetItem': return { data: store[o.prefixedKey] ?? null }
          case 'SecureStorage.internalSetItem': store[o.prefixedKey] = o.data; return {}
          case 'SecureStorage.internalRemoveItem': delete store[o.prefixedKey]; return { success: true }
          case 'SecureStorage.internalGetPrefixedKeys': return { keys: [] }
          case 'AkaikyDevice.getProvisioning': return {}
          case 'AkaikyDevice.getInfo': return { deviceOwner: false, model: 'test', osVersion: '14', appVersion: '1.0.0' }
          case 'AkaikyDevice.getStatus': return { battery: 80, charging: false, network: 'wifi', simState: 'ready' }
          case 'AkaikyCall.screeningRole': return { available: true, held: false }
          case 'AkaikyCall.peekIncoming': return { events: [] }
          case 'AkaikySos.state': return { active: false }
        }
        if (plugin === 'AkaikyKiosk') return { deviceOwner: false, armed: false, locked: false, mode: 'partial' }
        return {}
      }
    }
    // Caméra : une toile qui montre le QR du parent.
    const img = new Image()
    img.src = qrUrl
    navigator.mediaDevices.getUserMedia = async () => {
      await img.decode()
      const canvas = document.createElement('canvas')
      canvas.width = 640; canvas.height = 640
      const ctx = canvas.getContext('2d')!
      const draw = () => { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 640, 640); ctx.drawImage(img, 80, 80, 480, 480) }
      draw()
      setInterval(draw, 100)
      return canvas.captureStream(10)
    }
  }, qr)
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.origin === 'http://127.0.0.1:4173') return route.fallback()
    if (!url.href.startsWith(API)) return route.abort('blockedbyclient')
    const path = url.pathname.replace(/^\/api/, '')
    if (path === '/device/pair') return hold.pair(route)
    if (path === '/device/me' && hold.me) return hold.me(route)
    if (path === '/device/me') return route.fulfill({ json: { device: { id: 'd1' }, child: { id: 'k1', firstName: 'Fy' } } })
    return route.fulfill({ json: {} })
  })
  await page.clock.install()
  await page.goto('/')
  await page.waitForURL('**/enfant')
}

test.use({ viewport: { width: 360, height: 640 } })
test.beforeEach(({ browserName }) => {
  test.skip(browserName !== 'chromium', 'écran Android seulement')
})

test('échange sans réponse : abandonné à 20 s, « Pas d’Internet » ; vidéo arrêtée cachée', async ({ page }) => {
  await openWaiting(page, { pair: () => { /* jamais de réponse */ } })
  await page.getByRole('button', { name: 'Scanner un QR code plutôt' }).click()
  const status = page.getByRole('status').filter({ hasText: 'Connexion du téléphone…' })
  await expect(status).toBeVisible()
  // Caméra arrêtée : la vidéo est cachée (sinon la WebView Android montre son affiche « lecture »).
  await expect(page.locator('.scan video')).toBeHidden()
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/1-connexion.png` })
  await page.clock.fastForward(19_000)
  await expect(status).toBeVisible()
  await page.clock.fastForward(1_500)
  await expect(page.getByRole('heading', { name: 'Pas d’Internet' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Réessayer' })).toBeVisible()
})

test('appairage lent : « Ça prend trop de temps » à 30 s ; relié plus tard : « Salut Fy ! »', async ({ page }) => {
  let pair: Route | null = null
  let me: Route | null = null
  await openWaiting(page, { pair: (r) => { pair = r }, me: (r) => { me = r } })
  await page.getByRole('button', { name: 'Scanner un QR code plutôt' }).click()
  const status = page.getByRole('status').filter({ hasText: 'Connexion du téléphone…' })
  await expect(status).toBeVisible()
  await page.clock.fastForward(15_000)
  await expect.poll(() => pair).not.toBeNull()
  await pair!.fulfill({ status: 201, json: { device: { id: 'd1' }, child: { id: 'k1' }, accessToken: 'at', refreshToken: 'rt', expiresIn: 900 } })
  await expect.poll(() => me).not.toBeNull()
  await page.clock.fastForward(14_000)
  await expect(status).toBeVisible()
  await page.clock.fastForward(1_500)
  await expect(page.getByRole('heading', { name: 'Ça prend trop de temps' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Réessayer' })).toBeVisible()
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/2-trop-long.png` })
  // Le serveur finit par répondre : relié quand même.
  await me!.fulfill({ json: { device: { id: 'd1' }, child: { id: 'k1', firstName: 'Fy' } } })
  await expect(page.getByText('Salut Fy !')).toBeVisible()
})

test('« Réessayer » rouvre la caméra, qui relit le code', async ({ page }) => {
  await openWaiting(page, { pair: () => { /* jamais de réponse */ } })
  await page.getByRole('button', { name: 'Scanner un QR code plutôt' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Connexion du téléphone…' })).toBeVisible()
  await page.clock.fastForward(21_000)
  await page.getByRole('button', { name: 'Réessayer' }).click()
  // Code relu aussitôt : de nouveau « Connexion », jamais un écran vide.
  await expect(page.getByRole('status').filter({ hasText: 'Connexion du téléphone…' })).toBeVisible()
})

// Code tapé (mode simple, NAR-345) : saisie en grand, collage avec tirets et minuscules accepté,
// envoyé comme `code`, jamais comme jeton ; erreurs traduites.
test('code tapé : collé avec tirets et minuscules, envoyé comme `code`, puis « Salut Fy ! »', async ({ page }) => {
  let body: Record<string, unknown> | null = null
  await openWaiting(page, { pair: (r) => {
    body = r.request().postDataJSON()
    void r.fulfill({ status: 201, json: { device: { id: 'd1' }, child: { id: 'k1' }, accessToken: 'at', refreshToken: 'rt', expiresIn: 900 } })
  } })
  await expect(page.getByText('Seul ton parent a ce code.')).toBeVisible()
  await page.getByRole('button', { name: 'Taper le code du parent' }).click()
  const input = page.getByRole('textbox', { name: 'Code du parent' })
  await expect(input).toBeFocused()
  await expect(input).toHaveAttribute('autocapitalize', 'characters')
  const submit = page.getByRole('button', { name: 'Relier ce téléphone' })
  await input.pressSequentially('k7mq')
  await expect(submit).toBeDisabled()
  await input.fill('')
  await input.pressSequentially('k7mq-2xpa')
  await expect(input).toHaveValue('k7mq-2xpa')
  await expect(submit).toBeEnabled()
  if (SHOTS) { await page.clock.runFor(500); await page.screenshot({ path: `${SHOTS}/3-code.png` }) }
  await submit.click()
  await expect(page.getByText('Salut Fy !')).toBeVisible()
  expect(body).toEqual({ code: 'K7MQ2XPA', model: 'test', osVersion: '14', appVersion: '1.0.0' })
})

test('code tapé : faux ou expiré, puis trop d’essais ; « Taper à nouveau » rend la saisie', async ({ page }) => {
  let n = 0
  await openWaiting(page, { pair: (r) => {
    n++
    expect(r.request().postDataJSON().code).toBe('K7MQ2XPA')
    void r.fulfill(n === 1 ? { status: 401, json: { error: 'x', code: 'pairing_invalid' } } : { status: 429, json: { error: 'x', code: 'pair_code_rate_limited' } })
  } })
  await page.getByRole('button', { name: 'Taper le code du parent' }).click()
  // Collé avec du texte autour : le code isolé est pris.
  await page.getByRole('textbox', { name: 'Code du parent' }).fill('Code : k7mq-2xpa')
  await page.getByRole('button', { name: 'Relier ce téléphone' }).click()
  await expect(page.getByRole('heading', { name: 'Ce code ne marche pas' })).toBeVisible()
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/4-faux.png` })
  await page.getByRole('button', { name: 'Taper à nouveau' }).click()
  await expect(page.getByRole('textbox', { name: 'Code du parent' })).toHaveValue('Code : k7mq-2xpa')
  await page.getByRole('button', { name: 'Relier ce téléphone' }).click()
  await expect(page.getByRole('heading', { name: 'Trop d’essais' })).toBeVisible()
})

test('code tapé sans réponse : « Pas d’Internet » à 20 s', async ({ page }) => {
  await openWaiting(page, { pair: () => { /* jamais de réponse */ } })
  await page.getByRole('button', { name: 'Taper le code du parent' }).click()
  await page.getByRole('textbox', { name: 'Code du parent' }).pressSequentially('K7MQ2XPA')
  await page.getByRole('button', { name: 'Relier ce téléphone' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Connexion du téléphone…' })).toBeVisible()
  await page.clock.fastForward(20_500)
  await expect(page.getByRole('heading', { name: 'Pas d’Internet' })).toBeVisible()
})
