import { expect, test, type Page } from '@playwright/test'
import { FAMILY, mockApi, USER } from './mock'

// Alerte SOS côté parent (NAR-249, maquette 08).
const me = { 'GET /api/auth/me': () => ({ body: { user: USER } }), 'GET /api/auth/mfa/status': () => ({ body: { challenge: null } }) }
const FY = { id: '6f1c2b1e-0000-4000-8000-000000000101', firstName: 'Fy', avatarColor: 'yellow', createdAt: '2026-11-10T10:00:00Z', parentCodeSetAt: null, remoteUnlockUntil: null, phoneLastSeenAt: new Date().toISOString(), sosSiren: false, phone: '+261341234567' }
const SOS_ID = '6f1c2b1e-0000-4000-8000-0000000005a1'
const summary = (over = {}) => ({ id: SOS_ID, childId: FY.id, startedAt: new Date(Date.now() - 12_000).toISOString(), endsAt: new Date(Date.now() + 14 * 60_000).toISOString(), cancelledAt: null, handledAt: null, status: 'active', ...over })
const details = (over = {}) => ({
  ...summary(), handledBy: null,
  position: { lat: -18.914561, lng: 47.531234, accuracyM: 15, recordedAt: new Date(Date.now() - 8_000).toISOString() },
  events: [{ kind: 'coming', at: new Date().toISOString(), name: 'Papa', isMe: false }, { kind: 'seen', at: new Date().toISOString(), name: 'Mamie', isMe: false }],
  ...over
})

async function setup(page: Page, { family = FAMILY, alert = details(), handle }: { family?: typeof FAMILY, alert?: object, handle?: () => { status?: number, body?: unknown } } = {}) {
  let current: object = alert
  const calls = await mockApi(page, {
    ...me,
    'GET /api/families/me': () => ({ body: family }),
    'GET /api/children': () => ({ body: [FY] }),
    'GET /api/families/me/sos': () => ({ body: { alerts: [summary()] } }),
    [`GET /api/sos/${SOS_ID}`]: () => ({ body: current }),
    [`GET /api/children/${FY.id}/status`]: () => ({ body: { devices: [{ id: 'd1', model: 'Pixel', batteryPct: 61, charging: false, network: 'mobile', simState: 'ready', statusAt: new Date().toISOString(), alerts: [] }] } }),
    [`POST /api/sos/${SOS_ID}/seen`]: () => ({ body: current }),
    [`POST /api/sos/${SOS_ID}/coming`]: () => { current = { ...current, events: [{ kind: 'coming', at: new Date().toISOString(), name: USER.name, isMe: true }] }; return { body: current } },
    [`POST /api/sos/${SOS_ID}/resolve`]: () => { current = { ...current, status: 'resolved', resolvedAt: new Date().toISOString(), resolvedBy: { name: USER.name, isMe: true }, note: null, canReopen: true }; return { body: current } },
    [`POST /api/sos/${SOS_ID}/reopen`]: () => { current = { ...current, status: 'handled', resolvedAt: null, resolvedBy: null, note: null, canReopen: false }; return { body: current } },
    [`POST /api/sos/${SOS_ID}/release`]: () => { current = { ...current, status: 'active', handledAt: null, handledBy: null, events: [...(current as { events: object[] }).events, { kind: 'released', at: new Date(Date.now() + 1000).toISOString(), name: USER.name, isMe: true }] }; return { body: current } },
    [`PUT /api/sos/${SOS_ID}/note`]: () => { current = { ...current, note: 'Téléphone tombé' }; return { body: current } },
    [`POST /api/sos/${SOS_ID}/handle`]: () => {
      if (handle) return handle()
      current = { ...current, status: 'handled', handledAt: new Date().toISOString(), handledBy: { name: USER.name, isMe: true }, events: [{ kind: 'handled', at: new Date().toISOString(), name: USER.name, isMe: true }] }
      return { body: current }
    }
  })
  return { calls, set: (a: object) => { current = a } }
}

test('bandeau SOS sur l’accueil, puis l’écran de l’alerte : enfant, heure, batterie, position en direct, qui fait quoi ; « vu » envoyé', async ({ page }) => {
  const { calls } = await setup(page)
  await page.goto('/espace')
  const banner = page.getByRole('region', { name: 'Alertes SOS en cours' }).getByRole('alert')
  await expect(banner).toContainText('Fy a besoin d’aide')
  await expect(banner).toContainText(/Il y a \d+ s/)
  await banner.getByRole('link', { name: 'Voir l’alerte' }).click()
  await expect(page).toHaveURL(new RegExp(`/espace/sos/${SOS_ID}$`))
  await expect(page.getByRole('heading', { level: 1, name: 'Fy a besoin d’aide' })).toBeVisible()
  await expect(page.getByText(/^Batterie 61 % · Déclenché à \d\d:\d\d$/)).toBeVisible()
  await expect(page.getByRole('status').filter({ hasText: 'Position -18,91456, 47,53123' })).toContainText(/En direct · mis à jour il y a \d+ s · ±15 m/)
  await expect(page.getByText('Papa arrive')).toBeVisible()
  await expect(page.getByText('Mamie a vu l’alerte')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Appeler Fy' })).toHaveAttribute('href', 'tel:+261341234567')
  await expect(page.getByText('Les autres parents verront que vous prenez le relais.')).toBeVisible()
  // Plein écran : ni onglets ni bandeau sur l'écran de l'alerte.
  await expect(page.getByRole('navigation', { name: /onglets|Navigation/i })).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Alertes SOS en cours' })).toHaveCount(0)
  await expect.poll(() => calls.filter((r) => r.method() === 'POST' && r.url().endsWith('/seen')).length).toBe(1)
})

test('« J’arrive » puis « Je prends en charge » : « Vous allez vers Fy », la frise le dit, le bouton disparaît', async ({ page }) => {
  const { calls } = await setup(page)
  await page.goto(`/espace/sos/${SOS_ID}`)
  await page.getByRole('button', { name: 'J’arrive' }).click()
  // Revue « SOS pris en charge » (12/12/2026) : en route vers l'enfant.
  await expect(page.getByRole('heading', { level: 1, name: 'Vous allez vers Fy' })).toBeVisible()
  await expect(page.getByText(/^Vous · en route depuis \d\d:\d\d$/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'J’arrive' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Je m’en occupe' }).click()
  await expect(page.getByText('Vous avez pris en charge · appels arrêtés')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Appeler les secours' })).toHaveAttribute('href', 'tel:117')
  await expect(page.getByRole('button', { name: 'Je m’en occupe' })).toHaveCount(0)
  expect(calls.filter((r) => r.method() === 'POST' && r.url().endsWith('/handle'))).toHaveLength(1)
})

test('bouton « J’arrive » de la notification (NAR-311, ?action=coming) : envoyé une fois à l’ouverture, paramètre retiré', async ({ page }) => {
  const { calls } = await setup(page)
  await page.goto(`/espace/sos/${SOS_ID}?action=coming`)
  await expect(page.getByRole('heading', { level: 1, name: 'Vous allez vers Fy' })).toBeVisible()
  await expect(page).toHaveURL(new RegExp(`/espace/sos/${SOS_ID}$`))
  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: 'Vous allez vers Fy' })).toBeVisible()
  expect(calls.filter((r) => r.method() === 'POST' && r.url().endsWith('/coming'))).toHaveLength(1)
})

test('?action=coming sur une alerte annulée, ou action inconnue : rien n’est envoyé', async ({ page }) => {
  const { calls } = await setup(page, { alert: details({ status: 'cancelled', cancelledAt: new Date().toISOString() }) })
  await page.goto(`/espace/sos/${SOS_ID}?action=coming`)
  await expect(page).toHaveURL(new RegExp(`/espace/sos/${SOS_ID}$`))
  await page.goto(`/espace/sos/${SOS_ID}?action=handle`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  expect(calls.filter((r) => r.method() === 'POST' && /\/(coming|handle)$/.test(r.url()))).toHaveLength(0)
})

test('déjà pris en charge par un autre parent : message, puis l’écran le montre ; un contact peut prendre en charge', async ({ page }) => {
  const member = { ...FAMILY, role: 'member', members: [{ userId: USER.id, name: USER.name, role: 'member', isMe: true }] }
  const t = await setup(page, {
    family: member,
    handle: () => {
      t.set(details({ status: 'handled', handledAt: new Date().toISOString(), handledBy: { name: 'Maman', isMe: false }, events: [{ kind: 'handled', at: new Date().toISOString(), name: 'Maman', isMe: false }] }))
      return { status: 409, body: { error: 'Déjà pris en charge.', code: 'sos_already_handled' } }
    }
  })
  await page.goto(`/espace/sos/${SOS_ID}`)
  await page.getByRole('button', { name: 'Je m’en occupe' }).click()
  await expect(page.getByRole('alert')).toHaveText('Un autre parent vient de la prendre en charge.')
  await expect(page.getByRole('status').filter({ hasText: 'Pris en charge par Maman' })).toBeVisible()
  await expect(page.getByText('Maman s’en occupe')).toBeVisible()
})

test('SOS annulé par l’enfant : l’écran le dit, plus d’action', async ({ page }) => {
  await setup(page, { alert: details({ status: 'cancelled', cancelledAt: new Date().toISOString(), position: null, events: [] }) })
  await page.goto(`/espace/sos/${SOS_ID}`)
  await expect(page.getByRole('status').filter({ hasText: 'Fy a annulé le SOS dans les premières secondes.' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Je m’en occupe' })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Retour à l’accueil' })).toBeVisible()
})

test('alerte inconnue ou d’une autre famille : introuvable, retour à l’accueil', async ({ page }) => {
  await setup(page)
  await page.goto('/espace/sos/6f1c2b1e-0000-4000-8000-0000000005ff')
  await expect(page.getByText('Alerte introuvable.')).toBeVisible()
  await page.getByRole('link', { name: 'Retour à l’accueil' }).click()
  await expect(page).toHaveURL(/\/espace$/)
})

test('une seconde alerte (autre enfant) reste visible en haut de l’écran d’une alerte', async ({ page }) => {
  const MIA = { ...FY, id: '6f1c2b1e-0000-4000-8000-000000000102', firstName: 'Mia', avatarColor: 'green' }
  const other = summary({ id: '6f1c2b1e-0000-4000-8000-0000000005a2', childId: MIA.id })
  await setup(page)
  await page.route('**/api/children', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([FY, MIA]) }))
  await page.route('**/api/families/me/sos', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ alerts: [summary(), other] }) }))
  await page.goto(`/espace/sos/${SOS_ID}`)
  await expect(page.getByRole('heading', { level: 1, name: 'Fy a besoin d’aide' })).toBeVisible()
  const banners = page.getByRole('region', { name: 'Alertes SOS en cours' }).getByRole('alert')
  await expect(banners).toHaveCount(1)
  await expect(banners).toContainText('Mia a besoin d’aide')
})

test('alerte échue (15 min) : plus de « J’arrive » ni de prise en charge', async ({ page }) => {
  await setup(page, { alert: details({ status: 'ended' }) })
  await page.goto(`/espace/sos/${SOS_ID}`)
  await expect(page.getByRole('status').filter({ hasText: 'Suivi en direct terminé (15 minutes).' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'J’arrive' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Je m’en occupe' })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Appeler Fy' })).toBeVisible()
})

// Masquer le bandeau (NAR-251) : sur ce téléphone, dans l'état du moment.
test('« × » masque le bandeau de cette alerte, rechargement compris ; une seconde alerte reste ; prise en charge par un autre → il revient', async ({ page }) => {
  const MIA = { ...FY, id: '6f1c2b1e-0000-4000-8000-000000000102', firstName: 'Mia' }
  const OTHER = '6f1c2b1e-0000-4000-8000-0000000005b2'
  let list = [summary(), summary({ id: OTHER, childId: MIA.id })]
  await mockApi(page, {
    ...me,
    'GET /api/families/me': () => ({ body: FAMILY }),
    'GET /api/children': () => ({ body: [FY, MIA] }),
    'GET /api/families/me/sos': () => ({ body: { alerts: list } }),
    [`GET /api/sos/${SOS_ID}`]: () => ({ body: details() }),
    [`POST /api/sos/${SOS_ID}/seen`]: () => ({ body: details() })
  })
  await page.goto('/espace')
  const region = page.getByRole('region', { name: 'Alertes SOS en cours' })
  await expect(region.getByRole('alert')).toHaveCount(2)
  const close = page.getByRole('button', { name: 'Masquer l’alerte de Fy' })
  await expect(close).toHaveCSS('width', '48px')
  await expect(close).toHaveCSS('height', '48px')
  await close.click()
  await expect(region.getByRole('alert')).toHaveCount(1)
  await expect(region.getByRole('alert')).toContainText('Mia a besoin d’aide')
  await page.reload()
  await expect(region.getByRole('alert')).toHaveCount(1)
  await expect(region.getByRole('alert')).toContainText('Mia a besoin d’aide')
  // L'écran de l'alerte masquée reste accessible.
  await page.goto(`/espace/sos/${SOS_ID}`)
  await expect(page.getByRole('heading', { level: 1, name: 'Fy a besoin d’aide' })).toBeVisible()
  await page.goto('/espace')
  await expect(region.getByRole('alert')).toHaveCount(1)
  // Prise en charge par un autre parent : l'alerte masquée active revient (relue toutes les 5 s).
  list = [summary({ status: 'handled', handledAt: new Date().toISOString() }), list[1]]
  await expect(region.getByRole('alert').filter({ hasText: 'Fy a besoin d’aide' })).toContainText('Pris en charge', { timeout: 8000 })
  await expect(region.getByRole('alert')).toHaveCount(2)
})

// NAR-255 : déroulé du SOS natif reçu du téléphone (SMS, appels), sans numéro ni position.
test('déroulé sur le téléphone : SMS, appels, contact retiré, prise en charge ; heures du serveur', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-11-30T09:00:00Z'))
  const startedAt = '2026-11-30T08:55:00Z'
  await setup(page, {
    alert: details({
      startedAt,
      runs: [{
        startedAt, outcome: 'handled',
        steps: [
          { atS: 4, kind: 'sms', contact: 'Maman', result: 'sent' },
          { atS: 5, kind: 'sms', contact: null, result: 'failed' },
          { atS: 6, kind: 'call', contact: 'Maman', result: 'noAnswer' },
          { atS: 65, kind: 'handled' }
        ]
      }]
    })
  })
  await page.goto(`/espace/sos/${SOS_ID}`)
  const run = page.getByRole('region', { name: 'Sur le téléphone de Fy' })
  await expect(run.getByRole('listitem')).toHaveText([
    /11:55\s*SMS envoyé à Maman/,
    /11:55\s*SMS non envoyé à un contact retiré/,
    /11:55\s*Maman n’a pas répondu/,
    /11:56\s*Appels arrêtés : un parent s’en occupe/
  ])
  await expect(run).not.toContainText('+261')
})

// Revue « SOS pris en charge », page 3 : « Fy est en sécurité », récapitulatif, un mot, rouvrir.
test('« Fy est en sécurité » : écran Terminé, mot enregistré, rouvrir ramène à l’alerte', async ({ page }) => {
  const { calls } = await setup(page)
  await page.goto(`/espace/sos/${SOS_ID}`)
  await page.getByRole('button', { name: 'Je m’en occupe' }).click()
  await page.getByRole('button', { name: 'Fy est en sécurité' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Fy est en sécurité' })).toBeVisible()
  await expect(page.getByText(/^Confirmé par vous · .+ d’alerte$/)).toBeVisible()
  await expect(page.getByText('La famille est prévenue')).toBeVisible()
  await expect(page.getByText('Alerte terminée : Fy en sécurité')).toBeVisible()
  await page.getByRole('textbox', { name: 'Un mot pour les autres (facultatif)' }).fill('Téléphone tombé')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('status').filter({ hasText: 'Enregistré' })).toBeVisible()
  if (process.env.OUT) await page.screenshot({ path: `${process.env.OUT}/done.png`, fullPage: true })
  expect(calls.filter((r) => r.method() === 'PUT' && r.url().endsWith('/note'))).toHaveLength(1)
  await page.getByRole('button', { name: 'Rouvrir l’alerte' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Vous allez vers Fy' })).toBeVisible()
})

test('« Je ne peux plus y aller » : retour à l’alerte, « Je m’en occupe » et « J’arrive » de nouveau proposés', async ({ page }) => {
  const { calls } = await setup(page)
  await page.goto(`/espace/sos/${SOS_ID}`)
  await page.getByRole('button', { name: 'Je m’en occupe' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Vous allez vers Fy' })).toBeVisible()
  await page.getByRole('button', { name: 'Je ne peux plus y aller' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Fy a besoin d’aide' })).toBeVisible()
  await expect(page.getByText('Vous ne pouvez plus y aller')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Je m’en occupe' })).toBeEnabled()
  await expect(page.getByRole('button', { name: /J’arrive/ })).toBeEnabled()
  expect(calls.filter((r) => r.method() === 'POST' && r.url().endsWith('/release'))).toHaveLength(1)
})

test('localisation coupée sur son téléphone (NAR-332) : dit sans attendre, appel mis en avant ; une position arrive → affichage normal', async ({ page }) => {
  const { set } = await setup(page, { alert: details({ position: null, locationOff: true }) })
  await page.goto(`/espace/sos/${SOS_ID}`)
  const place = page.getByRole('status').filter({ hasText: 'Localisation coupée sur son téléphone' })
  await expect(place).toContainText('Sa position ne peut pas être envoyée. Appelez Fy.')
  // Un seul « Appeler Fy » (le grand bouton vert ; celui du bandeau est caché), hors de la région « status ».
  await expect(page.getByRole('link', { name: 'Appeler Fy' })).toHaveCount(1)
  await expect(page.getByRole('link', { name: 'Appeler Fy' })).toHaveAttribute('href', 'tel:+261341234567')
  await expect(place.getByRole('link')).toHaveCount(0)
  await expect(page.getByText('Position en attente du téléphone…')).toHaveCount(0)
  // Relue toutes les 3 s : la position arrive (localisation rallumée), le message disparaît.
  set(details({ locationOff: true }))
  await expect(page.getByText('Localisation coupée sur son téléphone')).toHaveCount(0, { timeout: 8_000 })
  await expect(page.getByRole('status').filter({ hasText: 'Position -18,91456, 47,53123' })).toBeVisible()
})

test('localisation inconnue (coque antérieure) ou allumée, sans position : « en attente » comme avant', async ({ page }) => {
  const { set } = await setup(page, { alert: details({ position: null, locationOff: null }) })
  await page.goto(`/espace/sos/${SOS_ID}`)
  await expect(page.getByText('Position en attente du téléphone…')).toBeVisible()
  set(details({ position: null, locationOff: false }))
  await page.waitForTimeout(3_500)
  await expect(page.getByText('Position en attente du téléphone…')).toBeVisible()
  await expect(page.getByText('Localisation coupée sur son téléphone')).toHaveCount(0)
})

test('localisation coupée après quelques positions : plus de 2 min sans relevé, l’écran dit « Localisation coupée », pas « ne répond plus »', async ({ page }) => {
  const old = { lat: -18.914561, lng: 47.531234, accuracyM: 15, recordedAt: new Date(Date.now() - 3 * 60_000).toISOString() }
  await setup(page, { alert: details({ position: old, locationOff: true }) })
  await page.goto(`/espace/sos/${SOS_ID}`)
  await expect(page.getByRole('status').filter({ hasText: 'Localisation coupée sur son téléphone' })).toContainText('Appelez Fy.')
  await expect(page.getByText('Le téléphone de Fy ne répond plus')).toHaveCount(0)
})
