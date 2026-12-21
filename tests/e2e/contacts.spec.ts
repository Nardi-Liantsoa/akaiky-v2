import { expect, test, type Request } from '@playwright/test'
import { cancelEveryWay, confirmSheet } from './confirm'
import { FAMILY, mockApi, USER } from './mock'
import { openSection, row } from './settings'

type C = { id: string, childId: string, name: string, phone: string, position: number, avatarColor: string, memberUserId: string | null, memberRole: string | null }
const me = { 'GET /api/auth/me': () => ({ body: { user: USER } }), 'GET /api/auth/mfa/status': () => ({ body: { challenge: null } }) }
const FY = { id: '6f1c2b1e-0000-4000-8000-000000000101', firstName: 'Fy', avatarColor: 'yellow', createdAt: '2026-11-10T10:00:00Z', parentCodeSetAt: null, remoteUnlockUntil: null, phoneLastSeenAt: null, sosSiren: false }
const cid = (n: number) => `6f1c2b1e-0000-4000-8000-0000000002${String(n).padStart(2, '0')}`

// API des contacts simulée avec un état (ajout, réorganisation).
function contactsApi(initial: Omit<C, 'childId' | 'position'>[] = []) {
  let items: C[] = initial.map((c, i) => ({ ...c, childId: FY.id, position: i + 1 }))
  let version = 1
  let next = items.length + 1
  const base = `/api/children/${FY.id}/contacts`
  const handlers: Record<string, (req: Request) => { status?: number, body?: unknown }> = {
    [`GET ${base}`]: () => ({ body: { version, max: 6, country: 'MG', contacts: items } }),
    [`POST ${base}`]: (req) => {
      const b = req.postDataJSON()
      if (items.length >= 6) return { status: 409, body: { error: '…', code: 'too_many_contacts' } }
      const c: C = { id: cid(next++), childId: FY.id, name: b.name, phone: '+261341234567', position: items.length + 1, avatarColor: b.avatarColor ?? 'orange', memberUserId: b.memberUserId ?? null, memberRole: b.memberUserId ? 'owner' : null }
      items = [...items, c]; version++
      return { status: 201, body: c }
    },
    [`PUT ${base}/order`]: (req) => {
      const ids: string[] = req.postDataJSON().ids
      items = ids.map((id, i) => ({ ...items.find((c) => c.id === id)!, position: i + 1 })); version++
      return { body: { ok: true } }
    }
  }
  return { handlers, items: () => items }
}
const common = { ...me, 'GET /api/families/me': () => ({ body: FAMILY }), 'GET /api/children': () => ({ body: [FY] }) }

test('ajouter un contact puis le faire monter : liste, compteur et ordre', async ({ page }) => {
  const api = contactsApi([{ id: cid(1), name: 'Maman', phone: '+261341111111', avatarColor: 'orange', memberUserId: null, memberRole: null }])
  const calls = await mockApi(page, { ...common, ...api.handlers })
  await openSection(page, 'Contacts autorisés')
  // Canvas, board 05 (NAR-297) : « Qui peut l'appeler », « 1 contact sur 6 ».
  await expect(page.getByText('1 contact sur 6')).toBeVisible()
  await expect(page.getByRole('meter', { name: '1 sur 6' })).toBeVisible()
  await page.getByRole('link', { name: /Ajouter une personne/ }).click()
  await page.getByLabel('Son nom pour Fy').fill('Papa')
  await page.getByLabel('Numéro', { exact: true }).fill('034 12 345 67')
  await page.getByRole('radio', { name: 'Alice' }).check()
  await page.getByRole('button', { name: 'Ajouter Papa' }).click()
  await expect(page).toHaveURL(/\/espace\/reglages\/contacts$/)
  await expect(page.getByRole('meter', { name: '2 sur 6' })).toBeVisible()
  const post = calls.find((r) => r.method() === 'POST')!.postDataJSON()
  expect(post).toEqual({ name: 'Papa', phone: '034 12 345 67', memberUserId: USER.id })
  // Ajout sans membre lié : le champ n'est pas envoyé.
  await page.getByRole('link', { name: /Ajouter une personne/ }).click()
  await expect(page.getByLabel('Numéro', { exact: true })).toHaveAttribute('placeholder', '34 12 345 67')
  await page.getByLabel('Son nom pour Fy').fill('Mamie')
  await page.getByLabel('Numéro', { exact: true }).fill('033 12 345 67')
  await page.getByRole('button', { name: 'Ajouter Mamie' }).click()
  await expect(page.getByRole('meter', { name: '3 sur 6' })).toBeVisible()
  expect(calls.filter((r) => r.method() === 'POST')[1].postDataJSON()).toEqual({ name: 'Mamie', phone: '033 12 345 67' })

  // Le numéro reste dans la fiche ; la ligne montre le rôle et le dernier échange.
  await expect(page.getByText('+261 34 12 345 67').first()).toBeAttached()
  await expect(page.getByRole('listitem').filter({ hasText: 'Papa' })).toContainText('Parent')

  // Les parents d'abord (décision du 12/12/2026) : Papa, lié à un gestionnaire, passe en tête de lui-même et ne
  // descend pas sous un autre contact ; seul parent, il n'a ni flèche ni poignée.
  await expect(page.getByRole('listitem').first()).toContainText('Papa')
  await expect(page.getByRole('button', { name: 'Monter Papa' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Descendre Papa' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Monter Maman' })).toHaveCount(0)
  // Monter / Descendre dans son groupe : clavier et lecteur d'écran (au doigt, la poignée ⠿ visible).
  await page.getByRole('button', { name: 'Monter Mamie' }).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('listitem').nth(1)).toContainText('Mamie')
  expect(api.items().map((c) => c.name)).toEqual(['Papa', 'Mamie', 'Maman'])
  // Le focus suit Mamie sur la flèche qui lui reste (clavier, lecteur d'écran).
  await expect(page.getByRole('button', { name: 'Descendre Mamie' })).toBeFocused()
  await expect(page.locator('.row .grip')).toHaveCount(2)
})

test('numéro refusé par le serveur : message traduit, rien n’est ajouté', async ({ page }) => {
  await mockApi(page, {
    ...common,
    ...contactsApi().handlers,
    [`POST /api/children/${FY.id}/contacts`]: () => ({ status: 400, body: { error: '…', code: 'invalid_phone' } })
  })
  await page.goto(`/espace/reglages/enfant/${FY.id}/contact/nouveau`)
  await page.getByLabel('Son nom pour Fy').fill('Maman')
  await page.getByLabel('Numéro', { exact: true }).fill('12345678')
  await page.getByRole('button', { name: 'Ajouter Maman' }).click()
  await expect(page.getByRole('alert')).toHaveText('Numéro de téléphone invalide.')
  await expect(page).toHaveURL(/\/contact\/nouveau$/)
})

// NAR-354 (canvas « Akaiky · Pas d'Internet », pages 4 et 5) : sans Internet, l'ajout est gardé (pastille « Pas
// enregistré »), envoyé seul au retour du réseau, puis suivi jusqu'à « Appliqué » ; « Annuler le changement » l'oublie.
test('contact ajouté sans Internet : gardé, envoyé au retour du réseau, puis appliqué ; annulable', async ({ page }) => {
  let netUp = false
  let version = 3
  const child = () => ({ ...FY, phoneLastSeenAt: new Date().toISOString(), configVersion: version, configSentVersion: version, configAppliedVersion: version, configAppliedAt: new Date().toISOString() })
  const api = contactsApi([{ id: cid(1), name: 'Maman', phone: '+261341111111', avatarColor: 'orange', memberUserId: null, memberRole: null }])
  const post = api.handlers[`POST /api/children/${FY.id}/contacts`]
  const calls = await mockApi(page, {
    ...common,
    ...api.handlers,
    'GET /api/children': () => ({ body: [child()] }),
    [`POST /api/children/${FY.id}/contacts`]: (req) => { version++; return post(req) }
  })
  await page.route(`**/api/children/${FY.id}/contacts`, (route) => (route.request().method() === 'POST' && !netUp ? route.abort('internetdisconnected') : route.fallback()))

  // Hors ligne : le second ajout est refusé tant que le premier attend ; « Annuler le changement » l'oublie.
  await page.goto(`/espace/reglages/enfant/${FY.id}/contact/nouveau`)
  await page.getByLabel('Son nom pour Fy').fill('Tonton')
  await page.getByLabel('Numéro', { exact: true }).fill('034 12 345 68')
  await page.getByRole('button', { name: 'Ajouter Tonton' }).click()
  const pill = page.getByTestId('sync-pending')
  await expect(pill).toContainText('Pas enregistré · pas d’Internet')
  await expect(pill).toContainText('Contact « Tonton »')
  await expect(page).toHaveURL(/\/espace\/reglages\/contacts$/)
  await pill.getByRole('button', { name: 'Annuler le changement' }).click()
  await expect(pill).toHaveCount(0)

  // Gardé, puis renvoyé seul au retour du réseau, suivi jusqu'à « Appliqué ».
  await page.getByRole('link', { name: /Ajouter une personne/ }).click()
  await page.getByLabel('Son nom pour Fy').fill('Papa')
  await page.getByLabel('Numéro', { exact: true }).fill('034 12 345 67')
  await page.getByRole('button', { name: 'Ajouter Papa' }).click()
  await expect(pill).toContainText('Contact « Papa »')
  await pill.getByRole('button', { name: 'Réessayer' }).click()
  await expect(pill).toContainText('Contact « Papa »')
  expect(api.items().map((c) => c.name)).toEqual(['Maman'])
  netUp = true
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  const done = page.getByTestId('sync-steps')
  await expect(done).toContainText('Appliqué sur le téléphone de Fy')
  await expect(done).toContainText('Contact « Papa » envoyé au retour du réseau')
  expect(api.items().map((c) => c.name)).toEqual(['Maman', 'Papa'])
  expect(calls.filter((r) => r.method() === 'POST').map((r) => r.postDataJSON().name)).toEqual(['Papa'])
  await expect(page.getByRole('meter', { name: '2 sur 6' })).toBeVisible()
  // Rien n'est écrit dans le stockage du navigateur (nom et numéro d'un contact de mineur).
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }))
  expect(stored).not.toContain('34 12 345 67')
  expect(stored).not.toContain('Papa')
})

test('six contacts : plus de lien d’ajout ; contact de famille : lecture seule', async ({ page }) => {
  const six = Array.from({ length: 6 }, (_, i) => ({ id: cid(i + 1), name: `Contact ${i + 1}`, phone: `+26134000000${i}`, avatarColor: 'blue', memberUserId: null, memberRole: null }))
  await mockApi(page, { ...common, ...contactsApi(six).handlers })
  await openSection(page, 'Contacts autorisés')
  await expect(page.getByRole('meter', { name: '6 sur 6' })).toBeVisible()
  await expect(page.getByRole('link', { name: /Ajouter une personne/ })).toHaveCount(0)

  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await mockApi(page, { ...common, 'GET /api/families/me': () => ({ body: { ...FAMILY, role: 'member' } }), ...contactsApi(six.slice(0, 2)).handlers })
  await openSection(page, 'Contacts autorisés')
  await expect(page.getByRole('meter', { name: '2 sur 6' })).toBeVisible()
  await expect(page.getByRole('button', { name: /^Monter / })).toHaveCount(0)
  await expect(page.getByRole('link', { name: /^Modifier / })).toHaveCount(0)
  await expect(page.getByRole('link', { name: /Ajouter une personne/ })).toHaveCount(0)
  await page.goto(`/espace/reglages/enfant/${FY.id}/contact/nouveau`)
  await expect(page).toHaveURL(/\/espace\/reglages\/contacts$/)
})

test('sans enfant : Réglages invite à en ajouter un', async ({ page }) => {
  await mockApi(page, { ...me, 'GET /api/families/me': () => ({ body: FAMILY }), 'GET /api/children': () => ({ body: [] }) })
  await page.goto('/espace/reglages')
  await expect(page.getByText('Ajoutez d’abord un enfant pour régler son téléphone.')).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'Navigation principale' }).getByRole('link', { name: 'Réglages' })).toHaveAttribute('aria-current', 'page')
})

test('modifier le nom d’un contact lié : ni le membre lié ni le numéro affiché lisible ne sont renvoyés', async ({ page }) => {
  const linked = { id: cid(1), name: 'Papa', phone: '+261341111111', avatarColor: 'blue', memberUserId: '6f1c2b1e-0000-4000-8000-0000000000aa', memberRole: 'manager' }
  const calls = await mockApi(page, {
    ...common,
    ...contactsApi([linked]).handlers,
    [`PATCH /api/contacts/${cid(1)}`]: (req) => ({ body: { ...linked, childId: FY.id, position: 1, name: req.postDataJSON().name } })
  })
  await page.goto(`/espace/reglages/enfant/${FY.id}/contact/${cid(1)}`)
  // Canvas, board 20 : une fiche, chaque réglage modifié à part dans une feuille.
  await expect(page.getByRole('button', { name: /^Numéro/ })).toContainText('+261 34 11 111 11')
  await page.getByRole('button', { name: /^Son nom pour Fy/ }).click()
  const sheet = page.getByRole('dialog', { name: 'Son nom pour Fy' })
  await expect(sheet.getByLabel('Son nom pour Fy')).toHaveValue('Papa')
  await sheet.getByLabel('Son nom pour Fy').fill('Papa Rakoto')
  await sheet.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(sheet).toHaveCount(0)
  await expect(page).toHaveURL(new RegExp(`/contact/${cid(1)}$`))
  // Seul le champ modifié part.
  const body = calls.find((r) => r.method() === 'PATCH')!.postDataJSON()
  expect(body).toEqual({ name: 'Papa Rakoto' })
})

test('retirer un contact : feuille de confirmation, rien ne part avant « Confirmer », retour aux Réglages', async ({ page }) => {
  const api = contactsApi([
    { id: cid(1), name: 'Maman', phone: '+261341111111', avatarColor: 'orange', memberUserId: null, memberRole: null },
    { id: cid(2), name: 'Mamie', phone: '+261321111111', avatarColor: 'violet', memberUserId: null, memberRole: null }
  ])
  let removed = false
  const calls = await mockApi(page, {
    ...common,
    ...api.handlers,
    [`GET /api/children/${FY.id}/contacts`]: () => ({ body: { version: 1, max: 6, country: 'MG', contacts: removed ? api.items().slice(1) : api.items() } }),
    [`DELETE /api/contacts/${cid(1)}`]: () => { removed = true; return { body: { ok: true } } }
  })
  const isDelete = (r: Request) => r.method() === 'DELETE'
  await page.goto(`/espace/reglages/enfant/${FY.id}/contact/${cid(1)}`)
  const remove = page.getByRole('button', { name: 'Retirer Maman des contacts de Fy' })
  await cancelEveryWay(page, remove, calls, isDelete)
  await expect(page.getByRole('button', { name: /^Son nom pour Fy/ })).toContainText('Maman')

  await remove.click()
  // Maquette page 37 : l'enfant nommé, le suivant qui monte, « Retirer Maman » / « Garder ».
  const sheet = confirmSheet(page, 'Retirer Maman des contacts de Fy ?')
  await expect(sheet.getByRole('listitem')).toHaveCount(3)
  await expect(sheet).toContainText('Mamie passera en 1re position')
  expect(calls.filter(isDelete)).toHaveLength(0)
  await sheet.getByRole('button', { name: 'Retirer Maman' }).click()
  await expect(page).toHaveURL(/\/espace\/reglages\/contacts$/)
  await expect(page.getByRole('meter', { name: '1 sur 6' })).toBeVisible()
  expect(calls.filter(isDelete).map((r) => new URL(r.url()).pathname)).toEqual([`/api/contacts/${cid(1)}`])
})

test('retrait d’un contact refusé : feuille refermée, erreur sur la page', async ({ page }) => {
  const api = contactsApi([{ id: cid(1), name: 'Maman', phone: '+261341111111', avatarColor: 'orange', memberUserId: null, memberRole: null }])
  await mockApi(page, { ...common, ...api.handlers, [`DELETE /api/contacts/${cid(1)}`]: () => ({ status: 500, body: { error: 'Erreur.' } }) })
  await page.goto(`/espace/reglages/enfant/${FY.id}/contact/${cid(1)}`)
  const remove = page.getByRole('button', { name: 'Retirer Maman des contacts de Fy' })
  await remove.click()
  await confirmSheet(page).getByRole('button', { name: 'Retirer Maman' }).click()
  await expect(confirmSheet(page)).toHaveCount(0)
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(remove).toBeFocused()
  await expect(page).toHaveURL(new RegExp(`/contact/${cid(1)}$`))
})

test('changement d’enfant : la carte des contacts reste en place, estompée, jusqu’à la nouvelle liste (pas de clignement)', async ({ page }) => {
  const TIANA = { ...FY, id: '6f1c2b1e-0000-4000-8000-000000000102', firstName: 'Tiana', avatarColor: 'green' }
  let release!: () => void
  const slow = new Promise<void>((r) => { release = r })
  const api = contactsApi([{ id: cid(1), name: 'Maman', phone: '+261341111111', avatarColor: 'orange', memberUserId: null, memberRole: null }])
  await mockApi(page, { ...common, 'GET /api/children': () => ({ body: [FY, TIANA] }), ...api.handlers })
  // Liste de Tiana retenue : déclarée après mockApi, cette route passe en premier.
  await page.route(`**/api/children/${TIANA.id}/contacts`, async (route) => {
    await slow
    await route.fulfill({ json: { version: 1, max: 6, country: 'MG', contacts: [{ id: cid(9), childId: TIANA.id, name: 'Dadabe', phone: '+261331112233', position: 1, avatarColor: 'blue', memberUserId: null, memberRole: null }] } })
  })
  await openSection(page, 'Contacts autorisés')
  // Liste masquée à l'écran pour l'instant (cercle à la place) : présente pour les lecteurs d'écran.
  await expect(page.locator('.list').getByText('Maman')).toBeAttached()
  // Sélecteur compact (NAR-174) : « Fy ▾ », puis Tiana dans la liste.
  await page.getByRole('button', { name: /Enfant affiché : Fy/ }).click()
  await page.getByRole('dialog').getByRole('button', { name: /^Tiana/ }).click()
  // Pendant le chargement : la carte est toujours là (ancienne liste estompée, inactive).
  const card = page.locator('section.contacts')
  await expect(card).toHaveAttribute('aria-busy', 'true')
  await expect(card).toBeVisible()
  release()
  await expect(page.locator('.list').getByText('Dadabe')).toBeAttached()
  await expect(card).toHaveAttribute('aria-busy', 'false')
})

test('fiche contact : « ‹ Contacts », Enregistrer et le retour de l’historique mènent à la section Contacts, pas au résumé', async ({ page }) => {
  const api = contactsApi([{ id: cid(1), name: 'Maman', phone: '+261341111111', avatarColor: 'orange', memberUserId: null, memberRole: null }])
  await mockApi(page, { ...common, ...api.handlers })
  await openSection(page, 'Contacts autorisés')
  // « ‹ Contacts » (NAR-207, remplace « Annuler ») : retour à la section, sans nouvelle entrée dans l'historique.
  await page.getByRole('link', { name: /Ajouter une personne/ }).click()
  await page.getByRole('link', { name: 'Retour aux contacts autorisés' }).click()
  await expect(page).toHaveURL(/\/espace\/reglages\/contacts$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Qui peut l’appeler' })).toBeVisible()
  // Retour de l'historique (bouton Android) depuis la fiche : la section aussi.
  // Liste masquée à l'écran (cercle à la place) : la fiche s'ouvre au clavier.
  await page.getByRole('link', { name: 'Modifier Maman' }).press('Enter')
  await expect(page.getByRole('button', { name: /^Son nom pour Fy/ })).toContainText('Maman')
  await page.goBack()
  await expect(page).toHaveURL(/\/espace\/reglages\/contacts$/)
  // Enregistrer : la section, liste relue ; un retour de plus mène au résumé.
  await page.getByRole('link', { name: /Ajouter une personne/ }).click()
  await page.getByLabel('Son nom pour Fy').fill('Papa')
  await page.getByLabel('Numéro', { exact: true }).fill('034 12 345 67')
  await page.getByRole('button', { name: 'Ajouter Papa' }).click()
  await expect(page).toHaveURL(/\/espace\/reglages\/contacts$/)
  await expect(page.getByRole('meter', { name: '2 sur 6' })).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL(/\/espace\/reglages$/)
  await expect(row(page, 'Contacts autorisés')).toContainText('2 contacts sur 6')
})

test('fiche contact ouverte par son adresse (« Autoriser » du journal, autre enfant) : l’enregistrement mène à la section Contacts de cet enfant', async ({ page }) => {
  const TIANA = { ...FY, id: '6f1c2b1e-0000-4000-8000-000000000102', firstName: 'Tiana', avatarColor: 'green' }
  await mockApi(page, {
    ...common,
    'GET /api/children': () => ({ body: [FY, TIANA] }),
    ...contactsApi().handlers,
    [`GET /api/children/${TIANA.id}/contacts`]: () => ({ body: { version: 1, max: 6, country: 'MG', contacts: [] } }),
    [`POST /api/children/${TIANA.id}/contacts`]: () => ({ status: 201, body: { id: cid(7), childId: TIANA.id, name: 'Dadabe', phone: '+261341234567', position: 1, avatarColor: 'blue', memberUserId: null, memberRole: null } })
  })
  await page.goto(`/espace/reglages/enfant/${TIANA.id}/contact/nouveau`)
  await page.getByLabel('Son nom pour Tiana').fill('Dadabe')
  await page.getByLabel('Numéro', { exact: true }).fill('034 12 345 67')
  await page.getByRole('button', { name: 'Ajouter Dadabe' }).click()
  await expect(page).toHaveURL(/\/espace\/reglages\/contacts$/)
  await expect(page.getByRole('button', { name: /Enfant affiché : Tiana/ })).toBeVisible()
})
