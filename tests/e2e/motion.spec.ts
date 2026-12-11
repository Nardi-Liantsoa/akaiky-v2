import { expect, test, type Page } from '@playwright/test'
import { FAMILY, mockApi, USER } from './mock'
import { openSection } from './settings'

// Animations du canvas (NAR-310) : rien ne bouge avec « animations réduites », l'interrupteur
// répond avant le serveur, les étapes d'un réglage et le bandeau du réseau disent l'état en texte.
const me = { 'GET /api/auth/me': () => ({ body: { user: USER } }), 'GET /api/auth/mfa/status': () => ({ body: { challenge: null } }) }
const FY = { id: '6f1c2b1e-0000-4000-8000-000000000101', firstName: 'Fy', avatarColor: 'yellow', createdAt: '2026-11-10T10:00:00Z', parentCodeSetAt: null, remoteUnlockUntil: null, phoneLastSeenAt: null, sosSiren: false }
const base = {
  ...me,
  'GET /api/families/me': () => ({ body: FAMILY }),
  'GET /api/children': () => ({ body: [FY] }),
  [`GET /api/children/${FY.id}/contacts`]: () => ({ body: { version: 1, max: 6, country: 'MG', contacts: [] } }),
  [`GET /api/children/${FY.id}/devices`]: () => ({ body: [] }),
  [`GET /api/children/${FY.id}/journal`]: () => ({ body: { items: [], next: null, today: { calls: 0, blocked: 0, messages: 0, unlocks: 0 } } })
}
const PUT = `PUT /api/children/${FY.id}/sos-siren`

// Animations encore en cours, hors fondus data-fade (seuls permis, 200 ms).
const running = (page: Page) => page.evaluate(() => document.getAnimations()
  .filter((a) => a.playState === 'running')
  .filter((a) => !((a.effect as KeyframeEffect | null)?.target as Element | null)?.closest?.('[data-fade]'))
  .map((a) => `${(a as CSSAnimation).animationName ?? 'animate'} sur ${((a.effect as KeyframeEffect | null)?.target as Element | null)?.className ?? '?'}`))

test.describe('animations réduites', () => {
  test.use({ reducedMotion: 'reduce' })

  for (const [name, open] of [
    ['Réglages, section SOS', (page: Page) => openSection(page, 'SOS')],
    ['Journal', async (page: Page) => { await page.goto('/espace/journal'); await expect(page.getByRole('heading', { level: 1, name: 'Journal' })).toBeVisible() }],
    ['Accueil', async (page: Page) => { await page.goto('/espace'); await expect(page.getByRole('heading', { level: 1, name: /^(Bonjour|Bonsoir)/ })).toBeVisible() }]
  ] as const) {
    test(`${name} : aucune animation en cours`, async ({ page }) => {
      await mockApi(page, base)
      await open(page)
      await page.waitForTimeout(400)
      expect(await running(page)).toEqual([])
    })
  }

  test('sirène : la pastille des étapes s’affiche sans mouvement', async ({ page }) => {
    await mockApi(page, { ...base, [PUT]: (req) => ({ body: { sosSiren: req.postDataJSON().enabled } }) })
    await openSection(page, 'SOS')
    await page.getByRole('switch', { name: 'Sirène pendant un SOS' }).click()
    // Aucun téléphone relié : rien n'est envoyé, l'étape s'arrête à « Enregistré ».
    await expect(page.getByRole('status').filter({ hasText: 'Enregistré' })).toBeVisible()
    expect(await running(page)).toEqual([])
  })
})

test('interrupteur anticipé : la sirène bascule avant la réponse du serveur, puis les étapes', async ({ page }) => {
  let answer = () => {}
  const answered = new Promise<void>((resolve) => { answer = resolve })
  await mockApi(page, {
    ...base,
    'GET /api/children': () => ({ body: [{ ...FY, phoneLastSeenAt: new Date(Date.now() - 60_000).toISOString() }] }),
    [PUT]: async (req) => { await answered; return { body: { sosSiren: req.postDataJSON().enabled } } }
  })
  await openSection(page, 'SOS')
  const siren = page.getByRole('switch', { name: 'Sirène pendant un SOS' })
  await siren.click()
  await expect(siren).toHaveAttribute('aria-checked', 'true')
  answer()
  // Téléphone relié : le serveur a mis le réveil en file, « Envoyé au téléphone ».
  await expect(page.getByRole('status').filter({ hasText: /En route vers le téléphone|en attente du téléphone/ })).toBeVisible()
  await expect(siren).toHaveAttribute('aria-checked', 'true')
})

test('réseau perdu puis retrouvé : bandeau en haut de l’écran', async ({ page, context }) => {
  await mockApi(page, base)
  await openSection(page, 'SOS')
  await context.setOffline(true)
  await expect(page.getByRole('status').filter({ hasText: /^Pas d’Internet · infos de \d{2}:\d{2}$/ })).toBeVisible()
  await context.setOffline(false)
  const back = page.getByRole('status').filter({ hasText: 'De nouveau en ligne · à jour' })
  await expect(back).toBeVisible()
  await expect(back).toHaveCount(0, { timeout: 4000 })
})
