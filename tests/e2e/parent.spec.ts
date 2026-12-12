import { expect, test } from '@playwright/test'
import { FAMILY, mockApi, USER } from './mock'

const connected = { 'GET /api/auth/me': () => ({ body: { user: USER } }), 'GET /api/families/me': () => ({ body: FAMILY }) }

test('parent connecté : quatre onglets, sans rechargement, onglet actif signalé', async ({ page }) => {
  await mockApi(page, connected)
  await page.goto('/espace')
  const tabs = page.getByRole('navigation', { name: 'Navigation principale' })
  await expect(page.getByRole('heading', { name: /^(Bonjour|Bonsoir)/ })).toBeVisible()
  await expect(tabs.getByRole('link', { name: 'Accueil' })).toHaveAttribute('aria-current', 'page')

  // Un marqueur posé sur window survit seulement si la page n'est pas rechargée.
  await page.evaluate(() => { (window as unknown as { marker: number }).marker = 1 })
  // Titre de page : celui de l'onglet, sauf l'accueil, « Bonjour Alice » (refonte NAR-265), « Bonsoir » après 18 h (NAR-311).
  for (const [name, path, heading] of [['Journal', '/espace/journal', 'Journal'], ['Réglages', '/espace/reglages', 'Réglages'], ['Famille', '/espace/famille', 'Famille'], ['Accueil', '/espace', /^(Bonjour|Bonsoir) Alice$/]]) {
    await tabs.getByRole('link', { name }).click()
    await expect(page).toHaveURL(new RegExp(`${path}$`))
    await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible()
    await expect(tabs.getByRole('link', { name })).toHaveAttribute('aria-current', 'page')
    await expect(tabs.locator('[aria-current="page"]')).toHaveCount(1)
  }
  expect(await page.evaluate(() => (window as unknown as { marker?: number }).marker)).toBe(1)
  // Réglages (board 03) : plus de « ‹ Accueil » ; l'onglet Accueil y ramène.
  await page.goto('/espace/reglages')
  await expect(tabs.getByRole('link', { name: 'Réglages' })).toHaveAttribute('aria-current', 'page')
  await expect(page.getByRole('link', { name: 'Retour à l’accueil' })).toHaveCount(0)
  await tabs.getByRole('link', { name: 'Accueil' }).click()
  await expect(page).toHaveURL(/\/espace$/)
})

test('police servie par l’application, aucun appel à un tiers', async ({ page, baseURL }) => {
  const origin = new URL(baseURL!).origin
  const thirdParty: string[] = []
  const fonts: { url: string, status: number }[] = []
  // « request » voit aussi les appels tiers, que mockApi coupe avant toute réponse.
  page.on('request', (r) => { if (new URL(r.url()).origin !== origin) thirdParty.push(r.url()) })
  page.on('response', (r) => { if (r.request().resourceType() === 'font') fonts.push({ url: r.url(), status: r.status() }) })
  await mockApi(page, connected)
  await page.goto('/espace')
  // La police se charge quand du texte en a besoin : attendre le rendu, puis le chargement.
  await expect(page.getByRole('navigation', { name: 'Navigation principale' })).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  // check() répond vrai même pour une police en échec : on lit son état réel.
  const status = await page.evaluate(() => [...document.fonts].filter((f) => f.family.replace(/"/g, '') === 'Nunito').map((f) => f.status))
  expect(status).toEqual(['loaded'])
  expect(thirdParty).toEqual([])
  expect(fonts.length).toBeGreaterThan(0)
  for (const f of fonts) expect(f.status).toBe(200)
})

test('police préchargée depuis le HTML et téléchargée une seule fois (NAR-157)', async ({ page, request, browserName }) => {
  const html = await (await request.get('/')).text()
  const preloads = [...html.matchAll(/<link\b[^>]*\brel="preload"[^>]*>/g)].map((m) => m[0]).filter((tag) => /\bas="font"/.test(tag))
  expect(preloads).toHaveLength(1)
  // Sans crossorigin, le preload ne sert pas à @font-face et la police part deux fois.
  expect(preloads[0]).toMatch(/\bcrossorigin\b/)
  expect(preloads[0]).toMatch(/\btype="font\/woff2"/)
  const href = preloads[0].match(/\bhref="([^"]+)"/)?.[1]
  expect(href).toMatch(/^\/assets\/[^/]+\.woff2$/)
  expect((await request.get(href!)).status()).toBe(200)

  // Mode de chaque requête : une requête CORS porte l'en-tête Origin, une requête no-cors non.
  const pending: Promise<string>[] = []
  page.on('request', (r) => {
    const path = new URL(r.url()).pathname
    if (path.endsWith('.woff2')) pending.push(r.allHeaders().then((h) => `${path} ${'origin' in h ? 'cors' : 'no-cors'}`))
  })
  await mockApi(page, connected)
  await page.goto('/espace')
  await expect(page.getByRole('navigation', { name: 'Navigation principale' })).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  const status = await page.evaluate(() => [...document.fonts].filter((f) => f.family.replace(/"/g, '') === 'Nunito').map((f) => f.status))
  expect(status).toEqual(['loaded'])
  const fonts = (await Promise.all(pending)).sort()
  // Chromium et Firefox chargent @font-face en CORS : le preload crossorigin sert, un seul
  // téléchargement. WebKit charge une police de même origine en no-cors : aucun preload ne
  // peut servir aux deux moteurs (sans crossorigin, c'est Chromium qui télécharge deux fois).
  // On garde le comportement standard ; WebKit ajoute sa requête no-cors, et rien d'autre.
  expect(fonts).toEqual(browserName === 'webkit' ? [`${href} cors`, `${href} no-cors`] : [`${href} cors`])
})

test('écran étroit en malgache : libellés des onglets contenus dans leur colonne', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await page.addInitScript(() => { try { localStorage.setItem('akaiky-v2.lang', 'mg') } catch { /* stockage indisponible */ } })
  await mockApi(page, connected)
  await page.goto('/espace')
  const tabs = page.getByRole('navigation', { name: 'Fitetezana lehibe' }).getByRole('link')
  await expect(tabs).toHaveCount(4)
  const overflow = await tabs.evaluateAll((links) => links.some((a) => a.scrollWidth > a.clientWidth))
  expect(overflow).toBe(false)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('app parent (web) : l’écran de l’app enfant n’est pas atteignable', async ({ page }) => {
  await mockApi(page, { 'GET /api/auth/me': () => ({ body: { user: null } }), 'GET /api/auth/mfa/status': () => ({ body: { challenge: null } }) })
  await page.goto('/enfant')
  await expect(page).toHaveURL(/\/$/)
})

// NAR-156 : une seule navigation pour le parent connecté, la barre d'onglets.
test('parent connecté : pas d’en-tête global ; Famille mène à « Mon compte » (langue, sécurité, retour)', async ({ page }) => {
  await mockApi(page, {
    ...connected,
    'GET /api/auth/security': () => ({ body: { devices: [], mfaEnabled: false, recoveryCodesRemaining: 0 } }),
    'GET /api/auth/app-sessions': () => ({ body: [] })
  })
  await page.goto('/espace/famille')
  const tabs = page.getByRole('navigation', { name: 'Navigation principale' })
  await expect(page.getByRole('heading', { name: 'Famille', exact: true })).toBeVisible()
  await expect(page.getByRole('banner')).toHaveCount(0)
  // NAR-209 : le compte n'est plus répété sur Famille, un seul lien y mène.
  await expect(page.getByRole('region', { name: 'Mon compte' })).toHaveCount(0)
  await expect(page.getByLabel('Langue')).toHaveCount(0)
  await page.getByRole('link', { name: /^Mon compte/ }).click()
  await expect(page).toHaveURL(/\/espace\/compte\/securite$/)
  await expect(page.getByRole('heading', { name: 'Mon compte', level: 1 })).toBeVisible()
  await expect(page.getByRole('banner')).toHaveCount(0)
  await expect(tabs.getByRole('link', { name: 'Famille' })).toHaveAttribute('aria-current', 'page')
  await expect(tabs.locator('[aria-current="page"]')).toHaveCount(1)
  // Administration réservée aux administrateurs.
  await expect(page.getByRole('link', { name: 'Administration' })).toHaveCount(0)

  // Langue (carte « Langue de l'app », canvas board 23, NAR-303) : toute l'interface suit, la barre d'onglets comprise.
  await page.getByRole('radiogroup', { name: 'Langue de l’app' }).getByRole('radio', { name: 'English' }).click()
  await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeVisible()
  await page.getByRole('radiogroup', { name: 'App language' }).getByRole('radio', { name: 'Français' }).click()

  // Lien retour vers Famille.
  await page.getByRole('link', { name: 'Retour à la famille' }).click()
  await expect(page).toHaveURL(/\/espace\/famille$/)

  // Ancienne adresse : même écran, dans la coquille.
  await page.goto('/securite')
  await expect(page).toHaveURL(/\/espace\/compte\/securite$/)
  await expect(tabs.getByRole('link', { name: 'Famille' })).toHaveAttribute('aria-current', 'page')
})

test('déconnexion depuis Famille : retour à l’accueil public, avec son en-tête', async ({ page }) => {
  let user: typeof USER | null = USER
  const calls = await mockApi(page, {
    'GET /api/auth/me': () => ({ body: { user } }),
    'GET /api/auth/mfa/status': () => ({ body: { challenge: null } }),
    'GET /api/families/me': () => ({ body: FAMILY }),
    'POST /api/auth/logout': () => { user = null; return { body: { ok: true } } }
  })
  await page.goto('/espace/famille')
  await page.getByRole('link', { name: /^Mon compte/ }).click()
  await page.getByRole('button', { name: 'Se déconnecter' }).click()
  await expect(page).toHaveURL(/\/$/)
  expect(calls.some((r) => r.method() === 'POST' && r.url().endsWith('/api/auth/logout'))).toBe(true)
  // Visiteur : l'en-tête global revient, sans les liens du compte.
  const header = page.getByRole('banner')
  await expect(header.getByRole('link', { name: 'Connexion' })).toBeVisible()
  await expect(header.getByRole('button', { name: 'Déconnexion' })).toHaveCount(0)
})

test('administrateur parent : Administration dans « Mon compte », en-tête sur le back-office', async ({ page }) => {
  const admin = { ...USER, is_admin: true }
  await mockApi(page, {
    'GET /api/auth/me': () => ({ body: { user: admin } }),
    'GET /api/families/me': () => ({ body: FAMILY }),
    'GET /api/admin/users': () => ({ body: [] }),
    'GET /api/admin/audit': () => ({ body: [] })
  })
  await page.goto('/espace/famille')
  await page.getByRole('link', { name: /^Mon compte/ }).click()
  await page.getByRole('link', { name: 'Administration' }).click()
  await expect(page).toHaveURL(/\/admin$/)
  const header = page.getByRole('banner')
  await expect(header.getByRole('link', { name: 'Sécurité' })).toBeVisible()
  await expect(header.getByRole('link', { name: 'Administration' })).toBeVisible()
  await expect(header.getByRole('button', { name: 'Déconnexion' })).toBeVisible()
  await expect(header.getByRole('link', { name: 'Mon espace' })).toHaveCount(0)
  await expect(page.getByRole('navigation', { name: 'Navigation principale' })).toHaveCount(0)
})

test('parent sans famille : logo et initiale du compte vers « Mon compte » (refonte NAR-269, PDF page 10), sans onglets', async ({ page }) => {
  await mockApi(page, {
    'GET /api/auth/me': () => ({ body: { user: USER } }),
    'GET /api/families/me': () => ({ status: 404, body: { error: 'Famille introuvable.', code: 'no_family' } })
  })
  await page.goto('/espace')
  await expect(page.getByRole('heading', { name: 'Bienvenue, Alice' })).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'Navigation principale' })).toHaveCount(0)
  // Seul accès au compte sans famille (langue, sécurité, déconnexion, suppression du compte).
  await expect(page.getByRole('link', { name: 'Mon compte' })).toHaveAttribute('href', '/espace/compte/securite')
  // Langue à portée sur ce premier écran ; sans invitation gardée, le lien est remplacé par une consigne.
  await expect(page.getByLabel('Langue')).toBeVisible()
  await expect(page.getByText('Ouvrez le lien de l’invitation reçu par email.')).toBeVisible()
})

// NAR-192 : cibles tactiles de la carte d'un enfant (canvas, board 01, NAR-293 : en-tête, Appeler, Où est).
test('accueil : l’en-tête de la carte, « Appeler » et « Où est … ? » font au moins 48 px', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 })
  const FY = '6f1c2b1e-0000-4000-8000-000000000101'
  await mockApi(page, {
    ...connected,
    'GET /api/auth/mfa/status': () => ({ body: { challenge: null } }),
    'GET /api/children': () => ({ body: [{ id: FY, firstName: 'Fy', avatarColor: 'orange', createdAt: '2026-11-11T10:00:00Z', parentCodeSetAt: null, remoteUnlockUntil: null, phoneLastSeenAt: new Date().toISOString() }] }),
    [`GET /api/children/${FY}/journal`]: () => ({ body: { items: [], next: null } })
  })
  await page.goto('/espace')
  // Revue « Zones » (L, 12/12/2026) : l'avatar et son crayon → Modifier ; prénom et état → Son téléphone.
  const head = page.getByRole('link', { name: 'Modifier le profil de Fy' })
  await expect(head).toBeVisible()
  await expect(head.locator('.edit-badge')).toBeVisible()
  await expect(page.locator('.child .phone-zone')).toHaveAttribute('href', `/espace/enfant/${FY}/telephone`)
  const call = page.getByRole('link', { name: 'Appeler Fy : ajouter son numéro' })
  const locate = page.getByRole('link', { name: 'Où est Fy ?' })
  for (const target of [head, call, locate]) {
    const box = await target.boundingBox()
    expect(box?.height).toBeGreaterThanOrEqual(48)
    expect(box?.width).toBeGreaterThanOrEqual(48)
  }
})
