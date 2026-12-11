import { expect, test } from '@playwright/test'
import { FAMILY, mockApi, USER } from './mock'

// État du téléphone sur l'accueil parent (NAR-147) : tuiles, bandeau d'alerte ; ligne d'état
// de la carte (NAR-192) : pastille à quatre niveaux (couleur, icône, texte) et « vu à ».
const me = { 'GET /api/auth/me': () => ({ body: { user: USER } }), 'GET /api/auth/mfa/status': () => ({ body: { challenge: null } }) }
const FY = '6f1c2b1e-0000-4000-8000-000000000101'
const kid = { id: FY, firstName: 'Fy', avatarColor: 'orange', createdAt: '2026-11-11T10:00:00Z', parentCodeSetAt: null, remoteUnlockUntil: null, phoneLastSeenAt: new Date().toISOString() }
const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString()
const device = (over: Record<string, unknown> = {}) => ({
  id: '6f1c2b1e-0000-4000-8000-0000000000d1', model: 'Pixel 3a', batteryPct: 57, charging: false, network: 'wifi', simState: 'ready',
  statusAt: minutesAgo(2), alerts: [], ...over
})

type Reply = { status?: number, body?: unknown }
async function home(page: import('@playwright/test').Page, status: () => Reply | Promise<Reply>, child: Record<string, unknown> = kid) {
  return mockApi(page, {
    ...me,
    'GET /api/families/me': () => ({ body: FAMILY }),
    'GET /api/children': () => ({ body: [child] }),
    [`GET /api/children/${FY}/journal`]: () => ({ body: { items: [], next: null } }),
    [`GET /api/children/${FY}/status`]: status
  })
}

// Ligne d'état de la carte : la pastille (texte et icône) puis « vu à HH:MM ».
// Carte « Carte Rasoa » (NAR-289) : tout va bien et passage récent = « En ligne » (avec un point) à la place de la pastille.
const pill = (page: import('@playwright/test').Page) => page.locator('.child .pill:not(.pending), .child .state:not(.pending)')
async function expectPill(page: import('@playwright/test').Page, text: string, level: string) {
  if (level === 'ok') {
    await expect(page.locator('.child .state.online')).toHaveText('En ligne')
    await expect(page.locator('.child .state.online .dot')).toHaveCount(1)
    return
  }
  await expect(pill(page)).toHaveText(text)
  await expect(pill(page)).toHaveClass(new RegExp(`\\b${level}\\b`))
  // Refonte (NAR-265) : « En sécurité » a un point, les autres états une icône.
  await expect(pill(page).locator(level === 'ok' ? '.dot' : 'svg')).toHaveCount(1)
}

test('pastilles batterie · réseau · carte SIM (icône et valeur, libellé lu) ; « En sécurité » et « vu à »', async ({ page }) => {
  await home(page, () => ({ body: { devices: [device()] } }))
  await page.goto('/espace')
  const state = page.getByRole('region', { name: 'État du téléphone de Fy' })
  await expect(state.getByRole('definition').nth(0)).toHaveText('57 %')
  await expect(state.getByRole('term')).toHaveText(['Batterie', 'Réseau', 'Carte SIM'])
  await expect(state.getByRole('definition')).toHaveText(['57 %', 'Wi-Fi', 'SIM OK'])
  await expectPill(page, 'En sécurité', 'ok')
  const card = page.getByRole('button', { name: /^Fy / })
  await expect(card).toContainText(/En ligne\s*Active /)
  // Une seule ligne « vu » par carte : plus de « Vu il y a » sous les tuiles.
  await expect(page.getByText(/^Vu /)).toHaveCount(0)
  await expect(page.getByRole('alert')).toHaveCount(0)
  // Tuiles (NAR-289) : trois ; aucune en défaut.
  await expect(state.locator('.tile')).toHaveCount(3)
  await expect(state.locator('.item.low')).toHaveCount(0)
  // Rien de cliquable dans la ligne d'état, sauf « Actualiser » (02/12/2026) ; heure du relevé dessous.
  await expect(state.locator('button, a')).toHaveCount(1)
  await expect(state.getByRole('button', { name: 'Actualiser l’état du téléphone de Fy' })).toBeVisible()
  await expect(state.locator('.at')).toHaveText('relevé il y a 2 minutes')
})

// Les icônes suivent le relevé du téléphone de l'enfant : niveau de batterie, éclair en charge,
// Wi-Fi / mobile / aucun réseau, carte SIM barrée si absente ; relevé de plus de 30 min « ancien ».
test('icônes dynamiques : batterie remplie selon le pourcentage, charge, type de réseau, SIM absente ; ancien relevé', async ({ page }) => {
  // Ligne d'icônes : accueil sur ordinateur (« Dernier état connu »), la carte du téléphone a des tuiles (NAR-289).
  await page.setViewportSize({ width: 1280, height: 900 })
  let current = device({ batteryPct: 100, network: 'wifi' })
  await home(page, () => ({ body: { devices: [current] } }))
  await page.goto('/espace')
  const state = page.getByRole('region', { name: 'État du téléphone de Fy' })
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

// Chaque alerte : bandeau avec icône et texte court sans prénom, pastille du bon niveau,
// tuile en défaut marquée d'une icône (jamais la couleur seule).
const CASES = [
  { kind: 'battery_low', over: { batteryPct: 12 }, banner: 'Batterie faible · 12 %', mg: 'Efa ho lany ny bateria · 12 %', pill: 'À vérifier', level: 'warn', item: 'battery' },
  { kind: 'sim_absent', over: { simState: 'absent' }, banner: 'Pas de carte SIM', mg: 'Tsy misy karatra SIM', pill: 'À vérifier', level: 'warn', item: 'sim' },
  { kind: 'silent', over: { network: 'none', statusAt: minutesAgo(90) }, banner: 'Le téléphone ne répond plus', mg: 'Tsy mamaly intsony ny finday', pill: 'Ne répond plus', level: 'alert', item: 'network' }
] as const
for (const c of CASES) {
  test(`alerte ${c.kind} : bandeau avec icône, pastille « ${c.pill} », tuile marquée ; malgache`, async ({ page }) => {
    await home(page, () => ({ body: { devices: [device({ ...c.over, alerts: [{ kind: c.kind, openedAt: minutesAgo(5) }] })] } }))
    await page.goto('/espace')
    if (c.kind === 'silent') {
      // Carte du téléphone hors ligne (NAR-289) : « Hors ligne depuis … » et l'encadré du dernier état, sans bandeau.
      await expect(page.locator('.child .state.offline')).toContainText('Hors ligne depuis')
      // Annoncé (role=alert) avec ce qu'il faut faire, sans bandeau.
      await expect(page.getByRole('alert')).toHaveCount(1)
      await expect(page.getByRole('alert')).toContainText('Hors ligne depuis')
      const box = page.getByRole('region', { name: 'État du téléphone de Fy' })
      await expect(box.locator('.item.network')).toHaveClass(/\blow\b/)
      await expect(box.getByRole('button', { name: 'Actualiser l’état du téléphone de Fy' })).toHaveText('Réessayer de joindre')
      await page.evaluate(() => localStorage.setItem('akaiky-v2.lang', 'mg'))
      await page.reload()
      await expect(page.locator('.child .state.offline')).toContainText('Tsy an-tserasera')
      return
    }
    const banner = page.getByRole('alert')
    await expect(banner).toHaveCount(1)
    await expect(banner.locator('strong')).toHaveText(c.banner)
    await expect(banner).toContainText('Signalé il y a 5 minutes')
    await expect(banner).not.toContainText('Fy')
    await expect(banner.locator('svg')).toHaveCount(1)
    await expectPill(page, c.pill, c.level)
    const state = page.getByRole('region', { name: 'État du téléphone de Fy' })
    // Pastille en défaut en rouge (maquette 01) ; le bandeau au-dessus nomme l'alerte en toutes lettres.
    await expect(state.locator(`.item.${c.item}`)).toHaveClass(/\blow\b/)
    await expect(state.locator('.item.low')).toHaveCount(1)
    // La valeur en défaut passe en tête de ligne.
    await expect(state.locator('.item').first()).toHaveClass(new RegExp(`\\b${c.item}\\b`))
    await page.evaluate(() => localStorage.setItem('akaiky-v2.lang', 'mg'))
    await page.reload()
    await expect(page.getByRole('alert').locator('strong')).toHaveText(c.mg)
    await expect(page.getByRole('button', { name: /^Fy / })).toContainText(/hita tamin’ny \d\d:\d\d$/)
  })
}

test('sans téléphone : pastille « Téléphone pas encore relié », sans heure ni tuiles', async ({ page }) => {
  await home(page, () => ({ body: { devices: [] } }), { ...kid, phoneLastSeenAt: null })
  await page.goto('/espace')
  await expect(page.getByRole('button', { name: /^Fy / })).toContainText('Téléphone pas encore relié')
  // Maquette « Carte Relier le téléphone » (NAR-289) : une pastille ambre, aucune autre.
  await expect(page.locator('.child .pill')).toHaveCount(1)
  await expect(page.locator('.child .pill.unlinked')).toHaveCount(1)
  await expect(page.getByRole('button', { name: /^Fy / })).not.toContainText('vu à')
  await expect(page.getByRole('region', { name: 'État du téléphone de Fy' })).toHaveCount(0)
})

test('la carte ne bouge pas quand l’état du téléphone arrive', async ({ page }) => {
  let release: () => void = () => {}
  const held = new Promise<void>((resolve) => { release = resolve })
  await home(page, async () => { await held; return { body: { devices: [device()] } } })
  await page.goto('/espace')
  const card = page.locator('li.child').first()
  await expect(card.getByRole('heading', { name: /Fy/ })).toBeVisible()
  // Frise « Aujourd'hui » affichée (NAR-289) : seule l'arrivée de l'état peut encore changer la carte.
  await expect(card.getByRole('heading', { name: 'Aujourd’hui' })).toBeVisible()
  await expect(pill(page)).toHaveCount(0)
  const before = (await card.boundingBox())?.height
  release()
  await expectPill(page, 'En sécurité', 'ok')
  await expect(page.getByRole('region', { name: 'État du téléphone de Fy' }).getByRole('definition')).toHaveText(['57 %', 'Wi-Fi', 'SIM OK'])
  const after = (await card.boundingBox())?.height
  expect(before).toBeGreaterThan(0)
  // Tuiles (NAR-289) : à 2 px près (arrondis de la police entre la réserve et les valeurs).
  expect(Math.abs((after ?? 0) - (before ?? 0))).toBeLessThan(2)
})

test('relecture en échec : les derniers relevés restent ; jamais de signal : message', async ({ page }) => {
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

// Revue NAR-192 : jamais un « En sécurité » périmé ni deviné.
test('relecture en échec après « En sécurité » : la pastille n’affirme plus rien', async ({ page }) => {
  let down = false
  const calls = await home(page, () => down ? { status: 503, body: { error: 'Indisponible.' } } : { body: { devices: [device()] } })
  await page.goto('/espace')
  await expectPill(page, 'En sécurité', 'ok')
  down = true
  const before = calls.filter((r) => r.url().endsWith('/status')).length
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect.poll(() => calls.filter((r) => r.url().endsWith('/status')).length).toBeGreaterThan(before)
  await expect(pill(page)).toHaveCount(0)
  // Les derniers relevés restent, la carte ne saute pas.
  await expect(page.getByRole('region', { name: 'État du téléphone de Fy' }).getByRole('definition')).toHaveText(['57 %', 'Wi-Fi', 'SIM OK'])
  down = false
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expectPill(page, 'En sécurité', 'ok')
})

test('jamais de relevé du téléphone : pas de « En sécurité »', async ({ page }) => {
  await home(page, () => ({ body: { devices: [device({ statusAt: null })] } }))
  await page.goto('/espace')
  await expect(page.getByText('Pas encore de nouvelles du téléphone')).toBeVisible()
  await expect(pill(page)).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Fy / })).not.toHaveAccessibleName(/En sécurité/)
})

// « Actualiser » (02/12/2026) : le serveur réveille le téléphone, l'état est relu jusqu'au
// relevé postérieur à la demande, puis le bouton revient.
test('« Actualiser » : demande au téléphone, relecture jusqu’au nouveau relevé, valeurs à jour', async ({ page }) => {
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
  const state = page.getByRole('region', { name: 'État du téléphone de Fy' })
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
  await home(page, () => ({ body: { devices: [device()] } }))
  await page.route(`**/api/children/${FY}/status/refresh`, (route) => route.fulfill({ status: 429, json: { error: 'Trop de demandes.', code: 'status_rate_limited' } }))
  await page.goto('/espace')
  const state = page.getByRole('region', { name: 'État du téléphone de Fy' })
  await state.getByRole('button', { name: 'Actualiser l’état du téléphone de Fy' }).click()
  await expect(state.getByRole('status')).toHaveText('Trop de demandes : réessayez dans quelques minutes.')
  await expect(state.getByRole('button', { name: 'Actualiser l’état du téléphone de Fy' })).toBeEnabled()
})

test('« Actualiser » sans téléphone joignable (aucun jeton push) : dit tout de suite, sans attendre', async ({ page }) => {
  await home(page, () => ({ body: { devices: [device()] } }))
  await page.route(`**/api/children/${FY}/status/refresh`, (route) => route.fulfill({ json: { requestedAt: new Date().toISOString(), devices: 1, woken: 0, pending: 0 } }))
  await page.goto('/espace')
  const state = page.getByRole('region', { name: 'État du téléphone de Fy' })
  await state.getByRole('button', { name: 'Actualiser l’état du téléphone de Fy' }).click()
  await expect(state.getByRole('status')).toHaveText('Le téléphone ne peut pas être joint à distance pour l’instant.', { timeout: 2_000 })
  await expect(state.getByRole('button', { name: 'Actualiser l’état du téléphone de Fy' })).toBeEnabled()
})
