import { expect, test, type Page } from '@playwright/test'
import { FAMILY, mockApi, USER } from './mock'

// Mode simple, côté parent (NAR-318, canvas boards 5, 7 et 8) : un téléphone en protection partielle montre le badge
// partout où son état apparaît (carte de l'accueil, « Son téléphone », écran de réussite), jamais un téléphone en
// protection complète ; « Aujourd'hui » liste les contournements du jour à leur heure ; « Passer en protection
// complète » ouvre le parcours réinitialisation + QR ; l'alerte « injoignable » vaut « ne répond plus ».
const me = { 'GET /api/auth/me': () => ({ body: { user: USER } }), 'GET /api/auth/mfa/status': () => ({ body: { challenge: null } }) }
const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString()
const FY = { id: '6f1c2b1e-0000-4000-8000-000000000101', firstName: 'Fy', avatarColor: 'orange', createdAt: '2026-11-11T10:00:00Z', parentCodeSetAt: null, remoteUnlockUntil: null, phoneLastSeenAt: minutesAgo(1), sosSiren: false }
const PHONE_ID = '6f1c2b1e-0000-4000-8000-0000000000d1'
const PHONE = { id: PHONE_ID, model: 'Pixel 3a', osVersion: '14', appVersion: '1.0', createdAt: '2026-12-16T10:00:00Z', lastSeenAt: minutesAgo(1) }
const status = (over: Record<string, unknown> = {}) => ({
  id: PHONE_ID, model: 'Pixel 3a', batteryPct: 62, charging: false, network: 'wifi', simState: 'ready', statusAt: minutesAgo(1), alerts: [],
  protection: 'partial', escapesToday: 2, ...over
})
const day = () => new Date(Date.now() + 3 * 3_600_000).toISOString().slice(0, 10)
// Heures de Madagascar (UTC+3) : 16:10, 16:02, 14:40.
const at = (h: number, m: number) => new Date(Date.UTC(2026, 11, 16, h - 3, m)).toISOString()
const ESCAPES = [
  { kind: 'safe_mode_attempt', at: at(16, 10) },
  { kind: 'unpinned', at: at(16, 2) },
  { kind: 'power_menu', at: at(14, 40) }
]
const EVENTS = [{ kind: 'unplugged', at: at(7, 30), pct: null, minutes: null, carrier: null, source: null }]

async function mock(page: Page, dev: Record<string, unknown>, { role = 'owner', escapes = ESCAPES as unknown[] | null, phones = [PHONE] as unknown[] } = {}) {
  return mockApi(page, {
    ...me,
    'GET /api/families/me': () => ({ body: { ...FAMILY, role } }),
    'GET /api/children': () => ({ body: [FY] }),
    [`GET /api/children/${FY.id}/journal`]: () => ({ body: { items: [], next: null } }),
    [`GET /api/children/${FY.id}/devices`]: () => ({ body: phones }),
    [`GET /api/children/${FY.id}/status`]: () => ({ body: { devices: [dev] } }),
    [`GET /api/children/${FY.id}/usage`]: () => ({ body: { messages: {}, calls: [], activeDays: [] } }),
    [`GET /api/children/${FY.id}/phone-events`]: () => ({ body: { day: day(), events: EVENTS, ...(escapes ? { escapes } : {}) } }),
    [`GET /api/children/${FY.id}/phone-days`]: () => ({ body: { days: [] } })
  })
}
const badge = (page: Page) => page.getByTestId('partial-badge')

test('accueil : bande « Protection partielle · 2 sorties » qui ouvre « Son téléphone »', async ({ page }) => {
  await mock(page, status())
  await page.goto('/espace')
  await expect(badge(page)).toHaveCount(1)
  await expect(badge(page)).toContainText('Protection partielle')
  await expect(badge(page)).toContainText('2 sorties')
  await badge(page).click()
  await expect(page).toHaveURL(new RegExp(`/espace/enfant/${FY.id}/telephone$`))
  await expect(page.getByText('Protection partielle · mode simple')).toBeVisible()
})

test('accueil : sans contournement, le badge seul ; contact : badge sans lien', async ({ page }) => {
  await mock(page, status({ escapesToday: 0 }), { role: 'member' })
  await page.goto('/espace')
  await expect(badge(page)).toHaveText('Protection partielle')
  await expect(page.getByRole('link', { name: 'Protection partielle' })).toHaveCount(0)
})

test('protection complète (ou serveur antérieur) : jamais de badge ni de liste', async ({ page }) => {
  await mock(page, status({ protection: 'full', escapesToday: 0 }))
  await page.goto('/espace')
  await expect(page.getByText('En ligne', { exact: true })).toBeVisible()
  await expect(badge(page)).toHaveCount(0)
  await page.goto(`/espace/enfant/${FY.id}/telephone`)
  await expect(page.getByText('Pixel 3a')).toBeVisible()
  await expect(badge(page)).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Ce que ce mode ne bloque pas' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Passer en protection complète' })).toHaveCount(0)

  const { protection: _p, escapesToday: _e, ...older } = status()
  await mock(page, older, { escapes: null })
  await page.goto(`/espace/enfant/${FY.id}/telephone`)
  await expect(page.getByText('Pixel 3a')).toBeVisible()
  await expect(badge(page)).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Aujourd’hui' }).getByRole('listitem')).toHaveText([/07:30\s*Débranché/])
})

test('« Son téléphone » : badge, ce que le mode ne bloque pas, contournements du jour à leur heure, protection complète', async ({ page }) => {
  await mock(page, status())
  await page.goto(`/espace/enfant/${FY.id}/telephone`)
  await expect(badge(page)).toHaveText('Protection partielle · mode simple')
  const list = page.getByRole('region', { name: 'Ce que ce mode ne bloque pas' })
  await expect(list.getByRole('listitem')).toHaveText([
    'Applications cachées : visibles si Fy désépingle',
    'Réglages : refermés, mais un passage rapide reste possible',
    'Mode sans échec : Akaiky ne démarre pas, vous êtes prévenu',
    'Désinstallation : freinée, pas empêchée'
  ])
  const today = page.getByRole('region', { name: 'Aujourd’hui' })
  await expect(today).toContainText('2 sorties')
  await expect(today.getByRole('listitem')).toHaveText([
    /16:10\s*Mode sans échec/, /16:02\s*App désépinglée/, /14:40\s*Menu d’arrêt ouvert/, /07:30\s*Débranché/
  ])
  await expect(today.locator('li').nth(0).locator('.dot')).toHaveClass(/bad/)
  await expect(today.locator('li').nth(2).locator('.dot')).toHaveClass(/warn/)
  await expect(page.getByText('Réinitialise le téléphone · environ 15 min')).toBeVisible()
  await page.getByRole('button', { name: 'Passer en protection complète' }).click()
  // Parcours existant : réinitialisation d'abord (étape 1), puis le QR.
  await expect(page.getByRole('heading', { name: 'Relier son téléphone' })).toBeVisible()
  await expect(page.locator('.segs li[aria-current="step"]')).toContainText('1 ·')
})

test('« Son téléphone » en malgache et en anglais : textes traduits', async ({ page }) => {
  await mock(page, status())
  await page.goto(`/espace/enfant/${FY.id}/telephone`)
  await page.evaluate(() => localStorage.setItem('akaiky-v2.lang', 'en'))
  await page.reload()
  await expect(badge(page)).toHaveText('Partial protection · simple mode')
  await expect(page.getByRole('region', { name: 'Today' })).toContainText('App unpinned')
  await page.evaluate(() => localStorage.setItem('akaiky-v2.lang', 'mg'))
  await page.reload()
  await expect(badge(page)).toHaveText('Fiarovana tsy feno · fomba tsotra')
})

test('alerte « injoignable » (2 min) : la carte dit que le téléphone ne répond plus, comme le silence', async ({ page }) => {
  await mock(page, status({ statusAt: minutesAgo(3), alerts: [{ kind: 'unreachable', openedAt: minutesAgo(1) }] }))
  await page.goto('/espace')
  await expect(page.locator('.child .state.offline')).toBeVisible()
  await expect(page.locator('.child .presence.on')).toHaveCount(0)
  await expect(badge(page)).toHaveCount(1)
  await page.goto(`/espace/enfant/${FY.id}/telephone`)
  await expect(page.getByText(/^Sans nouvelles depuis/)).toBeVisible()
})

test('écran de réussite d’un téléphone en protection partielle : badge et « Passer en protection complète » secondaire', async ({ page }) => {
  let phones: unknown[] = []
  await mockApi(page, {
    ...me,
    'GET /api/families/me': () => ({ body: FAMILY }),
    'GET /api/children': () => ({ body: [{ ...FY, phoneLastSeenAt: null }] }),
    [`GET /api/children/${FY.id}/devices`]: () => ({ body: phones }),
    [`GET /api/children/${FY.id}/status`]: () => ({ body: { devices: phones.length ? [status({ escapesToday: 0 })] : [] } }),
    [`POST /api/children/${FY.id}/pairing`]: () => ({ status: 201, body: { expiresAt: new Date(Date.now() + 15 * 60000).toISOString(), provisioning: { a: 'b' } } }),
    [`GET /api/children/${FY.id}/contacts`]: () => ({ body: { contacts: [] } }),
    [`GET /api/children/${FY.id}/schedules`]: () => ({ body: [] })
  })
  await page.goto(`/espace/enfant/${FY.id}/telephone`)
  await page.getByRole('radio', { name: /Avec réinitialisation/ }).click()
  await page.getByRole('button', { name: 'Continuer', exact: true }).click()
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: /^(Continuer \(|Tout est prêt|J’ai l’écran de bienvenue|Le lecteur de QR est ouvert)/ }).click()
  await page.getByRole('button', { name: 'Afficher le QR code' }).click()
  phones = [PHONE]
  await expect(page.getByRole('heading', { name: 'Le téléphone de Fy est relié' })).toBeVisible({ timeout: 10000 })
  await expect(badge(page)).toHaveText('Protection partielle · mode simple')
  await expect(page.getByRole('heading', { name: 'Pour tout bloquer' })).toBeVisible()
  await page.getByRole('button', { name: 'Passer en protection complète' }).click()
  await expect(page.locator('.segs li[aria-current="step"]')).toContainText('1 ·')
})
