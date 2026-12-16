import { expect, test, type Locator } from '@playwright/test'
import { closeSheet, confirmSheet } from './confirm'
import { FAMILY, mockApi, USER } from './mock'

const me = { 'GET /api/auth/me': () => ({ body: { user: USER } }) }
const noFamily = () => ({ status: 404, body: { error: 'Famille introuvable.', code: 'no_family' } })

test('sans famille : création depuis l’accueil, puis onglets et famille affichée', async ({ page }) => {
  let created: typeof FAMILY | null = null
  const calls = await mockApi(page, {
    ...me,
    'GET /api/families/me': () => created ? { body: created } : noFamily(),
    'POST /api/families': (req) => {
      created = { ...FAMILY, name: req.postDataJSON().name }
      return { status: 201, body: { id: created.id, name: created.name, role: 'owner' } }
    }
  })
  // Un autre onglet renvoie vers l'accueil, qui présente la création.
  await page.goto('/espace/famille')
  await expect(page).toHaveURL(/\/espace$/)
  await expect(page.getByRole('heading', { name: /^Bienvenue/ })).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'Navigation principale' })).toHaveCount(0)

  // Nom pré-rempli d'après le nom du compte (canvas, board 32), remplacé par la saisie.
  await expect(page.getByLabel('Nom de la famille')).toHaveValue('Famille Alice')
  await page.getByLabel('Nom de la famille').fill('  Famille Rakoto ')
  await page.getByRole('button', { name: 'Continuer' }).click()
  await expect(page.getByRole('heading', { name: /^(Bonjour|Bonsoir)/ })).toBeVisible()
  const post = calls.find((r) => r.method() === 'POST' && r.url().endsWith('/api/families'))!
  expect(post.postDataJSON()).toEqual({ name: 'Famille Rakoto' })
  expect(post.headers()['x-app']).toBe('1')

  await page.getByRole('navigation', { name: 'Navigation principale' }).getByRole('link', { name: 'Famille' }).click()
  await expect(page.getByRole('heading', { name: 'Famille Rakoto' })).toBeVisible()
  await expect(page.getByRole('listitem')).toHaveCount(1)
  // Board 10 (NAR-303) : ce que permet le rôle s'affiche entre le nom et le rôle.
  await expect(page.getByRole('listitem')).toContainText(/Alice \(vous\)Parent principal · peut tout régler/)
})

test('gestionnaire : renommer la famille', async ({ page }) => {
  let name = FAMILY.name
  await mockApi(page, {
    ...me,
    'GET /api/families/me': () => ({ body: { ...FAMILY, name } }),
    'PATCH /api/families/me': (req) => { name = req.postDataJSON().name; return { body: { id: FAMILY.id, name, role: 'owner' } } }
  })
  await page.goto('/espace/famille')
  await page.getByRole('button', { name: 'Renommer' }).click()
  await page.getByLabel('Nom de la famille').fill('Famille Andria')
  await page.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(page.getByRole('heading', { name: 'Famille Andria' })).toBeVisible()
})

test('contact : pas de bouton pour renommer', async ({ page }) => {
  const asMember = { ...FAMILY, role: 'member', members: [{ ...FAMILY.members[0], isMe: false }, { userId: USER.id, name: USER.name, role: 'member', isMe: true }] }
  await mockApi(page, { ...me, 'GET /api/families/me': () => ({ body: asMember }) })
  await page.goto('/espace/famille')
  await expect(page.getByRole('heading', { name: 'Famille Rabe' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Renommer' })).toHaveCount(0)
  await expect(page.getByRole('listitem').nth(1)).toContainText('Alice (vous)Contact · appelle et reçoit les SOS')
})

test('serveur injoignable : erreur et « Réessayer », jamais l’écran de création', async ({ page }) => {
  let down = true
  await mockApi(page, { ...me, 'GET /api/families/me': () => down ? { status: 503, body: { error: 'Indisponible.' } } : { body: FAMILY } })
  await page.goto('/espace/journal')
  await expect(page).toHaveURL(/\/espace\/journal$/)
  await page.goto('/espace')
  await expect(page.getByRole('alert')).toContainText('Impossible de charger votre famille.')
  await expect(page.getByRole('heading', { name: /^Bienvenue/ })).toHaveCount(0)
  down = false
  await page.getByRole('button', { name: 'Réessayer' }).click()
  await expect(page.getByRole('heading', { name: /^(Bonjour|Bonsoir)/ })).toBeVisible()
})

test('rechargement qui révèle « pas de famille » : retour à la création, jamais un écran vide', async ({ page }) => {
  let state: 'down' | 'none' = 'down'
  await mockApi(page, { ...me, 'GET /api/families/me': () => state === 'down' ? { status: 503, body: { error: 'Indisponible.' } } : noFamily() })
  await page.goto('/espace/famille')
  await expect(page.getByRole('alert')).toContainText('Impossible de charger votre famille.')
  state = 'none'
  await page.getByRole('button', { name: 'Réessayer' }).click()
  await expect(page).toHaveURL(/\/espace$/)
  await expect(page.getByRole('heading', { name: /^Bienvenue/ })).toBeVisible()
})

test('renommage refusé (rôle retiré ailleurs) : état rechargé, bouton retiré', async ({ page }) => {
  let role = 'manager'
  await mockApi(page, {
    ...me,
    'GET /api/families/me': () => ({ body: { ...FAMILY, role, members: [{ ...FAMILY.members[0], role }] } }),
    'PATCH /api/families/me': () => { role = 'member'; return { status: 403, body: { error: 'Action réservée aux gestionnaires de la famille.', code: 'family_role' } } }
  })
  await page.goto('/espace/famille')
  await page.getByRole('button', { name: 'Renommer' }).click()
  await page.getByLabel('Nom de la famille').fill('Autre')
  await page.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(page.getByRole('button', { name: 'Renommer' })).toHaveCount(0)
  await expect(page.getByRole('listitem')).toHaveCount(1)
  await expect(page.getByRole('listitem')).toContainText('Alice (vous)Contact · appelle et reçoit les SOS')
  await expect(page.getByRole('alert')).toHaveText('Action non autorisée.')
})

test('session révoquée découverte au chargement de la famille : connexion, puis retour à l’onglet visé', async ({ page }) => {
  // /auth/me répond encore (session vue au démarrage), mais l'appel suivant reçoit 401.
  let revoked = true
  await mockApi(page, {
    'GET /api/auth/me': () => ({ body: { user: USER } }),
    'GET /api/auth/mfa/status': () => ({ body: { challenge: null } }),
    'GET /api/families/me': () => revoked ? { status: 401, body: { error: 'Connexion requise.' } } : { body: FAMILY },
    'POST /api/auth/login': () => { revoked = false; return { body: { user: USER } } }
  })
  await page.goto('/espace/journal')
  await expect(page).toHaveURL(/\/connexion\?next=(\/|%2F)espace(\/|%2F)journal$/)
  await page.fill('#email', USER.email)
  await page.fill('#password', 'une phrase de passe longue')
  await page.getByRole('button', { name: 'Se connecter' }).click()
  await expect(page).toHaveURL(/\/espace\/journal$/)
  await expect(page.getByRole('heading', { name: 'Journal' })).toBeVisible()
})

test('owner : retirer un membre passe par la feuille ; Annuler, Échap et fond ne retirent rien', async ({ page }) => {
  const rivo = { userId: '6f1c2b1e-0000-4000-8000-000000000002', name: 'Rivo', role: 'member', isMe: false }
  let members = [FAMILY.members[0], rivo]
  const calls = await mockApi(page, {
    ...me,
    'GET /api/families/me': () => ({ body: { ...FAMILY, members } }),
    'GET /api/families/me/invitations': () => ({ body: [] }),
    [`DELETE /api/families/me/members/${rivo.userId}`]: () => { members = [members[0]]; return { body: { ok: true } } }
  })
  const isDelete = (r: import('@playwright/test').Request) => r.method() === 'DELETE'
  await page.goto('/espace/famille')
  // Feuille du membre (NAR-268, PDF page 41), puis la confirmation ; refermée, le focus revient à la ligne.
  const row = page.locator('.members button.row', { hasText: 'Rivo' })
  for (const how of ['cancel', 'escape', 'backdrop'] as const) {
    await row.click()
    await page.getByRole('dialog').getByRole('button', { name: 'Retirer Rivo de la famille' }).click()
    await expect(confirmSheet(page)).toBeVisible()
    await closeSheet(page, how)
    await expect(row).toBeFocused()
    expect(calls.filter(isDelete)).toHaveLength(0)
  }
  await expect(page.getByRole('listitem').filter({ hasText: 'Rivo' })).toHaveCount(1)

  await row.click()
  await page.getByRole('dialog').getByRole('button', { name: 'Retirer Rivo de la famille' }).click()
  const sheet = confirmSheet(page, 'Retirer Rivo de la famille ?')
  await expect(sheet.getByRole('listitem')).toHaveText([/coupé tout de suite/, 'son compte est conservé.'])
  expect(calls.filter(isDelete)).toHaveLength(0)
  await sheet.getByRole('button', { name: 'Confirmer le retrait' }).click()
  await expect(confirmSheet(page)).toHaveCount(0)
  await expect(page.getByText('Rivo')).toHaveCount(0)
  expect(calls.filter(isDelete)).toHaveLength(1)
})

test('quitter la famille : titre et conséquences propres au départ', async ({ page }) => {
  const asMember = { ...FAMILY, role: 'member', members: [{ ...FAMILY.members[0], isMe: false, name: 'Hanta' }, { userId: USER.id, name: USER.name, role: 'member', isMe: true }] }
  const calls = await mockApi(page, { ...me, 'GET /api/families/me': () => ({ body: asMember }) })
  await page.goto('/espace/famille')
  const own = page.locator('.members button.row')
  await own.click()
  await page.getByRole('dialog').getByRole('button', { name: 'Quitter la famille' }).click()
  const sheet = confirmSheet(page, 'Quitter la famille ?')
  await expect(sheet.getByRole('listitem').first()).toHaveText('vous n’aurez plus accès aux enfants de la famille ;')
  await expect(sheet.getByRole('button', { name: 'Confirmer : quitter la famille' })).toBeEnabled()
  await page.keyboard.press('Escape')
  await expect(confirmSheet(page)).toHaveCount(0)
  await expect(own).toBeFocused()
  expect(calls.some((r) => r.method() === 'DELETE')).toBe(false)
})

// NAR-320 : Famille et Mon compte réorganisés (téléphone).
test('seul parent principal : « Quitter » grisé et expliqué, suppression du compte grisée avec l’encadré', async ({ page }) => {
  await mockApi(page, { ...me, 'GET /api/families/me': () => ({ body: FAMILY }), 'GET /api/families/me/invitations': () => ({ body: [] }), 'GET /api/auth/security': () => ({ body: { devices: [], mfaEnabled: false, recoveryCodesRemaining: 0 } }), 'GET /api/auth/app-sessions': () => ({ body: [] }) })
  await page.goto('/espace/famille')
  const zone = page.getByRole('region', { name: 'Zone sensible' })
  await expect(zone.getByRole('button', { name: 'Quitter la famille' })).toBeDisabled()
  await expect(zone).toContainText('Vous êtes le seul parent principal : cédez d’abord ce rôle à un autre adulte.')
  await expect(page.getByText('Seul parent principal : pour partir')).toHaveCount(0)
  await page.getByRole('link', { name: 'Mon compte' }).click()
  const danger = page.getByRole('region', { name: 'Zone de danger' })
  await expect(danger).toContainText('Vous êtes le seul parent principal de Famille Rabe')
  await expect(danger.getByRole('button', { name: 'Supprimer mon compte…' })).toBeDisabled()
})

test('contact : « Quitter la famille » de la zone sensible ouvre la confirmation du départ, sans suppression proposée', async ({ page }) => {
  const asMember = { ...FAMILY, role: 'member', members: [{ ...FAMILY.members[0], isMe: false, name: 'Hanta' }, { userId: USER.id, name: USER.name, role: 'member', isMe: true }] }
  const calls = await mockApi(page, { ...me, 'GET /api/families/me': () => ({ body: asMember }) })
  await page.goto('/espace/famille')
  const zone = page.getByRole('region', { name: 'Zone sensible' })
  await expect(zone.getByRole('button', { name: /Supprimer la famille/ })).toHaveCount(0)
  await zone.getByRole('button', { name: 'Quitter la famille' }).click()
  await expect(confirmSheet(page, 'Quitter la famille ?')).toBeVisible()
  await page.keyboard.press('Escape')
  expect(calls.some((r) => r.method() === 'DELETE')).toBe(false)
})

test('supprimer la famille : feuille de la maquette, « Exporter les données d’abord » ouvre l’export', async ({ page }) => {
  const calls = await mockApi(page, { ...me, 'GET /api/families/me': () => ({ body: FAMILY }), 'GET /api/families/me/invitations': () => ({ body: [] }) })
  await page.goto('/espace/famille')
  await page.getByRole('region', { name: 'Zone sensible' }).getByRole('button', { name: 'Supprimer la famille…' }).click()
  const sheet = confirmSheet(page, 'Supprimer Famille Rabe ?')
  await expect(sheet.getByText('Action définitive. Seront effacés :')).toBeVisible()
  await expect(sheet.getByLabel('Mot de passe pour confirmer')).toBeVisible()
  await expect(sheet.getByRole('button', { name: 'Supprimer définitivement' })).toBeDisabled()
  await sheet.getByRole('button', { name: 'Exporter les données d’abord' }).click()
  await expect(confirmSheet(page)).toHaveCount(0)
  await expect(page.getByRole('dialog', { name: 'Données de la famille' })).toBeVisible()
  expect(calls.some((r) => r.method() === 'DELETE')).toBe(false)
})

test('renommer : feuille du bas, compteur, « Enregistrer » grisé tant que le nom ne change pas', async ({ page }) => {
  await mockApi(page, { ...me, 'GET /api/families/me': () => ({ body: FAMILY }), 'GET /api/families/me/invitations': () => ({ body: [] }) })
  await page.goto('/espace/famille')
  await page.getByRole('button', { name: 'Renommer' }).click()
  const save = page.getByRole('button', { name: 'Enregistrer' })
  await expect(page.getByText('Visible par tous les membres')).toBeVisible()
  await expect(page.getByText('12/80')).toBeVisible()
  await expect(save).toBeDisabled()
  await page.getByLabel('Nom de la famille').fill('Rabe')
  await expect(page.getByText('4/80')).toBeVisible()
  await expect(save).toBeEnabled()
})

test('parent principal avec un autre : suppression du compte grisée (le serveur la refuse), « Quitter » permis', async ({ page }) => {
  const twoOwners = { ...FAMILY, members: [...FAMILY.members, { userId: '6f1c2b1e-0000-4000-8000-000000000002', name: 'Bob', role: 'owner', isMe: false }] }
  await mockApi(page, { ...me, 'GET /api/families/me': () => ({ body: twoOwners }), 'GET /api/families/me/invitations': () => ({ body: [] }), 'GET /api/auth/security': () => ({ body: { devices: [], mfaEnabled: false, recoveryCodesRemaining: 0 } }), 'GET /api/auth/app-sessions': () => ({ body: [] }) })
  await page.goto('/espace/famille')
  await expect(page.getByRole('region', { name: 'Zone sensible' }).getByRole('button', { name: 'Quitter la famille' })).toBeEnabled()
  await page.goto('/espace/compte/securite')
  const danger = page.getByRole('region', { name: 'Zone de danger' })
  await expect(danger).toContainText('Vous êtes parent principal de Famille Rabe : cédez ce rôle avant de supprimer votre compte.')
  await expect(danger.getByRole('button', { name: 'Supprimer mon compte…' })).toBeDisabled()
})

test('avatar du compte : la même couleur en haut de Famille, dans la liste des membres et sur Mon compte (NAR-321)', async ({ page }) => {
  const asManager = { ...FAMILY, role: 'manager', members: [{ userId: '6f1c2b1e-0000-4000-8000-000000000002', name: 'Bob', role: 'owner', isMe: false }, { userId: USER.id, name: USER.name, role: 'manager', isMe: true }] }
  await mockApi(page, { ...me, 'GET /api/families/me': () => ({ body: asManager }), 'GET /api/families/me/invitations': () => ({ body: [] }), 'GET /api/auth/security': () => ({ body: { devices: [], mfaEnabled: false, recoveryCodesRemaining: 0 } }), 'GET /api/auth/app-sessions': () => ({ body: [] }) })
  const bg = (l: Locator) => l.evaluate((e) => getComputedStyle(e).backgroundColor)
  await page.goto('/espace/famille')
  const top = await bg(page.locator('.me-link .avatar'))
  // Gestionnaire : l'ancienne règle par rôle le mettait en bleu dans la liste, en orange en haut.
  expect(await bg(page.getByRole('listitem').filter({ hasText: 'Alice (vous)' }).locator('.avatar'))).toBe(top)
  await page.goto('/espace/compte/securite')
  await expect(page.locator('.identity .avatar >> visible=true')).toBeVisible()
  expect(await bg(page.locator('.identity .avatar >> visible=true'))).toBe(top)
})
