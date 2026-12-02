import { expect, test } from '@playwright/test'
import { FAMILY, mockApi, USER } from './mock'

// État appuyé commun (02/12/2026) : la zone bleue du navigateur étant retirée, tout ce qui se
// touche s'enfonce et s'assombrit le temps de l'appui ; jamais un élément désactivé.
const FY = '6f1c2b1e-0000-4000-8000-000000000101'
const kid = { id: FY, firstName: 'Fy', avatarColor: 'orange', createdAt: '2026-11-11T10:00:00Z', parentCodeSetAt: null, remoteUnlockUntil: null, phoneLastSeenAt: new Date().toISOString() }

test('bouton et onglet appuyés : enfoncés et assombris, rendus au relâchement ; pas de zone bleue', async ({ page }) => {
  await mockApi(page, {
    'GET /api/auth/me': () => ({ body: { user: USER } }), 'GET /api/auth/mfa/status': () => ({ body: { challenge: null } }),
    'GET /api/families/me': () => ({ body: FAMILY }), 'GET /api/children': () => ({ body: [kid] }),
    [`GET /api/children/${FY}/journal`]: () => ({ body: { items: [], next: null } }),
    [`GET /api/children/${FY}/status`]: () => ({ body: { devices: [] } })
  })
  await page.goto('/espace')
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('-webkit-tap-highlight-color'))).toMatch(/rgba\(0, 0, 0, 0\)|transparent/)
  const style = (el: import('@playwright/test').Locator) => el.evaluate((e) => ({ transform: getComputedStyle(e).transform, filter: getComputedStyle(e).filter }))
  for (const target of [page.getByRole('link', { name: 'Journal' }).first(), page.locator('button').first()]) {
    await target.waitFor()
    expect((await style(target)).filter).toBe('none')
    const box = (await target.boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await expect.poll(async () => (await style(target)).filter).toBe('brightness(0.92)')
    expect((await style(target)).transform).not.toBe('none')
    await page.mouse.up()
    await expect.poll(async () => (await style(target)).filter).toBe('none')
  }

  // Jamais de changement de taille sur ce qui porte data-no-press (bouton SOS de l'enfant), ni sur un bouton désactivé.
  await page.evaluate(() => {
    for (const [id, attr] of [['nopress', 'data-no-press'], ['off', 'disabled']]) {
      const b = document.createElement('button'); b.id = id; b.textContent = id; b.setAttribute(attr, ''); b.style.cssText = 'position:fixed;top:10px;left:10px;width:120px;height:60px;z-index:9999'
      document.body.append(b)
    }
  })
  for (const id of ['#nopress', '#off']) {
    await page.evaluate((sel) => { for (const el of document.querySelectorAll<HTMLElement>('#nopress, #off')) el.style.display = el.matches(sel) ? '' : 'none' }, id)
    await page.mouse.move(70, 40)
    await page.mouse.down()
    await page.waitForTimeout(200)
    expect((await style(page.locator(id))).transform).toBe('none')
    await page.mouse.up()
  }
})
