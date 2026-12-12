import { expect, test } from '@playwright/test'
import { FAMILY, mockApi, USER } from './mock'
const RASOA = { id: '6f1c2b1e-0000-4000-8000-000000000101', firstName: 'Rasoa', avatarColor: 'orange', phone: '+261340000009', phoneLastSeenAt: new Date().toISOString(), parentCodeSetAt: '2026-12-01T00:00:00Z' }
const c = (id: string, name: string, position: number, avatarColor: string, memberRole: string | null) => ({ id, childId: RASOA.id, name, phone: `+26134000000${position}`, position, avatarColor, memberUserId: memberRole ? `u${position}` : null, memberRole })
const START = [c('c1', 'Maman', 1, 'orange', 'owner'), c('c2', 'Papa', 2, 'blue', 'manager'), c('c3', 'Tatie', 3, 'yellow', null), c('c4', 'Tonton', 4, 'violet', null)]
let list = START
test.use({ viewport: { width: 390, height: 844 } })
test.beforeEach(() => { list = START })
// Retour du 12/12/2026 : l'ordre se change dans le cercle (appui long, glissée sur une autre bulle) ou dans la fiche.
test('cercle : appui long sur Tatie, glissée sur Tonton, les deux échangent ; appui court : la fiche', async ({ page }) => {
  const sent: unknown[] = []
  await mockApi(page, {
    'GET /api/auth/me': () => ({ body: { user: USER } }), 'GET /api/auth/mfa/status': () => ({ body: { challenge: null } }),
    'GET /api/families/me': () => ({ body: FAMILY }), 'GET /api/children': () => ({ body: [RASOA] }),
    'GET /api/families/me/sos': () => ({ body: { alerts: [] } }),
    [`GET /api/children/${RASOA.id}/contacts`]: () => ({ body: { version: 1, max: 6, country: 'MG', contacts: list } }),
    [`PUT /api/children/${RASOA.id}/contacts/order`]: (req) => { const ids = req.postDataJSON().ids as string[]; sent.push(ids); list = ids.map((id, i) => ({ ...list.find((x) => x.id === id)!, position: i + 1 })); return { body: { ok: true } } }
  })
  await page.goto('/espace/reglages/contacts')
  await page.waitForTimeout(2500)
  const svg = page.locator('.family-circle .stage > svg')
  const box = (await svg.boundingBox())!
  const pt = (x: number, y: number) => ({ x: box.x + (x / 360) * box.width, y: box.y + (y / 368) * box.height })
  // Tatie (rang 3 : a=55°, r=110) vers Tonton (rang 4 : a=125°, r=150)
  const tatie = pt(180 + 110 * Math.cos(55 * Math.PI / 180), 184 + 110 * Math.sin(55 * Math.PI / 180))
  const tonton = pt(180 + 150 * Math.cos(125 * Math.PI / 180), 184 + 150 * Math.sin(125 * Math.PI / 180))
  await page.mouse.move(tatie.x, tatie.y)
  await page.mouse.down()
  await page.waitForTimeout(400)
  await page.mouse.move(tonton.x, tonton.y, { steps: 12 })
  await page.mouse.up()
  await expect.poll(() => sent.length).toBe(1)
  expect(sent[0]).toEqual(['c1', 'c2', 'c4', 'c3'])
  // Tap court sur Papa : la fiche.
  const papa = pt(180 + 110 * Math.cos(-10 * Math.PI / 180), 184 + 110 * Math.sin(-10 * Math.PI / 180))
  await page.mouse.click(papa.x, papa.y)
  await expect(page).toHaveURL(/contact\/c2$/)
})

test('fiche : Monter / Descendre dans le groupe du contact ; un autre contact ne passe pas devant un parent', async ({ page }) => {
  const sent: string[][] = []
  await mockApi(page, {
    'GET /api/auth/me': () => ({ body: { user: USER } }), 'GET /api/auth/mfa/status': () => ({ body: { challenge: null } }),
    'GET /api/families/me': () => ({ body: FAMILY }), 'GET /api/children': () => ({ body: [RASOA] }),
    'GET /api/families/me/sos': () => ({ body: { alerts: [] } }),
    [`GET /api/children/${RASOA.id}/contacts`]: () => ({ body: { version: 1, max: 6, country: 'MG', contacts: list } }),
    [`PUT /api/children/${RASOA.id}/contacts/order`]: (req) => { const ids = req.postDataJSON().ids as string[]; sent.push(ids); list = ids.map((id, i) => ({ ...list.find((x) => x.id === id)!, position: i + 1 })); return { body: { ok: true } } }
  })
  await page.goto(`/espace/reglages/enfant/${RASOA.id}/contact/c3`)
  await expect(page.getByText('3e sur 4')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Monter Tatie' })).toBeDisabled()
  await page.getByRole('button', { name: 'Descendre Tatie' }).click()
  await expect(page.getByText('4e sur 4')).toBeVisible()
  expect(sent).toEqual([['c1', 'c2', 'c4', 'c3']])
  await expect(page.getByRole('button', { name: 'Descendre Tatie' })).toBeDisabled()
})
