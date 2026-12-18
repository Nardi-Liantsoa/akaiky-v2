import { expect, test, type Page } from '@playwright/test'
import jsQR from 'jsqr'
import { PNG } from 'pngjs'
import { FAMILY, mockApi, USER } from './mock'

// Relier sans réinitialisation (NAR-326, maquettes 2026-12-relier-qr) : choix du chemin, QR de l'APK,
// puis le code de 8 signes que l'enfant tape (NAR-345) ; en second, le QR d'appairage « akaiky-pair:1:<jeton> ».
const FY = { id: '6f1c2b1e-0000-4000-8000-000000000101', firstName: 'Fy', avatarColor: 'orange', createdAt: '2026-11-11T10:00:00Z', parentCodeSetAt: null, remoteUnlockUntil: null, phoneLastSeenAt: null, sosSiren: false }
const PHONE = { id: '6f1c2b1e-0000-4000-8000-0000000000d1', model: 'Galaxy A17', osVersion: '14', appVersion: '1.0', createdAt: new Date().toISOString(), lastSeenAt: new Date().toISOString() }
// NAR333_SHOTS=<dossier> : captures d'écran écrites dans ce dossier.
const SHOTS = process.env.NAR333_SHOTS
const APK = 'https://akaiky.test/downloads/akaiky-enfant.apk'
const token = (n: number) => `${n}`.repeat(43).slice(0, 43)
const CODES = ['K7MQ2XPA', 'H3RT9WCE']
const pairing = (n: number, withCode = true) => ({
  status: 201,
  body: {
    ...(withCode ? { code: CODES[(n - 1) % 2] } : {}),
    expiresAt: new Date(Date.now() + 15 * 60000).toISOString(),
    provisioning: {
      'android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION': APK,
      'android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE': { 'akaiky.pairing': token(n), 'akaiky.api': 'https://akaiky.test' }
    }
  }
})

// Contenu réel d'un QR affiché : l'image est décodée, comme le ferait le téléphone.
async function qrText(page: Page, alt: string) {
  const src = await page.getByRole('img', { name: alt }).getAttribute('src')
  const png = PNG.sync.read(Buffer.from(String(src).replace(/^data:image\/png;base64,/, ''), 'base64'))
  return jsQR(new Uint8ClampedArray(png.data), png.width, png.height)?.data ?? null
}

async function setup(page: Page, failFirst = false, withCode = true) {
  let created = 0
  let failed = !failFirst
  let phones: typeof PHONE[] = []
  await mockApi(page, {
    'GET /api/auth/me': () => ({ body: { user: USER } }),
    'GET /api/auth/mfa/status': () => ({ body: { challenge: null } }),
    'GET /api/families/me': () => ({ body: FAMILY }),
    'GET /api/children': () => ({ body: [FY] }),
    [`GET /api/children/${FY.id}/devices`]: () => ({ body: phones }),
    [`GET /api/children/${FY.id}/status`]: () => ({ body: { devices: [] } }),
    [`GET /api/children/${FY.id}/contacts`]: () => ({ body: { contacts: [] } }),
    [`GET /api/children/${FY.id}/schedules`]: () => ({ body: [] }),
    [`POST /api/children/${FY.id}/pairing`]: () => {
      if (!failed) { failed = true; return { status: 503, body: { error: 'x', code: 'pairing_unavailable' } } }
      return pairing(++created, withCode)
    }
  })
  return { created: () => created, link: () => { phones = [PHONE] } }
}

test('sans réinitialisation : choix, QR de l’APK, code à taper (QR en second), relié en protection partielle', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const api = await setup(page)
  await page.goto(`/espace/enfant/${FY.id}/telephone`)

  // Choix : sans réinitialisation proposé d'emblée, avec ce qu'il coûte.
  await expect(page.getByText('Comment voulez-vous le protéger ?')).toBeVisible()
  await expect(page.getByRole('radio', { name: /Sans réinitialisation/ })).toBeChecked()
  await expect(page.getByRole('radio', { name: /Avec réinitialisation/ })).not.toBeChecked()
  await expect(page.getByText('un enfant décidé peut sortir d’Akaiky', { exact: false })).toBeVisible()
  await page.getByRole('button', { name: 'Continuer', exact: true }).click()

  // 1 · Installer : le QR ouvre le téléchargement de l'APK.
  await expect(page.getByText('Sans réinitialisation · protection partielle')).toBeVisible()
  await expect(page.locator('ol.segs li')).toHaveText(['1 · Installer', '2 · Ouvrir', '3 · Code'])
  await expect(page.getByRole('heading', { name: 'Installez Akaiky Enfant sur son téléphone' })).toBeVisible()
  await expect.poll(() => qrText(page, 'QR code du téléchargement d’Akaiky Enfant')).toBe(APK)
  await expect(page.getByText('Activez « Autoriser cette source » pour le navigateur.')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

  // 3 · Code : le code de la même ligne (resservie, encore 15 min), en grand, en deux groupes de quatre.
  await page.getByRole('button', { name: 'C’est installé' }).click()
  await expect(page.getByRole('heading', { name: 'Sur le téléphone de Fy' })).toBeVisible()
  const code = page.getByRole('img', { name: 'Code d’appairage : K 7 M Q 2 X P A' })
  await expect(code).toHaveText('K7MQ 2XPA')
  await expect(page.getByText('Ouvrez Akaiky Enfant, touchez « Taper le code du parent », puis tapez ce code.')).toBeVisible()
  expect(await code.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(32)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/0-parent-code.png`, fullPage: true })
  expect(api.created()).toBe(1)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  // En second, le QR de la même ligne : le jeton seul, jamais une URL.
  await page.getByRole('button', { name: 'Montrer un QR code plutôt' }).click()
  await expect.poll(() => qrText(page, 'Code d’appairage à scanner avec Akaiky Enfant')).toBe(`akaiky-pair:1:${token(1)}`)
  await page.getByRole('button', { name: 'Montrer le code à taper' }).click()
  await expect(code).toBeVisible()
  await expect(page.getByText(/^Encore 1[45]:\d\d$/)).toBeVisible()
  await expect(page.getByText('En attente du téléphone de Fy…')).toBeVisible()
  expect(page.url()).not.toContain(token(1))

  // « Nouveau code » : un autre code, l'ancien ne vaut plus rien.
  await page.getByRole('button', { name: 'Nouveau code' }).click()
  await expect(page.getByRole('img', { name: 'Code d’appairage : H 3 R T 9 W C E' })).toHaveText('H3RT 9WCE')
  expect(page.url()).not.toContain('H3RT')

  // Le téléphone scanne : relié, protection partielle, l'assistant reste à faire avec l'enfant.
  api.link()
  await expect(page.getByRole('heading', { name: 'Le téléphone de Fy est relié' })).toBeVisible({ timeout: 10000 })
  await expect(page.getByTestId('partial-badge')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Sur son téléphone, maintenant' })).toBeVisible()
})

test('serveur antérieur (pas de code) : le QR d’appairage seul, comme avant', async ({ page }) => {
  await setup(page, true, false)
  await page.goto(`/espace/enfant/${FY.id}/telephone`)
  await page.getByRole('button', { name: 'Continuer', exact: true }).click()
  await page.getByRole('button', { name: 'C’est installé' }).click()
  await expect.poll(() => qrText(page, 'Code d’appairage à scanner avec Akaiky Enfant')).toBe(`akaiky-pair:1:${token(1)}`)
  await expect(page.getByRole('button', { name: 'Montrer un QR code plutôt' })).toHaveCount(0)
  await expect(page.getByText('Ouvrez Akaiky Enfant, touchez « Scanner un QR code plutôt », puis visez ce code.')).toBeVisible()
})

test('avec réinitialisation : le parcours en quatre étapes, inchangé', async ({ page }) => {
  await setup(page)
  await page.goto(`/espace/enfant/${FY.id}/telephone`)
  await page.getByRole('radio', { name: /Avec réinitialisation/ }).click()
  await page.getByRole('button', { name: 'Continuer', exact: true }).click()
  await expect(page.locator('ol.segs li')).toHaveText(['1 · Préparer', '2 · Remettre à zéro', '3 · Six touches', '4 · Scanner'])
  await expect(page.getByText('Protection complète · environ 15 minutes')).toBeVisible()
})

test('sans réinitialisation en malgache et en anglais : textes traduits', async ({ page }) => {
  await setup(page)
  for (const [lang, ask, cont] of [['mg', 'Ahoana no tianao hiarovana azy ?', 'Tohizo'], ['en', 'How do you want to protect it?', 'Continue']] as const) {
    await page.addInitScript((l) => localStorage.setItem('akaiky-v2.lang', l), lang)
    await page.goto(`/espace/enfant/${FY.id}/telephone`)
    await expect(page.getByText(ask)).toBeVisible()
    await page.getByRole('button', { name: cont, exact: true }).click()
    await expect(page.locator('ol.segs li')).toHaveCount(3)
  }
})

test('QR de l’APK en échec : « Réessayer » le redemande', async ({ page }) => {
  await setup(page, true)
  await page.goto(`/espace/enfant/${FY.id}/telephone`)
  await page.getByRole('button', { name: 'Continuer', exact: true }).click()
  await expect(page.getByRole('alert')).toBeVisible()
  await page.getByRole('button', { name: 'Réessayer' }).click()
  await expect.poll(() => qrText(page, 'QR code du téléchargement d’Akaiky Enfant')).toBe(APK)
  await expect(page.getByRole('alert')).toHaveCount(0)
})
