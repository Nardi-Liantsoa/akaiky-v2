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

test('A · téléphone muet : durée, dernier état connu, deux actions et « Me prévenir quand il revient »', async ({ page }) => {
  const silent = { ...FY, phoneLastSeenAt: minutesAgo(70) }
  let watching = false
  const sent = await home(page, silent, {}, {
    [`GET /api/children/${FY.id}/status`]: () => ({ body: { devices: [device({ batteryPct: 18, network: 'mobile', statusAt: minutesAgo(70), alerts: [{ kind: 'silent', openedAt: minutesAgo(10) }] })], backOnlineWatch: watching } }),
    [`PUT /api/children/${FY.id}/back-online`]: () => { watching = true; return { body: { watching: true } } },
    [`DELETE /api/children/${FY.id}/back-online`]: () => { watching = false; return { body: { watching: false } } }
  })
  await page.goto('/espace')
  const card = page.locator('li.child').first()
  await expect(card.locator('.state.offline')).toHaveText(/^Muet depuis 1 h · vu à \d\d:\d\d/)
  await expect(card.locator('.avatar.muted')).toHaveCount(1)
  await expect(card.getByText(/^Ce qu’on savait à \d\d:\d\d$/)).toBeVisible()
  await expect(card.getByText('Batterie 18 % · réseau mobile. Il est peut-être éteint ou sans réseau.')).toBeVisible()
  await expect(card.getByRole('link', { name: 'Appeler Fy' })).toBeVisible()
  await expect(card.getByRole('link', { name: 'Dernière position' })).toHaveAttribute('href', `/espace/enfant/${FY.id}/position`)
  const notify = card.getByRole('button', { name: 'Me prévenir quand il revient' })
  await expect(notify).toHaveAttribute('aria-pressed', 'false')
  await notify.click()
  await expect(notify).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => sent.filter((r) => r.method() === 'PUT' && r.url().endsWith('/back-online')).length).toBe(1)
  // Relu : la demande gardée par le serveur reste cochée ; un second toucher la retire.
  await page.reload()
  await expect(notify).toHaveAttribute('aria-pressed', 'true')
  await notify.click()
  await expect(notify).toHaveAttribute('aria-pressed', 'false')
  await expect.poll(() => sent.filter((r) => r.method() === 'DELETE' && r.url().endsWith('/back-online')).length).toBe(1)
})

test('A · demande refusée : la case revient et le dit', async ({ page }) => {
  const silent = { ...FY, phoneLastSeenAt: minutesAgo(70) }
  await home(page, silent, { devices: [device({ statusAt: minutesAgo(70), alerts: [{ kind: 'silent', openedAt: minutesAgo(10) }] })] }, {
    [`PUT /api/children/${FY.id}/back-online`]: () => ({ status: 429, body: { error: 'Trop.', code: 'back_online_rate_limited' } })
  })
  await page.goto('/espace')
  const notify = page.getByRole('button', { name: 'Me prévenir quand il revient' })
  await notify.click()
  await expect(page.getByRole('alert').filter({ hasText: 'Impossible d’enregistrer. Réessayez.' })).toBeVisible()
  await expect(notify).toHaveAttribute('aria-pressed', 'false')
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
  const next = page.getByRole('button', { name: 'C’est fait, étape suivante' })
  await next.click()
  await next.click()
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
