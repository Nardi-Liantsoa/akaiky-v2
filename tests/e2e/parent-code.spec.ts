import { expect, test } from '@playwright/test'
import { FAMILY, mockApi, USER } from './mock'
import { openSection } from './settings'

const me = { 'GET /api/auth/me': () => ({ body: { user: USER } }), 'GET /api/auth/mfa/status': () => ({ body: { challenge: null } }) }
const FY = { id: '6f1c2b1e-0000-4000-8000-000000000101', firstName: 'Fy', avatarColor: 'yellow', createdAt: '2026-11-10T10:00:00Z', parentCodeSetAt: null, remoteUnlockUntil: null, phoneLastSeenAt: null, sosSiren: false }
const contacts = { [`GET /api/children/${FY.id}/contacts`]: () => ({ body: { version: 1, max: 6, country: 'MG', contacts: [] } }) }
const PUT = `PUT /api/children/${FY.id}/parent-code`

test('le gestionnaire définit le code parent : refus immédiats, puis « défini le … »', async ({ page }) => {
  const calls = await mockApi(page, {
    ...me, ...contacts,
    'GET /api/families/me': () => ({ body: FAMILY }),
    'GET /api/children': () => ({ body: [FY] }),
    [PUT]: () => ({ body: { parentCodeSetAt: '2026-11-18T09:00:00Z', remoteUnlockUntil: null, phoneLastSeenAt: null } })
  })
  await openSection(page, 'Code parent')
  await expect(page.getByText('pas encore défini', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Définir le code' }).click()
  // Deux étapes (canvas, board 18) : « Étape 1 sur 2 », un seul champ à la fois.
  await expect(page.getByText('Étape 1 sur 2')).toBeVisible()
  const code = page.getByLabel('Nouveau code (6 chiffres)')
  // Seuls les chiffres passent, six au plus ; un code faible est refusé dès le 6e chiffre, sans étape 2.
  await code.fill('12a3456789')
  await expect(code).toHaveValue('123456')
  await expect(page.locator('#parent-code-error')).toHaveText(/trop facile à deviner/)
  await expect(page.getByLabel('Confirmer le code')).toHaveCount(0)
  await code.fill('482915')
  // La confirmation remplace l'écran, focus dessus.
  await expect(page.getByText('Étape 2 sur 2')).toBeVisible()
  await expect(page.getByText('Retapez le code')).toBeVisible()
  const confirm = page.getByLabel('Confirmer le code')
  await expect(confirm).toBeFocused()
  await expect(code).toHaveCount(0)
  await confirm.fill('482916')
  await expect(page.locator('#parent-code-confirm-error')).toHaveText('Les deux codes ne sont pas identiques.')
  await expect(confirm).toHaveValue('')
  expect(calls.filter((r) => r.method() === 'PUT')).toHaveLength(0)
  // « Retour » ramène à la première étape ; le code se retape.
  await page.getByRole('button', { name: 'Retour' }).click()
  await expect(page.getByText('Étape 1 sur 2')).toBeVisible()
  await code.fill('482915')
  // Le 6e chiffre identique enregistre, sans bouton.
  await confirm.fill('482915')
  await expect(page.getByText('défini le 18 novembre')).toBeVisible()
  await expect(page.getByRole('status').filter({ hasText: 'Code changé · il arrive sur le téléphone de Fy.' })).toBeVisible()
  await expect(page.getByLabel('Nouveau code (6 chiffres)')).toHaveCount(0)
  expect(calls.find((r) => r.method() === 'PUT')!.postDataJSON()).toEqual({ code: '482915' })
  await expect(page.getByRole('button', { name: 'Changer le code' })).toBeVisible()
})

test('refus du serveur traduit ; un contact voit l’état sans pouvoir changer le code', async ({ page }) => {
  await mockApi(page, {
    ...me, ...contacts,
    'GET /api/families/me': () => ({ body: FAMILY }),
    'GET /api/children': () => ({ body: [FY] }),
    [PUT]: () => ({ status: 400, body: { error: '…', code: 'weak_parent_code' } })
  })
  await openSection(page, 'Code parent')
  await page.getByRole('button', { name: 'Définir le code' }).click()
  await page.getByLabel('Nouveau code (6 chiffres)').fill('482915')
  await page.getByLabel('Confirmer le code').fill('482915')
  await expect(page.getByRole('alert')).toHaveText(/trop facile à deviner/)
  // Refusé par le serveur : retour à la première étape, champ vidé.
  await expect(page.getByLabel('Nouveau code (6 chiffres)')).toHaveValue('')

  const asMember = { ...FAMILY, role: 'member', members: [{ userId: USER.id, name: USER.name, role: 'member', isMe: true }] }
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await mockApi(page, {
    ...me, ...contacts,
    'GET /api/families/me': () => ({ body: asMember }),
    'GET /api/children': () => ({ body: [{ ...FY, parentCodeSetAt: '2026-11-17T09:00:00Z', remoteUnlockUntil: null, phoneLastSeenAt: null }] })
  })
  await page.reload()
  await expect(page.getByText('défini le 17 novembre')).toBeVisible()
  await expect(page.getByRole('button', { name: /le code/ })).toHaveCount(0)
})

test('déverrouiller 15 min à distance : demandé, état affiché ; refusé sans code parent', async ({ page }) => {
  const withCode = { ...FY, parentCodeSetAt: '2026-11-17T09:00:00Z' }
  const until = new Date(Date.now() + 15 * 60_000).toISOString()
  const calls = await mockApi(page, {
    ...me, ...contacts,
    'GET /api/families/me': () => ({ body: FAMILY }),
    'GET /api/children': () => ({ body: [withCode] }),
    [`POST /api/children/${FY.id}/unlock`]: () => ({ body: { remoteUnlockUntil: until } })
  })
  await openSection(page, 'Code parent')
  await page.getByRole('button', { name: 'Déverrouiller 15 min' }).click()
  // Confirmation d'abord (maquette page 36).
  const ask = page.getByRole('alertdialog', { name: 'Déverrouiller le téléphone de Fy pendant 15 min ?' })
  await expect(ask).toContainText(/Fy aura accès à tout son téléphone\. Il se reverrouillera seul à \d\d:\d\d\./)
  await ask.getByRole('button', { name: 'Déverrouiller 15 min' }).click()
  await expect(page.getByText(/Déverrouillage demandé jusqu’à \d\d:\d\d\./)).toBeVisible()
  expect(calls.filter((r) => r.method() === 'POST' && r.url().endsWith('/unlock'))).toHaveLength(1)
})

test('sans code parent : pas de bouton de déverrouillage', async ({ page }) => {
  await mockApi(page, {
    ...me, ...contacts,
    'GET /api/families/me': () => ({ body: FAMILY }),
    'GET /api/children': () => ({ body: [FY] })
  })
  await openSection(page, 'Code parent')
  await expect(page.getByText('pas encore défini', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Déverrouiller 15 min' })).toHaveCount(0)
})

test('nouveau code demandé par l’équipe : bandeau pour le gestionnaire, effacé par le nouveau code ; un contact ne le voit pas', async ({ page }) => {
  const requested = { ...FY, parentCodeSetAt: '2026-11-17T09:00:00Z', parentCodeResetRequestedAt: '2026-11-20T08:00:00Z' }
  await mockApi(page, {
    ...me, ...contacts,
    'GET /api/families/me': () => ({ body: FAMILY }),
    'GET /api/children': () => ({ body: [requested] }),
    [PUT]: () => ({ body: { parentCodeSetAt: '2026-11-21T09:00:00Z' } })
  })
  await openSection(page, 'Code parent')
  const banner = page.getByRole('status').filter({ hasText: 'L’équipe Akaiky vous demande de choisir un nouveau code' })
  await expect(banner).toContainText('20 novembre')
  await expect(banner).toContainText('L’ancien reste valable')
  // Le déverrouillage à distance reste proposé pendant la demande.
  await expect(page.getByRole('button', { name: 'Déverrouiller 15 min' })).toBeVisible()
  await page.getByRole('button', { name: 'Changer le code' }).click()
  await page.getByLabel('Nouveau code (6 chiffres)').fill('305718')
  await page.getByLabel('Confirmer le code').fill('305718')
  await expect(page.getByText('défini le 21 novembre')).toBeVisible()
  await expect(banner).toHaveCount(0)

  const asMember = { ...FAMILY, role: 'member', members: [{ userId: USER.id, name: USER.name, role: 'member', isMe: true }] }
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await mockApi(page, {
    ...me, ...contacts,
    'GET /api/families/me': () => ({ body: asMember }),
    'GET /api/children': () => ({ body: [requested] })
  })
  await page.reload()
  await expect(page.getByText('défini le 17 novembre')).toBeVisible()
  await expect(page.getByText(/L’équipe Akaiky vous demande/)).toHaveCount(0)
})

// NAR-216 : état réel rapporté par le téléphone, reverrouillage à distance.
test('sortie ouverte avec le code sur le téléphone : montrée en moins d’un relevé, reverrouillée après confirmation', async ({ page }) => {
  await page.clock.install()
  const withCode = { ...FY, parentCodeSetAt: '2026-11-17T09:00:00Z' }
  const startedAt = new Date(Date.now() - 60_000).toISOString()
  const open = { ...withCode, phoneUnlock: { until: new Date(Date.now() + 14 * 60_000).toISOString(), source: 'code', startedAt }, relockRequestedAt: null }
  let current: object = withCode
  const relockedAt = new Date(Date.now() + 1_000).toISOString()
  const calls = await mockApi(page, {
    ...me, ...contacts,
    'GET /api/families/me': () => ({ body: FAMILY }),
    'GET /api/children': () => ({ body: [current] }),
    [`DELETE /api/children/${FY.id}/unlock`]: () => ({ body: { relockRequestedAt: relockedAt } })
  })
  await openSection(page, 'Code parent')
  await expect(page.getByRole('button', { name: 'Déverrouiller 15 min' })).toBeVisible()

  // L'enfant ouvre le téléphone avec le code : la carte le montre au relevé suivant (30 s).
  current = open
  await page.clock.runFor(31_000)
  await expect(page.getByRole('status').filter({ hasText: /Téléphone ouvert jusqu’à \d\d:\d\d, avec le code parent\./ })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Déverrouiller 15 min' })).toHaveCount(0)
  await expect(page.getByText(/au plus tard à la fin des 15 minutes, même sans réseau/)).toBeVisible()

  // Confirmation d'abord ; « Annuler » n'envoie rien.
  await page.getByRole('button', { name: 'Reverrouiller maintenant' }).click()
  const sheet = page.getByRole('alertdialog', { name: 'Reverrouiller le téléphone de Fy maintenant ?' })
  await expect(sheet).toContainText('Fy revient à l’écran Akaiky')
  await sheet.getByRole('button', { name: /^Laisser ouvert jusqu’à \d\d:\d\d$/ }).click()
  expect(calls.filter((r) => r.method() === 'DELETE')).toHaveLength(0)
  await page.getByRole('button', { name: 'Reverrouiller maintenant' }).click()
  await sheet.getByRole('button', { name: 'Reverrouiller', exact: true }).click()
  await expect(sheet).toHaveCount(0)
  expect(calls.filter((r) => r.method() === 'DELETE' && r.url().endsWith(`/children/${FY.id}/unlock`))).toHaveLength(1)
  await expect(page.getByRole('status').filter({ hasText: /Reverrouillage envoyé\. Le téléphone se referme dès qu’il reçoit l’ordre .*, au plus tard à \d\d:\d\d\./ })).toBeVisible()
  // L'action n'est plus reproposée : on attend le téléphone (relu toutes les 5 s).
  await expect(page.getByRole('button', { name: 'En attente du téléphone…' })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Reverrouiller maintenant' })).toHaveCount(0)

  // Le téléphone reverrouille : la carte revient à « Déverrouiller 15 min ».
  current = { ...withCode, phoneUnlock: null, relockRequestedAt: relockedAt }
  await page.clock.runFor(6_000)
  await expect(page.getByRole('button', { name: 'Déverrouiller 15 min' })).toBeVisible()
  await expect(page.getByText(/Téléphone ouvert/)).toHaveCount(0)
  await expect(page.getByText(/Reverrouillage envoyé/)).toHaveCount(0)
})

test('sortie à distance en cours : source affichée ; un contact voit l’état sans aucun bouton', async ({ page }) => {
  const asMember = { ...FAMILY, role: 'member', members: [{ userId: USER.id, name: USER.name, role: 'member', isMe: true }] }
  const open = {
    ...FY, parentCodeSetAt: '2026-11-17T09:00:00Z', remoteUnlockUntil: new Date(Date.now() + 14 * 60_000).toISOString(),
    phoneUnlock: { until: new Date(Date.now() + 13 * 60_000).toISOString(), source: 'remote', startedAt: new Date().toISOString() }
  }
  await mockApi(page, {
    ...me, ...contacts,
    'GET /api/families/me': () => ({ body: asMember }),
    'GET /api/children': () => ({ body: [open] })
  })
  await openSection(page, 'Code parent')
  await expect(page.getByRole('status').filter({ hasText: /Téléphone ouvert jusqu’à \d\d:\d\d, à distance\./ })).toBeVisible()
  // L'état réel l'emporte sur la demande : pas de « Déverrouillage demandé » en double.
  await expect(page.getByText(/Déverrouillage demandé/)).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Reverrouiller|Déverrouiller/ })).toHaveCount(0)
})
