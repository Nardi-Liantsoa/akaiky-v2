import { expect, test } from '@playwright/test'
import { cancelEveryWay, confirmSheet } from './confirm'
import { FAMILY, mockApi, USER } from './mock'

type Kid = { id: string, firstName: string, avatarColor: string, createdAt: string, parentCodeSetAt: string | null, remoteUnlockUntil: string | null, phoneLastSeenAt: string | null, sosSiren: boolean }
const me = { 'GET /api/auth/me': () => ({ body: { user: USER } }), 'GET /api/auth/mfa/status': () => ({ body: { challenge: null } }) }
const kid = (n: number, firstName: string, avatarColor = 'orange'): Kid => ({ id: `6f1c2b1e-0000-4000-8000-0000000001${String(n).padStart(2, '0')}`, firstName, avatarColor, createdAt: `2026-11-1${n}T10:00:00Z`, parentCodeSetAt: null, remoteUnlockUntil: null, phoneLastSeenAt: null, sosSiren: false })

// API des enfants simulée avec un état (ajouts, modifications, retraits).
function childrenApi(initial: Kid[] = []) {
  let items = [...initial]
  let next = initial.length + 1
  const handlers: Record<string, (req: import('@playwright/test').Request) => { status?: number, body?: unknown }> = {
    'GET /api/children': () => ({ body: items }),
    'POST /api/children': (req) => {
      const c = kid(next++, req.postDataJSON().firstName, req.postDataJSON().avatarColor)
      items = [...items, c]
      return { status: 201, body: c }
    }
  }
  return { handlers, items: () => items, set: (v: Kid[]) => { items = v } }
}

// Carte d'un enfant sur l'accueil (NAR-174) : pour un contact, bouton dont le nom commence par le
// prénom ; pour un gestionnaire, l'en-tête est un lien vers son profil (canvas, board 01, NAR-293).
const cardButton = (page: import('@playwright/test').Page, name: string) => page.getByRole('button', { name, exact: true })
const cardLink = (page: import('@playwright/test').Page, name: string) => page.getByRole('link', { name: `Modifier le profil de ${name}`, exact: true })
const cardNames = (page: import('@playwright/test').Page) => page.locator('ul.cards li.child .name')

test('owner sans enfant : ajouter deux enfants, cartes empilées, sélection gardée après rechargement', async ({ page }) => {
  const api = childrenApi()
  const calls = await mockApi(page, { ...me, 'GET /api/families/me': () => ({ body: FAMILY }), ...api.handlers })
  await page.goto('/espace')
  await expect(page.getByText('Ajoutez votre premier enfant pour configurer son téléphone.')).toBeVisible()
  await page.getByRole('link', { name: 'Ajouter un enfant' }).click()
  await page.getByLabel('Prénom').fill('Fy')
  // Bouton plein unique nommé d'après le prénom (board 25, NAR-305).
  // Sans la case de consentement : message, rien n'est envoyé (NAR-178).
  await page.getByRole('button', { name: 'Ajouter Fy' }).click()
  await expect(page.getByRole('alert')).toHaveText('Cochez cette case pour continuer.')
  expect(calls.some((r) => r.method() === 'POST' && r.url().endsWith('/api/children'))).toBe(false)
  // Toute la ligne est cliquable : le texte coche la case.
  await page.getByText('J’ai l’autorité parentale sur Fy et j’accepte').click()
  await expect(page.getByRole('checkbox', { name: /autorité parentale sur Fy / })).toBeChecked()
  await page.getByRole('button', { name: 'Ajouter Fy' }).click()
  await expect(page).toHaveURL(/\/espace$/)
  await expect(cardLink(page, 'Fy')).toBeVisible()
  await expect(page.locator('li.child').filter({ has: cardLink(page, 'Fy') })).toContainText('Téléphone à relier · 5 min')
  // Couleur proposée d'office (NAR-222) mais pas envoyée tant qu'on ne la change pas : la
  // rotation reste celle du serveur, sous son verrou.
  expect(calls.find((r) => r.method() === 'POST' && r.url().endsWith('/api/children'))!.postDataJSON()).toEqual({ firstName: 'Fy', parentalConsent: true })

  await page.getByRole('link', { name: 'Ajouter un enfant', exact: true }).click()
  await page.getByLabel('Prénom').fill('Tiana')
  // Couleur : boutons radio nommés dans le groupe « Sa couleur ».
  await page.getByRole('group', { name: 'Sa couleur' }).getByRole('radio', { name: 'Violet' }).check()
  await page.getByRole('checkbox', { name: /autorité parentale sur Tiana / }).check()
  await page.getByRole('button', { name: 'Ajouter Tiana' }).click()
  await expect(cardNames(page)).toHaveText(['Fy', 'Tiana'])
  // L'enfant tout juste ajouté est sélectionné.
  await expect(cardLink(page, 'Tiana')).toHaveAttribute('aria-current', 'true')
  await expect(cardLink(page, 'Fy')).not.toHaveAttribute('aria-current', 'true')
  expect(api.items().map((c) => [c.firstName, c.avatarColor])).toEqual([['Fy', 'orange'], ['Tiana', 'violet']])

  // L'en-tête sélectionne l'enfant et ouvre son profil ; la sélection survit au rechargement.
  await cardLink(page, 'Fy').click()
  await expect(page).toHaveURL(new RegExp(`/espace/enfant/${api.items()[0].id}$`))
  await page.goto('/espace')
  await expect(cardLink(page, 'Fy')).toHaveAttribute('aria-current', 'true')
  await cardLink(page, 'Tiana').click()
  await page.goto('/espace')
  await expect(cardLink(page, 'Tiana')).toHaveAttribute('aria-current', 'true')
})

test('renommer puis retirer un enfant par l’en-tête de la carte (feuille de confirmation)', async ({ page }) => {
  // L'en-tête de la carte (gestionnaire) ouvre le profil, téléphone relié ou non (board 01).
  const api = childrenApi([{ ...kid(1, 'Fy'), phoneLastSeenAt: new Date().toISOString() }, kid(2, 'Tiana', 'blue')])
  const fy = api.items()[0]
  const calls = await mockApi(page, {
    ...me,
    'GET /api/families/me': () => ({ body: FAMILY }),
    ...api.handlers,
    [`PATCH /api/children/${fy.id}`]: (req) => { const c = { ...fy, ...req.postDataJSON() }; api.set([c, api.items()[1]]); return { body: c } },
    [`DELETE /api/children/${fy.id}`]: () => { api.set(api.items().slice(1)); return { body: { ok: true } } }
  })
  await page.goto('/espace')
  // En-tête « Modifier le profil » de la carte (crayon et menu « ⋯ » retirés du téléphone, board 01).
  await page.getByRole('link', { name: 'Modifier le profil de Fy' }).click()
  await expect(page.getByRole('heading', { name: 'Modifier Fy' })).toBeVisible()
  await expect(page.getByLabel('Prénom')).toHaveValue('Fy')
  await page.getByLabel('Prénom').fill('Fyfy')
  await page.getByRole('button', { name: 'Enregistrer', exact: true }).click()
  await expect(cardLink(page, 'Fyfy')).toBeVisible()

  await page.getByRole('link', { name: 'Modifier le profil de Fyfy' }).click()
  const isDelete = (r: import('@playwright/test').Request) => r.method() === 'DELETE'
  // Annuler, Échap, fond : rien n'est retiré, le focus revient sur le lien rouge « Retirer Fyfy de la famille » (board 21).
  const remove = page.getByRole('button', { name: 'Retirer Fyfy de la famille' })
  await cancelEveryWay(page, remove, calls, isDelete)
  await remove.click()
  const sheet = confirmSheet(page, 'Retirer Fyfy ?')
  await expect(sheet.getByRole('listitem')).toHaveText([/contacts autorisés/, /téléphones, aussitôt déconnectés/, /journal de ses appels/])
  expect(calls.filter(isDelete)).toHaveLength(0)
  await sheet.getByRole('button', { name: 'Confirmer : retirer cet enfant' }).click()
  await expect(page).toHaveURL(/\/espace$/)
  await expect(cardNames(page)).toHaveText(['Tiana'])
  await expect(confirmSheet(page)).toHaveCount(0)
  expect(calls.filter(isDelete)).toHaveLength(1)
})

test('contact : voit les enfants, ni ajout ni menu', async ({ page }) => {
  const api = childrenApi([kid(1, 'Fy')])
  await mockApi(page, { ...me, 'GET /api/families/me': () => ({ body: { ...FAMILY, role: 'member' } }), ...api.handlers })
  await page.goto('/espace')
  await expect(cardButton(page, 'Fy')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Ajouter un enfant', exact: true })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Modifier le profil de Fy' })).toHaveCount(0)
  // Adresse du formulaire tapée à la main : retour à l'accueil.
  await page.goto('/espace/enfant/nouveau')
  await expect(page).toHaveURL(/\/espace$/)
})

test('enfant inconnu ou d’une autre famille : message, pas de formulaire', async ({ page }) => {
  await mockApi(page, { ...me, 'GET /api/families/me': () => ({ body: FAMILY }), ...childrenApi([kid(1, 'Fy')]).handlers })
  await page.goto('/espace/enfant/6f1c2b1e-0000-4000-8000-0000000009ff')
  await expect(page.getByRole('alert')).toHaveText('Cet enfant n’existe plus.')
  await expect(page.getByLabel('Prénom')).toHaveCount(0)
})

test('plafond atteint : message traduit', async ({ page }) => {
  await mockApi(page, {
    ...me,
    'GET /api/families/me': () => ({ body: FAMILY }),
    'GET /api/children': () => ({ body: [] }),
    'POST /api/children': () => ({ status: 409, body: { error: '…', code: 'too_many_children' } })
  })
  await page.goto('/espace/enfant/nouveau')
  await page.getByLabel('Prénom').fill('Encore')
  await page.getByRole('checkbox', { name: /autorité parentale sur Encore / }).check()
  await page.getByRole('button', { name: 'Ajouter Encore' }).click()
  await expect(page.getByRole('alert')).toHaveText('Nombre maximal d’enfants atteint.')
})

test('modification avec la liste en échec : erreur et « Réessayer », jamais un ajout', async ({ page }) => {
  let down = true
  const calls = await mockApi(page, {
    ...me,
    'GET /api/families/me': () => ({ body: FAMILY }),
    'GET /api/children': () => down ? { status: 503, body: { error: 'Indisponible.' } } : { body: [kid(1, 'Fy')] }
  })
  await page.goto(`/espace/enfant/${kid(1, 'Fy').id}`)
  await expect(page.getByRole('alert')).toContainText('Impossible de charger les enfants.')
  await expect(page.getByLabel('Prénom')).toHaveCount(0)
  down = false
  await page.getByRole('button', { name: 'Réessayer' }).click()
  await expect(page.getByLabel('Prénom')).toHaveValue('Fy')
  expect(calls.some((r) => r.method() === 'POST')).toBe(false)
})

test('rôle retiré pendant la modification : famille relue, retour à l’accueil sans bouton', async ({ page }) => {
  let role = 'manager'
  const fy = kid(1, 'Fy')
  await mockApi(page, {
    ...me,
    'GET /api/families/me': () => ({ body: { ...FAMILY, role } }),
    'GET /api/children': () => ({ body: [fy] }),
    [`PATCH /api/children/${fy.id}`]: () => { role = 'member'; return { status: 403, body: { error: '…', code: 'family_role' } } }
  })
  await page.goto(`/espace/enfant/${fy.id}`)
  await page.getByLabel('Prénom').fill('Autre')
  await page.getByRole('button', { name: 'Enregistrer', exact: true }).click()
  await expect(page).toHaveURL(/\/espace$/)
  await expect(page.getByRole('link', { name: 'Modifier' })).toHaveCount(0)
})
