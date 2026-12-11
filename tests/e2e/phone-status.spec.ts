import { expect, test, type Page } from '@playwright/test'
import { FAMILY, mockApi, USER } from './mock'

// État du téléphone sur l'accueil parent (NAR-147).
// Téléphone (canvas, board 01, NAR-293) : une ligne d'état sur la carte (« En ligne · vu à HH:MM »,
// « Hors ligne depuis … » ou la dernière connexion), la batterie en petite pile et les bandeaux
// d'alerte ; ni relevés détaillés ni « Actualiser ».
// Ordinateur (DesktopHome, ≥ 1024 px) : pastille à quatre niveaux dans la liste des enfants (NAR-192),
// relevés batterie · réseau · carte SIM, heure du relevé et « Actualiser ».
const me = { 'GET /api/auth/me': () => ({ body: { user: USER } }), 'GET /api/auth/mfa/status': () => ({ body: { challenge: null } }) }
const FY = '6f1c2b1e-0000-4000-8000-000000000101'
const kid = { id: FY, firstName: 'Fy', avatarColor: 'orange', createdAt: '2026-11-11T10:00:00Z', parentCodeSetAt: null, remoteUnlockUntil: null, phoneLastSeenAt: new Date().toISOString() }
const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString()
const device = (over: Record<string, unknown> = {}) => ({
  id: '6f1c2b1e-0000-4000-8000-0000000000d1', model: 'Pixel 3a', batteryPct: 57, charging: false, network: 'wifi', simState: 'ready',
  statusAt: minutesAgo(2), alerts: [], ...over
})
const DESKTOP = { width: 1280, height: 900 }
const PHONE = { width: 960, height: 800 }

type Reply = { status?: number, body?: unknown }
async function home(page: Page, status: () => Reply | Promise<Reply>, child: Record<string, unknown> = kid) {
  return mockApi(page, {
    ...me,
    'GET /api/families/me': () => ({ body: FAMILY }),
    'GET /api/children': () => ({ body: [child] }),
    [`GET /api/children/${FY}/journal`]: () => ({ body: { items: [], next: null } }),
    [`GET /api/children/${FY}/status`]: status
  })
}

// Téléphone : « En ligne » et la pastille verte sur l'avatar (revue « Cartes enfants », 11/12/2026).
const online = (page: Page) => page.locator('.child .state.online')
async function expectOnline(page: Page) {
  await expect(online(page)).toHaveText('En ligne')
  await expect(page.locator('.child .presence.on')).toHaveCount(1)
}
// Ordinateur : pastille de l'enfant sur sa carte (texte et teinte du niveau ; board H, NAR-311).
const chip = (page: Page) => page.locator('.fiche .kid-state')
async function expectChip(page: Page, text: string, level: string) {
  await expect(chip(page)).toHaveText(text)
  await expect(chip(page)).toHaveClass(new RegExp(`\\btone-${level}\\b`))
}
const stateRegion = (page: Page) => page.getByRole('region', { name: 'État du téléphone de Fy' })

test('téléphone : « En ligne · vu à », batterie en pile, ni relevés détaillés ni « Actualiser »', async ({ page }) => {
  await home(page, () => ({ body: { devices: [device()] } }))
  await page.goto('/espace')
  await expectOnline(page)
  // La batterie et l'état ouvrent « Son téléphone » (décision du 11/12/2026, seul accès sur téléphone).
  await expect(page.getByRole('link', { name: 'Batterie 57 % · Téléphone de Fy' })).toHaveAttribute('href', /\/espace\/enfant\/[^/]+\/telephone$/)
  await expect(page.locator('.child .pile')).not.toHaveClass(/\blow\b/)
  const state = page.getByRole('link', { name: 'Téléphone de Fy : En ligne' })
  await state.click()
  await expect(page.getByRole('heading', { level: 1, name: 'Son téléphone' })).toBeVisible()
  await page.goBack()
  await expect(page.getByRole('alert')).toHaveCount(0)
  // Les relevés détaillés et « Actualiser » sont réservés à l'ordinateur (board 01).
  await expect(stateRegion(page)).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Actualiser l’état du téléphone de Fy' })).toHaveCount(0)
})

test('ordinateur : relevés batterie · réseau · carte SIM (libellé lu) ; « En sécurité » et heure du relevé', async ({ page }) => {
  await page.setViewportSize(DESKTOP)
  await home(page, () => ({ body: { devices: [device()] } }))
  await page.goto('/espace')
  const state = stateRegion(page)
  await expect(state.getByRole('term')).toHaveText(['Batterie', 'Réseau', 'Carte SIM'])
  await expect(state.getByRole('definition')).toHaveText(['57 %', 'Wi-Fi', 'SIM OK'])
  await expectChip(page, 'En sécurité', 'ok')
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(state.locator('.item.low')).toHaveCount(0)
  // Rien de cliquable dans la ligne d'état, sauf « Actualiser » (02/12/2026) ; heure du relevé à côté.
  await expect(state.locator('button, a')).toHaveCount(1)
  await expect(state.getByRole('button', { name: 'Actualiser l’état du téléphone de Fy' })).toBeVisible()
  await expect(state.locator('.at')).toHaveText('relevé il y a 2 minutes')
})

// Les icônes suivent le relevé du téléphone de l'enfant : niveau de batterie, éclair en charge,
// Wi-Fi / mobile / aucun réseau, carte SIM barrée si absente ; relevé de plus de 30 min « ancien ».
test('icônes dynamiques : batterie remplie selon le pourcentage, charge, type de réseau, SIM absente ; ancien relevé', async ({ page }) => {
  // Ligne d'icônes : accueil sur ordinateur (« Dernier état connu »).
  await page.setViewportSize(DESKTOP)
  let current = device({ batteryPct: 100, network: 'wifi' })
  await home(page, () => ({ body: { devices: [current] } }))
  await page.goto('/espace')
  const state = stateRegion(page)
  const level = state.locator('.battery-icon .level')
  await expect(level).toHaveAttribute('width', '18')
  await expect(state.locator('.item.network path')).toHaveAttribute('d', /^M2 8\.8/)
  await expect(state.locator('.bolt')).toHaveCount(0)
  // Relu (60 s) : 25 % en charge, réseau mobile, carte SIM absente, relevé vieux de 45 min.
  current = device({ batteryPct: 25, charging: true, network: 'mobile', simState: 'absent', statusAt: minutesAgo(45) })
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect(level).toHaveAttribute('width', '4.5')
  await expect(state.locator('.bolt')).toHaveCount(1)
  await expect(state.locator('.item.network path')).toHaveAttribute('d', /^M5 19v-2M9 19v-5M13 19v-8/)
  await expect(state.locator('.item.sim path').last()).toHaveAttribute('d', 'M3 3l18 18')
  // Valeur en défaut en tête de ligne.
  await expect(state.locator('.item').first()).toHaveClass(/\bsim\b.*\blow\b|\blow\b.*\bsim\b/)
  await expect(state.locator('.at')).toHaveText('ancien relevé, il y a 45 minutes')
  await expect(state.locator('.at')).toHaveClass(/\bold\b/)
  // Relevés inconnus : aucune batterie vide dessinée, icônes estompées.
  current = device({ batteryPct: null, network: 'unknown' })
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect(level).toHaveCount(0)
  await expect(state.locator('.battery-icon')).toHaveClass(/\bunknown\b/)
  await expect(state.locator('.item.network svg')).toHaveClass(/\bunknown\b/)
  // Aucun réseau : barres barrées.
  current = device({ network: 'none' })
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect(state.locator('.item.network path')).toHaveAttribute('d', /M3 4l18 16$/)
})

// Chaque alerte : bandeau avec icône et texte court sans prénom (téléphone et ordinateur),
// pastille du bon niveau et relevé en défaut marqué (ordinateur ; jamais la couleur seule).
const CASES = [
  { kind: 'battery_low', over: { batteryPct: 12 }, banner: 'Batterie faible · 12 %', mg: 'Efa ho lany ny bateria · 12 %', pill: 'À vérifier', level: 'warn', item: 'battery' },
  { kind: 'sim_absent', over: { simState: 'absent' }, banner: 'Pas de carte SIM', mg: 'Tsy misy karatra SIM', pill: 'À vérifier', level: 'warn', item: 'sim' },
  { kind: 'silent', over: { network: 'none', statusAt: minutesAgo(90) }, banner: 'Le téléphone ne répond plus', mg: 'Tsy mamaly intsony ny finday', pill: 'Ne répond plus', level: 'alert', item: 'network' }
] as const
for (const c of CASES) {
  test(`alerte ${c.kind} : bandeau avec icône ; pastille « ${c.pill} » et relevé marqué sur ordinateur ; malgache`, async ({ page }) => {
    await home(page, () => ({ body: { devices: [device({ ...c.over, alerts: [{ kind: c.kind, openedAt: minutesAgo(5) }] })] } }))
    await page.goto('/espace')
    if (c.kind === 'silent') {
      // Carte du téléphone muet (revue « Cartes enfants ») : « Hors ligne depuis … », sans bandeau.
      await expect(page.locator('.child .state.offline')).toContainText('Hors ligne depuis')
      // Annoncé (role=alert) avec ce qu'il faut faire, sans bandeau.
      await expect(page.getByRole('alert')).toHaveCount(1)
      await expect(page.getByRole('alert')).toContainText('Hors ligne depuis')
      // Plus d'encadré « Dernier état connu » sur la carte hors ligne (retour utilisateur du 11/12/2026).
      await expect(stateRegion(page)).toHaveCount(0)
      await page.evaluate(() => localStorage.setItem('akaiky-v2.lang', 'mg'))
      await page.reload()
      await expect(page.locator('.child .state.offline')).toContainText('Tsy an-tserasera nanomboka')
      return
    }
    // Pastille de l'avatar : orange pour une alerte du téléphone (batterie faible, carte SIM absente).
    await expect(page.locator('.child .presence.warn')).toHaveCount(1)
    const banner = page.getByRole('alert')
    if (c.kind === 'battery_low') {
      // Batterie faible : pas de bandeau sur la carte (la notification `battery_low` prévient), ni bordure.
      await expect(banner).toHaveCount(0)
    } else {
      await expect(banner).toHaveCount(1)
      await expect(banner.locator('strong')).toHaveText(c.banner)
      await expect(banner).toContainText('Signalé il y a 5 minutes')
      await expect(banner).not.toContainText('Fy')
      await expect(banner.locator('svg')).toHaveCount(1)
    }
    // Batterie faible ou carte SIM absente : le téléphone vu récemment reste « En ligne » (bug du 11/12/2026).
    await expect(online(page)).toHaveText('En ligne')
    if (c.kind === 'battery_low') await expect(page.getByRole('link', { name: 'Batterie 12 % · Téléphone de Fy' })).toHaveClass(/\blow\b/)
    // Ordinateur : pastille « À vérifier » et relevé en défaut en tête de ligne.
    await page.setViewportSize(DESKTOP)
    await expectChip(page, c.pill, c.level)
    const state = stateRegion(page)
    await expect(state.locator(`.item.${c.item}`)).toHaveClass(/\blow\b/)
    await expect(state.locator('.item.low')).toHaveCount(1)
    await expect(state.locator('.item').first()).toHaveClass(new RegExp(`\\b${c.item}\\b`))
    // Malgache, sur le téléphone.
    await page.setViewportSize(PHONE)
    await page.evaluate(() => localStorage.setItem('akaiky-v2.lang', 'mg'))
    await page.reload()
    if (c.kind !== 'battery_low') await expect(page.getByRole('alert').locator('strong')).toHaveText(c.mg)
    await expect(online(page)).toHaveText('An-tserasera')
  })
}

test('sans téléphone : « Téléphone à relier · 5 min », sans heure, ni batterie ni relevés', async ({ page }) => {
  await home(page, () => ({ body: { devices: [] } }), { ...kid, phoneLastSeenAt: null })
  await page.goto('/espace')
  const head = page.locator('li.child .head')
  await expect(head).toContainText('Téléphone à relier · 5 min')
  await expect(head).not.toContainText('vu à')
  await expect(page.getByRole('link', { name: 'Relier le téléphone de Fy' })).toBeVisible()
  await expect(page.locator('.child .pile')).toHaveCount(0)
  await expect(online(page)).toHaveCount(0)
  await expect(stateRegion(page)).toHaveCount(0)
})

test('la carte ne bouge pas quand l’état du téléphone arrive', async ({ page }) => {
  let release: () => void = () => {}
  const held = new Promise<void>((resolve) => { release = resolve })
  await home(page, async () => { await held; return { body: { devices: [device()] } } })
  await page.goto('/espace')
  const card = page.locator('li.child').first()
  await expect(card.getByRole('heading', { name: /Fy/ })).toBeVisible()
  // Actions affichées : seule l'arrivée de l'état peut encore changer la carte.
  await expect(card.getByRole('link', { name: 'Où est Fy ?' })).toBeVisible()
  await expect(online(page)).toHaveCount(0)
  const before = (await card.boundingBox())?.height
  release()
  await expectOnline(page)
  await expect(page.getByRole('link', { name: 'Batterie 57 % · Téléphone de Fy' })).toBeVisible()
  const after = (await card.boundingBox())?.height
  expect(before).toBeGreaterThan(0)
  // À 2 px près (arrondis de la police entre la ligne d'attente et « En ligne · vu à »).
  expect(Math.abs((after ?? 0) - (before ?? 0))).toBeLessThan(2)
})

test('relecture en échec : les derniers relevés restent ; jamais de signal : message', async ({ page }) => {
  // Message « Pas encore de nouvelles » : ligne d'état de l'ordinateur.
  await page.setViewportSize(DESKTOP)
  let down = false
  const calls = await home(page, () => down ? { status: 503, body: { error: 'Indisponible.' } } : { body: { devices: [device({ statusAt: null })] } })
  await page.goto('/espace')
  await expect(page.getByText('Pas encore de nouvelles du téléphone')).toBeVisible()
  down = true
  const before = calls.filter((r) => r.url().endsWith('/status')).length
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect.poll(() => calls.filter((r) => r.url().endsWith('/status')).length).toBeGreaterThan(before)
  await expect(page.getByText('Pas encore de nouvelles du téléphone')).toBeVisible()
  await expect(page.getByText('État du téléphone indisponible pour le moment.')).toHaveCount(0)
})

// Revue NAR-192 : jamais un « En ligne » ni un « En sécurité » périmé ou deviné.
test('relecture en échec après « En ligne » : la carte du téléphone n’affirme plus rien', async ({ page }) => {
  let down = false
  const calls = await home(page, () => down ? { status: 503, body: { error: 'Indisponible.' } } : { body: { devices: [device()] } })
  await page.goto('/espace')
  await expectOnline(page)
  down = true
  const before = calls.filter((r) => r.url().endsWith('/status')).length
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect.poll(() => calls.filter((r) => r.url().endsWith('/status')).length).toBeGreaterThan(before)
  await expect(online(page)).toHaveCount(0)
  down = false
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expectOnline(page)
})

test('relecture en échec (ordinateur) : les derniers relevés restent, la fiche ne saute pas', async ({ page }) => {
  await page.setViewportSize(DESKTOP)
  let down = false
  const calls = await home(page, () => down ? { status: 503, body: { error: 'Indisponible.' } } : { body: { devices: [device()] } })
  await page.goto('/espace')
  await expect(stateRegion(page).getByRole('definition')).toHaveText(['57 %', 'Wi-Fi', 'SIM OK'])
  down = true
  const before = calls.filter((r) => r.url().endsWith('/status')).length
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect.poll(() => calls.filter((r) => r.url().endsWith('/status')).length).toBeGreaterThan(before)
  await expect(stateRegion(page).getByRole('definition')).toHaveText(['57 %', 'Wi-Fi', 'SIM OK'])
})

test('jamais de relevé du téléphone : ni « En ligne » ni « En sécurité »', async ({ page }) => {
  await home(page, () => ({ body: { devices: [device({ statusAt: null })] } }))
  await page.goto('/espace')
  await expect(page.locator('.child .status')).toBeVisible()
  await expect(online(page)).toHaveCount(0)
  await expect(page.locator('.child .pile')).toHaveCount(0)
  await page.setViewportSize(DESKTOP)
  await expect(page.getByText('Pas encore de nouvelles du téléphone')).toBeVisible()
  await expect(chip(page)).toHaveCount(0)
  await expect(page.locator('.fiche')).not.toContainText('En sécurité')
})

// « Actualiser » (02/12/2026, ordinateur) : le serveur réveille le téléphone, l'état est relu
// jusqu'au relevé postérieur à la demande, puis le bouton revient.
test('« Actualiser » : demande au téléphone, relecture jusqu’au nouveau relevé, valeurs à jour', async ({ page }) => {
  await page.setViewportSize(DESKTOP)
  let fresh = false
  let asked = 0
  const requestedAt = new Date().toISOString()
  await home(page, () => ({ body: { devices: [fresh ? device({ batteryPct: 31, network: 'mobile', statusAt: new Date(Date.parse(requestedAt) + 2_000).toISOString() }) : device({ statusAt: minutesAgo(12) })] } }))
  await page.route(`**/api/children/${FY}/status/refresh`, async (route) => {
    asked++
    setTimeout(() => { fresh = true }, 1_000)
    await route.fulfill({ json: { requestedAt, devices: 1, woken: 1, pending: 1 } })
  })
  await page.goto('/espace')
  const state = stateRegion(page)
  await expect(state.getByRole('definition')).toHaveText(['57 %', 'Wi-Fi', 'SIM OK'])
  const btn = state.getByRole('button', { name: 'Actualiser l’état du téléphone de Fy' })
  await btn.click()
  await expect(btn).toBeDisabled()
  await expect(btn).toHaveText('Actualisation…')
  await expect(state.getByRole('definition')).toHaveText(['31 %', 'Mobile', 'SIM OK'], { timeout: 10_000 })
  await expect(btn).toBeEnabled()
  await expect(btn).toHaveText('Actualiser')
  await expect(page.getByRole('status')).toHaveCount(0)
  expect(asked).toBe(1)
})

test('« Actualiser » refusé (trop de demandes) : message, bouton rendu', async ({ page }) => {
  await page.setViewportSize(DESKTOP)
  await home(page, () => ({ body: { devices: [device()] } }))
  await page.route(`**/api/children/${FY}/status/refresh`, (route) => route.fulfill({ status: 429, json: { error: 'Trop de demandes.', code: 'status_rate_limited' } }))
  await page.goto('/espace')
  const state = stateRegion(page)
  await state.getByRole('button', { name: 'Actualiser l’état du téléphone de Fy' }).click()
  await expect(state.getByRole('status')).toHaveText('Trop de demandes : réessayez dans quelques minutes.')
  await expect(state.getByRole('button', { name: 'Actualiser l’état du téléphone de Fy' })).toBeEnabled()
})

test('« Actualiser » sans téléphone joignable (aucun jeton push) : dit tout de suite, sans attendre', async ({ page }) => {
  await page.setViewportSize(DESKTOP)
  await home(page, () => ({ body: { devices: [device()] } }))
  await page.route(`**/api/children/${FY}/status/refresh`, (route) => route.fulfill({ json: { requestedAt: new Date().toISOString(), devices: 1, woken: 0, pending: 0 } }))
  await page.goto('/espace')
  const state = stateRegion(page)
  await state.getByRole('button', { name: 'Actualiser l’état du téléphone de Fy' }).click()
  await expect(state.getByRole('status')).toHaveText('Le téléphone ne peut pas être joint à distance pour l’instant.', { timeout: 2_000 })
  await expect(state.getByRole('button', { name: 'Actualiser l’état du téléphone de Fy' })).toBeEnabled()
})
