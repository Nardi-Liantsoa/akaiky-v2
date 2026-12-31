import { expect, test, type Page } from '@playwright/test'
import { FAMILY, mockApi, USER } from './mock'
import { openSection } from './settings'

// Canvas « Encore plus loin » (NAR-311) : board A (hors ligne, chargement, injoignable) et board G
// (réussites et pages vides).
const me = { 'GET /api/auth/me': () => ({ body: { user: USER } }), 'GET /api/auth/mfa/status': () => ({ body: { challenge: null } }) }
const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString()
const FY = { id: '6f1c2b1e-0000-4000-8000-000000000101', firstName: 'Fy', avatarColor: 'orange', createdAt: '2026-11-11T10:00:00Z', parentCodeSetAt: null, remoteUnlockUntil: null, phoneLastSeenAt: minutesAgo(2), phone: '+261341234567', sosSiren: false }
const DEVICE_ID = '6f1c2b1e-0000-4000-8000-0000000000d1'
const device = (over: Record<string, unknown> = {}) => ({
  id: DEVICE_ID, model: 'Pixel 3a', batteryPct: 57, charging: false, network: 'wifi', simState: 'ready', statusAt: minutesAgo(2), alerts: [], ...over
})
const PAPA = { userId: '6f1c2b1e-0000-4000-8000-000000000002', name: 'Rado', role: 'manager', isMe: false }
const FAMILY2 = { ...FAMILY, members: [...FAMILY.members, PAPA] }

function home(page: Page, child: typeof FY, status: Record<string, unknown>, extra: Parameters<typeof mockApi>[1] = {}) {
  return mockApi(page, {
    ...me,
    'GET /api/families/me': () => ({ body: FAMILY }),
    'GET /api/children': () => ({ body: [child] }),
    [`GET /api/children/${child.id}/journal`]: () => ({ body: { items: [], next: null } }),
    [`GET /api/children/${child.id}/status`]: () => ({ body: status }),
    ...extra
  })
}

test('A · parent sans Internet : infos gardées, « non vérifié », appel vert expliqué, journée en attente', async ({ page }) => {
  await home(page, FY, { devices: [device()], backOnlineWatch: false })
  await page.goto('/espace')
  const card = page.locator('li.child').first()
  await expect(card.locator('.state.online')).toBeVisible()
  await page.context().setOffline(true)
  await expect(card.locator('.state.stale')).toHaveText(/^En ligne à \d\d:\d\d · non vérifié depuis$/)
  await expect(card.locator('.state.online')).toHaveCount(0)
  const call = card.getByRole('link', { name: 'Appeler Fy' })
  await expect(call).toBeVisible()
  await expect(call).toHaveAttribute('href', 'tel:+261341234567')
  await expect(card.getByText('L’appel passe par le réseau téléphonique : il marche sans Internet.')).toBeVisible()
  await expect(card.getByText('Sa journée · en attente')).toBeVisible()
  // La position ne peut pas être demandée sans Internet.
  await expect(card.getByRole('link', { name: 'Où est Fy ?' })).toHaveCount(0)
  await page.context().setOffline(false)
  await expect(card.locator('.state.online')).toBeVisible()
  await expect(card.getByText('Sa journée · en attente')).toHaveCount(0)
})

// Revue « Cartes enfants » (page 2) : pastille grise, « Hors ligne depuis », encadré « Aucun signal depuis », phrase selon
// la dernière batterie, Appeler et « Où est … ? », la dernière position du jour dans « Sa journée ».
test('A · téléphone muet : « Aucun signal depuis », batterie pleine, deux actions, dernière position', async ({ page }) => {
  // Heure fixée à midi à Madagascar : « dernière position du jour » relevée 70 min plus tôt reste du même jour
  // (entre minuit et 1 h 10, elle était d'hier et la ligne manquait : CI rouge vers 21 h UTC).
  const NOW = Date.parse('2026-12-10T09:00:00Z')
  const ago = (n: number) => new Date(NOW - n * 60_000).toISOString()
  await page.clock.install({ time: NOW })
  const silent = { ...FY, phoneLastSeenAt: ago(70) }
  await home(page, silent, {}, {
    [`GET /api/children/${FY.id}/status`]: () => ({ body: { devices: [device({ batteryPct: 100, network: 'mobile', statusAt: ago(70), alerts: [{ kind: 'silent', openedAt: ago(10) }] })] } }),
    [`GET /api/children/${FY.id}/position`]: () => ({ body: { position: { lat: -18.9, lng: 47.5, accuracyM: 20, recordedAt: ago(70) }, requestedAt: null, watchingUntil: null } })
  })
  await page.goto('/espace')
  const card = page.locator('li.child').first()
  await expect(card.locator('.state.offline')).toContainText(/^Hors ligne depuis 1 h/)
  await expect(card.locator('.presence')).toHaveCount(1)
  // Ne répond plus (alerte « silence ») : « sans nouvelles », pastille rouge (PDF « Pastille de statut », 12/12/2026).
  await expect(card.locator('.presence.lost')).toHaveCount(1)
  await expect(card.getByText(/^Aucun signal depuis \d\d:\d\d$/)).toBeVisible()
  await expect(card.getByText('Sa batterie était pleine : son téléphone est sans doute éteint ou sans réseau.')).toBeVisible()
  await expect(card.getByRole('link', { name: 'Appeler Fy' })).toBeVisible()
  await expect(card.getByRole('link', { name: 'Où est Fy ?' })).toHaveAttribute('href', `/espace/enfant/${FY.id}/position`)
  await expect(card.getByText('Dernière position connue')).toBeVisible()
  // « Me prévenir quand il revient » reste proposé sous les actions (décision du 11/12/2026).
  await expect(card.getByRole('button', { name: 'Me prévenir quand il revient' })).toHaveAttribute('aria-pressed', 'false')
})

test('A · chargement : formes grises à la taille des cartes, jamais un écran blanc', async ({ page }) => {
  let open = () => {}
  const gate = new Promise<void>((resolve) => { open = resolve })
  await home(page, FY, { devices: [device()] }, { 'GET /api/children': async () => { await gate; return { body: [FY] } } })
  await page.goto('/espace')
  const skeleton = page.getByRole('status').filter({ hasText: 'Chargement…' })
  await expect(skeleton).toBeVisible()
  const cards = skeleton.locator('.card')
  await expect(cards).toHaveCount(2)
  expect((await cards.first().boundingBox())?.height).toBeGreaterThan(150)
  open()
  await expect(skeleton).toHaveCount(0)
  await expect(page.locator('li.child .name')).toHaveText(['Fy'])
})

test('G · téléphone relié : écran de réussite, trois réglages à cocher, « Commencer » ouvre le premier qui reste', async ({ page }) => {
  const kid = { ...FY, phoneLastSeenAt: null, parentCodeSetAt: '2026-11-12T10:00:00Z' }
  let phones: unknown[] = []
  await mockApi(page, {
    ...me,
    'GET /api/families/me': () => ({ body: FAMILY }),
    'GET /api/children': () => ({ body: [kid] }),
    [`GET /api/children/${kid.id}/devices`]: () => ({ body: phones }),
    [`GET /api/children/${kid.id}/contacts`]: () => ({ body: { version: 1, max: 6, country: 'MG', contacts: [] } }),
    [`POST /api/children/${kid.id}/pairing`]: () => ({ status: 201, body: { expiresAt: new Date(Date.now() + 15 * 60000).toISOString(), provisioning: { 'android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE': { 'akaiky.pairing': 'x'.repeat(43) } } } })
  })
  await page.goto(`/espace/enfant/${kid.id}/telephone`)
  await page.getByRole('radio', { name: /Avec réinitialisation/ }).click()
  await page.getByRole('button', { name: 'Continuer', exact: true }).click()
  const next = page.getByRole('button', { name: /^(Continuer \(|Tout est prêt|J’ai l’écran de bienvenue|Le lecteur de QR est ouvert)/ })
  for (let i = 0; i < 3; i++) await next.click()
  await page.getByRole('button', { name: 'Afficher le QR code' }).click()
  phones = [{ id: DEVICE_ID, model: 'Pixel 3a', osVersion: '14', appVersion: '1.0', createdAt: new Date().toISOString(), lastSeenAt: new Date().toISOString() }]
  await expect(page.getByRole('heading', { name: 'Le téléphone de Fy est relié' })).toBeVisible({ timeout: 10000 })
  await expect(page.getByText('Il est verrouillé et vous envoie déjà son état.')).toBeVisible()
  // Code parent déjà choisi : coché ; restent les contacts et les horaires.
  await expect(page.getByRole('heading', { name: 'Encore 2 choses pour qu’il soit prêt' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Son code parent · fait' })).toBeVisible()
  await page.getByRole('button', { name: 'Commencer' }).click()
  await expect(page).toHaveURL(/\/espace\/reglages\/contacts$/)
})

test('G · aucun contact : la famille d’abord, « Ajouter » préremplit le nom et le lien au membre', async ({ page }) => {
  const kid = { ...FY, phoneLastSeenAt: null }
  const calls = await mockApi(page, {
    ...me,
    'GET /api/families/me': () => ({ body: FAMILY2 }),
    'GET /api/children': () => ({ body: [kid] }),
    [`GET /api/children/${kid.id}/contacts`]: () => ({ body: { version: 1, max: 6, country: 'MG', contacts: [] } }),
    [`POST /api/children/${kid.id}/contacts`]: (req) => ({ status: 201, body: { id: '6f1c2b1e-0000-4000-8000-000000000201', childId: kid.id, ...req.postDataJSON(), position: 1, avatarColor: 'orange', memberRole: 'manager' } })
  })
  await openSection(page, 'Contacts autorisés')
  await expect(page.getByText('Personne ne peut encore l’appeler')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Commencez par la famille' })).toBeVisible()
  await expect(page.getByText('Alice (vous)')).toBeVisible()
  await expect(page.getByText('Parent principal')).toBeVisible()
  await expect(page.getByText('Gestionnaire')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Ou un autre numéro' })).toHaveAttribute('href', `/espace/reglages/enfant/${kid.id}/contact/nouveau`)
  await expect(page.getByRole('link', { name: /Ajouter une personne/ })).toHaveCount(0)
  await page.getByRole('link', { name: 'Ajouter Rado' }).click()
  await expect(page.getByLabel('Son nom pour Fy')).toHaveValue('Rado')
  await expect(page.getByRole('radio', { name: 'Rado' })).toBeChecked()
  await page.getByLabel('Numéro', { exact: true }).fill('034 12 345 67')
  await page.getByRole('button', { name: 'Ajouter Rado' }).click()
  await expect.poll(() => calls.find((r) => r.method() === 'POST')?.postDataJSON()).toEqual({ name: 'Rado', phone: '034 12 345 67', memberUserId: PAPA.userId })
})

test('G · aucune plage : « L’école commence à quelle heure ? », la plage École s’ouvre préremplie', async ({ page }) => {
  const kid = { ...FY, phoneLastSeenAt: null }
  const calls = await mockApi(page, {
    ...me,
    'GET /api/families/me': () => ({ body: FAMILY }),
    'GET /api/children': () => ({ body: [kid] }),
    [`GET /api/children/${kid.id}/contacts`]: () => ({ body: { version: 1, max: 6, country: 'MG', contacts: [] } }),
    [`POST /api/children/${kid.id}/schedules`]: (req) => ({ status: 201, body: { id: '6f1c2b1e-0000-4000-8000-000000000301', ...req.postDataJSON() } })
  })
  await openSection(page, 'Plages horaires')
  const card = page.locator('#plages')
  await expect(card.getByRole('heading', { name: 'L’école commence à quelle heure ?' })).toBeVisible()
  await card.getByRole('button', { name: 'L’école commence à 07:30' }).click()
  const form = page.getByRole('dialog', { name: 'Nouvelle plage' })
  await expect(form.getByRole('button', { name: 'École', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(form.getByRole('button', { name: 'Lundi' })).toHaveAttribute('aria-pressed', 'true')
  await expect(form.getByRole('button', { name: 'Samedi' })).toHaveAttribute('aria-pressed', 'false')
  await form.getByRole('button', { name: 'Ajouter « École »' }).click()
  await expect.poll(() => calls.find((r) => r.method() === 'POST')?.postDataJSON()).toEqual({ label: 'École', days: 31, startMin: 450, endMin: 960, enabled: true, icon: 'school' })
})

test('G · aucune application : suggestions de l’inventaire, ajoutées en un toucher', async ({ page }) => {
  const kid = { ...FY, phoneLastSeenAt: null }
  const inventory = [
    { package: 'com.example.game', label: 'Jeu', icon: null, allowed: false },
    { package: 'com.android.camera2', label: 'Appareil photo', icon: null, allowed: false },
    { package: 'com.android.calculator2', label: 'Calculatrice', icon: null, allowed: false },
    { package: 'com.android.deskclock', label: 'Horloge', icon: null, allowed: false }
  ]
  const calls = await mockApi(page, {
    ...me,
    'GET /api/families/me': () => ({ body: FAMILY }),
    'GET /api/children': () => ({ body: [kid] }),
    [`GET /api/children/${kid.id}/contacts`]: () => ({ body: { version: 1, max: 6, country: 'MG', contacts: [] } }),
    [`GET /api/children/${kid.id}/apps`]: () => ({ body: { max: 4, inventory, allowed: [] } }),
    [`PUT /api/children/${kid.id}/allowed-apps`]: () => ({ body: { max: 4, allowed: [] } })
  })
  await openSection(page, 'Applications')
  const suggest = page.getByRole('region', { name: 'Ajouter dans la place libre' })
  await expect(suggest.getByRole('listitem')).toHaveText([/Appareil photo/, /Calculatrice/, /Horloge/])
  await suggest.getByRole('button', { name: 'Ajouter Calculatrice' }).click()
  await expect.poll(() => calls.find((r) => r.method() === 'PUT')?.postDataJSON()).toEqual({ packages: ['com.android.calculator2'] })
})
