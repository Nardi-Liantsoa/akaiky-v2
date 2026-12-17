import { expect, test, type Page } from '@playwright/test'
import jsQR from 'jsqr'
import { PNG } from 'pngjs'
import { FAMILY, mockApi, USER } from './mock'

// Relier sans réinitialisation (NAR-326, maquettes 2026-12-relier-qr) : choix du chemin, QR de l'APK,
// puis QR d'appairage « akaiky-pair:1:<jeton> » que l'app enfant scanne.
const FY = { id: '6f1c2b1e-0000-4000-8000-000000000101', firstName: 'Fy', avatarColor: 'orange', createdAt: '2026-11-11T10:00:00Z', parentCodeSetAt: null, remoteUnlockUntil: null, phoneLastSeenAt: null, sosSiren: false }
const PHONE = { id: '6f1c2b1e-0000-4000-8000-0000000000d1', model: 'Galaxy A17', osVersion: '14', appVersion: '1.0', createdAt: new Date().toISOString(), lastSeenAt: new Date().toISOString() }
const APK = 'https://akaiky.test/downloads/akaiky-enfant.apk'
const token = (n: number) => `${n}`.repeat(43).slice(0, 43)
const pairing = (n: number) => ({
  status: 201,
  body: {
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

async function setup(page: Page, failFirst = false) {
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
      return pairing(++created)
    }
  })
  return { created: () => created, link: () => { phones = [PHONE] } }
}

test('sans réinitialisation : choix, QR de l’APK, QR d’appairage avec le jeton seul, relié en protection partielle', async ({ page }) => {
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
  await expect(page.locator('ol.segs li')).toHaveText(['1 · Installer', '2 · Ouvrir', '3 · Scanner'])
  await expect(page.getByRole('heading', { name: 'Installez Akaiky Enfant sur son téléphone' })).toBeVisible()
  await expect.poll(() => qrText(page, 'QR code du téléchargement d’Akaiky Enfant')).toBe(APK)
  await expect(page.getByText('Activez « Autoriser cette source » pour le navigateur.')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

  // 3 · Scanner : le même jeton resservi (encore 15 min), jamais une URL.
  await page.getByRole('button', { name: 'C’est installé' }).click()
  await expect(page.getByRole('heading', { name: 'Sur le téléphone de Fy' })).toBeVisible()
  await expect.poll(() => qrText(page, 'Code d’appairage à scanner avec Akaiky Enfant')).toBe(`akaiky-pair:1:${token(1)}`)
  expect(api.created()).toBe(1)
  await expect(page.getByText(/^Encore 1[45]:\d\d$/)).toBeVisible()
  await expect(page.getByText('En attente du téléphone de Fy…')).toBeVisible()
  expect(page.url()).not.toContain(token(1))

  // « Nouveau code » : un autre jeton, l'ancien ne vaut plus rien.
  await page.getByRole('button', { name: 'Nouveau code' }).click()
  await expect.poll(() => qrText(page, 'Code d’appairage à scanner avec Akaiky Enfant')).toBe(`akaiky-pair:1:${token(2)}`)

  // Le téléphone scanne : relié, protection partielle, l'assistant reste à faire avec l'enfant.
  api.link()
  await expect(page.getByRole('heading', { name: 'Le téléphone de Fy est relié' })).toBeVisible({ timeout: 10000 })
  await expect(page.getByTestId('partial-badge')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Sur son téléphone, maintenant' })).toBeVisible()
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
