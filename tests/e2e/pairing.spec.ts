import { expect, test, type Page } from '@playwright/test'
import { FAMILY, mockApi, USER } from './mock'

const me = { 'GET /api/auth/me': () => ({ body: { user: USER } }), 'GET /api/auth/mfa/status': () => ({ body: { challenge: null } }) }
const FY = { id: '6f1c2b1e-0000-4000-8000-000000000101', firstName: 'Fy', avatarColor: 'orange', createdAt: '2026-11-11T10:00:00Z', parentCodeSetAt: null, remoteUnlockUntil: null, phoneLastSeenAt: null, sosSiren: false }
const PHONE = { id: '6f1c2b1e-0000-4000-8000-0000000000d1', model: 'Pixel 3a', osVersion: '14', appVersion: '1.0', createdAt: '2026-11-18T10:00:00Z', lastSeenAt: '2026-11-18T10:00:00Z' }
// Board 28 (NAR-305) : un écran par étape ; le QR code n'est proposé qu'à l'étape 3.
const next = (page: Page) => page.getByRole('button', { name: 'C’est fait, étape suivante' })
async function toQrStep(page: Page) {
  await next(page).click()
  await next(page).click()
}
const provisioning = {
  'android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME': 'mg.nosytech.akaiky.enfant/mg.nosytech.akaiky.AkaikyDeviceAdminReceiver',
  'android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE': { 'akaiky.pairing': 'x'.repeat(43), 'akaiky.api': 'https://akaiky.test' }
}

test('gestionnaire : QR 15 minutes, le téléphone apparaît, le QR disparaît, retrait confirmé sur place', async ({ page }) => {
  let phones: typeof PHONE[] = []
  const calls = await mockApi(page, {
    ...me,
    'GET /api/families/me': () => ({ body: FAMILY }),
    'GET /api/children': () => ({ body: [FY] }),
    [`GET /api/children/${FY.id}/devices`]: () => ({ body: phones }),
    [`POST /api/children/${FY.id}/pairing`]: () => ({ status: 201, body: { expiresAt: new Date(Date.now() + 15 * 60000).toISOString(), provisioning } }),
    [`POST /api/devices/${PHONE.id}/revoke`]: () => { phones = []; return { body: { ok: true } } },
    // Jours actifs (NAR-299) : il y a 3 et 5 jours, à l'heure de Madagascar.
    [`GET /api/children/${FY.id}/usage`]: () => ({ body: { messages: {}, calls: [], activeDays: [3, 5].map((n) => new Date(Date.now() + 3 * 3_600_000 - n * 86_400_000).toISOString().slice(0, 10)) } })
  })
  // Fy n'a pas de téléphone : la carte de l'accueil propose de le relier (NAR-193, NAR-195).
  await page.goto('/espace')
  await page.getByRole('link', { name: 'Relier le téléphone de Fy' }).click()
  await expect(page.getByRole('heading', { name: 'Relier son téléphone' })).toBeVisible()
  await toQrStep(page)
  await expect(page.getByRole('heading', { name: 'Scannez le QR code' })).toBeVisible()
  await expect(page.getByText('Aucun téléphone appairé pour l’instant.')).toBeVisible()

  await page.getByRole('button', { name: 'Afficher le QR code' }).click()
  await expect(page.getByRole('img', { name: 'QR code de configuration du téléphone' })).toBeVisible()
  await expect(page.getByText('Valable 15 minutes · usage unique')).toBeVisible()
  await expect(page.getByText(/^Encore 1[45]:\d\d$/)).toBeVisible()

  // Le téléphone s'appaire : au relevé suivant (5 s), il apparaît et le QR utilisé disparaît.
  phones = [PHONE]
  // Écran de réussite (NAR-311, board G), puis « Voir son téléphone » mène à sa carte.
  await expect(page.getByRole('heading', { name: 'Le téléphone de Fy est relié' })).toBeVisible({ timeout: 10000 })
  await expect(page.getByRole('status').filter({ hasText: 'Téléphone appairé.' })).toHaveCount(1)
  await expect(page.getByRole('img', { name: 'QR code de configuration du téléphone' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Voir son téléphone' }).click()
  await expect(page.getByText('Pixel 3a')).toBeVisible()
  // « Toujours joignable ? » : les jours actifs en vert, en plus du jour du dernier signe (hors des 12 jours ici).
  await expect(page.locator('.days li.seen')).toHaveCount(2)

  // Retrait confirmé sur place (maquette « Téléphone de Rasoa — mobile », 11/12/2026) : « Annuler » ne retire rien.
  const remove = page.getByRole('button', { name: 'Retirer ce téléphone' })
  await remove.click()
  const ask = page.getByRole('group', { name: 'Retirer ce téléphone ? Vous ne recevrez plus ses alertes.' })
  await expect(ask).toBeVisible()
  await ask.getByRole('button', { name: 'Annuler' }).click()
  await expect(ask).toHaveCount(0)
  expect(calls.filter((r) => r.method() === 'POST' && r.url().endsWith('/revoke'))).toHaveLength(0)
  await remove.click()
  await ask.getByRole('button', { name: 'Oui, retirer' }).click()
  await expect(page.getByText('Aucun téléphone appairé pour l’instant.')).toBeVisible()
  expect(calls.filter((r) => r.method() === 'POST' && r.url().endsWith('/revoke'))).toHaveLength(1)
})

test('QR expiré : retiré, proposition d’un nouveau', async ({ page }) => {
  await mockApi(page, {
    ...me,
    'GET /api/families/me': () => ({ body: FAMILY }),
    'GET /api/children': () => ({ body: [FY] }),
    [`GET /api/children/${FY.id}/devices`]: () => ({ body: [] }),
    [`POST /api/children/${FY.id}/pairing`]: () => ({ status: 201, body: { expiresAt: new Date(Date.now() + 2000).toISOString(), provisioning } })
  })
  await page.goto(`/espace/enfant/${FY.id}/telephone`)
  await toQrStep(page)
  await page.getByRole('button', { name: 'Afficher le QR code' }).click()
  await expect(page.getByRole('img', { name: 'QR code de configuration du téléphone' })).toBeVisible()
  await expect(page.getByText('Ce QR code a expiré.')).toBeVisible({ timeout: 6000 })
  await expect(page.getByRole('img', { name: 'QR code de configuration du téléphone' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Nouveau QR code' })).toBeVisible()
})

test('serveur sans APK configuré : message clair', async ({ page }) => {
  await mockApi(page, {
    ...me,
    'GET /api/families/me': () => ({ body: FAMILY }),
    'GET /api/children': () => ({ body: [FY] }),
    [`GET /api/children/${FY.id}/devices`]: () => ({ body: [] }),
    [`POST /api/children/${FY.id}/pairing`]: () => ({ status: 503, body: { error: 'x', code: 'pairing_unavailable' } })
  })
  await page.goto(`/espace/enfant/${FY.id}/telephone`)
  await toQrStep(page)
  await page.getByRole('button', { name: 'Afficher le QR code' }).click()
  await expect(page.getByRole('alert')).toHaveText('La configuration des téléphones n’est pas encore disponible sur ce serveur.')
})

test('un contact (member) est renvoyé à l’accueil', async ({ page }) => {
  await mockApi(page, {
    ...me,
    'GET /api/families/me': () => ({ body: { ...FAMILY, role: 'member' } }),
    'GET /api/children': () => ({ body: [FY] })
  })
  await page.goto(`/espace/enfant/${FY.id}/telephone`)
  await expect(page).toHaveURL(/\/espace$/)
})

// Board 28 (NAR-305) : barre en trois segments nommés, un écran par étape, le QR seulement au geste.
const pairingApi = (onPairing: () => void = () => {}) => ({
  ...me,
  'GET /api/families/me': () => ({ body: FAMILY }),
  'GET /api/children': () => ({ body: [FY] }),
  [`GET /api/children/${FY.id}/devices`]: () => ({ body: [] }),
  [`POST /api/children/${FY.id}/pairing`]: () => { onPairing(); return { status: 201, body: { expiresAt: new Date(Date.now() + 15 * 60000).toISOString(), provisioning } } }
})

test('360 px : trois segments, un écran par étape, retour possible, sans défilement horizontal ; QR au toucher', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 })
  let created = 0
  await mockApi(page, pairingApi(() => { created++ }))
  await page.goto(`/espace/enfant/${FY.id}/telephone`)
  await expect(page.getByRole('heading', { level: 1, name: 'Relier son téléphone' })).toBeVisible()
  await expect(page.getByText('Environ 5 minutes')).toBeVisible()
  const segs = page.locator('ol.segs li')
  await expect(segs).toHaveText(['1 · Réinitialiser', '2 · Six touches', '3 · Scanner'])
  const current = page.locator('ol.segs li[aria-current="step"]')
  const prev = page.getByRole('button', { name: '‹ Étape précédente' })

  // Étape 1 : réinitialiser, avec la note sur le verrou ; pas de retour possible.
  await expect(current).toHaveText('1 · Réinitialiser')
  await expect(page.getByRole('heading', { level: 2, name: 'Réinitialisez le téléphone' })).toBeVisible()
  await expect(page.getByText('Ensuite, il sera verrouillé : on n’en sort qu’avec votre code parent à 6 chiffres.')).toBeVisible()
  await expect(prev).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Afficher le QR code' })).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

  // Étape 2 : six touches ; la note n'est plus là ; « Étape précédente » ramène à la 1.
  await next(page).click()
  await expect(current).toHaveText('2 · Six touches')
  await expect(page.getByRole('heading', { level: 2, name: 'Touchez 6 fois l’écran' })).toBeVisible()
  await expect(page.getByText('Ensuite, il sera verrouillé', { exact: false })).toHaveCount(0)
  await prev.click()
  await expect(current).toHaveText('1 · Réinitialiser')
  await expect(page.getByRole('heading', { level: 2, name: 'Réinitialisez le téléphone' })).toBeVisible()

  // Étape 3 : le QR et les téléphones ; rien n'est créé sans geste.
  await toQrStep(page)
  await expect(current).toHaveText('3 · Scanner')
  await expect(page.getByRole('heading', { level: 2, name: 'Scannez le QR code' })).toBeVisible()
  await expect(next(page)).toHaveCount(0)
  await expect(prev).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect(created).toBe(0)
  await page.getByRole('button', { name: 'Afficher le QR code' }).click()
  await expect(page.getByRole('img', { name: /QR/ })).toBeVisible()
  expect(created).toBe(1)
  // QR affiché : plus de retour en arrière (le jeton reste valable pendant le scan).
  await expect(prev).toHaveCount(0)
})

test('ordinateur : QR au clic seulement, à l’étape 3 (un nouveau jeton annulerait un QR déjà affiché ailleurs)', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  let created = 0
  await mockApi(page, pairingApi(() => { created++ }))
  await page.goto(`/espace/enfant/${FY.id}/telephone`)
  await expect(page.locator('ol.segs li')).toHaveCount(3)
  await toQrStep(page)
  expect(created).toBe(0)
  await page.getByRole('button', { name: 'Afficher le QR code' }).click()
  await expect(page.getByRole('img', { name: /QR/ })).toBeVisible()
  expect(created).toBe(1)
})
