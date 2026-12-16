import { expect, test, type Request } from '@playwright/test'
import { closeSheet, confirmSheet } from './confirm'
import { FAMILY, mockApi, USER } from './mock'
import { openSection } from './settings'

// Plages horaires « école » (NAR-148) : carte de Réglages, gestionnaire et contact.
const FY = { id: '6f1c2b1e-0000-4000-8000-000000000101', firstName: 'Fy', avatarColor: 'yellow', createdAt: '2026-11-10T10:00:00Z', parentCodeSetAt: null, remoteUnlockUntil: null, phoneLastSeenAt: null, sosSiren: false }
const base = `/api/children/${FY.id}/schedules`
type S = { id: string, label: string, days: number, startMin: number, endMin: number, enabled: boolean }
const sid = (n: number) => `6f1c2b1e-0000-4000-8000-0000000003${String(n).padStart(2, '0')}`

function schedulesApi(initial: S[] = []) {
  let items = [...initial]
  let next = items.length + 1
  const sent: { method: string, body?: unknown }[] = []
  const handlers: Record<string, (req: Request) => { status?: number, body?: unknown }> = {
    'GET /api/auth/me': () => ({ body: { user: USER } }),
    'GET /api/auth/mfa/status': () => ({ body: { challenge: null } }),
    'GET /api/families/me': () => ({ body: FAMILY }),
    'GET /api/children': () => ({ body: [FY] }),
    [`GET /api/children/${FY.id}/contacts`]: () => ({ body: { version: 1, max: 6, country: 'MG', contacts: [] } }),
    [`GET ${base}`]: () => ({ body: items }),
    [`POST ${base}`]: (req) => {
      const b = req.postDataJSON()
      sent.push({ method: 'POST', body: b })
      const s = { id: sid(next++), ...b }
      items = [...items, s]
      return { status: 201, body: s }
    }
  }
  for (let n = 1; n <= 5; n++) {
    handlers[`PUT ${base}/${sid(n)}`] = (req) => {
      const b = req.postDataJSON()
      sent.push({ method: 'PUT', body: b })
      items = items.map((s) => (s.id === sid(n) ? { ...s, ...b } : s))
      return { body: items.find((s) => s.id === sid(n)) }
    }
    handlers[`DELETE ${base}/${sid(n)}`] = () => {
      sent.push({ method: 'DELETE' })
      items = items.filter((s) => s.id !== sid(n))
      return { body: { ok: true } }
    }
  }
  handlers[`PUT ${base}/order`] = (req) => {
    const ids = req.postDataJSON().ids as string[]
    sent.push({ method: 'ORDER', body: ids })
    items = ids.map((id) => items.find((x) => x.id === id)!).filter(Boolean)
    return { body: { ok: true } }
  }
  return { handlers, sent }
}

// Un samedi matin : aucune plage lun–ven ni du dimanche n'est « aujourd'hui » (sinon « En cours · … » remplace
// « Lun–Ven · … » et les tests dépendent du jour où la CI tourne).
test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-12T06:00:00Z'))
})

test('le gestionnaire ajoute « École » lun–ven 8:00–16:00, la désactive, puis la retire après confirmation', async ({ page }) => {
  const api = schedulesApi()
  await mockApi(page, api.handlers)
  await openSection(page, 'Plages horaires')
  const card = page.locator('#plages')
  await expect(card.getByRole('heading', { name: 'L’école commence à quelle heure ?' })).toBeVisible()
  // Canvas, board 17 (NAR-301) : « Ajouter une plage » ouvre la feuille, « École » lun–ven 8:00–16:00.
  await card.getByRole('button', { name: '+ Ajouter une plage' }).click()
  const form = page.getByRole('dialog', { name: 'Nouvelle plage' })
  await expect(form.getByRole('button', { name: 'École', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(form.getByRole('button', { name: 'Samedi' })).toHaveAttribute('aria-pressed', 'false')
  await expect(form.getByRole('button', { name: 'Lundi' })).toHaveAttribute('aria-pressed', 'true')
  await form.getByRole('button', { name: 'Ajouter « École »' }).click()
  await expect(card.getByText('Lun–Ven · 08:00 → 16:00')).toBeVisible()
  expect(api.sent[0]).toEqual({ method: 'POST', body: { label: 'École', days: 31, startMin: 480, endMin: 960, enabled: true, icon: 'school' } })

  const toggle = card.getByRole('switch', { name: 'Plage « École » active' })
  await expect(toggle).toHaveAttribute('aria-checked', 'true')
  // Interrupteur commun (NAR-186) : zone tactile ≥ 48 × 48 px.
  const box = await toggle.boundingBox()
  expect(box?.height).toBeGreaterThanOrEqual(48)
  expect(box?.width).toBeGreaterThanOrEqual(48)
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-checked', 'false')
  expect(api.sent[1]).toEqual({ method: 'PUT', body: { label: 'École', days: 31, startMin: 480, endMin: 960, enabled: false, icon: 'school' } })

  // Retrait : la feuille d'abord, rien ne part avant « Confirmer le retrait ».
  const deletes = () => api.sent.filter((x) => x.method === 'DELETE')
  await card.getByRole('button', { name: 'Modifier École' }).click()
  await page.getByRole('dialog', { name: 'Modifier la plage' }).getByRole('button', { name: 'Supprimer cette plage' }).click()
  const sheet = confirmSheet(page, 'Retirer la plage « École » ?')
  await expect(sheet.getByRole('listitem')).toHaveText(['le téléphone de l’enfant ne l’appliquera plus, dès sa prochaine mise à jour.'])
  expect(deletes()).toHaveLength(0)
  await sheet.getByRole('button', { name: 'Confirmer le retrait' }).click()
  await expect(card.getByRole('heading', { name: 'L’école commence à quelle heure ?' })).toBeVisible()
  await expect(confirmSheet(page)).toHaveCount(0)
  expect(deletes()).toHaveLength(1)
})

test('plage de nuit : fin avant le début annoncée ; sans jour ni heures valides, rien ne part', async ({ page }) => {
  const api = schedulesApi()
  await mockApi(page, api.handlers)
  await openSection(page, 'Plages horaires')
  const card = page.locator('#plages')
  await card.getByRole('button', { name: '+ Ajouter une plage' }).click()
  const form = page.getByRole('dialog', { name: 'Nouvelle plage' })
  await form.getByRole('button', { name: 'Autre…' }).click()
  await form.getByRole('textbox', { name: 'Nom' }).fill('Nuit')
  await form.locator('#schedule-start').fill('21:00')
  await form.locator('#schedule-end').fill('07:00')
  await expect(form.getByText('la plage se termine le lendemain')).toBeVisible()
  for (const d of ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi']) await form.getByRole('button', { name: d }).click()
  await form.getByRole('button', { name: 'Ajouter « Nuit »' }).click()
  await expect(form.getByRole('alert')).toHaveText('Choisissez au moins un jour.')
  await form.getByRole('button', { name: 'Dimanche' }).click()
  await form.locator('#schedule-end').fill('21:00')
  await form.getByRole('button', { name: 'Ajouter « Nuit »' }).click()
  await expect(form.getByRole('alert')).toHaveText('Début et fin doivent être deux heures différentes.')
  expect(api.sent).toEqual([])
  await form.locator('#schedule-end').fill('07:00')
  await form.getByRole('button', { name: 'Ajouter « Nuit »' }).click()
  await expect(card.getByText('Dim · 21:00 → 07:00 (+1)')).toBeVisible()
})

test('retrait d’une plage : Annuler, Échap et fond referment la feuille sans rien envoyer, focus rendu', async ({ page }) => {
  const api = schedulesApi([{ id: sid(1), label: 'École', days: 31, startMin: 480, endMin: 960, enabled: true }])
  const calls = await mockApi(page, api.handlers)
  await openSection(page, 'Plages horaires')
  const card = page.locator('#plages')
  // Canvas, board 17 : « Supprimer cette plage » dans la feuille de la plage ; la confirmation la remplace.
  const row = card.getByRole('button', { name: 'Modifier École' })
  for (const how of ['cancel', 'escape', 'backdrop'] as const) {
    await row.click()
    await page.getByRole('dialog', { name: 'Modifier la plage' }).getByRole('button', { name: 'Supprimer cette plage' }).click()
    await expect(confirmSheet(page)).toBeVisible()
    await closeSheet(page, how)
    await expect(row, `focus rendu à la plage (${how})`).toBeFocused()
    expect(calls.filter((r) => r.method() === 'DELETE')).toHaveLength(0)
  }
  await expect(card.getByText('Lun–Ven · 08:00 → 16:00')).toBeVisible()
  expect(api.sent).toEqual([])
})

test('« Retirer » une plage, dans les trois langues', async ({ page }) => {
  const api = schedulesApi([{ id: sid(1), label: 'École', days: 31, startMin: 480, endMin: 960, enabled: true }])
  await mockApi(page, api.handlers)
  for (const [lang, edit, label] of [['fr', 'Modifier École', 'Supprimer cette plage'], ['mg', 'Hanova École', 'Fafao ity fotoana ity'], ['en', 'Edit École', 'Delete this time slot']] as const) {
    await page.addInitScript((l) => { try { localStorage.setItem('akaiky-v2.lang', l) } catch { /* stockage indisponible */ } }, lang)
    // Page de la section ouverte par son adresse : le titre de sa ligne change avec la langue.
    await page.goto('/espace/reglages/plages')
    await page.locator('#plages').getByRole('button', { name: edit }).click()
    await expect(page.getByRole('dialog').getByRole('button', { name: label, exact: true })).toBeVisible()
  }
})

test('un contact de famille voit les plages sans pouvoir les modifier', async ({ page }) => {
  const api = schedulesApi([{ id: sid(1), label: 'École', days: 31, startMin: 480, endMin: 960, enabled: true }])
  await mockApi(page, { ...api.handlers, 'GET /api/families/me': () => ({ body: { ...FAMILY, role: 'member' } }) })
  await openSection(page, 'Plages horaires')
  const card = page.locator('#plages')
  await expect(card.getByText('Lun–Ven · 08:00 → 16:00')).toBeVisible()
  await expect(card.getByText('Active', { exact: true })).toBeVisible()
  await expect(card.getByRole('switch')).toHaveCount(0)
  await expect(card.getByRole('button')).toHaveCount(0)
})

test('aucun contact relié à un parent : la carte prévient que personne ne pourra appeler pendant une plage (NAR-176)', async ({ page }) => {
  const api = schedulesApi([{ id: sid(1), label: 'École', days: 31, startMin: 480, endMin: 960, enabled: true }])
  const mamie = { id: '6f1c2b1e-0000-4000-8000-000000000203', childId: FY.id, name: 'Mamie', phone: '+261321234567', position: 1, avatarColor: 'violet', memberUserId: null, memberRole: null }
  await mockApi(page, { ...api.handlers, [`GET /api/children/${FY.id}/contacts`]: () => ({ body: { version: 1, max: 6, country: 'MG', contacts: [mamie] } }) })
  await openSection(page, 'Plages horaires')
  await expect(page.locator('#plages').getByText('Aucun contact n’est relié à un parent')).toBeVisible()
  // Maman reliée au parent principal : plus d'avertissement.
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await mockApi(page, { ...api.handlers, [`GET /api/children/${FY.id}/contacts`]: () => ({ body: { version: 1, max: 6, country: 'MG', contacts: [{ ...mamie, name: 'Maman', memberUserId: USER.id, memberRole: 'owner' }] } }) })
  await openSection(page, 'Plages horaires')
  await expect(page.locator('#plages').getByText('Lun–Ven · 08:00 → 16:00')).toBeVisible()
  await expect(page.locator('#plages').getByText('Aucun contact n’est relié à un parent')).toHaveCount(0)
})

// NAR-291 : ordre des plages. Canvas, board 08 : rien sur la ligne, Monter / Descendre dans la feuille de la plage.
test('ordre des plages : « Descendre » dans la feuille envoie le nouvel ordre, la liste le suit', async ({ page }) => {
  const api = schedulesApi([
    { id: sid(1), label: 'École', days: 31, startMin: 480, endMin: 960, enabled: true },
    { id: sid(2), label: 'Nuit', days: 31, startMin: 1260, endMin: 390, enabled: true }
  ])
  // Dimanche : les deux plages sont « Les autres jours », dans l'ordre du parent (aujourd'hui suit l'ordre des heures).
  await page.clock.setFixedTime(new Date('2026-12-13T09:00:00Z'))
  await mockApi(page, api.handlers)
  await openSection(page, 'Plages horaires')
  const names = page.locator('.row .name')
  await expect(names).toHaveText(['École', 'Nuit'])
  await expect(page.getByRole('button', { name: 'Descendre École' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Modifier École' }).click()
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByText('1re place sur 2 dans la liste')).toBeVisible()
  await expect(sheet.getByRole('button', { name: 'Monter École' })).toBeDisabled()
  await sheet.getByRole('button', { name: 'Descendre École' }).click()
  await expect(sheet.getByText('2e place sur 2 dans la liste')).toBeVisible()
  await expect(names).toHaveText(['Nuit', 'École'])
  expect(api.sent.filter((x) => x.method === 'ORDER').map((x) => x.body)).toEqual([[sid(2), sid(1)]])
})

// Retour du 12/12/2026 : sur la réglette, une poignée s'arrête à l'autre ; début et fin ne s'intervertissent pas.
test('réglette : le début glissé au-delà de la fin s’arrête 15 min avant elle', async ({ page }) => {
  const api = schedulesApi([])
  await mockApi(page, api.handlers)
  await openSection(page, 'Plages horaires')
  await page.getByRole('button', { name: /Ajouter une plage/ }).last().click()
  const track = page.locator('.slider')
  // La feuille monte encore : mesurer une fois en place.
  await page.waitForTimeout(700)
  const box = (await track.boundingBox())!
  const handle = page.locator('.s-handle').first()
  const h = (await handle.boundingBox())!
  await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.9, h.y + h.height / 2, { steps: 8 })
  await page.mouse.up()
  await expect(page.locator('#schedule-start')).toHaveValue('15:45')
  await expect(page.locator('#schedule-end')).toHaveValue('16:00')
})

// Poignées qui se touchent (08:00 et 08:15) : le sens du geste choisit, celle du dessus n'est plus toujours prise.
test('réglette : poignées collées, glisser à gauche bouge le début, à droite la fin', async ({ page }) => {
  await mockApi(page, schedulesApi([]).handlers)
  await openSection(page, 'Plages horaires')
  await page.getByRole('button', { name: /Ajouter une plage/ }).last().click()
  await page.waitForTimeout(700)
  const track = page.locator('.slider')
  const drag = async (i: number, toPct: number) => {
    const box = (await track.boundingBox())!
    const h = (await page.locator('.s-handle').nth(i).boundingBox())!
    await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width * toPct, h.y + h.height / 2, { steps: 10 })
    await page.mouse.up()
  }
  await drag(1, 0.1)
  await expect(page.locator('#schedule-end')).toHaveValue('08:15')
  // Les deux se touchent : vers la gauche, le début part.
  await drag(0, 0.2)
  await expect(page.locator('#schedule-start')).toHaveValue('04:45')
  await expect(page.locator('#schedule-end')).toHaveValue('08:15')
  await drag(1, 0.95)
  await expect(page.locator('#schedule-end')).toHaveValue('22:45')
  // Fin tout à droite (minuit), puis ramenée à gauche : elle s'arrête après le début, jamais avant.
  await drag(1, 1.02)
  await expect(page.locator('#schedule-end')).toHaveValue('00:00')
  await drag(1, 0.05)
  await expect(page.locator('#schedule-end')).toHaveValue('05:00')
  await expect(page.locator('#schedule-start')).toHaveValue('04:45')
})
