import { expect, test } from '@playwright/test'
import { FAMILY, mockApi, USER } from './mock'
import { openSection } from './settings'

// Canvas « Encore plus loin » (NAR-311). B : « Arrivé sur son téléphone » — état global de Réglages et pastille
// « Enregistré · Envoyé · Appliqué » tirée des versions relues par le serveur. F : « La semaine de Fy » le
// dimanche soir sur l'accueil, puis « Sa semaine » et le journal du jour du SOS.
const me = { 'GET /api/auth/me': () => ({ body: { user: USER } }), 'GET /api/auth/mfa/status': () => ({ body: { challenge: null } }) }
const FY = {
  id: '6f1c2b1e-0000-4000-8000-000000000101', firstName: 'Fy', avatarColor: 'yellow', createdAt: '2026-11-10T10:00:00Z', parentCodeSetAt: null,
  remoteUnlockUntil: null, phoneLastSeenAt: new Date().toISOString(), sosSiren: false, phone: null,
  configVersion: 5, configSentVersion: 5, configAppliedVersion: 5, configAppliedAt: new Date(Date.now() - 60_000).toISOString()
}
const contacts = { [`GET /api/children/${FY.id}/contacts`]: () => ({ body: { version: 1, max: 6, country: 'MG', contacts: [] } }) }

test('Réglages : « Tout est à jour sur son téléphone » et l’heure du dernier réglage appliqué ; en retard : en attente', async ({ page }) => {
  let child: Record<string, unknown> = FY
  await mockApi(page, { ...me, ...contacts, 'GET /api/families/me': () => ({ body: FAMILY }), 'GET /api/children': () => ({ body: [child] }) })
  await page.goto('/espace/reglages')
  const state = page.getByTestId('sync-state')
  await expect(state).toContainText('Tout est à jour sur son téléphone')
  await expect(state).toContainText(/Dernier réglage appliqué à \d\d:\d\d/)
  child = { ...FY, configVersion: 8 }
  await page.reload()
  await expect(state).toHaveText('Changements en attente · ils s’appliqueront dès qu’il se rallume')
  // Sans téléphone, ou serveur antérieur : rien n'est affiché.
  child = { ...FY, phoneLastSeenAt: null }
  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: 'Réglages' })).toBeVisible()
  await expect(state).toHaveCount(0)
})

test('après « Enregistrer » : enregistré, envoyé, puis appliqué quand le téléphone a relu la version', async ({ page }) => {
  // Le serveur avance la version à l'enregistrement ; le réveil part, puis le téléphone relit à la 3e lecture.
  let saved = false, polls = 0
  const children = () => {
    if (!saved) return [FY]
    polls++
    const applied = polls >= 3 ? 6 : 5
    return [{ ...FY, sosSiren: true, configVersion: 6, configSentVersion: polls >= 2 ? 6 : 5, configAppliedVersion: applied }]
  }
  await mockApi(page, {
    ...me, ...contacts,
    'GET /api/families/me': () => ({ body: FAMILY }),
    'GET /api/children': () => ({ body: children() }),
    [`PUT /api/children/${FY.id}/sos-siren`]: () => { saved = true; return { body: { sosSiren: true } } }
  })
  await openSection(page, 'SOS')
  await page.getByRole('switch', { name: 'Sirène pendant un SOS' }).click()
  const pill = page.getByTestId('sync-steps')
  await expect(pill).toContainText('En route vers le téléphone de Fy')
  await expect(pill).toContainText('Appliqué sur le téléphone de Fy', { timeout: 10_000 })
  await expect(pill).toContainText('Tout est à jour sur son téléphone')
  expect(polls).toBeGreaterThanOrEqual(3)
  // Rangée seule, quelques secondes après.
  await expect(pill).toHaveCount(0, { timeout: 10_000 })
})

test('dimanche soir : « La semaine de Fy », sept barres et une phrase ; « Sa semaine », puis le journal du jeudi', async ({ page }) => {
  // Dimanche 13 décembre 2026, 19:00 à Madagascar.
  await page.clock.setFixedTime(new Date('2026-12-13T16:00:00Z'))
  const days = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13']
  const WEEK = {
    start: days[0], end: days[6],
    days: days.map((day, i) => ({ day, count: [3, 5, 0, 7, 10, 0, 0][i], sos: i === 3 ? 1 : 0 })),
    totals: { calls: 2, messages: 1, sos: 1, sosHandled: 1, blocked: 1, unlocks: 1 },
    sosDays: [days[3]], busiestDay: days[4], favouriteSlot: 1, unlockMinutes: 10
  }
  const calls = await mockApi(page, {
    ...me,
    'GET /api/families/me': () => ({ body: FAMILY }),
    'GET /api/children': () => ({ body: [FY] }),
    [`GET /api/children/${FY.id}/week`]: () => ({ body: WEEK }),
    [`GET /api/children/${FY.id}/journal`]: (req) => ({ body: { items: [], next: null, today: { calls: 0, blocked: 0, messages: 0, unlocks: 0, sos: 0 }, day: new URL(req.url()).searchParams.get('day') } })
  })
  await page.goto('/espace')
  const card = page.getByTestId('week-card')
  await expect(card).toContainText('La semaine de Fy')
  await expect(card).toContainText('du lundi 7 au dimanche 13')
  await expect(card).toContainText('Une semaine calme. Un SOS jeudi, pris en charge.')
  await expect(card.locator('.bar')).toHaveCount(7)
  await card.click()
  await expect(page).toHaveURL(new RegExp(`/espace/enfant/${FY.id}/semaine\\?end=2026-12-13$`))
  await expect(page.getByRole('heading', { level: 1, name: 'Sa semaine' })).toBeVisible()
  const tiles = page.getByTestId('week-tiles')
  await expect(tiles).toContainText('2appels')
  await expect(tiles).toContainText('SOS · jeudi')
  await expect(tiles).toContainText('appel bloqué')
  await expect(page.getByText('vendredi')).toBeVisible()
  await expect(page.getByText('« Je suis arrivé »')).toBeVisible()
  await expect(page.getByText('1 · 10 min')).toBeVisible()
  await page.getByRole('button', { name: 'Voir le journal du jeudi' }).click()
  await expect(page).toHaveURL(/\/espace\/journal$/)
  await expect.poll(() => calls.some((r) => r.url().includes('/journal?') && r.url().includes('day=2026-12-10'))).toBe(true)
  // Aucun détail ne passe par l'adresse de la semaine (ni position, ni numéro, ni texte).
  expect(calls.filter((r) => r.url().includes('/week')).every((r) => /\/week(\?end=2026-12-13)?$/.test(r.url()))).toBe(true)
})

test('en semaine, la carte n’est pas affichée', async ({ page }) => {
  // Jeudi 10 décembre 2026, 19:00 à Madagascar.
  await page.clock.setFixedTime(new Date('2026-12-10T16:00:00Z'))
  const calls = await mockApi(page, { ...me, 'GET /api/families/me': () => ({ body: FAMILY }), 'GET /api/children': () => ({ body: [FY] }) })
  await page.goto('/espace')
  await expect(page.getByRole('heading', { level: 1, name: /Alice/ })).toBeVisible()
  await expect(page.getByTestId('week-card')).toHaveCount(0)
  expect(calls.some((r) => r.url().includes('/week'))).toBe(false)
})
