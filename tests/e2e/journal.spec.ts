import { expect, test } from '@playwright/test'
import { FAMILY, mockApi, USER } from './mock'

// Filtre par la feuille de choix (02/12/2026), qui porte aussi les nombres du jour ; plus de tuiles.
const option = (page: import('@playwright/test').Page, label: RegExp) => page.getByRole('dialog', { name: 'Filtrer le journal' }).locator('.option').filter({ has: page.locator('.name', { hasText: label }) })
async function counts(page: import('@playwright/test').Page) {
  await page.getByRole('button', { name: /^Afficher : .*Changer le filtre/ }).click()
  const texts = await page.getByRole('dialog', { name: 'Filtrer le journal' }).locator('.option').allInnerTexts()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  return texts.map((x) => x.replace(/\s+/g, ' ').trim())
}
async function filterTo(page: import('@playwright/test').Page, label: string) {
  await page.getByRole('button', { name: /^Afficher : .*Changer le filtre/ }).click()
  await page.getByRole('dialog', { name: 'Filtrer le journal' }).getByRole('button', { name: new RegExp(`^${label}( \\d+)?$`) }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
}
const me = { 'GET /api/auth/me': () => ({ body: { user: USER } }), 'GET /api/auth/mfa/status': () => ({ body: { challenge: null } }) }
const FY = { id: '6f1c2b1e-0000-4000-8000-000000000101', firstName: 'Fy', avatarColor: 'yellow', createdAt: '2026-11-10T10:00:00Z', parentCodeSetAt: null, remoteUnlockUntil: null, phoneLastSeenAt: null, sosSiren: false }
// Heure figée à midi à Antananarivo : groupes par jour indépendants de l'heure d'exécution.
const NOW = new Date('2026-11-18T09:00:00Z')
const now = NOW.getTime()
const ago = (h: number) => new Date(now - h * 3_600_000).toISOString()
const ITEMS = [
  { id: '6f1c2b1e-0000-4000-8000-000000000401', kind: 'call_blocked', at: ago(0.1), contactId: null, name: null, phone: '+261329876543', durationS: null },
  { id: '6f1c2b1e-0000-4000-8000-000000000402', kind: 'call_blocked', at: ago(0.2), contactId: null, name: null, phone: null, durationS: null },
  { id: '6f1c2b1e-0000-4000-8000-000000000403', kind: 'call_in', at: ago(1), contactId: 'c1', name: 'Maman', phone: '+261341234567', durationS: 134 }
]
// Événement d'hier : renvoyé par le serveur quand aucun jour n'est demandé (accueil), jamais dans
// « Aujourd'hui » (NAR-244).
const YESTERDAY = { id: '6f1c2b1e-0000-4000-8000-000000000408', kind: 'call_in', at: ago(26), contactId: 'c1', name: 'Mamie', phone: '+261341234568', durationS: 20 }
// Jour d'un événement à Madagascar (UTC+3), comme le serveur pour ?day= (NAR-233).
const dayOf = (iso: string) => new Date(Date.parse(iso) + 3 * 3_600_000).toISOString().slice(0, 10)

function journalApi(role = 'owner') {
  const queries: string[] = []
  const days: string[] = []
  const added: unknown[] = []
  const contactList: { id: string, childId: string, name: string, phone: string, position: number, avatarColor: string, memberUserId: null, memberRole: null }[] = []
  return {
    queries,
    days,
    added,
    handlers: {
      ...me,
      'GET /api/families/me': () => ({ body: { ...FAMILY, role } }),
      'GET /api/children': () => ({ body: [FY] }),
      [`GET /api/children/${FY.id}/contacts`]: () => ({ body: { version: 1, max: 6, country: 'MG', contacts: contactList } }),
      [`POST /api/children/${FY.id}/contacts`]: (req: { postDataJSON(): { name: string, phone: string } }) => {
        const body = req.postDataJSON()
        added.push(body)
        const c = { id: `6f1c2b1e-0000-4000-8000-0000000002${String(contactList.length).padStart(2, '0')}`, childId: FY.id, name: body.name, phone: body.phone, position: contactList.length + 1, avatarColor: 'blue', memberUserId: null, memberRole: null }
        contactList.push(c)
        return { status: 201, body: c }
      },
      [`GET /api/children/${FY.id}/journal`]: (req: { url(): string }) => {
        const kind = new URL(req.url()).searchParams.get('kind')
        const day = new URL(req.url()).searchParams.get('day')
        queries.push(kind ?? '')
        days.push(day ?? '')
        const wanted = day === 'today' ? dayOf(NOW.toISOString()) : day
        const kept = [...ITEMS, YESTERDAY].filter((i) => (wanted ? dayOf(i.at) === wanted : true))
        const items = kind === 'blocked' ? kept.filter((i) => i.kind === 'call_blocked') : kind === 'calls' ? kept.filter((i) => i.kind === 'call_in') : kept
        const counts = new URL(req.url()).searchParams.get('counts') === '1'
        return { body: { items, next: null, ...(counts ? { today: { calls: 0, blocked: 2, messages: 0, unlocks: 0, sos: 0 } } : {}) } }
      }
    }
  }
}

test('journal : un jour, résumé et compteur « Bloqués », filtres, « Autoriser » dans la ligne et « Autoriser ce numéro ? »', async ({ page }) => {
  await page.clock.setFixedTime(NOW)
  const api = journalApi()
  await mockApi(page, api.handlers)
  await page.goto('/espace/journal')
  // Un seul jour (NAR-233) : aujourd'hui à l'ouverture, nommé par le sélecteur et la liste.
  // Carte semaine (« Journal plus vivant », NAR-290) : le jour affiché pressé ; chronologie racontée en une seule
  // liste, nommée par le jour (canvas, board 02, NAR-294).
  await expect(page.getByRole('list', { name: 'Jours de la semaine' }).getByRole('button', { pressed: true })).toHaveAccessibleName(/18 novembre/)
  await expect(page.getByRole('list', { name: 'Aujourd’hui', exact: true })).toBeVisible()
  // Aujourd'hui : « today », décidé par le serveur (horloge du téléphone jamais crue) ; hier n'y est
  // jamais (NAR-244).
  expect(api.days.every((d) => d === 'today')).toBe(true)
  await expect(page.getByText('Mamie a appelé Fy')).toHaveCount(0)
  // Lignes racontées : « Maman a appelé Fy · 2 min de discussion » ; numéro masqué bloqué, sans « Autoriser ».
  const maman = page.getByText('Maman a appelé Fy')
  await expect(maman).toBeVisible()
  await expect(page.locator('li.story').filter({ has: maman })).toContainText('2 min de discussion')
  const hidden = page.locator('li.story').filter({ hasText: 'numéro masqué' })
  await expect(hidden).toContainText('Numéro inconnu bloqué')
  await expect(hidden.getByRole('button')).toHaveCount(0)

  // Résumé du jour (board 02) : une phrase tirée des nombres, trois compteurs qui filtrent la chronologie.
  const summary = page.getByRole('region', { name: 'Une journée calme, 2 appels inconnus bloqués' })
  await expect(summary).toBeVisible()
  const blockedCounter = summary.getByRole('button', { name: /^2 bloqués · / })
  await expect(summary.getByRole('button')).toHaveCount(3)
  await expect(blockedCounter).toHaveAttribute('aria-pressed', 'false')
  await blockedCounter.click()
  await expect(blockedCounter).toHaveAttribute('aria-pressed', 'true')
  await expect(maman).toHaveCount(0)
  expect(api.queries).toContain('blocked')
  await expect(page.getByRole('button', { name: /^Afficher : Appels bloqués\. Changer le filtre/ })).toBeVisible()
  // Second toucher : retour à « Tout ».
  await blockedCounter.click()
  await expect(blockedCounter).toHaveAttribute('aria-pressed', 'false')
  await expect(maman).toBeVisible()
  api.queries.length = 0
  // Filtre (02/12/2026) : « Afficher : Tout ▾ » ouvre une feuille de choix, avec le nombre du jour.
  const pick = page.getByRole('button', { name: /^Afficher : Tout\. Changer le filtre/ })
  await expect(pick).toHaveAttribute('aria-haspopup', 'dialog')
  await pick.click()
  const sheet = page.getByRole('dialog', { name: 'Filtrer le journal' })
  // « Tous les filtres » : vue d'ensemble, ce qui demande votre attention, activité.
  await expect(sheet.locator('.option')).toHaveText([/^Tout\s*2$/, /^SOS\s*0$/, /^Sorties du verrou\s*0$/, /^Appels\s*0$/, /^Messages\s*0$/, /^Appels bloqués\s*2$/])
  await expect(sheet.locator('.group-title')).toHaveText(['Vue d’ensemble', 'Demande votre attention', 'Activité'])
  await expect(sheet.getByRole('button', { name: /^Tout/ })).toHaveAttribute('aria-pressed', 'true')
  // Enfant et jour en sous-titre (NAR-266) ; bloqués signalés dès 1 ; leur nombre en pastille sur le
  // bouton (« Tout · 2 événements »), dit aussi dans son nom.
  await expect(sheet.locator('.subtitle')).toHaveText('Fy · aujourd’hui, 18 novembre')
  await expect(sheet.locator('.option.blocked .count')).toHaveClass(/\balert\b/)
  await expect(sheet.locator('.option.calls .count')).not.toHaveClass(/\balert\b/)
  await expect(pick).toContainText('Filtrer')
  await expect(pick).toHaveAccessibleName(/\(appels bloqués ou SOS ce jour-là\)$/)
  await sheet.getByRole('button', { name: /^Appels bloqués/ }).click()
  await expect(sheet).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Afficher : Appels bloqués\. Changer le filtre/ })).toBeFocused()
  await expect(maman).toHaveCount(0)
  expect(api.queries).toContain('blocked')
  // Nombres gardés après le filtre (pas redemandés) ; filtre annoncé.
  expect(await counts(page)).toContain('Appels bloqués 2')
  await expect(page.getByRole('status').filter({ hasText: 'Filtre : Appels bloqués' })).toHaveClass(/visually-hidden/)
  // Retour à « Tout » par la feuille ; Échap la ferme sans rien changer.
  await page.getByRole('button', { name: /^Afficher : Appels bloqués/ }).click()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(maman).toHaveCount(0)
  await filterTo(page, 'Tout')
  await expect(maman).toBeVisible()
  await filterTo(page, 'Appels bloqués')
  await expect(maman).toHaveCount(0)

  // Board 02 : plus de bloc « À traiter » ; le numéro complet bloqué reste dans la chronologie, à son heure,
  // avec « Autoriser » dans sa ligne ; le numéro masqué n'en a pas.
  await filterTo(page, 'Tout')
  const blockedRow = page.locator('li.story').filter({ hasText: '+261 32 98 765 43' })
  await expect(blockedRow).toContainText('Numéro inconnu bloqué')
  await expect(blockedRow.locator('time')).toHaveText('11:54')
  await expect(page.getByRole('button', { name: /^Autoriser/ })).toHaveCount(1)
  await blockedRow.getByRole('button', { name: 'Autoriser +261 32 98 765 43' }).click()
  const allow = page.getByRole('dialog', { name: 'Autoriser ce numéro ?' })
  // Board 28 : le numéro en tête, quand il a essayé, puis la place qu'il prendra dans le cercle.
  await expect(allow).toContainText('+261 32 98 765 43')
  await expect(allow).toContainText('A essayé d’appeler Fy à 11:54')
  await expect(allow).toContainText('1er contact sur 6, appelé en dernier en cas de SOS')
  // Nom obligatoire : rien n'est envoyé sans lui.
  await allow.getByRole('button', { name: 'Autoriser' }).click()
  await expect(allow.getByLabel('C’est qui ?')).toHaveAttribute('aria-invalid', 'true')
  expect(api.added).toEqual([])
  await allow.getByLabel('C’est qui ?').fill('  Tonton  ')
  await allow.getByRole('button', { name: 'Autoriser' }).click()
  await expect(allow).toHaveCount(0)
  expect(api.added).toEqual([{ name: 'Tonton', phone: '+261329876543' }])
  // Devenu un contact : la ligne reste (c'est l'historique) mais perd « Autoriser », c'est annoncé ; le focus
  // passe au titre « Chronologie ».
  await expect(blockedRow).toBeVisible()
  await expect(page.getByRole('button', { name: /^Autoriser/ })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Chronologie' })).toBeFocused()
  await expect(page.getByRole('status').filter({ hasText: '+261 32 98 765 43 est autorisé.' })).toHaveCount(1)
})

test('journal : un contact (member) ne voit pas « Autoriser »', async ({ page }) => {
  await page.clock.setFixedTime(NOW)
  await mockApi(page, journalApi('member').handlers)
  await page.goto('/espace/journal')
  await expect(page.getByText('numéro masqué', { exact: true })).toBeVisible()
  // Le numéro bloqué est dans la chronologie, sans « Autoriser » dans sa ligne.
  await expect(page.getByText('+261 32 98 765 43')).toBeVisible()
  await expect(page.getByRole('button', { name: /^Autoriser/ })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Autoriser ce numéro' })).toHaveCount(0)
})

test('filtre : bouton et feuille de choix sans rien de coupé sur un petit écran (320 px)', async ({ page }) => {
  await page.clock.setFixedTime(NOW)
  await page.setViewportSize({ width: 320, height: 700 })
  await mockApi(page, journalApi().handlers)
  await page.goto('/espace/journal')
  const pick = await page.getByRole('button', { name: /^Afficher : / }).boundingBox()
  expect(pick!.height).toBeGreaterThanOrEqual(48)
  await page.getByRole('button', { name: /^Afficher : / }).click()
  for (const label of ['Appels', 'Appels bloqués', 'Messages', 'Sorties du verrou']) {
    const one = option(page, new RegExp(`^${label}$`))
    await expect(one).toBeVisible()
    const box = await one.boundingBox()
    expect(box!.x).toBeGreaterThanOrEqual(0)
    expect(box!.x + box!.width).toBeLessThanOrEqual(320)
    expect(box!.height).toBeGreaterThanOrEqual(48)
  }
  await page.keyboard.press('Escape')
  const allow = await page.getByRole('button', { name: /^Autoriser/ }).boundingBox()
  expect(allow!.x + allow!.width).toBeLessThanOrEqual(320)
  // Aucun défilement horizontal de la page.
  expect(await page.evaluate(() => document.scrollingElement!.scrollWidth <= document.scrollingElement!.clientWidth)).toBe(true)
})

// NAR-231, refonte NAR-294 (board 02) : à 360 px (et 320), le numéro d'un appel bloqué tient sur une ligne
// dans sa ligne de chronologie ; « Autoriser » reste dans l'écran, sans recouvrir le numéro.
for (const width of [360, 320]) {
  test(`appel bloqué à ${width} px : numéro sur une seule ligne, « Autoriser » dans la ligne`, async ({ page }) => {
    await page.clock.setFixedTime(NOW)
    await page.setViewportSize({ width, height: 800 })
    await mockApi(page, journalApi().handlers)
    await page.goto('/espace/journal')
    const row = page.locator('li.story').filter({ hasText: '+261 32 98 765 43' })
    const number = row.getByText('+261 32 98 765 43', { exact: true })
    await expect(number).toBeVisible()
    // Mesures après l'entrée animée des lignes (léger zoom).
    await row.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)))
    const lineHeight = await number.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight))
    const nb = (await number.boundingBox())!
    expect(nb.height).toBeLessThan(lineHeight * 1.5)
    expect(nb.x + nb.width).toBeLessThanOrEqual(width - 16)
    const allow = (await row.getByRole('button', { name: /^Autoriser/ }).boundingBox())!
    expect(allow.x + allow.width).toBeLessThanOrEqual(width - 16)
    // Ni recouvrement : à droite du numéro, ou dessous.
    expect(allow.x >= nb.x + nb.width || allow.y >= nb.y + nb.height).toBe(true)
    expect(allow.height).toBeGreaterThanOrEqual(48)
    expect(await page.evaluate(() => document.scrollingElement!.scrollWidth <= document.scrollingElement!.clientWidth)).toBe(true)
  })
}

test('contact bloqué pendant une plage « école » (NAR-176) : nommé, sans « Autoriser ce numéro »', async ({ page }) => {
  await page.clock.setFixedTime(NOW)
  const item = { id: '6f1c2b1e-0000-4000-8000-000000000409', kind: 'call_blocked', at: ago(0.1), contactId: '6f1c2b1e-0000-4000-8000-000000000203', name: 'Mamie', phone: '+261321234567', durationS: null }
  await mockApi(page, {
    ...me,
    'GET /api/families/me': () => ({ body: FAMILY }),
    'GET /api/children': () => ({ body: [FY] }),
    [`GET /api/children/${FY.id}/journal`]: () => ({ body: { items: [item], next: null, today: { calls: 0, blocked: 1, messages: 0, unlocks: 0 } } })
  })
  await page.goto('/espace/journal')
  await expect(page.getByText('Appel de Mamie bloqué')).toBeVisible()
  await expect(page.getByText('pendant une plage horaire · n’a pas sonné')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Autoriser ce numéro' })).toHaveCount(0)
})

test('appel laissé passer par la fenêtre des secours (NAR-196) : marqué, numéro masqué nommé, sans « Autoriser »', async ({ page }) => {
  await page.clock.setFixedTime(NOW)
  const items = [
    { id: '6f1c2b1e-0000-4000-8000-000000000410', kind: 'call_in', at: ago(0.1), contactId: null, name: null, phone: '+261329876543', durationS: 95, emergencyWindow: true },
    { id: '6f1c2b1e-0000-4000-8000-000000000411', kind: 'call_in', at: ago(0.2), contactId: null, name: null, phone: null, durationS: null, emergencyWindow: true }
  ]
  await mockApi(page, {
    ...me,
    'GET /api/families/me': () => ({ body: FAMILY }),
    'GET /api/children': () => ({ body: [FY] }),
    [`GET /api/children/${FY.id}/journal`]: () => ({ body: { items, next: null, today: { calls: 2, blocked: 0, messages: 0, unlocks: 0 } } })
  })
  await page.goto('/espace/journal')
  await expect(page.getByText('Appel de numéro masqué')).toBeVisible()
  await expect(page.getByText('laissé passer : appel aux secours dans les 30 min · Décroché · 1 min 35 s')).toBeVisible()
  await expect(page.getByText('laissé passer : appel aux secours dans les 30 min', { exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Autoriser ce numéro' })).toHaveCount(0)
})

// NAR-231 : une icône par tuile ; « Aujourd'hui » défile dans sa carte, les jours suivants restent après.
test('défilement seulement quand le journal dépasse l’écran ; nombres du jour dans la feuille du filtre', async ({ page }) => {
  await page.clock.setFixedTime(NOW)
  await page.setViewportSize({ width: 360, height: 800 })
  // Peu de lignes : la liste ne défile pas (la page, avec la semaine et l'activité, peut défiler).
  const short = journalApi()
  await mockApi(page, short.handlers)
  await page.goto('/espace/journal')
  const today = page.locator('div.days')
  await expect(today.locator('li').first()).toBeVisible()
  // Lignes entrées en glissant (board 02, NAR-294) : mesure une fois l'animation finie.
  const settled = () => today.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)))
  await settled()
  expect(await today.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1)

  // Beaucoup de lignes : la liste garde sa hauteur naturelle, seule la page défile.
  const many = Array.from({ length: 30 }, (_, n) => ({
    id: `6f1c2b1e-0000-4000-8000-0000000005${String(n).padStart(2, '0')}`, kind: 'call_in', at: ago(0.01 * (n + 1)), contactId: 'c1', name: 'Maman', phone: '+261341234567', durationS: 60
  }))
  const api = journalApi()
  api.handlers[`GET /api/children/${FY.id}/journal`] = () => ({ body: { items: [...many, ITEMS[2]], next: null, today: { calls: 30, blocked: 0, messages: 0, unlocks: 0 } } })
  await mockApi(page, api.handlers)
  await page.reload()
  // Nombres du jour dans la feuille du filtre (« Tout », puis ce qui demande votre attention).
  expect((await counts(page)).slice(0, 3)).toEqual(['Tout 30', 'SOS 0', 'Sorties du verrou 0'])
  await expect(today.locator('li')).toHaveCount(31)
  await settled()
  expect(await today.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1)
  expect(await page.evaluate(() => document.scrollingElement!.scrollHeight)).toBeGreaterThan(800)
  // Page au bout : la dernière ligne reste au-dessus de la barre d'onglets.
  await page.evaluate(() => window.scrollTo(0, document.scrollingElement!.scrollHeight))
  const last = await today.locator('li').last().boundingBox()
  const bar = await page.getByRole('navigation').last().boundingBox()
  expect(last!.y + last!.height).toBeLessThanOrEqual(bar!.y)
  // Filtre choisi : nommé sur le bouton, teinté.
  await page.evaluate(() => window.scrollTo(0, 0))
  await filterTo(page, 'Appels')
  await expect(page.getByRole('button', { name: /^Afficher : Appels/ })).toHaveClass(/\bactive\b/)
})

// NAR-233, refonte NAR-290 (« Journal plus vivant ») puis NAR-294 (boards 02 et 27) : carte semaine (7 jours, jamais
// demain) ; la date de l'en-tête ouvre la feuille « Choisir une date » (titre = le mois, résumé du mois, cases teintées,
// dernier SOS du mois, 90 jours, « Revenir à aujourd'hui ») ; liste et nombres sont ceux du jour choisi.
test('carte semaine et calendrier : jour choisi, bornes, dernier SOS du mois, retour à aujourd’hui', async ({ page }) => {
  await page.clock.setFixedTime(NOW)
  await page.setViewportSize({ width: 360, height: 800 })
  const yesterdayItem = { id: '6f1c2b1e-0000-4000-8000-000000000409', kind: 'call_out', at: ago(24), contactId: 'c1', name: 'Papa', phone: '+261331234567', durationS: 30 }
  const days: string[] = []
  const api = journalApi()
  api.handlers[`GET /api/children/${FY.id}/journal`] = (req: { url(): string }) => {
    const day = new URL(req.url()).searchParams.get('day') ?? ''
    days.push(day)
    const wanted = day === 'today' ? '2026-11-18' : day
    const items = [...ITEMS, yesterdayItem].filter((i) => !wanted || dayOf(i.at) === wanted)
    return { body: { items, next: null, today: { calls: items.filter((i) => i.kind !== 'call_blocked').length, blocked: items.filter((i) => i.kind === 'call_blocked').length, messages: 0, unlocks: 0 } } }
  }
  // Jeudi 5 novembre : un SOS, hors de la semaine affichée.
  api.handlers[`GET /api/children/${FY.id}/journal/days`] = () => ({ body: { days: [{ day: '2026-11-05', sos: true }, { day: '2026-11-17', sos: false }, { day: '2026-11-18', sos: false }] } })
  await mockApi(page, api.handlers)
  await page.goto('/espace/journal')
  // Mercredi 18 novembre : la semaine du lundi 16 au dimanche 22 (maquette du 12/12/2026), jours à venir désactivés.
  const week = page.getByRole('list', { name: 'Jours de la semaine' }).getByRole('button')
  await expect(week).toHaveCount(7)
  await expect(week.first()).toHaveAccessibleName(/16 novembre/)
  await expect(week.last()).toHaveAccessibleName(/22 novembre/)
  await expect(week.last()).toBeDisabled()
  await expect(week.nth(2)).toHaveAccessibleName(/18 novembre/)
  await expect(week.nth(2)).toHaveAttribute('aria-pressed', 'true')
  await expect(week.nth(2)).toHaveClass(/\btoday\b/)
  await expect(page.locator('.week-of')).toHaveText('Semaine du 16 novembre')
  expect((await week.first().boundingBox())!.height).toBeGreaterThanOrEqual(48)
  // Point d'activité sous les jours rendus par le serveur.
  await expect(page.locator('.days li').first()).toBeVisible()
  await expect(page.locator('.week .day .mark.on')).toHaveCount(2)
  // Plus de flèches de semaine ni de bouton calendrier dans la carte : le mois y reste, pour les lecteurs d'écran.
  await expect(page.getByRole('region', { name: 'Jour affiché' }).getByRole('heading', { name: 'Novembre 2026' })).toHaveClass(/visually-hidden/)
  // Les 7 jours et « Voir le mois », qui ouvre le calendrier.
  await expect(page.getByRole('region', { name: 'Jour affiché' }).getByRole('button')).toHaveCount(8)
  await expect(page.getByRole('region', { name: 'Jour affiché' }).getByRole('button', { name: 'Voir le mois' })).toHaveAttribute('aria-haspopup', 'dialog')
  await expect(page.getByText('Fy a appelé Papa')).toHaveCount(0)

  await page.getByRole('button', { name: /17 novembre/ }).click()
  await expect(page.getByText('Fy a appelé Papa')).toBeVisible()
  await expect(page.getByText('Maman a appelé Fy')).toHaveCount(0)
  await expect(page.getByRole('list', { name: 'Hier', exact: true })).toBeVisible()
  expect(await counts(page)).toContain('Appels 1')
  expect(days).toContain('2026-11-17')

  // Calendrier, ouvert par la date de l'en-tête : novembre, jours actifs et SOS du mois, cases teintées ; jours
  // d'après aujourd'hui et d'avant 90 jours désactivés ; « Revenir à aujourd'hui ».
  const opener = page.getByRole('button', { name: /^Mardi 17 novembre · Calendrier$/ })
  await expect(opener).toHaveAttribute('aria-haspopup', 'dialog')
  await opener.click()
  const cal = page.getByRole('dialog', { name: 'Choisir une date' })
  await expect(cal.getByRole('heading', { name: 'Novembre 2026' })).toBeVisible()
  await expect(cal).toContainText('3 jours actifs · 1 SOS')
  await expect(cal.getByRole('button', { name: /17 novembre/ })).toHaveAttribute('aria-pressed', 'true')
  await expect(cal.getByRole('button', { name: /\b5 novembre/ })).toHaveClass(/\bsos\b/)
  await expect(cal.getByRole('button', { name: /16 novembre/ })).toHaveClass(/\bcalm\b/)
  // Bug du 12/12/2026 : un seul jour paraît choisi (les jours actifs ne prennent pas le vert foncé), le résumé n'est
  // pas répété, aujourd'hui est cerclé.
  await expect(cal.locator('.cell.picked')).toHaveCount(1)
  await expect(cal.locator('.cell.active:not(.picked)')).not.toHaveCount(0)
  await expect(cal.locator('.cell.active:not(.picked)[aria-pressed="true"]')).toHaveCount(0)
  expect((await cal.textContent())!.split('3 jours actifs · 1 SOS').length - 1).toBe(1)
  await expect(cal.getByRole('button', { name: /18 novembre/ })).toHaveClass(/\btoday\b/)
  await expect(cal.getByRole('button', { name: /19 novembre/ })).toBeDisabled()
  await expect(cal.getByRole('button', { name: 'Mois suivant' })).toBeDisabled()
  await cal.getByRole('button', { name: /10 novembre/ }).click()
  await expect(cal).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Journée calme pour Fy' })).toBeVisible()
  await expect(page.getByText('Aucun appel, message ni alerte ce jour-là.')).toBeVisible()
  // Raccourci vers le dernier SOS du mois.
  await page.getByRole('button', { name: /· Calendrier$/ }).click()
  await cal.getByRole('button', { name: /^Jeudi 5 · SOS/ }).click()
  await expect(cal).toHaveCount(0)
  await expect.poll(() => days.at(-1)).toBe('2026-11-05')
  await page.getByRole('button', { name: /· Calendrier$/ }).click()
  for (let k = 0; k < 3; k++) await cal.getByRole('button', { name: 'Mois précédent' }).click()
  await expect(cal).toContainText('Août 2026')
  await expect(cal.getByRole('button', { name: 'Mois précédent' })).toBeDisabled()
  await expect(cal.getByRole('button', { name: /20 août/ })).toBeDisabled()
  await expect(cal.getByRole('button', { name: /21 août/ })).toBeEnabled()
  await cal.getByRole('button', { name: 'Revenir à aujourd’hui' }).click()
  await expect(page.getByText('Maman a appelé Fy')).toBeVisible()
  expect(days.at(-1)).toBe('today')
})

// Revue NAR-233 : passé minuit, l'écran resté ouvert suit le nouveau jour.
test('carte semaine : minuit passé, aujourd’hui suit', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-11-18T20:58:00Z') }) // 23:58 à Antananarivo
  const api = journalApi()
  await mockApi(page, api.handlers)
  await page.goto('/espace/journal')
  const week = page.getByRole('list', { name: 'Jours de la semaine' }).getByRole('button')
  const pressed = page.getByRole('list', { name: 'Jours de la semaine' }).getByRole('button', { pressed: true })
  await expect(pressed).toHaveAccessibleName(/18 novembre/)
  await expect(week.nth(3)).toBeDisabled()
  const before = api.days.length
  await page.clock.runFor(3 * 60_000)
  await expect(pressed).toHaveAccessibleName(/19 novembre/)
  await expect(week.nth(3)).toBeEnabled()
  await expect(page.locator('.head-day')).toHaveText('Jeudi 19 novembre')
  // Aujourd'hui relu au serveur (toujours « today »).
  await expect.poll(() => api.days.length).toBeGreaterThan(before)
  expect(api.days.at(-1)).toBe('today')
})

// NAR-244 (revue) : « Voir plus » redemande la date rendue par le serveur, jamais « today » : passé
// minuit, « today » serait un autre jour et la fin de la journée affichée serait perdue.
test('« Voir plus » : la date retenue par le serveur, jamais « today » de nouveau', async ({ page }) => {
  await page.clock.setFixedTime(NOW)
  const asked: string[] = []
  const api = journalApi()
  api.handlers[`GET /api/children/${FY.id}/journal`] = (req: { url(): string }) => {
    const u = new URL(req.url())
    asked.push(`${u.searchParams.get('day') ?? ''}|${u.searchParams.get('before') ? 'suite' : 'début'}`)
    if (u.searchParams.get('before')) return { body: { items: [ITEMS[2]], next: null, day: '2026-11-18' } }
    return { body: { items: ITEMS.slice(0, 2), next: `${ITEMS[1].at}_${ITEMS[1].id}`, day: '2026-11-18', today: { calls: 1, blocked: 2, messages: 0, unlocks: 0 } } }
  }
  await mockApi(page, api.handlers)
  await page.goto('/espace/journal')
  await page.getByRole('button', { name: 'Voir plus' }).click()
  await expect(page.getByText('Maman a appelé Fy')).toBeVisible()
  expect(asked[0]).toBe('today|début')
  expect(asked.filter((a) => a.endsWith('suite'))).toEqual(['2026-11-18|suite'])
})

// NAR-253 : sortie du verrou encore ouverte, visible dès son ouverture.
test('sortie du verrou en cours : « en cours, jusqu’à 12:10 », comptée dans les tuiles du jour', async ({ page }) => {
  await page.clock.setFixedTime(NOW)
  const open = { id: '6f1c2b1e-0000-4000-8000-000000000409', kind: 'unlock', at: ago(5 / 60), source: 'remote', durationS: null, ongoing: true, until: new Date(now + 10 * 60_000).toISOString() }
  await mockApi(page, {
    ...me,
    'GET /api/families/me': () => ({ body: FAMILY }),
    'GET /api/children': () => ({ body: [FY] }),
    [`GET /api/children/${FY.id}/contacts`]: () => ({ body: { version: 1, max: 6, country: 'MG', contacts: [] } }),
    [`GET /api/children/${FY.id}/journal`]: () => ({ body: { items: [open, ...ITEMS], next: null, today: { calls: 1, blocked: 2, messages: 0, unlocks: 1 } } })
  })
  await page.goto('/espace/journal')
  const row = page.getByRole('listitem').filter({ hasText: 'Sortie du verrou' })
  await expect(row).toContainText('À distance · en cours, jusqu’à 12:10')
  await expect(row.locator('time')).toHaveText('11:55')
  expect(await counts(page)).toContain('Sorties du verrou 1')
})

// NAR-252 : SOS au journal (issue, filtre, tuile du jour, ouverture de l'alerte).
test('SOS au journal : issue de chaque alerte, tuile « SOS » en tête, filtre, la ligne ouvre l’alerte', async ({ page }) => {
  await page.clock.setFixedTime(NOW)
  const SOS = [
    { id: '6f1c2b1e-0000-4000-8000-0000000005a1', kind: 'sos', at: ago(0.05), status: 'handled', handledBy: 'Maman', handledAt: new Date(now - 60_000).toISOString() },
    { id: '6f1c2b1e-0000-4000-8000-0000000005a2', kind: 'sos', at: ago(0.5), status: 'cancelled', handledBy: null, handledAt: null },
    { id: '6f1c2b1e-0000-4000-8000-0000000005a3', kind: 'sos', at: ago(2), status: 'ended', handledBy: null, handledAt: null }
  ]
  const kinds: string[] = []
  await mockApi(page, {
    ...me,
    'GET /api/families/me': () => ({ body: FAMILY }),
    'GET /api/children': () => ({ body: [FY] }),
    [`GET /api/children/${FY.id}/contacts`]: () => ({ body: { version: 1, max: 6, country: 'MG', contacts: [] } }),
    [`GET /api/children/${FY.id}/journal`]: (req: { url(): string }) => {
      const kind = new URL(req.url()).searchParams.get('kind') ?? 'all'
      kinds.push(kind)
      const items = kind === 'sos' ? SOS : [SOS[0], ...ITEMS, SOS[1], SOS[2]].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
      return { body: { items, next: null, today: { calls: 1, blocked: 2, messages: 0, unlocks: 0, sos: 2 } } }
    },
    [`GET /api/sos/${SOS[0].id}`]: () => ({ body: { ...SOS[0], childId: FY.id, startedAt: SOS[0].at, endsAt: new Date(now + 600_000).toISOString(), cancelledAt: null, handledBy: { name: 'Maman', isMe: false }, position: null, events: [] } }),
    [`POST /api/sos/${SOS[0].id}/seen`]: () => ({ body: { ...SOS[0], childId: FY.id, startedAt: SOS[0].at, endsAt: new Date(now + 600_000).toISOString(), cancelledAt: null, handledBy: { name: 'Maman', isMe: false }, position: null, events: [] } })
  })
  await page.goto('/espace/journal')
  await expect(page.getByRole('link', { name: 'Voir l’alerte SOS de Fy à 11:57' })).toBeVisible()
  // Heure à gauche (NAR-266) : les lignes SOS repérées par leur classe.
  const rows = page.locator('li.item.sos')
  await expect(rows).toHaveCount(3)
  await expect(rows.nth(0)).toContainText('Maman a pris en charge à 11:59')
  await expect(rows.nth(1)).toContainText('Annulé par Fy')
  await expect(rows.nth(2)).toContainText('Personne ne l’a pris en charge')
  // « SOS » en tête des choix (après « Tout »), avec le nombre du jour ; il filtre.
  expect((await counts(page)).slice(1, 2)).toEqual(['SOS 2'])
  await filterTo(page, 'SOS')
  await expect.poll(() => kinds.at(-1)).toBe('sos')
  await expect(page.getByText('Maman a appelé Fy')).toHaveCount(0)
  // La ligne entière ouvre l'écran de l'alerte.
  await rows.nth(0).click({ position: { x: 200, y: 10 } })
  await expect(page).toHaveURL(new RegExp(`/espace/sos/${SOS[0].id}$`))
  // Retour (11/12/2026) : vers le journal, avec le filtre choisi ; un autre écran remet « Tout ».
  await page.getByRole('link', { name: 'Retour au journal' }).click()
  await expect(page).toHaveURL(/\/espace\/journal$/)
  await expect(page.getByRole('button', { name: /^Afficher : SOS/ })).toBeVisible()
  await expect(page.getByText('Maman a appelé Fy')).toHaveCount(0)
  await page.getByRole('navigation', { name: 'Navigation principale' }).getByRole('link', { name: 'Accueil' }).click()
  await page.getByRole('navigation', { name: 'Navigation principale' }).getByRole('link', { name: 'Journal' }).click()
  await expect(page.getByRole('button', { name: /^Afficher : Tout/ })).toBeVisible()
})

// NAR-256 : SOS resté hors ligne (déroulé du SOS natif sans alerte en ligne) au journal et ouvert seul.
test('SOS sans Internet : issue au journal, la ligne ouvre le déroulé (SMS, appels), sans position', async ({ page }) => {
  await page.clock.setFixedTime(NOW)
  const RUN = { id: '6f1c2b1e-0000-4000-8000-0000000005b1', kind: 'sos', at: ago(1), offline: true, outcome: 'answered', answeredBy: 'Maman' }
  const queries: string[] = []
  await mockApi(page, {
    ...me,
    'GET /api/families/me': () => ({ body: FAMILY }),
    'GET /api/children': () => ({ body: [FY] }),
    [`GET /api/children/${FY.id}/contacts`]: () => ({ body: { version: 1, max: 6, country: 'MG', contacts: [] } }),
    [`GET /api/children/${FY.id}/journal`]: (req: { url(): string }) => {
      queries.push(new URL(req.url()).searchParams.get('include') ?? '')
      return { body: { items: [RUN, ...ITEMS].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)), next: null, today: { calls: 1, blocked: 2, messages: 0, unlocks: 0, sos: 1 } } }
    },
    [`GET /api/sos-runs/${RUN.id}`]: () => ({
      body: {
        id: RUN.id, childId: FY.id, alertId: null, startedAt: RUN.at, outcome: 'answered',
        steps: [
          { atS: 3, kind: 'sms', contact: 'Maman', result: 'sent' },
          { atS: 5, kind: 'call', contact: 'Papa', result: 'noAnswer' },
          { atS: 40, kind: 'call', contact: 'Maman', result: 'answered' }
        ]
      }
    })
  })
  await page.goto('/espace/journal')
  const row = page.getByRole('listitem').filter({ hasText: 'SOS sans Internet' })
  await expect(row).toContainText('Maman a répondu')
  expect(queries[0]).toBe('sos')
  await row.click({ position: { x: 200, y: 10 } })
  await expect(page).toHaveURL(new RegExp(`/espace/journal/sos/${RUN.id}$`))
  await expect(page.getByRole('heading', { name: 'SOS de Fy' })).toBeVisible()
  await expect(page.getByRole('status')).toContainText('Maman a répondu')
  // Board 36 : frise en secondes, SMS regroupés en pastilles cochées, appels nommés avec leur issue.
  await expect(page.getByText('SMS avec sa position')).toBeVisible()
  await expect(page.getByText('Maman ✓')).toBeVisible()
  await expect(page.getByText('Appel à Papa')).toBeVisible()
  await expect(page.getByText('Pas de réponse en 25 s')).toBeVisible()
  await expect(page.getByText('Appel à Maman')).toBeVisible()
  await page.screenshot({ path: 'test-results/nar-256-sos-run.png', fullPage: true })
})
