import { expect, test, type Page } from '@playwright/test'
import { FAMILY, mockApi, USER } from './mock'

// En malagasy d'abord (canvas « Encore plus loin », board C, NAR-311) : la langue par défaut a des textes
// 15 à 30 % plus longs que le français des maquettes. À 360 px, sur l'accueil, les Réglages, le Journal et
// la Famille : aucun défilement de côté, aucun texte coupé (onglets, boutons, titres), onglets en 11 px au
// moins. Prénom long dans la famille (« la vérification se fait avec le prénom le plus long »).
const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString()
const MG_USER = { ...USER, lang: 'mg' }
const KID = { id: '6f1c2b1e-0000-4000-8000-000000000101', firstName: 'Fanomezantsoa', avatarColor: 'orange', createdAt: '2026-11-10T10:00:00Z', parentCodeSetAt: '2026-11-12T10:00:00Z', remoteUnlockUntil: null, phoneLastSeenAt: minutesAgo(3), sosSiren: false, phone: '+261341234567' }
const OTHER = { ...KID, id: '6f1c2b1e-0000-4000-8000-000000000102', firstName: 'Rakotonirina', avatarColor: 'blue', phoneLastSeenAt: null, phone: null }
const MEMBERS = [...FAMILY.members, { userId: '6f1c2b1e-0000-4000-8000-000000000002', name: 'Rakotomalala Andriamanantena', role: 'manager', isMe: false }]
const api = {
  'GET /api/auth/me': () => ({ body: { user: MG_USER } }),
  'GET /api/auth/mfa/status': () => ({ body: { challenge: null } }),
  'GET /api/families/me': () => ({ body: { ...FAMILY, members: MEMBERS } }),
  'GET /api/children': () => ({ body: [KID, OTHER] }),
  [`GET /api/children/${KID.id}/status`]: () => ({ body: { devices: [{ id: '6f1c2b1e-0000-4000-8000-0000000000d1', model: 'Pixel 3a', batteryPct: 57, charging: false, network: 'wifi', simState: 'ready', statusAt: minutesAgo(2), alerts: [] }] } }),
  [`GET /api/children/${KID.id}/schedules`]: () => ({ body: [{ id: '6f1c2b1e-0000-4000-8000-000000000301', label: 'Sekoly', days: 127, startMin: 0, endMin: 1439, enabled: true }] }),
  [`GET /api/children/${KID.id}/contacts`]: () => ({ body: { version: 1, max: 6, country: 'MG', contacts: [] } }),
  [`GET /api/children/${KID.id}/journal`]: () => ({ body: { items: [{ id: '6f1c2b1e-0000-4000-8000-000000000502', kind: 'call_blocked', at: minutesAgo(30), contactId: null, name: null, phone: '+261329876543', durationS: null }], next: null } }),
  [`GET /api/children/${KID.id}/devices`]: () => ({ body: [] })
}

// Texte coupé : un bouton, un onglet ou un titre dont le contenu dépasse sa boîte (scrollWidth > clientWidth).
async function clipped(page: Page) {
  return page.evaluate(() => [...document.querySelectorAll<HTMLElement>('button, a.btn, .tab, nav a, h1, h2, .act, .actions a')]
    .filter((el) => el.offsetParent && !el.closest('.visually-hidden') && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1)
    .map((el) => `${el.tagName.toLowerCase()}.${el.className} « ${el.textContent?.trim()} » ${el.scrollWidth} > ${el.clientWidth}`))
}

test.use({ viewport: { width: 360, height: 740 } })

for (const path of ['/espace', '/espace/reglages', '/espace/journal', '/espace/famille']) {
  test(`${path} en malagasy à 360 px : ni défilement de côté ni texte coupé`, async ({ page }) => {
    await mockApi(page, api)
    await page.goto(path)
    await expect(page.locator('html')).toHaveAttribute('lang', 'mg')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await page.waitForLoadState('networkidle')
    const { scroll, inner } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, inner: innerWidth }))
    expect(scroll, `largeur de ${path}`).toBeLessThanOrEqual(inner)
    expect(await clipped(page), `textes coupés sur ${path}`).toEqual([])
    // Onglets (« Fianakaviana », « Fandrindrana ») : un mot jamais coupé, 11 px au moins.
    const tabs = page.getByRole('navigation', { name: 'Fitetezana lehibe' }).locator('a.tab')
    await expect(tabs).toHaveCount(4)
    for (const tab of await tabs.all()) {
      const { size, lines } = await tab.evaluate((el) => {
        const label = el.querySelector<HTMLElement>('.tab-label')!
        return { size: parseFloat(getComputedStyle(label).fontSize), lines: Math.round(label.getBoundingClientRect().height / parseFloat(getComputedStyle(label).lineHeight)) }
      })
      expect(size).toBeGreaterThanOrEqual(11)
      expect(lines, 'libellé d’onglet sur une ligne').toBe(1)
    }
  })
}

test('accueil en malagasy : « Antsoy i … » passe sur deux lignes plutôt que d’être coupé', async ({ page }) => {
  await mockApi(page, api)
  await page.goto('/espace')
  const call = page.getByRole('link', { name: 'Antsoy i Fanomezantsoa' })
  await expect(call).toBeVisible()
  expect(await call.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
})
