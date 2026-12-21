import { expect, test, type Page } from '@playwright/test'
import { FAMILY, mockApi, USER } from './mock'

// « Son téléphone » enrichi (NAR-313) : six tuiles, verdicts du mode avion, réglages à faire, stockage
// plein, « Aujourd'hui », « Toujours joignable ? » sur trois niveaux, pied de page. Coque antérieure
// (relevés détaillés null) : les trois tuiles d'avant, rien d'inventé.
const me = { 'GET /api/auth/me': () => ({ body: { user: USER } }), 'GET /api/auth/mfa/status': () => ({ body: { challenge: null } }) }
const FY = { id: '6f1c2b1e-0000-4000-8000-000000000101', firstName: 'Fy', avatarColor: 'orange', createdAt: '2026-11-11T10:00:00Z', parentCodeSetAt: null, remoteUnlockUntil: null, phoneLastSeenAt: null, sosSiren: false }
const PHONE_ID = '6f1c2b1e-0000-4000-8000-0000000000d1'
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString()
const PHONE = { id: PHONE_ID, model: 'Pixel 3a', osVersion: '13', appVersion: '1.0', createdAt: '2026-11-18T10:00:00Z', lastSeenAt: ago(3) }
const DETAIL = {
  chargingSource: 'ac', batteryFull: false, wifiQuality: 'good', carrier: 'Telma', mobileGen: '4G', signalBars: 3, ringerMode: 'silent',
  airplaneMode: false, airplaneSince: null, storageFreeBytes: 3e9, storageTotalBytes: 32e9, powerSaver: true, locationEnabled: false,
  appVersion: '1.4.2', osVersion: '14'
}
const base = { id: PHONE_ID, model: 'Pixel 3a', batteryPct: 40, charging: true, network: 'wifi', simState: 'ready', statusAt: ago(3), alerts: [] as unknown[] }
const day = (n: number) => new Date(Date.now() + 3 * 3_600_000 - n * 86_400_000).toISOString().slice(0, 10)
const DAYS = ['none', 'reachable', 'reachable', 'silent', 'silent', 'reachable', 'reachable', 'gaps', 'reachable', 'reachable', 'gaps', 'reachable']
const at = (h: number, m: number) => new Date(Date.UTC(2026, 11, 11, h - 3, m)).toISOString()
const EVENTS = [
  { kind: 'plugged', at: at(22, 12), pct: null, minutes: null, carrier: null, source: 'ac' },
  { kind: 'battery_low', at: at(21, 58), pct: 11, minutes: null, carrier: null, source: null },
  { kind: 'wifi_back', at: at(18, 40), pct: null, minutes: 38, carrier: null, source: null },
  { kind: 'sim_back', at: at(14, 35), pct: null, minutes: null, carrier: 'Telma', source: null },
  { kind: 'sim_removed', at: at(14, 32), pct: null, minutes: null, carrier: null, source: null }
]

async function open(page: Page, status: Record<string, unknown>, { events = EVENTS, days = true }: { events?: unknown[] | null, days?: boolean } = {}) {
  await mockApi(page, {
    ...me,
    'GET /api/families/me': () => ({ body: FAMILY }),
    'GET /api/children': () => ({ body: [FY] }),
    [`GET /api/children/${FY.id}/devices`]: () => ({ body: [PHONE] }),
    [`GET /api/children/${FY.id}/status`]: () => ({ body: { devices: [status] } }),
    [`GET /api/children/${FY.id}/usage`]: () => ({ body: { messages: {}, calls: [], activeDays: [] } }),
    ...(events ? { [`GET /api/children/${FY.id}/phone-events`]: () => ({ body: { day: day(0), events } }) } : {}),
    ...(days ? { [`GET /api/children/${FY.id}/phone-days`]: () => ({ body: { days: DAYS.map((state, i) => ({ day: day(11 - i), state })) } }) } : {})
  })
  await page.goto(`/espace/enfant/${FY.id}/telephone`)
}
const tiles = (page: Page) => page.getByRole('region', { name: 'État du téléphone' })
const tile = (page: Page, key: string) => page.locator(`[data-tile="${key}"]`)
const calm = (page: Page) => page.locator('[data-calm]')
// NAR-329 : les tuiles normales sont regroupées sur une ligne ; « Voir le détail » les rend en pleine taille.
async function detail(page: Page) {
  const button = page.getByRole('button', { name: 'Voir le détail' })
  await expect(button).toHaveAttribute('aria-expanded', 'false')
  await button.click()
  await expect(page.getByRole('button', { name: 'Masquer' })).toHaveAttribute('aria-expanded', 'true')
}

test('six tuiles, réglages à faire, « Aujourd’hui », trois niveaux sur 12 jours, versions en pied de page', async ({ page }) => {
  await open(page, { ...base, ...DETAIL })
  // Sonnerie coupée : seule tuile pleine taille, en tête ; le reste sur la ligne « Le reste va bien ».
  await expect(page.locator('[data-tile]')).toHaveCount(1)
  await expect(page.locator('[data-tile]').first()).toHaveAttribute('data-tile', 'ringer')
  await expect(page.locator('.calm-title')).toHaveText('Le reste va bien')
  await expect(calm(page)).toHaveText(['40\u00a0%', 'Wi-Fi bon', 'Telma 4G', 'Pas en mode avion', '3 Go libres'])
  await detail(page)
  await expect(page.locator('[data-tile]')).toHaveCount(6)
  await expect(calm(page)).toHaveCount(0)
  await expect(tile(page, 'battery')).toHaveAttribute('data-state', 'charging')
  await expect(tile(page, 'battery')).toContainText('En charge')
  await expect(tile(page, 'battery')).toContainText('Branché · secteur')
  await expect(tile(page, 'net')).toContainText('Wi-Fi')
  await expect(tile(page, 'net')).toContainText('bon')
  await expect(tile(page, 'sim')).toContainText('Telma')
  await expect(tile(page, 'sim')).toContainText('4G · 3 barres')
  await expect(tile(page, 'ringer')).toContainText('Silencieux')
  await expect(tile(page, 'ringer')).toContainText('N’entendra pas')
  await expect(tile(page, 'ringer')).toHaveClass(/bad/)
  await expect(tile(page, 'airplane')).toContainText('Désactivé')
  await expect(tile(page, 'storage')).toContainText('3 Go libres')
  // Jamais de nom de Wi-Fi.
  await expect(page.getByText('« Maison »')).toHaveCount(0)
  const fix = page.getByRole('region', { name: 'À régler sur son téléphone' })
  await expect(fix).toContainText('Économie de batterie active : les signaux peuvent arriver en retard.')
  await expect(fix).toContainText('Localisation désactivée')
  const today = page.getByRole('region', { name: 'Aujourd’hui' })
  await expect(today.getByRole('listitem')).toHaveText([
    /22:12\s*Branché sur secteur/, /21:58\s*Batterie faible · 11 %/, /18:40\s*Wi-Fi reconnecté · coupé 38 min/, /14:35\s*SIM remise · Telma/, /14:32\s*SIM retirée/
  ])
  const reach = page.locator('.reach li')
  await expect(reach).toHaveCount(12)
  await expect(page.locator('.reach li.silent')).toHaveCount(2)
  await expect(page.locator('.reach li.gaps')).toHaveCount(2)
  await expect(page.getByText('quelques coupures', { exact: true })).toBeVisible()
  await expect(page.getByText(/: quelques coupures$/)).toHaveCount(2)
  await expect(page.getByText(/^App v1\.4\.2 · Android 14 · mis à jour il y a 3 min$/)).toBeVisible()
})

test('batterie : chargée, faible ; stockage presque plein puis plein avec sa carte, sans applications', async ({ page }) => {
  await open(page, { ...base, ...DETAIL, batteryPct: 100, batteryFull: true, storageFreeBytes: 9e8 })
  await detail(page)
  await expect(tile(page, 'battery')).toHaveAttribute('data-state', 'full')
  await expect(tile(page, 'battery')).toContainText('Peut être débranché')
  await expect(tile(page, 'storage')).toContainText('Presque plein')
  await expect(tile(page, 'storage')).toContainText('900 Mo libres')
  await expect(tile(page, 'storage')).toHaveClass(/warn/)
  await expect(page.getByRole('note')).toHaveCount(0)

  await open(page, { ...base, ...DETAIL, batteryPct: 11, charging: false, chargingSource: null, storageFreeBytes: 1.2e8 })
  // Batterie faible et stockage plein : en tête, rouges, avant toute tuile normale.
  await expect(page.locator('[data-tile]')).toHaveCount(3)
  await expect(tile(page, 'battery')).toHaveAttribute('data-state', 'low')
  await expect(tile(page, 'battery')).toHaveClass(/bad/)
  await expect(tile(page, 'battery')).toContainText('À brancher')
  await expect(tile(page, 'storage')).toContainText('Stockage plein')
  await expect(tile(page, 'storage')).toContainText('120 Mo libres')
  const note = page.getByRole('note')
  await expect(note).toContainText('Stockage plein · 120 Mo libres')
  await expect(note).toContainText('Photos, messages et mises à jour peuvent échouer.')
  await expect(note).not.toContainText('Le plus lourd')
})

test('mode avion en tête, rouge ; tout normal : ligne compacte seule, détail dépliable (NAR-329)', async ({ page }) => {
  await open(page, { ...base, ...DETAIL, ringerMode: 'normal', network: 'none', airplaneMode: true, airplaneSince: ago(20) })
  const first = page.locator('[data-tile]').first()
  await expect(first).toHaveClass(/bad/)
  await expect(page.locator('[data-tile]')).toHaveCount(2)
  await expect(page.locator('[data-tile].plain')).toHaveCount(0)
  await expect(tile(page, 'airplane')).toHaveClass(/bad/)

  await open(page, { ...base, ...DETAIL, ringerMode: 'normal', charging: false, chargingSource: null, batteryPct: 81, carrier: 'Yas' })
  await expect(page.locator('[data-tile]')).toHaveCount(0)
  await expect(page.locator('.calm-title')).toHaveText('Rien à signaler')
  await expect(calm(page)).toHaveText(['81\u00a0%', 'Wi-Fi bon', 'Yas 4G', 'Sonnerie', 'Pas en mode avion', '3 Go libres'])
  await detail(page)
  await expect(page.locator('[data-tile]')).toHaveCount(6)
  await expect(page.locator('[data-tile].bad, [data-tile].warn')).toHaveCount(0)
  await page.getByRole('button', { name: 'Masquer' }).click()
  await expect(page.locator('[data-tile]')).toHaveCount(0)
})

test('téléphone muet : relevés normaux sous « Dernier relevé », jamais « Rien à signaler » (NAR-329)', async ({ page }) => {
  await open(page, { ...base, ...DETAIL, ringerMode: 'normal', statusAt: ago(90), alerts: [{ kind: 'silent', openedAt: ago(30) }] })
  await expect(page.locator('[data-tile]')).toHaveCount(0)
  await expect(page.locator('.calm-title')).toHaveText('Dernier relevé')
  await expect(page.getByText('Rien à signaler')).toHaveCount(0)
})

test('Wi-Fi coupé → données mobiles ; carte SIM retirée depuis son heure', async ({ page }) => {
  const lost = [{ kind: 'wifi_lost', at: ago(10), pct: null, minutes: null, carrier: null, source: null }]
  await open(page, { ...base, ...DETAIL, network: 'mobile', simState: 'absent', alerts: [{ kind: 'sim_absent', openedAt: at(14, 32) }] }, { events: lost })
  await expect(tile(page, 'net')).toContainText('Wi-Fi coupé')
  await expect(tile(page, 'net')).toContainText('Données mobiles')
  await expect(tile(page, 'net')).toHaveClass(/bad/)
  await expect(tile(page, 'sim')).toContainText('SIM retirée')
  await expect(tile(page, 'sim')).toContainText('Depuis 14:32')
})

test('mode avion sans Wi-Fi : carte rouge « Mode avion depuis 1 h » ; avec Wi-Fi : « En ligne, mode avion »', async ({ page }) => {
  await open(page, { ...base, ...DETAIL, network: 'none', airplaneMode: true, airplaneSince: ago(60), statusAt: ago(60) })
  await expect(page.getByText('Mode avion depuis 1 h')).toBeVisible()
  await expect(page.getByText(/^Activé à \d\d:\d\d · dernier signal à cette heure$/)).toBeVisible()
  await expect(page.getByText('Injoignable par appel, SMS et internet')).toBeVisible()
  await expect(tile(page, 'airplane')).toContainText(/Depuis \d\d:\d\d/)
  await expect(tile(page, 'airplane')).toHaveClass(/bad/)

  await open(page, { ...base, ...DETAIL, airplaneMode: true, airplaneSince: ago(30), statusAt: ago(2) })
  await expect(page.getByText('En ligne, mode avion')).toBeVisible()
  await expect(page.getByText('Vu il y a 2 min · Wi-Fi')).toBeVisible()
  await expect(page.getByText('Pas d’appels ni de SMS · joignable par les apps')).toBeVisible()
  await expect(tile(page, 'airplane')).toContainText('Avion + Wi-Fi')
  await expect(tile(page, 'airplane')).toHaveClass(/warn/)
})

test('coque et serveur antérieurs : trois tuiles comme avant, ni réglages, ni « Aujourd’hui », jours actifs', async ({ page }) => {
  await open(page, { ...base, charging: false }, { events: null, days: false })
  await expect(page.locator('[data-tile]')).toHaveCount(0)
  await expect(page.locator('.calm-title')).toHaveText('Rien à signaler')
  await expect(calm(page)).toHaveText(['40\u00a0%', 'Wi-Fi', 'SIM OK'])
  await detail(page)
  await expect(tiles(page).getByRole('listitem')).toHaveCount(3)
  await expect(tile(page, 'battery')).toContainText('Sur batterie')
  await expect(page.getByRole('region', { name: 'À régler sur son téléphone' })).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Aujourd’hui' })).toHaveCount(0)
  await expect(page.locator('.reach')).toHaveCount(0)
  await expect(page.locator('.verdict .v-title')).toHaveText('Tout va bien')
  await expect(page.getByText(/^App v1\.0 · Android 13 · mis à jour il y a 3 min$/)).toBeVisible()
})

// Décision du 12/12/2026 : « Son téléphone » et la carte de l'accueil suivent la même règle (phoneTone) : alertes
// du serveur, pas le pourcentage seul.
for (const c of [
  { name: 'alerte batterie ouverte à 18 %', status: { ...base, ...DETAIL, batteryPct: 18, charging: false, alerts: [{ kind: 'battery_low', openedAt: ago(30) }] }, title: /^Batterie faible · 18\s%$/, tone: 'warn' },
  // NAR-350 : la carte du haut nomme la tuile rouge ; la pastille garde la règle de l'accueil (en ligne).
  { name: '12 % sans alerte (pas encore ouverte)', status: { ...base, ...DETAIL, batteryPct: 12, charging: false, alerts: [] }, title: /^Batterie faible$/, tone: 'on' },
  { name: 'silencieux', status: { ...base, ...DETAIL, ringerMode: 'silent', alerts: [] }, title: /^Silencieux$/, tone: 'on' },
  { name: 'vibreur (ambre) : tout va bien', status: { ...base, ...DETAIL, ringerMode: 'vibrate', alerts: [] }, title: /^Tout va bien$/, tone: 'on' },
  { name: 'tout normal', status: { ...base, ...DETAIL, ringerMode: 'normal', batteryPct: 81, charging: false, chargingSource: null, alerts: [] }, title: /^Tout va bien$/, tone: 'on' }
]) {
  test(`même pastille sur « Son téléphone » et l’accueil, verdict d’après les tuiles rouges : ${c.name}`, async ({ page }) => {
    const linked = { ...FY, phoneLastSeenAt: ago(3) }
    await mockApi(page, {
      ...me,
      'GET /api/families/me': () => ({ body: FAMILY }),
      'GET /api/children': () => ({ body: [linked] }),
      [`GET /api/children/${FY.id}/devices`]: () => ({ body: [PHONE] }),
      [`GET /api/children/${FY.id}/status`]: () => ({ body: { devices: [c.status] } }),
      [`GET /api/children/${FY.id}/usage`]: () => ({ body: { messages: {}, calls: [], activeDays: [] } })
    })
    await page.goto(`/espace/enfant/${FY.id}/telephone`)
    await expect(page.locator('.verdict .v-title')).toHaveText(c.title)
    await expect(page.locator(`.verdict .sig.${c.tone}`)).toHaveCount(1)
    if (c.name === 'silencieux') {
      await expect(page.locator('.verdict')).toHaveClass(/st-attention/)
      await expect(page.locator('.verdict .v-sub')).toHaveText('N’entendra pas')
    }
    await page.goto('/espace')
    await expect(page.locator(`li.child .presence.${c.tone}`)).toHaveCount(1)
  })
}
