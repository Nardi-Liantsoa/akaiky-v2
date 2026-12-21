import { expect, test, type Page } from '@playwright/test'

// Écran de l'app enfant (NAR-187) sur le front construit, à 360×640. Le web est toujours
// « parent » (src/lib/appKind.ts) : le pont natif d'Android est simulé ici, avant le
// chargement de l'app (window.androidBridge + window.Capacitor.nativePromise), sans rien
// changer au code de production. API du téléphone simulée, réseau verrouillé.
// NAR187_SHOTS=<dossier> : captures d'écran écrites dans ce dossier.

const API = 'https://akaiky.a-definir.invalid/api'
const TAP_CHILD = 64
const SHOTS = process.env.NAR187_SHOTS

interface Scenario {
  kiosk: { deviceOwner: boolean, armed: boolean, locked: boolean, unlockedUntil?: number, guardEnabled?: boolean, mode?: 'full' | 'partial', pinningEnabled?: boolean }
  // Mode simple (NAR-317) : état des étapes de l'assistant « Protéger ce téléphone ».
  protection?: Record<string, unknown>
  // Résultat de l'épinglage en un appui.
  pinned?: boolean
  screening: { available: boolean, held: boolean, redirectionAvailable?: boolean, redirectionHeld?: boolean }
  // « Tout configurer » (NAR-335) : un passage par appel, dans l'ordre ; `after` fusionné dans l'état des étapes.
  configure?: { items: { id: string, done: boolean }[], touches: number, after: Record<string, unknown>, screening?: Scenario['screening'] }[]
  // « Débloquer Android » (NAR-344) : état fusionné au retour de l'étape `unlock`.
  unlockAfter?: Record<string, unknown>
  // Applications lançables et autorisées (rangée d'icônes, NAR-238).
  apps?: { package: string, label: string }[]
  // État du service SOS une fois lancé (NAR-239) ; avant le lancement : aucun SOS.
  sos?: Record<string, unknown>
  // Son de la sirène (NAR-331) ; absent : coque antérieure (méthodes inconnues), pas de carte.
  sirenSound?: { custom: boolean, title?: string | null, id?: string | null }
  // Sons d'alarme de la liste (NAR-336) ; absent : coque NAR-331 (sélecteur d'Android).
  sirenSounds?: { id: string, title: string }[]
}

const CONTACTS = ['Maman', 'Papa', 'Mamie', 'Tonton'].map((name, i) => ({
  id: `c${i + 1}`, name, phone: `+26134000000${i + 1}`, position: i + 1,
  avatarColor: ['#e9814a', '#3d80d1', '#7b5ccc', '#0b795c'][i], parent: true
}))

// Plage « école » en cours (fuseau UTC) : commencée il y a une heure, finie dans deux.
function schoolNow() {
  const d = new Date()
  const min = d.getUTCHours() * 60 + d.getUTCMinutes()
  return [{ label: 'École', days: 127, startMin: (min + 1380) % 1440, endMin: (min + 120) % 1440 }]
}

async function openChild(page: Page, scenario: Scenario, opts: { school?: boolean, offline?: boolean, locate?: boolean, contacts?: typeof CONTACTS, sosReads?: Record<string, unknown>[] } = {}) {
  const positions: unknown[] = []
  await page.addInitScript((s: Scenario) => {
    const store: Record<string, string> = {
      'capacitor-storage_device-refresh-token': JSON.stringify('rt-test'),
      'capacitor-storage_parent-code': JSON.stringify('pbkdf2-sha256$1000$c2Vs$a2V5'),
      'capacitor-storage_device-country': JSON.stringify('MG')
    }
    // Méthodes natives de SecureStorage seulement (le reste est sa couche JS).
    const secure = ['setSynchronizeKeychain', 'internalGetItem', 'internalSetItem', 'internalRemoveItem', 'internalClearItemsWithPrefix', 'internalGetPrefixedKeys']
    const all = { find: () => ({ name: '*', rtype: 'promise' }) }
    const plugins = ['App', 'StatusBar', 'CapacitorUpdater', 'SecureStorage', 'AkaikyKiosk', 'AkaikyCall', 'AkaikyDevice', 'AkaikySos', 'AkaikyUpdate', 'AkaikyBackground', 'AkaikyLocation']
    const headers = plugins.map((name) => ({ name, methods: name === 'SecureStorage' ? secure.map((m) => ({ name: m, rtype: 'promise' })) : all }))
    const w = window as unknown as Record<string, unknown>
    w.androidBridge = { postMessage() {} }
    w.Capacitor = {
      PluginHeaders: headers,
      // Ordre des appels natifs (abonnements compris) : `nativeLog`.
      nativeCallback: (plugin: string, method: string, o: { eventName?: string } = {}) => {
        ;((w.nativeLog ??= []) as string[]).push(`${plugin}.${method}${o?.eventName ? `:${o.eventName}` : ''}`)
        return 'cb'
      },
      nativePromise: async (plugin: string, method: string, o: Record<string, string> = {}) => {
        const key = `${plugin}.${method}`
        ;((w.nativeLog ??= []) as string[]).push(`${key}${method === 'addListener' && o.eventName ? `:${o.eventName}` : ''}`)
        if (method === 'addListener') return 'cb'
        switch (key) {
          case 'App.getInfo': return { id: 'mg.nosytech.akaiky.enfant', name: 'Akaiky Enfant', build: '1', version: '1.0.0' }
          case 'App.getState': return { isActive: true }
          case 'SecureStorage.internalGetItem': return { data: store[o.prefixedKey] ?? null }
          case 'SecureStorage.internalSetItem': store[o.prefixedKey] = o.data; return {}
          case 'SecureStorage.internalRemoveItem': delete store[o.prefixedKey]; return { success: true }
          case 'SecureStorage.internalGetPrefixedKeys': return { keys: [] }
          case 'AkaikyKiosk.listLaunchableApps': return { apps: (s.apps ?? []).map((a) => ({ ...a, icon: null })) }
          case 'AkaikyKiosk.applyAllowedApps': return { deviceOwner: true, armed: s.kiosk.armed, allowed: [], hidden: 0 }
          case 'AkaikyKiosk.bringToFront': return { brought: false }
          case 'AkaikyKiosk.protection': return { ...s.kiosk, ...s.protection }
          // Réglage ouvert puis refermé sans rien changer : état relu tel quel.
          case 'AkaikyKiosk.openProtectionStep': {
            ;((window as unknown as { steps?: unknown[] }).steps ??= []).push(o)
            if ((o as { step?: string }).step === 'unlock' && s.unlockAfter) s.protection = { ...s.protection, ...s.unlockAfter }
            return { ...s.kiosk, ...s.protection }
          }
          case 'AkaikyKiosk.configureAll': {
            const calls = ((window as unknown as { configureCalls?: unknown[] }).configureCalls ??= [])
            calls.push(o)
            const run = s.configure?.shift()
            if (!run) throw new Error('unexpected configureAll')
            // Comme le natif : sans la garde dans la file (coque antérieure), la garde active d'abord.
            if (!(o as { guard?: boolean }).guard && !s.protection?.guard) throw new Error('guard')
            // Comme le natif : reprise et « Refaire » gardent l'heure de départ et cumulent les touchers.
            const opts = o as unknown as { resume?: boolean, startedAt?: number, touches?: number }
            const kept = opts.resume ? s.protection.configureRun as { startedAt: number, touches: number } | undefined : opts.startedAt ? { startedAt: opts.startedAt, touches: opts.touches ?? 0 } : undefined
            s.protection = { ...s.protection, ...run.after }
            if (run.screening) s.screening = run.screening
            return { ...s.kiosk, ...s.protection, items: run.items, touches: (kept?.touches ?? 0) + run.touches, startedAt: kept?.startedAt ?? Date.now() - 52_000 }
          }
          // Retrait (NAR-347) : comme le natif, ce qui est retiré sans geste ; le reste ouvre un réglage, rien ne change.
          case 'AkaikyKiosk.removeProtection': {
            const item = (o as { item?: string }).item
            ;((window as unknown as { removed?: unknown[] }).removed ??= []).push(item)
            if (item === 'all' || item === 'pin') s.kiosk = { ...s.kiosk, armed: false, locked: false, unlockedUntil: undefined }
            if (item === 'all' || item === 'admin') s.protection = { ...s.protection, admin: false }
            if (item === 'all' || item === 'guard') { s.protection = { ...s.protection, guard: false }; s.kiosk = { ...s.kiosk, guardEnabled: false } }
            return { ...s.kiosk, ...s.protection }
          }
          case 'AkaikyKiosk.uninstallSelf': (window as unknown as { uninstalls: number }).uninstalls = ((window as unknown as { uninstalls?: number }).uninstalls ?? 0) + 1; return {}
          case 'AkaikyKiosk.pin': {
            ;(window as unknown as { pins: number }).pins = ((window as unknown as { pins?: number }).pins ?? 0) + 1
            if (s.pinned) s.kiosk = { ...s.kiosk, armed: true, locked: true }
            return { ...s.kiosk, armed: !!s.pinned, locked: !!s.pinned, pinned: !!s.pinned }
          }
          case 'AkaikyCall.screeningRole': return s.screening
          case 'AkaikyCall.peekIncoming': return { events: [] }
          case 'AkaikyCall.lastOutgoing': return { found: false }
          // Appel refusé : l'erreur d'appel s'affiche sur l'accueil.
          case 'AkaikyCall.call': throw new Error('call refused')
          case 'AkaikyDevice.getStatus': return { battery: 80, charging: false, network: 'wifi', simState: 'ready' }
          case 'AkaikyDevice.getProvisioning': return {}
          case 'AkaikyDevice.getInfo': return { deviceOwner: true, model: 'test', osVersion: '14', appVersion: '1.0.0' }
          case 'AkaikySos.start': {
            ;(window as unknown as { sosStarts: number }).sosStarts = ((window as unknown as { sosStarts?: number }).sosStarts ?? 0) + 1
            return s.sos ? { started: true, runId: 'r1', state: s.sos } : { started: false }
          }
          case 'AkaikySos.emergency': {
            ;(window as unknown as { sosEmergencies: number }).sosEmergencies = ((window as unknown as { sosEmergencies?: number }).sosEmergencies ?? 0) + 1
            return { handled: true }
          }
          case 'AkaikySos.cancel': {
            ;(window as unknown as { sosCancels: number }).sosCancels = ((window as unknown as { sosCancels?: number }).sosCancels ?? 0) + 1
            return {}
          }
          case 'AkaikySos.sirenSound': if (!s.sirenSound) throw new Error('not implemented'); return s.sirenSound
          // Sélecteur : « Argon » choisi ; retour : la sirène Akaiky.
          case 'AkaikySos.pickSirenSound': s.sirenSound = { custom: true, title: 'Argon' }; return s.sirenSound
          case 'AkaikySos.resetSirenSound': s.sirenSound = { custom: false, title: null }; return s.sirenSound
          case 'AkaikySos.sirenSounds': if (!s.sirenSounds || !s.sirenSound) throw new Error('not implemented'); return { ...s.sirenSound, sounds: s.sirenSounds }
          case 'AkaikySos.selectSirenSound': {
            const found = s.sirenSounds?.find((x) => x.id === o.id)
            s.sirenSound = o.id === 'akaiky' || !found ? { custom: false, title: null, id: null } : { custom: true, title: found.title, id: found.id }
            return s.sirenSound
          }
          case 'AkaikySos.previewSirenSound': {
            ;(window as unknown as { previewIds: string[] }).previewIds = [...((window as unknown as { previewIds?: string[] }).previewIds ?? []), o.id]
            return { source: 'sound' }
          }
          case 'AkaikySos.stopSirenPreview': return {}
          case 'AkaikySos.previewSiren': {
            ;(window as unknown as { previews: number }).previews = ((window as unknown as { previews?: number }).previews ?? 0) + 1
            return { source: 'synth' }
          }
          case 'AkaikySos.state': return (window as unknown as { sosStarts?: number }).sosStarts && s.sos ? s.sos : { active: false }
          case 'AkaikyLocation.currentPosition': return { lat: -18.9, lng: 47.5, accuracyM: 12, ageS: 1 }
          case 'AkaikyLocation.cancel': return {}
        }
        if (plugin === 'AkaikyKiosk') return s.kiosk
        return {}
      }
    }
  }, scenario)
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.hostname === '127.0.0.1') return route.fallback()
    if (!url.href.startsWith(API)) return route.abort('blockedbyclient')
    const path = url.pathname.replace(/^\/api/, '')
    const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
      route.fulfill({ status, contentType: 'application/json', headers, body: JSON.stringify(body) })
    if (path === '/device/refresh') return json({ accessToken: 'at-test', refreshToken: 'rt-test' })
    if (opts.offline) return json({ error: 'indisponible' }, 503)
    if (path === '/device/me') return json({ device: { id: 'd1' }, child: { id: 'k1', firstName: 'Fy' } })
    if (path === '/device/config') {
      return json({
        version: 1, country: 'MG', parentCode: 'pbkdf2-sha256$1000$c2Vs$a2V5', timezone: 'UTC',
        schedules: opts.school ? schoolNow() : [], contacts: opts.contacts ?? CONTACTS,
        allowedApps: (scenario.apps ?? []).map((a, i) => ({ ...a, position: i + 1 }))
      }, 200, { ETag: '"v1"' })
    }
    if (path === '/device/messages' && route.request().method() === 'GET') return json([])
    // Position à la demande (NAR-204) : Papa regarde, un relevé est dû jusqu'au premier envoi.
    if (path === '/device/locate') {
      if (!opts.locate) return json({ pending: false, watchers: [], watchingUntil: null, watchingForMs: 0 })
      return json({ pending: positions.length === 0, watchers: [{ name: 'Papa' }], watchingUntil: new Date(Date.now() + 120_000).toISOString(), watchingForMs: 120_000 })
    }
    if (path === '/device/positions') { positions.push(route.request().postDataJSON()); return json({ ok: true }) }
    // SOS en ligne : alerte ouverte, puis son état relu toutes les 5 s (le dernier état reste).
    if (opts.sosReads && path === '/device/sos') return json({ id: 'sos-1', status: 'active' }, 201)
    if (opts.sosReads && path === '/device/sos/sos-1') return json(opts.sosReads.length > 1 ? opts.sosReads.shift() : opts.sosReads[0])
    return json({})
  })
  await page.goto('/')
  await page.waitForURL('**/enfant')
  return positions
}

// Hauteur rendue de chaque cible tactile visible.
async function heights(page: Page, selector: string) {
  return page.locator(selector).evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height * 10) / 10))
}

async function expectSosVisible(page: Page) {
  const vh = page.viewportSize()!.height
  // La page elle-même ne défile pas : seul le contenu, au-dessus du pied.
  expect(await page.evaluate(() => document.scrollingElement!.scrollHeight <= window.innerHeight)).toBe(true)
  const box = (await page.locator('.actions .sos').boundingBox())!
  expect(box.y).toBeGreaterThanOrEqual(0)
  expect(box.y + box.height).toBeLessThanOrEqual(vh)
  // Maquette allégée (NAR-237) : plus de 117 sur l'accueil (secours dans l'écran du SOS).
  await expect(page.locator('.home .emergency')).toHaveCount(0)
  // Le pied ne cache aucune vignette : chacune, amenée à l'écran, finit au-dessus de lui.
  const footerTop = (await page.locator('.actions').boundingBox())!.y
  const tiles = page.locator('.grid .tile')
  for (let i = 0; i < await tiles.count(); i++) {
    await tiles.nth(i).scrollIntoViewIfNeeded()
    const box = (await tiles.nth(i).boundingBox())!
    expect(box.y + box.height).toBeLessThanOrEqual(footerTop + 0.5)
  }
  await page.locator('.content').evaluate((e) => { e.scrollTop = 0 })
}

test.use({ viewport: { width: 360, height: 640 } })
test.beforeEach(({ browserName }) => {
  test.skip(browserName !== 'chromium', 'écran Android seulement')
})

test('accueil déverrouillé : bandeaux, erreur d’appel, 4 contacts, SOS visible, cibles ≥ 64 px', async ({ page }) => {
  await openChild(page, {
    kiosk: { deviceOwner: true, armed: true, locked: false, unlockedUntil: Date.now() + 10 * 60_000 },
    screening: { available: true, held: false }
  })
  await expect(page.locator('.grid .tile')).toHaveCount(4)
  await page.locator('.grid .tile').first().click()
  await expect(page.locator('.call-error')).toBeVisible()
  // Mode parent (planche 05, NAR-238) : barre verte, engrenage et « Reverrouiller » ; pas de cadenas.
  await expect(page.locator('.parent-bar')).toContainText('Mode parent')
  await expect(page.locator('.parent-bar button')).toHaveCount(2)
  await expect(page.locator('.status .parent-code')).toHaveCount(0)
  // Filtrage inactif : pastille d'une ligne, et en mode parent le détail avec « Activer ».
  await expect(page.locator('.chip-warn')).toHaveText('Appels pas encore filtrés')
  await expect(page.locator('.unlocked > .btn')).toHaveCount(1)
  await expectSosVisible(page)
  for (const sel of ['.parent-bar button', '.unlocked > .btn', '.actions .sos', '.say']) {
    for (const h of await heights(page, sel)) expect(h, sel).toBeGreaterThanOrEqual(TAP_CHILD)
  }
  if (SHOTS) {
    await page.screenshot({ path: `${SHOTS}/1-deverrouille-haut.png` })
    // Contenu défilé jusqu'à l'erreur d'appel : erreur, vignettes et SOS à l'écran ensemble.
    await page.locator('.content').evaluate((e) => { e.scrollTop = (e.querySelector('.call-error') as HTMLElement).offsetTop - 8 })
    await page.screenshot({ path: `${SHOTS}/1b-deverrouille-erreur-4-contacts.png` })
  }

  // SOS : anneau de focus clavier visible.
  await page.locator('.actions .sos').focus()
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Tab')
  const outline = await page.locator('.actions .sos').evaluate((e) => getComputedStyle(e).outlineStyle + ' ' + getComputedStyle(e).outlineWidth)
  expect(outline).toBe('solid 3px')

  // Messages rapides par « Dire à mes parents » (NAR-237) : Fermer ≥ 64 px.
  await page.getByRole('button', { name: 'Dire à mes parents' }).click()
  await expect(page.locator('.quick')).toBeVisible()
  for (const h of await heights(page, '.quick .back, .quick .tile')) expect(h).toBeGreaterThanOrEqual(TAP_CHILD)
})

test('plage « école », verrouillé : bandeau, erreur d’appel, 4 parents, SOS et cadenas visibles', async ({ page }) => {
  await openChild(page, { kiosk: { deviceOwner: true, armed: true, locked: true }, screening: { available: true, held: true } }, { school: true })
  // Pastille d'une ligne (planche 04, NAR-238) au lieu du bandeau.
  await expect(page.locator('.chip-school')).toHaveText(/^École jusqu’à \d\d:\d\d$/)
  await expect(page.locator('.ghosts')).toHaveCount(0)
  await expect(page.locator('.grid .tile')).toHaveCount(4)
  await page.locator('.grid .tile').nth(1).click()
  await expect(page.locator('.call-error')).toBeVisible()
  await expectSosVisible(page)
  const vh = page.viewportSize()!.height
  const code = (await page.locator('.status .parent-code').boundingBox())!
  expect(code.y + code.height).toBeLessThanOrEqual(vh)
  // En-tête collant (NAR-237) : contenu défilé jusqu'en bas, le cadenas reste à l'écran.
  await page.locator('.content').evaluate((e) => { e.scrollTop = e.scrollHeight })
  await expect(page.locator('.status .parent-code')).toBeInViewport({ ratio: 1 })
  await page.locator('.content').evaluate((e) => { e.scrollTop = 0 })
  for (const sel of ['.status .parent-code', '.actions .sos']) {
    for (const h of await heights(page, sel)) expect(h, sel).toBeGreaterThanOrEqual(TAP_CHILD)
  }
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/2-ecole-verrouille-erreur-4-contacts.png` })

  // Clavier du code parent (planche 08, NAR-240) : 11 touches (chiffres et effacer), flèche de
  // retour hors du pavé, toutes ≥ 64 px.
  await page.getByRole('button', { name: 'Code parent' }).click()
  await expect(page.locator('.unlock')).toBeVisible()
  const keys = await heights(page, '.unlock .key, .unlock .back')
  expect(keys).toHaveLength(12)
  for (const h of keys) expect(h).toBeGreaterThanOrEqual(TAP_CHILD)
  const widths = await page.locator('.unlock .key, .unlock .back').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().width))
  for (const w of widths) expect(w).toBeGreaterThanOrEqual(TAP_CHILD)
})

test('écran d’erreur verrouillé : réessayer, secours, rendre et reverrouiller ≥ 64 px', async ({ page }) => {
  await openChild(page, {
    kiosk: { deviceOwner: true, armed: true, locked: false, unlockedUntil: Date.now() + 10 * 60_000 },
    screening: { available: true, held: true }
  }, { offline: true })
  await expect(page.locator('main.child .retry')).toBeVisible()
  // Planche 09 (NAR-241) : actions des parents dans une carte ; une seule action principale.
  const card = page.locator('.parent-card')
  await expect(card.locator('.parent-pill')).toHaveText(/^Mode parent · jusqu’à \d\d:\d\d$/)
  await expect(card.locator('.btn')).toHaveText('Libérer ce téléphone')
  await expect(card).toContainText('Supprime tous les verrous Akaiky.')
  await expect(card.getByRole('button', { name: 'Reverrouiller maintenant' })).toHaveClass(/relock-link/)
  await expect(page.locator('main.child .emergency')).toHaveText('Appeler les secours · 117')
  // Secours sous la carte, en bas de l'écran.
  const cardBox = (await card.boundingBox())!
  expect((await page.locator('main.child .emergency').boundingBox())!.y).toBeGreaterThan(cardBox.y + cardBox.height)
  for (const sel of ['main.child .btn', 'main.child .emergency', '.relock-link']) {
    for (const h of await heights(page, sel)) expect(h, sel).toBeGreaterThanOrEqual(TAP_CHILD)
  }
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/3-erreur-verrouille.png` })
})

test('écran d’erreur verrouillé : code parent ≥ 64 px', async ({ page }) => {
  await openChild(page, { kiosk: { deviceOwner: true, armed: true, locked: true }, screening: { available: true, held: true } }, { offline: true })
  await expect(page.locator('main.child .parent-code')).toBeVisible()
  for (const sel of ['main.child .parent-code', 'main.child .emergency', 'main.child .retry']) {
    for (const h of await heights(page, sel)) expect(h, sel).toBeGreaterThanOrEqual(TAP_CHILD)
  }
})

// Écran couché ou très court (l'orientation n'est pas bloquée) : le pied le plus haut
// (SOS, secours, code parent) tient encore, le contenu défile au-dessus.
// Paysage (planche 06, NAR-242) : trois colonnes, tout à l'écran sans défiler ; même appui de 3 s.
for (const [w, h] of [[800, 360], [640, 360]] as const) {
  test.describe(`écran couché ${w}×${h}`, () => {
    test.use({ viewport: { width: w, height: h } })
    test('heure et cadenas à gauche, 4 contacts sur une rangée, SOS rond à droite', async ({ page }) => {
      await openChild(page, { kiosk: { deviceOwner: true, armed: true, locked: true }, screening: { available: true, held: true } }, { locate: true })
      const tiles = page.locator('.grid .tile')
      await expect(tiles).toHaveCount(4)
      // Aucun défilement : ni la page, ni le contenu (seul conteneur qui défile).
      expect(await page.locator('.content').evaluate((e) => e.scrollHeight <= e.clientHeight)).toBe(true)
      const boxes = await tiles.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON() as DOMRect))
      for (const b of boxes) {
        expect(b.top).toBe(boxes[0].top)
        expect(b.bottom).toBeLessThanOrEqual(h)
      }
      const sos = (await page.locator('.actions .sos').boundingBox())!
      expect(sos.width).toBe(112)
      expect(sos.x).toBeGreaterThan(boxes[3].right)
      expect(sos.y + sos.height).toBeLessThanOrEqual(h)
      const clock = (await page.locator('.status .clock').boundingBox())!
      expect(clock.x + clock.width).toBeLessThanOrEqual(boxes[0].left)
      const code = (await page.locator('.status .parent-code').boundingBox())!
      expect(code.x).toBeLessThan(boxes[0].left)
      expect(code.y + code.height).toBeLessThanOrEqual(h)
      await expect(page.getByRole('button', { name: 'Dire à mes parents' })).toBeInViewport({ ratio: 1 })
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/paysage-${w}.png` })
      // Appui long : voile et anneau rond, lâcher annule.
      await holdSos(page, 1200)
      await expect(page.locator('.sos-veil')).toBeVisible()
      await expect(page.locator('.ring-round')).toBeVisible()
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/paysage-${w}-appui.png` })
      await page.mouse.up()
      await expect(page.locator('.sos-veil')).toHaveCount(0)
      // Le SOS et son anneau tiennent dans leur colonne (filet de gauche, bord droit).
      const col = (await page.locator('.actions').boundingBox())!
      expect(sos.x).toBeGreaterThanOrEqual(col.x)
      expect(sos.x + sos.width).toBeLessThanOrEqual(col.x + col.width)
    })
    test('6 contacts : deux rangées de 3, sans défiler', async ({ page }) => {
      const six = [...CONTACTS, ...['Dada', 'Nenibe'].map((name, i) => ({ ...CONTACTS[0], id: `c${5 + i}`, name, position: 5 + i }))]
      await openChild(page, { kiosk: { deviceOwner: true, armed: true, locked: true }, screening: { available: true, held: true } }, { contacts: six })
      await expect(page.locator('.grid .tile')).toHaveCount(6)
      expect(await page.locator('.content').evaluate((e) => e.scrollHeight <= e.clientHeight)).toBe(true)
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/paysage-${w}-six.png` })
    })
    test('mode parent : la barre tient dans la largeur du contenu', async ({ page }) => {
      await openChild(page, { kiosk: { deviceOwner: true, armed: true, locked: false, unlockedUntil: Date.now() + 10 * 60_000 }, screening: { available: true, held: true } })
      const bar = (await page.locator('.parent-bar').boundingBox())!
      const content = (await page.locator('.content').boundingBox())!
      expect(bar.x + bar.width).toBeLessThanOrEqual(content.x + content.width)
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/paysage-${w}-parent.png` })
    })
  })
}

test('un parent regarde : « Papa regarde où tu es », un relevé unique envoyé, SOS toujours visible', async ({ page }) => {
  const positions = await openChild(page, {
    kiosk: { deviceOwner: true, armed: true, locked: true },
    screening: { available: true, held: true }
  }, { locate: true })
  await expect(page.getByRole('status').filter({ hasText: 'Papa regarde où tu es' })).toBeVisible()
  await expect.poll(() => positions.length).toBe(1)
  expect(positions[0]).toEqual({ lat: -18.9, lng: 47.5, accuracyM: 12, ageS: 1 })
  await expectSosVisible(page)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/enfant-regarde.png` })
})

test('personne ne regarde : aucun indicateur, aucun relevé', async ({ page }) => {
  const asked = page.waitForResponse((r) => r.url().endsWith('/api/device/locate'))
  const positions = await openChild(page, {
    kiosk: { deviceOwner: true, armed: true, locked: true },
    screening: { available: true, held: true }
  })
  await asked
  await expect(page.locator('.grid .tile')).toHaveCount(4)
  await expect(page.getByText('regarde où tu es')).toHaveCount(0)
  expect(positions).toEqual([])
})

// NAR-353 (canvas « Akaiky · Pas d'Internet », page 6) : sans Internet, pastille « appels et SOS marchent »,
// retirée au retour du réseau, sans recharger ; contacts et SOS toujours là.
test('sans Internet : pastille « Pas d’Internet · appels et SOS marchent », retirée au retour du réseau', async ({ page, context }) => {
  await openChild(page, {
    kiosk: { deviceOwner: true, armed: true, locked: true },
    screening: { available: true, held: true }
  })
  await expect(page.locator('.grid .tile')).toHaveCount(4)
  const pill = page.getByTestId('offline-pill')
  await expect(pill).toHaveCount(0)
  await context.setOffline(true)
  await expect(pill).toHaveText('Pas d’Internet · appels et SOS marchent')
  await expect(page.locator('.grid .tile')).toHaveCount(4)
  await expectSosVisible(page)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/enfant-hors-ligne.png` })
  await context.setOffline(false)
  await expect(pill).toHaveCount(0)
})

// NAR-238, planche 04 : un seul parent pendant la plage, en grande tuile ; les autres en fantôme.
test('plage « école » : un parent en tuile large, les autres en fantôme avec l’heure de retour', async ({ page }) => {
  const one = CONTACTS.map((c, i) => ({ ...c, parent: i === 0 }))
  await openChild(page, { kiosk: { deviceOwner: true, armed: true, locked: true }, screening: { available: true, held: true } }, { school: true, contacts: one })
  await expect(page.locator('.grid .tile')).toHaveCount(1)
  await expect(page.locator('.grid .tile.wide')).toContainText('Maman')
  await expect(page.locator('.ghosts')).toHaveText(/^PMTPapa, Mamie et Tonton reviennent à \d\d:\d\d$/)
  await expect(page.locator('.ghosts button')).toHaveCount(0)
  await expectSosVisible(page)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/ecole-fantomes.png` })
})

// NAR-238, planche 02 : sans contacts, état vide illustré ; filtrage en pastille, sans bouton (verrouillé).
test('sans contacts, verrouillé : état vide illustré, pastille du filtrage sans bouton', async ({ page }) => {
  await openChild(page, { kiosk: { deviceOwner: true, armed: true, locked: true }, screening: { available: true, held: false } }, { contacts: [] })
  await expect(page.getByText('Ta famille arrive bientôt')).toBeVisible()
  await expect(page.locator('.chip-warn')).toHaveText('Appels pas encore filtrés')
  await expect(page.getByRole('button', { name: 'Activer le filtrage des appels' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Dire à mes parents' })).toBeVisible()
  await expectSosVisible(page)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/sans-contacts.png` })
})

// NAR-238, planche 03 : 4 applications, 3 icônes et « Plus » qui montre la dernière.
test('4 applications : trois icônes et « Plus », qui montre la quatrième', async ({ page }) => {
  const apps = [['clock', 'Horloge'], ['agenda', 'Agenda'], ['photo', 'Photo'], ['calc', 'Calculatrice']].map(([p, l]) => ({ package: `com.test.${p}`, label: l }))
  await openChild(page, { kiosk: { deviceOwner: true, armed: true, locked: true }, screening: { available: true, held: true }, apps }, { locate: true })
  const row = page.getByRole('navigation', { name: 'Mes applications' })
  await expect(row.locator('.name')).toHaveText(['Horloge', 'Agenda', 'Photo', 'Plus'])
  for (const h of await heights(page, '.apps .app')) expect(h).toBeGreaterThanOrEqual(TAP_CHILD)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/applis.png` })
  await row.getByRole('button', { name: 'Voir les autres applications' }).click()
  await expect(row.locator('.name')).toHaveText(['Horloge', 'Agenda', 'Photo', 'Calculatrice'])
  await expect(row.getByRole('button', { name: 'Ouvrir Calculatrice' })).toBeFocused()
})

// NAR-239, planche 10 : pendant l'appui, voile, compte à rebours et anneau ; lâcher avant 3 s annule.
async function holdSos(page: Page, ms: number) {
  const box = (await page.locator('.actions .sos').boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.waitForTimeout(ms)
}
const CALLS = ['Maman', 'Papa', 'Mamie', 'Tonton']
const SMS = CALLS.map((name, i) => ({ id: `c${i + 1}`, name, status: 'sent' }))

test('SOS, appui de 1 s puis lâché : voile, « 2 », « 1 s sur 3 », anneau ; rien n’est lancé', async ({ page }) => {
  await openChild(page, { kiosk: { deviceOwner: true, armed: true, locked: true }, screening: { available: true, held: true } })
  await holdSos(page, 1200)
  const veil = page.locator('.sos-veil')
  await expect(veil).toBeVisible()
  await expect(veil.locator('.count')).toHaveText('2')
  await expect(veil).toContainText('Continue d’appuyer…')
  await expect(veil).toContainText('Lâche le doigt pour annuler.')
  await expect(page.locator('.sos-dock .hint')).toHaveText('1 s sur 3')
  await expect(page.locator('.ring-pill')).toBeVisible()
  // Le bouton reste au-dessus du voile (empilement), visible sous le doigt.
  const top = await page.evaluate(() => {
    const b = document.querySelector('.actions .sos')!.getBoundingClientRect()
    return document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)?.closest('.sos') !== null
  })
  expect(top).toBe(true)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/sos-appui.png` })
  await page.mouse.up()
  await expect(veil).toHaveCount(0)
  await page.waitForTimeout(2500)
  expect(await page.evaluate(() => (window as unknown as { sosStarts?: number }).sosStarts ?? 0)).toBe(0)
  await expect(page.locator('.sos-sent')).toHaveCount(0)
})

test('SOS en cours (planche 11) : étapes faite, en cours, à venir ; secours et « Annuler l’alerte »', async ({ page }) => {
  const sos = { active: true, status: 'calling', runId: 'r1', index: 0, calls: CALLS, sms: SMS, positionKnown: true }
  await openChild(page, { kiosk: { deviceOwner: true, armed: true, locked: true }, screening: { available: true, held: true }, sos })
  await holdSos(page, 3300)
  await page.mouse.up()
  const view = page.getByRole('dialog', { name: 'On prévient ta famille' })
  await expect(view).toBeVisible()
  await expect(view).toContainText('Alerte en cours')
  await expect(view.locator('.step').nth(0)).toHaveText(/Message envoyé\s*avec ta position/)
  await expect(view.locator('.step').nth(1)).toContainText('Appel de Maman…')
  await expect(view.locator('.step').nth(2)).toHaveText(/Ensuite : Papa, Mamie, Tonton\s*si Maman ne répond pas/)
  await expect(view.getByRole('button', { name: 'Appeler les secours · 117' })).toBeVisible()
  await expect(view.getByRole('button', { name: 'Annuler l’alerte' })).toBeVisible()
  for (const h of await heights(page, '.sos-sent button')) expect(h).toBeGreaterThanOrEqual(TAP_CHILD)
  await armedSoon(page)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/sos-en-cours.png` })
})

test('alerte envoyée, personne n’a répondu (planche 12) : coches, carte blanche avec le 117, « Fermer »', async ({ page }) => {
  const sos = { active: true, status: 'emergency', runId: 'r1', index: CALLS.length, calls: CALLS, sms: SMS, positionKnown: true }
  await openChild(page, { kiosk: { deviceOwner: true, armed: true, locked: true }, screening: { available: true, held: true }, sos })
  await holdSos(page, 3300)
  await page.mouse.up()
  const view = page.getByRole('dialog', { name: 'Alerte envoyée' })
  await expect(view).toBeVisible()
  await expect(view.locator('.oks li')).toHaveText(['SMS envoyé à ta famille', 'Ta position est dans le SMS'])
  await expect(view.locator('.no-answer')).toContainText('Personne n’a répondu')
  await expect(view.locator('.no-answer')).toContainText('Si tu es en danger, appelle les secours.')
  await expect(view.getByRole('button', { name: 'Appeler le 117' })).toBeVisible()
  await expect(view.getByRole('button', { name: 'Fermer' })).toBeVisible()
  for (const h of await heights(page, '.sos-sent button')) expect(h).toBeGreaterThanOrEqual(TAP_CHILD)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/alerte-envoyee.png` })
  // « Fermer » cache l'écran sans annuler le SOS (sirène gardée sur le composeur des secours).
  // Boutons actifs une fois l'écran armé (1 s, garde du doigt qui a tenu SOS).
  await armedSoon(page)
  await view.getByRole('button', { name: 'Fermer' }).click()
  await expect(view).toHaveCount(0)
  expect(await page.evaluate(() => (window as unknown as { sosCancels?: number }).sosCancels ?? 0)).toBe(0)
})

// « Je ne peux plus y aller » (18/12/2026) : Papa avait pris en charge, puis se retire ; personne d'autre n'arrive.
// L'écran ne dit plus « Papa arrive » ni « Un parent s'en occupe », il dit que personne n'est en route (secours visibles).
test('SOS pris en charge puis parent retiré : « Personne n’est en route », plus « Un parent s’en occupe »', async ({ page }) => {
  test.setTimeout(60_000)
  const sos = { active: true, status: 'handled', runId: 'r1', index: 1, calls: CALLS, sms: SMS, positionKnown: true }
  const sosReads = [
    { status: 'handled', tracking: true, coming: { name: 'Papa' } },
    { status: 'active', coming: null }
  ]
  await openChild(page, { kiosk: { deviceOwner: true, armed: true, locked: true }, screening: { available: true, held: true }, sos }, { sosReads })
  await holdSos(page, 3300)
  await page.mouse.up()
  const view = page.getByRole('dialog', { name: 'Alerte envoyée' })
  await expect(view.locator('.oks')).toContainText('Papa arrive', { timeout: 8_000 })
  await expect(view.locator('.oks')).toContainText('Un parent s’en occupe')
  await expect(view.locator('.oks')).toContainText('Personne n’est en route pour l’instant', { timeout: 8_000 })
  await expect(view.locator('.oks')).not.toContainText('Papa arrive')
  await expect(view.locator('.oks')).not.toContainText('Un parent s’en occupe')
  await expect(view.getByRole('button', { name: 'Appeler les secours · 117' })).toBeVisible()
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/sos-parent-retire.png` })
})

// NAR-240, planche 08 : code faux, points rouges et message juste dessous ; retour (Échap, comme
// le retour d'Android par la pile des feuilles) ferme le clavier.
test('code parent faux : points rouges, « Code incorrect, réessaie. » sous les points ; retour ferme', async ({ page }) => {
  await openChild(page, { kiosk: { deviceOwner: true, armed: true, locked: true }, screening: { available: true, held: true } })
  await page.getByRole('button', { name: 'Code parent' }).click()
  const pad = page.getByRole('dialog', { name: 'Code parent' })
  for (const d of '123456') await pad.getByRole('button', { name: d, exact: true }).click()
  await expect(pad.locator('.message')).toHaveText('Code incorrect, réessaie.')
  await expect(pad.locator('.dots.bad span')).toHaveCount(6)
  const dots = (await pad.locator('.dots').boundingBox())!
  const msg = (await pad.locator('.message').boundingBox())!
  expect(msg.y - (dots.y + dots.height)).toBeLessThan(24)
  // Place réservée sous les points : un message long ne fait jamais bouger le pavé.
  await expect(pad.locator('.message')).toHaveCSS('min-height', '72px')
  await expect(pad.getByRole('button', { name: 'Fermer' })).toBeVisible()
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/code-faux.png` })
  await page.keyboard.press('Escape')
  await expect(pad).toHaveCount(0)
})

// NAR-240, planche 07 : aide qui nomme les parents, tuile envoyée cochée, confirmation en bas.
test('dire à mes parents : aide, tuile envoyée cochée, confirmation en bas ; flèche de retour', async ({ page }) => {
  await openChild(page, { kiosk: { deviceOwner: true, armed: true, locked: true }, screening: { available: true, held: true } })
  await page.getByRole('button', { name: 'Dire à mes parents' }).click()
  const panel = page.getByRole('dialog', { name: 'Dire à mes parents' })
  await expect(panel.locator('.quick-help')).toHaveText('Touche un message, ta famille le reçoit.')
  await panel.getByRole('button', { name: 'Je suis arrivé' }).click()
  await expect(panel.locator('.tile.sent')).toHaveCount(1)
  await expect(panel.locator('.tile.sent .check')).toBeVisible()
  await expect(panel.locator('.toast')).toHaveText('« Je suis arrivé » envoyé à ta famille')
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/dire-parents.png` })
  await panel.getByRole('button', { name: 'Fermer' }).click()
  await expect(panel).toHaveCount(0)
})

// Garde du verrou (NAR-261) : inactive, une pastille ; téléphone ouvert, l'explication et « Activer ».
test('garde du verrou inactive : pastille, et en mode parent le bouton qui ouvre l’accessibilité', async ({ page }) => {
  await openChild(page, {
    kiosk: { deviceOwner: true, armed: true, locked: false, unlockedUntil: Date.now() + 10 * 60_000, guardEnabled: false },
    screening: { available: true, held: true }
  })
  await expect(page.locator('.chip-warn')).toHaveText('Réglages pas encore protégés')
  await expect(page.getByRole('button', { name: 'Activer la protection des réglages' })).toBeVisible()
  for (const h of await heights(page, '.unlocked > .btn')) expect(h).toBeGreaterThanOrEqual(TAP_CHILD)
})

test('garde du verrou inactive, verrou posé : pastille seule, sans bouton', async ({ page }) => {
  await openChild(page, { kiosk: { deviceOwner: true, armed: true, locked: true, guardEnabled: false }, screening: { available: true, held: true } })
  await expect(page.locator('.chip-warn')).toHaveText('Réglages pas encore protégés')
  await expect(page.getByRole('button', { name: 'Activer la protection des réglages' })).toHaveCount(0)
})

test('garde du verrou active : rien n’est affiché', async ({ page }) => {
  await openChild(page, { kiosk: { deviceOwner: true, armed: true, locked: true, guardEnabled: true }, screening: { available: true, held: true } })
  await expect(page.locator('.grid .tile').first()).toBeVisible()
  await expect(page.getByText('Réglages pas encore protégés')).toHaveCount(0)
})

// Mode simple (NAR-317, maquettes 02 à 04) : sans Device Owner.
const PARTIAL = { deviceOwner: false, armed: false, locked: false, mode: 'partial' as const, guardEnabled: false }
const STEPS_ALL = { sdk: 34, home: true, guard: true, admin: true, permissions: true, restricted: true, battery: true }

test('mode simple, Android 14 : la protection des réglages en 3 temps, « Ensuite » et une étape touchée', async ({ page }) => {
  await openChild(page, {
    kiosk: PARTIAL,
    screening: { available: true, held: true },
    protection: { sdk: 34, home: true, guard: false, admin: true, permissions: true, restricted: false, battery: true }
  })
  // Pas d'auto-armement, ni des pastilles isolées : la carte de l'assistant.
  await expect(page.locator('.protect-card')).toContainText('pas encore protégé')
  await expect(page.locator('.chip-warn')).toHaveCount(0)
  await expect(page.locator('.status .parent-code')).toHaveCount(0)
  await page.getByRole('button', { name: 'Protéger ce téléphone' }).click()
  await expect(page.locator('.protect .sub')).toHaveText('Android 14')
  await expect(page.locator('.protect .ring-text')).toHaveText('4/7')
  await expect(page.locator('.protect .summary')).toContainText('Encore 3 étapes')
  // Prochaine : la protection des réglages, avec les paramètres restreints dans la même carte.
  const focus = page.locator('.protect .focus')
  await expect(focus).toHaveAttribute('data-step', 'guard')
  await expect(focus.locator('.tag')).toHaveText('Prochaine étape')
  await expect(focus).toContainText('Android 13+ bloque d’abord cette protection')
  await expect(focus.locator('.phase')).toHaveCount(3)
  await expect(focus.locator('.phase.lit')).toContainText('Essaie d’activer')
  // « Ensuite » : seulement l'épinglage (les paramètres restreints sont dans la carte) ; 4 déjà actives.
  await expect(page.locator('.protect .list').first().locator('.step')).toHaveCount(1)
  await expect(page.locator('.protect .list').first()).toContainText('Épinglage de l’app')
  await expect(page.locator('.protect')).toContainText('Déjà actives · 4')
  for (const h of await heights(page, '.protect .step, .protect .back, .protect .focus .btn')) expect(h).toBeGreaterThanOrEqual(TAP_CHILD)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/p1-android14-temps1.png`, fullPage: true })
  // Essayée sans effet (Android affiche « Paramètre restreint ») : temps 2, les infos de l'appli.
  await focus.getByRole('button', { name: 'Ouvrir l’accessibilité' }).click()
  await expect(focus.locator('.tag')).toHaveText('En cours · temps 2 sur 3')
  await expect(focus.locator('.phase.lit')).toContainText('Autorise les paramètres restreints')
  await expect(focus.getByRole('button', { name: 'Ouvrir les infos de l’appli' })).toBeVisible()
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/p2-android14-temps2.png`, fullPage: true })
  // Une étape touchée dans « Ensuite » prend la carte ; l'épinglage n'attend que le code parent.
  await page.locator('.protect .step[data-step="pin"]').click()
  await expect(focus).toHaveAttribute('data-step', 'pin')
  await expect(focus.locator('.tag')).toHaveText('Étape 6 sur 7')
  await expect(focus.getByRole('button', { name: 'Épingler maintenant' })).toBeEnabled()
  await page.locator('.protect .back').click()
  await expect(page.locator('.protect')).toHaveCount(0)
})

test('mode simple, Android 12 : six étapes, protection des réglages en un passage, permissions ligne par ligne', async ({ page }) => {
  await openChild(page, {
    kiosk: PARTIAL,
    screening: { available: true, held: true },
    protection: { sdk: 31, home: true, guard: false, admin: false, permissions: false, battery: false, perms: { calls: true, sms: false, location: false } }
  })
  await page.getByRole('button', { name: 'Protéger ce téléphone' }).click()
  await expect(page.locator('.protect .sub')).toHaveText('Android 12')
  await expect(page.locator('.protect .ring-text')).toHaveText('1/6')
  await expect(page.locator('.protect')).not.toContainText('Paramètres restreints')
  await expect(page.locator('.protect')).not.toContainText('temps')
  const focus = page.locator('.protect .focus')
  await expect(focus).toHaveAttribute('data-step', 'guard')
  await expect(focus).toContainText('Akaiky utilise l’accessibilité')
  await expect(focus.locator('.help li')).toHaveCount(3)
  await expect(focus.locator('.help')).toContainText('Applis installées')
  await focus.getByRole('button', { name: 'Masquer l’aide' }).click()
  await expect(focus.locator('.help')).toHaveCount(0)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/p3-android12-garde.png`, fullPage: true })
  // Permissions : une ligne par groupe (pas de notifications avant Android 13), filtrage des appels compris.
  await page.locator('.protect .step[data-step="permissions"]').click()
  await expect(focus.locator('.tag')).toHaveText('Étape 4 sur 6')
  await expect(focus.locator('.perm')).toHaveCount(4)
  await expect(focus.locator('.perm').first()).toContainText('Autorisé')
  await expect(focus.locator('.perm-btn')).toHaveCount(2)
  await focus.getByRole('button', { name: 'Afficher l’aide' }).click()
  await expect(focus.locator('.help')).toContainText('Lorsque l’appli est utilisée')
  await expect(focus.getByRole('button', { name: 'Tout autoriser' })).toBeVisible()
  for (const h of await heights(page, '.protect .perm-btn')) expect(h).toBeGreaterThanOrEqual(48)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/p4-android12-permissions.png`, fullPage: true })
})

test('mode simple, tout est prêt, épinglage coupé : réglage, guide, un appui qui épingle', async ({ page }) => {
  await openChild(page, {
    kiosk: { ...PARTIAL, pinningEnabled: false },
    screening: { available: true, held: true },
    protection: STEPS_ALL,
    pinned: true
  })
  await page.getByRole('button', { name: 'Protéger ce téléphone' }).click()
  await expect(page.locator('.protect .ring-text')).toHaveText('6/7')
  await expect(page.locator('.protect .focus')).toHaveAttribute('data-step', 'pin')
  await expect(page.locator('.protect')).toContainText('Déjà actives · 6')
  await expect(page.locator('.protect .card.warn')).toContainText('désactivé')
  await expect(page.getByRole('button', { name: 'Ouvrir le réglage' })).toBeVisible()
  await expect(page.locator('.protect .guide li')).toHaveCount(3)
  for (const h of await heights(page, '.protect .card .btn, .protect .focus .btn')) expect(h).toBeGreaterThanOrEqual(TAP_CHILD)
  await page.getByRole('button', { name: 'Épingler maintenant' }).click()
  await expect(page.locator('.protect')).toHaveCount(0)
  expect(await page.evaluate(() => (window as unknown as { pins?: number }).pins)).toBe(1)
})

// « Tout configurer » (NAR-335, maquettes du 17/12/2026).
const QUICK = { sdk: 34, home: false, guard: true, admin: false, permissions: false, restricted: true, battery: false, configureAll: true, perms: { calls: false, sms: false, location: false, notifications: false } }
const ROLES_OFF = { available: true, held: false, redirectionAvailable: true, redirectionHeld: false }
const ROLES_ON = { available: true, held: true, redirectionAvailable: true, redirectionHeld: true }
const ALL_DONE = { home: true, admin: true, permissions: true, battery: true, perms: { calls: true, sms: true, location: true, notifications: true } }
const ITEMS = ['home', 'admin', 'perms', 'location', 'filter', 'battery']

test('« Tout configurer » : six fenêtres annoncées, un passage, épinglé, « Téléphone protégé »', async ({ page }) => {
  await openChild(page, {
    kiosk: { ...PARTIAL, guardEnabled: true },
    screening: ROLES_OFF,
    protection: QUICK,
    pinned: true,
    configure: [{ items: ITEMS.map((id) => ({ id, done: true })), touches: 12, after: ALL_DONE, screening: ROLES_ON }]
  })
  await page.getByRole('button', { name: 'Protéger ce téléphone' }).click()
  const sheet = page.locator('.protect')
  await expect(sheet.locator('.sub')).toHaveText('Android 14')
  await expect(sheet).toContainText('Faite à la main · 3 temps')
  await expect(sheet).toContainText('6 réglages · environ 1 minute')
  await expect(sheet.locator('.q-list-title')).toHaveText('6 fenêtres Android vont s’ouvrir')
  await expect(sheet.locator('.q-list li')).toHaveCount(6)
  await expect(sheet.locator('.q-list li[data-item="location"] .q-chip')).toHaveText('Toujours autoriser')
  await expect(sheet.locator('.q-list li[data-item="home"] .q-chip')).toHaveText('Akaiky')
  // Le code parent est connu : l'épinglage est proposé tout de suite.
  await expect(sheet.getByRole('button', { name: 'Épingler maintenant' })).toBeVisible()
  await expect(sheet.getByRole('button', { name: 'Régler étape par étape' })).toBeVisible()
  for (const h of await heights(page, '.protect .q-actions .btn, .protect .q-link')) expect(h).toBeGreaterThanOrEqual(TAP_CHILD)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/q1-depart.png`, fullPage: true })
  await sheet.getByRole('button', { name: 'Tout configurer' }).click()
  // Tout fait : épinglé d'office, l'écran de réussite reste ouvert (téléphone désormais verrouillé).
  await expect(sheet.locator('.q-success h2')).toHaveText('Téléphone protégé')
  await expect(sheet.locator('.q-big-ring')).toHaveText('7/7')
  await expect(sheet).toContainText('Fy peut vous appeler et lancer un SOS')
  await expect(sheet.locator('.q-stat')).toHaveText('Fait en 52 s · 13 touchers')
  expect(await page.evaluate(() => (window as unknown as { pins?: number }).pins)).toBe(1)
  expect(await page.evaluate(() => (window as unknown as { configureCalls: unknown[] }).configureCalls)).toEqual([{}])
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/q4-protege.png`, fullPage: true })
  await sheet.getByRole('button', { name: 'Terminer' }).click()
  await expect(page.locator('.protect')).toHaveCount(0)
  await expect(page.locator('.partial-badge')).toHaveText('Protégé')
})

test('« Tout configurer » : position refusée, bilan, « Refaire » ne rouvre qu’elle, puis épinglé', async ({ page }) => {
  const { perms: _p, ...rest } = ALL_DONE
  await openChild(page, {
    kiosk: { ...PARTIAL, guardEnabled: true },
    screening: ROLES_OFF,
    protection: QUICK,
    pinned: true,
    configure: [
      { items: ITEMS.map((id) => ({ id, done: id !== 'location' })), touches: 12, after: { ...rest, perms: { calls: true, sms: true, location: false, notifications: true } }, screening: ROLES_ON },
      { items: ITEMS.map((id) => ({ id, done: true })), touches: 3, after: ALL_DONE }
    ]
  })
  await page.getByRole('button', { name: 'Protéger ce téléphone' }).click()
  const sheet = page.locator('.protect')
  await sheet.getByRole('button', { name: 'Tout configurer' }).click()
  await expect(sheet.locator('h2')).toHaveText('5 réglages sur 6 faits')
  await expect(sheet).toContainText('Un réglage a été refusé. Le reste continue de marcher.')
  await expect(sheet.locator('.q-result')).toHaveCount(6)
  const refused = sheet.locator('.q-result.no')
  await expect(refused).toHaveCount(1)
  await expect(refused).toHaveAttribute('data-item', 'location')
  await expect(refused).toContainText('Refusée · le SOS partira sans position')
  await expect(sheet.locator('.q-result[data-item="battery"]')).toContainText('Sans restriction')
  await expect(sheet.getByRole('button', { name: 'Épingler quand même' })).toBeVisible()
  await expect(sheet).toContainText('Le minimum est là : code parent connu.')
  expect(await page.evaluate(() => (window as unknown as { pins?: number }).pins)).toBeUndefined()
  for (const h of await heights(page, '.protect .q-actions .btn')) expect(h).toBeGreaterThanOrEqual(TAP_CHILD)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/q3-bilan.png`, fullPage: true })
  await sheet.getByRole('button', { name: 'Refaire « Position »' }).click()
  await expect(sheet.locator('.q-success h2')).toHaveText('Téléphone protégé')
  // « Refaire » garde l'heure de départ et les touchers du passage d'origine (revue du 17/12/2026).
  const calls = await page.evaluate(() => (window as unknown as { configureCalls: Record<string, unknown>[] }).configureCalls)
  expect(calls[0]).toEqual({})
  expect(calls[1]).toEqual({ items: ['location'], startedAt: expect.any(Number), touches: 13 })
  await expect(sheet.locator('.q-stat')).toHaveText(/^Fait en 5\d s · 17 touchers$/)
})

test('« Tout configurer » interrompu par le relancement de l’app (écran d’accueil accordé) : il reprend seul', async ({ page }) => {
  await openChild(page, {
    kiosk: { ...PARTIAL, guardEnabled: true },
    screening: ROLES_OFF,
    protection: { ...QUICK, home: true, configureRun: { startedAt: Date.now() - 20_000, touches: 3 } },
    pinned: true,
    configure: [{ items: ITEMS.map((id) => ({ id, done: true })), touches: 12, after: { ...ALL_DONE, configureRun: undefined }, screening: ROLES_ON }]
  })
  // Rouvert sans rien toucher, puis épinglé : « Téléphone protégé ».
  await expect(page.locator('.protect .q-success h2')).toHaveText('Téléphone protégé')
  expect(await page.evaluate(() => (window as unknown as { configureCalls: unknown[] }).configureCalls)).toEqual([{ resume: true }])
  // Heure de départ et touchers d'avant le relancement : 3 + 12 + le bouton.
  await expect(page.locator('.protect .q-stat')).toHaveText(/^Fait en (19|2\d) s · 16 touchers$/)
  // Écoute du déroulé posée avant la reprise : la première fenêtre annoncée n'est jamais perdue (revue du 17/12/2026).
  const log = await page.evaluate(() => (window as unknown as { nativeLog: string[] }).nativeLog)
  const listen = log.indexOf('AkaikyKiosk.addListener:protectionProgress')
  expect(listen).toBeGreaterThanOrEqual(0)
  expect(listen).toBeLessThan(log.indexOf('AkaikyKiosk.configureAll'))
})

test('« Tout configurer » : grisé tant que la protection des réglages n’est pas faite, sans épinglage d’office', async ({ page }) => {
  await openChild(page, {
    kiosk: PARTIAL,
    screening: ROLES_OFF,
    // Passage interrompu gardé, mais garde coupée : rien ne reprend seul.
    protection: { ...QUICK, guard: false, restricted: false, configureRun: { startedAt: Date.now() - 20_000, touches: 3 } },
    pinned: true,
    configure: [{ items: ITEMS.map((id) => ({ id, done: true })), touches: 12, after: ALL_DONE }]
  })
  // L'écran se rouvre pour le passage gardé, mais n'enchaîne rien.
  const sheet = page.locator('.protect')
  await expect(sheet.locator('.q-list li')).toHaveCount(6)
  await expect(sheet.getByRole('button', { name: 'Tout configurer' })).toBeDisabled()
  // Le minimum d'« Épingler maintenant » reste le seul code parent (décision du 17/12/2026).
  await expect(sheet.getByRole('button', { name: 'Épingler maintenant' })).toBeEnabled()
  expect(await page.evaluate(() => (window as unknown as { configureCalls?: unknown[] }).configureCalls)).toBeUndefined()
  expect(await page.evaluate(() => (window as unknown as { pins?: number }).pins)).toBeUndefined()
})

test('« Tout configurer » : protection des réglages à faire d’abord ; étape par étape et retour', async ({ page }) => {
  await openChild(page, { kiosk: PARTIAL, screening: ROLES_ON, protection: { ...QUICK, ...ALL_DONE, guard: false, restricted: false } })
  await page.getByRole('button', { name: 'Protéger ce téléphone' }).click()
  const sheet = page.locator('.protect')
  await expect(sheet).toContainText('À faire d’abord, à la main · 3 temps')
  await expect(sheet).toContainText('Déjà fait')
  await expect(sheet.getByRole('button', { name: 'Tout configurer' })).toHaveCount(0)
  await sheet.getByRole('button', { name: 'Faire la protection des réglages' }).click()
  await expect(sheet.locator('.focus')).toHaveAttribute('data-step', 'guard')
  // Épinglage proposé aussi dans la vue étape par étape.
  await expect(sheet.getByRole('button', { name: 'Épingler maintenant' })).toBeVisible()
  await sheet.getByRole('button', { name: 'Tout configurer d’un coup' }).click()
  await expect(sheet.locator('.q-card').first()).toBeVisible()
})

// « Débloquer Android » (NAR-344) : coque qui ouvre la boîte puis Infos de l'appli, garde dans la file.
const UNLOCK = { ...QUICK, guard: false, restricted: false, restrictedState: 'blocked', queueGuard: true }
const ITEMS_G = ['guard', ...ITEMS]

test('« Débloquer Android » : un bouton, puis « Tout configurer » enchaîne la garde et le reste ; épinglé', async ({ page }) => {
  await openChild(page, {
    kiosk: PARTIAL,
    screening: ROLES_OFF,
    protection: UNLOCK,
    // L'app ne lit pas l'opération d'Android : page de l'app ouverte après la boîte = `visited`.
    unlockAfter: { restrictedState: 'visited' },
    pinned: true,
    configure: [{ items: ITEMS_G.map((id) => ({ id, done: true })), touches: 15, after: { ...ALL_DONE, guard: true, restricted: true }, screening: ROLES_ON }]
  })
  await page.getByRole('button', { name: 'Protéger ce téléphone' }).click()
  const sheet = page.locator('.protect')
  await expect(sheet.locator('[data-step="unlock"]')).toContainText('1. Débloquer Android')
  await expect(sheet).toContainText('À faire d’abord · un menu à toucher')
  await expect(sheet.locator('.q-unlock-hint')).toHaveText('⋮ en haut à droite › « Autoriser les paramètres restreints » › code du téléphone')
  // Plus de manip en 3 temps : ni « 3 temps » ni bouton vers l'étape par étape pour la garde.
  await expect(sheet).not.toContainText('3 temps')
  await expect(sheet.locator('.q-list li')).toHaveCount(7)
  await expect(sheet.locator('.q-list li').first()).toHaveAttribute('data-item', 'guard')
  await expect(sheet.locator('.q-list li[data-item="guard"]')).toContainText('Protection des réglages')
  // Toujours possible : l'opération d'Android est illisible ; une garde refusée renverra au déblocage.
  await expect(sheet.getByRole('button', { name: 'Tout configurer' })).toBeEnabled()
  for (const h of await heights(page, '.protect .q-unlock')) expect(h).toBeGreaterThanOrEqual(TAP_CHILD)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/u1-debloquer.png`, fullPage: true })
  await sheet.getByRole('button', { name: 'Débloquer Android' }).click()
  await expect(sheet).toContainText('Page ouverte · « Tout configurer » le confirmera')
  await expect(sheet.getByRole('button', { name: 'Débloquer Android' })).toHaveCount(0)
  await expect(sheet.getByRole('button', { name: 'Rouvrir la page de l’appli' })).toBeVisible()
  expect(await page.evaluate(() => (window as unknown as { steps: unknown[] }).steps)).toEqual([{ step: 'unlock' }])
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/u2-debloque.png`, fullPage: true })
  await sheet.getByRole('button', { name: 'Tout configurer' }).click()
  await expect(sheet.locator('.q-success h2')).toHaveText('Téléphone protégé')
  await expect(sheet.locator('.q-big-ring')).toHaveText('7/7')
  expect(await page.evaluate(() => (window as unknown as { configureCalls: unknown[] }).configureCalls)).toEqual([{ guard: true }])
})

test('« Débloquer Android » : garde refusée (menu pas touché), « Refaire » rouvre la page de l’appli puis l’accessibilité', async ({ page }) => {
  await openChild(page, {
    kiosk: PARTIAL,
    screening: ROLES_OFF,
    protection: { ...UNLOCK, restrictedState: 'visited' },
    configure: [
      { items: ITEMS_G.map((id) => ({ id, done: id !== 'guard' })), touches: 14, after: ALL_DONE, screening: ROLES_ON },
      { items: ITEMS_G.map((id) => ({ id, done: true })), touches: 3, after: { guard: true, restricted: true } }
    ],
    pinned: true
  })
  await page.getByRole('button', { name: 'Protéger ce téléphone' }).click()
  const sheet = page.locator('.protect')
  await sheet.getByRole('button', { name: 'Tout configurer' }).click()
  await expect(sheet.locator('.q-result.no')).toHaveAttribute('data-item', 'guard')
  await expect(sheet.locator('.q-result.no')).toContainText('« Autoriser les paramètres restreints » pas encore touché')
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/u3-garde-refusee.png`, fullPage: true })
  await sheet.getByRole('button', { name: 'Refaire « Protection des réglages »' }).click()
  await expect(sheet.locator('.q-success h2')).toHaveText('Téléphone protégé')
  expect(await page.evaluate(() => (window as unknown as { steps: unknown[] }).steps)).toEqual([{ step: 'unlock' }])
  const calls = await page.evaluate(() => (window as unknown as { configureCalls: Record<string, unknown>[] }).configureCalls)
  expect(calls[1]).toEqual({ guard: true, items: ['guard'], startedAt: expect.any(Number), touches: 15 })
})

test('« Débloquer Android » : étape par étape, débloquer puis la garde en étape ordinaire, sans les 3 temps', async ({ page }) => {
  await openChild(page, { kiosk: PARTIAL, screening: ROLES_ON, protection: { ...UNLOCK, ...ALL_DONE, restrictedState: 'seen' } })
  await page.getByRole('button', { name: 'Protéger ce téléphone' }).click()
  const sheet = page.locator('.protect')
  await sheet.getByRole('button', { name: 'Régler étape par étape' }).click()
  const focus = sheet.locator('.focus')
  await expect(focus).toHaveAttribute('data-step', 'unlock')
  await expect(focus.locator('.phase')).toHaveCount(0)
  await expect(focus.locator('.help')).toContainText('« Autoriser les paramètres restreints »')
  await expect(sheet.locator('.ring-text')).toHaveText('4/7')
  await expect(sheet.locator('.list .step[data-step="guard"]')).toContainText('Protection des réglages')
  await sheet.locator('.list .step[data-step="guard"]').click()
  await expect(focus).toHaveAttribute('data-step', 'guard')
  await expect(focus.locator('.phase')).toHaveCount(0)
  await expect(focus.getByRole('button', { name: 'Ouvrir l’accessibilité' })).toBeVisible()
})

test('« Débloquer Android » : Android 12, rien à débloquer, la garde est dans « Tout configurer »', async ({ page }) => {
  await openChild(page, {
    kiosk: PARTIAL,
    screening: ROLES_OFF,
    protection: { ...UNLOCK, sdk: 31, restrictedState: undefined, restricted: undefined, perms: { calls: false, sms: false, location: false } },
    configure: [{ items: ITEMS_G.map((id) => ({ id, done: id !== 'guard' })), touches: 12, after: ALL_DONE }]
  })
  await page.getByRole('button', { name: 'Protéger ce téléphone' }).click()
  const sheet = page.locator('.protect')
  await expect(sheet.locator('[data-step="unlock"]')).toHaveCount(0)
  await expect(sheet).not.toContainText('Protection des réglages · ')
  await expect(sheet.locator('.q-list li').first()).toHaveAttribute('data-item', 'guard')
  await sheet.getByRole('button', { name: 'Tout configurer' }).click()
  await expect(sheet.locator('.q-result.no')).toHaveAttribute('data-item', 'guard')
  await expect(sheet.locator('.q-result.no')).toContainText('Refusée · l’enfant peut ouvrir les réglages')
  expect(await page.evaluate(() => (window as unknown as { configureCalls: unknown[] }).configureCalls)).toEqual([{ guard: true }])
})

test('mode simple, épinglé : badge « Protection partielle » et cadenas, sans carte ni applications', async ({ page }) => {
  await openChild(page, { kiosk: { ...PARTIAL, armed: true, locked: true, guardEnabled: true }, screening: { available: true, held: true }, apps: [{ package: 'org.example.a', label: 'A' }] })
  await expect(page.locator('.partial-badge')).toHaveText('Protection partielle')
  await expect(page.locator('.status .parent-code')).toBeVisible()
  await expect(page.locator('.protect-card')).toHaveCount(0)
  await expect(page.getByRole('navigation', { name: 'Mes applications' })).toHaveCount(0)
  await expectSosVisible(page)
})

test('mode simple, épinglé, toutes les étapes faites : badge « Protégé »', async ({ page }) => {
  await openChild(page, { kiosk: { ...PARTIAL, armed: true, locked: true, guardEnabled: true }, screening: { available: true, held: true }, protection: STEPS_ALL })
  await expect(page.locator('.partial-badge')).toHaveText('Protégé')
  await expect(page.locator('.partial-badge')).toHaveClass(/protected/)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/p5-accueil-protege.png` })
})

test('mode simple, sortie du parent : carte compacte « Protection réduite · 5/7 », garde en pause', async ({ page }) => {
  await openChild(page, {
    kiosk: { ...PARTIAL, armed: true, locked: false, unlockedUntil: Date.now() + 15 * 60_000, guardEnabled: true },
    screening: { available: true, held: true },
    protection: { ...STEPS_ALL, admin: false, battery: false }
  })
  await expect(page.locator('.parent-bar')).toContainText('Mode parent')
  const card = page.locator('.setup-card')
  await expect(card).toHaveClass(/reduced/)
  await expect(card).toContainText('Protection réduite')
  await expect(card).toContainText('2 protections coupées')
  await expect(card.locator('.setup-ring')).toHaveText('5/7')
  await expect(page.getByText('Garde des réglages en pause')).toHaveCount(0)
  await expect(page.locator('.partial-badge')).toHaveCount(0)
  for (const h of await heights(page, '.setup-card')) expect(h).toBeGreaterThanOrEqual(TAP_CHILD)
  if (SHOTS) await card.screenshot({ path: `${SHOTS}/c1-compacte-reduite.png` })
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/c3-accueil-reduite.png` })
  await card.click()
  await expect(page.locator('.protect .sub')).toHaveText('Mode parent · Android 14')
  await expect(page.locator('.protect .focus')).toHaveAttribute('data-step', 'admin')
})

test('mode simple, sortie du parent, tout actif : carte compacte « Téléphone protégé · 7/7 »', async ({ page }) => {
  await openChild(page, {
    kiosk: { ...PARTIAL, armed: true, locked: false, unlockedUntil: Date.now() + 15 * 60_000, guardEnabled: true },
    screening: { available: true, held: true },
    protection: STEPS_ALL
  })
  const card = page.locator('.setup-card')
  await expect(card).toHaveClass(/full/)
  await expect(card).toContainText('Téléphone protégé')
  await expect(card).toContainText('Tout est actif')
  await expect(card.locator('.setup-ring')).toHaveText('7/7')
  if (SHOTS) await card.screenshot({ path: `${SHOTS}/c2-compacte-protege.png` })
  await card.click()
  await expect(page.locator('.protect')).toBeVisible()
})

test('retrait de la protection (NAR-347, écrans NAR-348) : étapes dans l’ordre, feuille « Tout retirer », fin en deux gestes', async ({ page }) => {
  await openChild(page, {
    kiosk: { ...PARTIAL, armed: true, locked: false, unlockedUntil: Date.now() + 15 * 60_000, guardEnabled: true },
    screening: { available: true, held: true },
    protection: { ...STEPS_ALL, home: false, battery: false, removable: true, perms: { calls: true, sms: true, notifications: true, location: false } }
  })
  // Captures à la taille des maquettes (390 × 844).
  if (SHOTS) await page.setViewportSize({ width: 390, height: 844 })
  await page.locator('.setup-card').click()
  await page.locator('.rp').getByRole('button', { name: /Retirer la protection/ }).click()
  const scr = page.getByRole('dialog', { name: 'Retirer la protection' })
  await expect(scr).toContainText('Sur le téléphone de Fy')
  // Épinglage, administrateur, garde, 4 permissions, écran d'accueil, batterie : accueil et batterie retirés.
  await expect(scr.locator('.rp-progress')).toHaveText('3 sur 9 retirées')
  await expect(scr.locator('[data-remove="pin"]')).toContainText('À faire maintenant')
  await expect(scr.locator('[data-remove="pin"]')).toContainText('Une fois retiré, Fy peut quitter Akaiky.')
  await expect(scr).toContainText('Après l’étape 1')
  // Administrateur et protection des réglages : grisés tant que l'épinglage tient.
  await expect(scr.locator('[data-remove="admin"]').getByRole('button', { name: 'Retirer' })).toBeDisabled()
  await expect(scr.locator('[data-remove="guard"]').getByRole('button', { name: 'Retirer' })).toBeDisabled()
  await expect(scr.locator('[data-remove="permissions"]')).toContainText('3 sur 4 actives · mises à jour au retour')
  await expect(scr.locator('[data-perm]')).toHaveText([/Appels\s*Active/, /SMS du SOS\s*Active/, /Notifications\s*Active/, /Position\s*Retirée/])
  await expect(scr.locator('.rp-already')).toHaveText('Déjà retiré : écran d’accueil, batterie sans limite')
  if (SHOTS) {
    await page.screenshot({ path: `${SHOTS}/r1-liste.png` })
    await scr.evaluate((el) => el.scrollTo(0, el.scrollHeight))
    await page.screenshot({ path: `${SHOTS}/r1-liste-bas.png` })
    await scr.evaluate((el) => el.scrollTo(0, 0))
  }
  // « Tout retirer » : ce qui change, ce qui continue ; focus sur « Annuler », qui ne retire rien.
  await scr.getByRole('button', { name: 'Tout retirer pour désinstaller' }).click()
  const sheet = page.getByRole('alertdialog')
  await expect(sheet).toContainText('Tout retirer ?')
  await expect(sheet).toContainText('Fy pourra quitter Akaiky et le désinstaller.')
  await expect(sheet.locator('.rp-effects').first().locator('li')).toHaveText([/Fy peut quitter Akaiky/, /L’app devient désinstallable/, /Les Réglages s’ouvrent/])
  await expect(sheet).toContainText('Pas d’alerte de contournement')
  await expect(sheet).toContainText('rendus à la désinstallation')
  await expect(sheet.getByRole('button', { name: 'Annuler' })).toBeFocused()
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/r2-tout-retirer.png` })
  await sheet.getByRole('button', { name: 'Annuler' }).click()
  await expect(sheet).toHaveCount(0)
  expect(await page.evaluate(() => (window as unknown as { removed?: string[] }).removed ?? [])).toEqual([])
  // Un par un, dans l'ordre : épinglage, puis l'administrateur se débloque.
  await scr.locator('[data-remove="pin"]').getByRole('button', { name: 'Retirer' }).click()
  await expect(sheet).toContainText('Retirer « Épinglage de l’app » ?')
  await expect(sheet.getByRole('button', { name: 'Annuler' })).toBeFocused()
  await sheet.getByRole('button', { name: 'Retirer' }).click()
  await expect(scr.locator('[data-remove="pin"]')).toContainText('Retirée')
  await expect(scr.locator('.rp-progress')).toHaveText('4 sur 9 retirées')
  await scr.locator('[data-remove="admin"]').getByRole('button', { name: 'Retirer' }).click()
  await expect(sheet).toContainText('L’app devient désinstallable.')
  await sheet.getByRole('button', { name: 'Retirer' }).click()
  await expect(scr.locator('[data-remove="admin"]')).toContainText('Retirée')
  // Réglage d'Android : ouvert directement, sans confirmation.
  await scr.getByRole('button', { name: 'Ouvrir « Permissions » dans Android' }).click()
  await expect.poll(() => page.evaluate(() => (window as unknown as { removed?: string[] }).removed)).toEqual(['pin', 'admin', 'permissions'])
  await scr.getByRole('button', { name: 'Tout retirer pour désinstaller' }).click()
  await expect(sheet.locator('.rp-effects').first().locator('li')).toHaveText([/Les Réglages s’ouvrent/])
  await sheet.getByRole('button', { name: 'Tout retirer' }).click()
  const done = page.getByRole('dialog', { name: 'Protection retirée' })
  await expect(done).toContainText('Encore deux gestes pour libérer ce téléphone.')
  await expect(done).toContainText('Retirer le téléphone de Fy')
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/r3-retiree.png` })
  expect(await page.evaluate(() => (window as unknown as { removed?: string[] }).removed)).toEqual(['pin', 'admin', 'permissions', 'all'])
  await done.getByRole('button', { name: 'Désinstaller Akaiky' }).click()
  expect(await page.evaluate(() => (window as unknown as { uninstalls?: number }).uninstalls)).toBe(1)
  for (const h of await heights(page, '.rp-done button')) expect(h).toBeGreaterThanOrEqual(44)
  await done.getByRole('button', { name: 'Garder Akaiky sans protection' }).click()
  await expect(done).toHaveCount(0)
  await expect(scr).toHaveCount(0)
  await expect(page.locator('.protect')).toBeVisible()
})

test('retrait de la protection : le bouton retour d’Android referme la feuille, puis l’écran', async ({ page }) => {
  await openChild(page, {
    kiosk: { ...PARTIAL, armed: true, locked: false, unlockedUntil: Date.now() + 15 * 60_000, guardEnabled: true },
    screening: { available: true, held: true },
    protection: { ...STEPS_ALL, removable: true }
  })
  await page.locator('.setup-card').click()
  await page.locator('.rp').getByRole('button', { name: /Retirer la protection/ }).click()
  const scr = page.getByRole('dialog', { name: 'Retirer la protection' })
  // Coque sans détail des permissions : une ligne « Actives », sans groupes.
  await expect(scr.locator('[data-remove="permissions"]')).toContainText('Actives · mises à jour au retour')
  await expect(scr.locator('[data-perm]')).toHaveCount(0)
  await expect(scr.locator('[data-remove="home"]')).toBeVisible()
  for (const h of await heights(page, '.rp-screen button')) expect(h).toBeGreaterThanOrEqual(44)
  await scr.getByRole('button', { name: 'Tout retirer pour désinstaller' }).click()
  await expect(page.getByRole('alertdialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
  await expect(scr).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(scr).toHaveCount(0)
  expect(await page.evaluate(() => (window as unknown as { removed?: string[] }).removed ?? [])).toEqual([])
})

test('retrait de la protection : absent d’une coque antérieure', async ({ page }) => {
  await openChild(page, {
    kiosk: { ...PARTIAL, armed: true, locked: false, unlockedUntil: Date.now() + 15 * 60_000, guardEnabled: true },
    screening: { available: true, held: true },
    protection: STEPS_ALL
  })
  await page.locator('.setup-card').click()
  await expect(page.locator('.protect')).toBeVisible()
  await expect(page.locator('.rp')).toHaveCount(0)
})

test('son de la sirène (NAR-336) : carte compacte, liste des sons, écouter, choisir, revenir à Akaiky', async ({ page }) => {
  await openChild(page, {
    kiosk: { ...PARTIAL, armed: true, locked: false, unlockedUntil: Date.now() + 15 * 60_000, guardEnabled: true },
    screening: { available: true, held: true },
    protection: STEPS_ALL,
    sirenSound: { custom: false, title: null, id: null },
    sirenSounds: [{ id: '00000000000000a1', title: 'Argon' }, { id: '00000000000000b2', title: 'Jump-Start' }]
  })
  const card = page.getByTestId('siren-sound')
  await expect(card.locator('.current')).toHaveText('Son de la sirène : Akaiky')
  // Sirène coupée dans la configuration : la carte le dit.
  await expect(card).toContainText('Coupée par les parents · pas de son en SOS')
  expect((await card.boundingBox())!.height).toBeGreaterThanOrEqual(TAP_CHILD)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/s1-carte-sirene.png` })
  await card.click()
  const screen = page.getByTestId('siren-screen')
  await expect(screen.getByRole('heading', { name: 'Son de la sirène SOS' })).toBeVisible()
  await expect(screen).toContainText('Sirène coupée par les parents pour l’instant.')
  const radios = screen.getByRole('radio')
  await expect(radios).toHaveCount(3)
  await expect(screen.getByRole('radio', { name: /Akaiky/ })).toHaveAttribute('aria-checked', 'true')
  await screen.getByRole('button', { name: 'Écouter Jump-Start' }).click()
  await expect.poll(() => page.evaluate(() => (window as unknown as { previewIds?: string[] }).previewIds)).toEqual(['00000000000000b2'])
  await expect(screen.getByRole('button', { name: 'Arrêter Jump-Start' })).toBeVisible()
  await screen.getByRole('radio', { name: /Argon/ }).click()
  await expect(screen.getByRole('radio', { name: /Argon/ })).toHaveAttribute('aria-checked', 'true')
  await expect(screen.getByRole('radio', { name: /Argon/ })).toContainText('Choisi')
  for (const h of await heights(page, '[data-testid="siren-screen"] .play')) expect(h).toBeGreaterThanOrEqual(44)
  for (const h of await heights(page, '[data-testid="siren-screen"] .pick')) expect(h).toBeGreaterThanOrEqual(TAP_CHILD)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/s2-ecran-sirene.png` })
  await screen.getByRole('button', { name: 'Retour' }).click()
  await expect(screen).toHaveCount(0)
  await expect(card.locator('.current')).toHaveText('Son de la sirène : Argon')
  await card.click()
  await page.getByTestId('siren-screen').getByRole('radio', { name: /Akaiky/ }).click()
  await expect(page.getByTestId('siren-screen').getByRole('radio', { name: /Akaiky/ })).toHaveAttribute('aria-checked', 'true')
  await page.keyboard.press('Escape')
  await expect(card.locator('.current')).toHaveText('Son de la sirène : Akaiky')
})

test('son de la sirène : coque NAR-331 sans liste, ancien parcours dans l’écran', async ({ page }) => {
  await openChild(page, {
    kiosk: { ...PARTIAL, armed: true, locked: false, unlockedUntil: Date.now() + 15 * 60_000, guardEnabled: true },
    screening: { available: true, held: true },
    protection: STEPS_ALL,
    sirenSound: { custom: false, title: null }
  })
  await page.getByTestId('siren-sound').click()
  const screen = page.getByTestId('siren-screen')
  await screen.getByRole('button', { name: 'Écouter' }).click()
  await expect.poll(() => page.evaluate(() => (window as unknown as { previews?: number }).previews)).toBe(1)
  await screen.getByRole('button', { name: 'Changer' }).click()
  await expect(screen).toContainText('Argon')
  await screen.getByRole('button', { name: 'Revenir à la sirène Akaiky' }).click()
  await expect(screen.getByRole('button', { name: 'Revenir à la sirène Akaiky' })).toHaveCount(0)
})

test('son de la sirène : téléphone verrouillé ou coque antérieure, pas de carte', async ({ page }) => {
  await openChild(page, { kiosk: { ...PARTIAL, armed: true, locked: true, guardEnabled: true }, screening: { available: true, held: true }, sirenSound: { custom: true, title: 'Argon' } })
  await expect(page.locator('.partial-badge')).toBeVisible()
  await expect(page.getByTestId('siren-sound')).toHaveCount(0)
})

test('mode parent sur un téléphone à encoche : la barre n’est pas recouverte par l’en-tête collant', async ({ page }) => {
  await openChild(page, {
    kiosk: { ...PARTIAL, armed: true, locked: false, unlockedUntil: Date.now() + 15 * 60_000, guardEnabled: true },
    screening: { available: true, held: true },
    protection: STEPS_ALL
  })
  await page.addStyleTag({ content: ':root { --safe-top: 40px !important; }' })
  const bar = page.locator('.parent-bar')
  await expect(bar).toContainText('Mode parent')
  // Le bas de la barre (bouton « Reverrouiller ») est bien ce qui est dessiné à cet endroit.
  const box = (await bar.boundingBox())!
  const onTop = await page.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest('.parent-bar'), [box.x + box.width - 30, box.y + box.height - 4])
  expect(onTop).toBe(true)
})

// Doigt resté sur l'écran au changement d'écran : l'appui de 3 s lance le SOS et ouvre l'écran rouge
// sous le doigt. Le lâcher (ou un doigt qui continue de bouger puis se lève) ne doit jamais toucher
// « Annuler l'alerte » ni « Appeler les secours ». Vrai toucher (CDP), pas la souris.
async function touchHold(page: Page, ms: number) {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 })
  const box = (await page.locator('.actions .sos').boundingBox())!
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] })
  await page.waitForTimeout(ms)
  return {
    at,
    cdp,
    move: (p: { x: number, y: number }) => cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [p] }),
    up: () => cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }),
    // Tape d'un doigt réel (~80 ms de contact) : sans pause, Chrome chargé ne reconnaît pas toujours
    // une tape juste après un long appui glissé (pointerdown/pointerup, aucun clic).
    tap: async (p: { x: number, y: number }) => {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p] })
      await page.waitForTimeout(80)
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    }
  }
}
const counts = (page: Page) => page.evaluate(() => {
  const w = window as unknown as { sosCancels?: number, sosEmergencies?: number }
  return { cancels: w.sosCancels ?? 0, emergencies: w.sosEmergencies ?? 0 }
})
const RUNNING = { active: true, status: 'calling', runId: 'r1', index: 0, calls: CALLS, sms: SMS, positionKnown: true }

const centre = (b: { x: number, y: number, width: number, height: number }) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 })

// Garde (NAR-341) : boutons à toucher actifs 1 s après l'apparition ; « Annuler l'alerte » se tient 2 s.
const ARM_MS = 1000
const armedSoon = (page: Page) => expect(page.locator('.sos-sent.arming')).toHaveCount(0, { timeout: ARM_MS + 4000 })
const press = async (finger: Awaited<ReturnType<typeof touchHold>>, p: { x: number, y: number }, ms: number) => {
  await finger.cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p] })
  await finger.cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [p] })
  await new Promise((r) => setTimeout(r, ms))
  await finger.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
}

// Toutes les surfaces où l'écran rouge s'ouvre : verrouillé (Device Owner), mode simple, libéré.
const SURFACES: [string, Scenario['kiosk']][] = [
  ['verrouillé', { deviceOwner: true, armed: true, locked: true }],
  ['mode simple', { deviceOwner: false, armed: true, locked: true, mode: 'partial' }],
  ['libéré', { deviceOwner: true, armed: false, locked: false }]
]
for (const [name, kiosk] of SURFACES) {
  test(`SOS ${name} : le doigt qui a tenu 3 s se lève sans annuler l’alerte ni appeler les secours`, async ({ page }) => {
    await openChild(page, { kiosk, screening: { available: true, held: true }, sos: RUNNING })
    const sosBox = (await page.locator('.actions .sos').boundingBox())!
    const finger = await touchHold(page, 3400)
    const view = page.getByRole('dialog', { name: 'On prévient ta famille' })
    await expect(view).toBeVisible()
    // Maquette du 18/12/2026 : secours en haut, loin du bouton SOS ; « Annuler » à tenir 2 s.
    const emergencyBox = (await view.locator('.call-emergency').boundingBox())!
    expect(emergencyBox.y + emergencyBox.height).toBeLessThan(sosBox.y)
    await expect(view.locator('.cancel-hint')).toHaveText('Maintiens appuyé 2 s pour annuler')
    await finger.up()
    await page.waitForTimeout(800)
    expect(await counts(page)).toEqual({ cancels: 0, emergencies: 0 })
    await expect(view).toBeVisible()
  })
}

test('SOS : doigt resté posé qui glisse sur « Annuler » et y reste 2,5 s : rien n’est annulé ; un appui neuf de 2 s annule', async ({ page }) => {
  await openChild(page, { kiosk: { deviceOwner: true, armed: true, locked: true }, screening: { available: true, held: true }, sos: RUNNING })
  const finger = await touchHold(page, 3400)
  const view = page.getByRole('dialog', { name: 'On prévient ta famille' })
  await expect(view).toBeVisible()
  const cancel = centre((await view.locator('.cancel').boundingBox())!)
  await finger.move(cancel)
  // Le doigt reste immobile sur « Annuler » plus de 2 s : il a commencé sur le bouton SOS, il ne compte pas.
  await page.waitForTimeout(2500)
  await finger.up()
  await page.waitForTimeout(400)
  expect(await counts(page)).toEqual({ cancels: 0, emergencies: 0 })
  await expect(view).toBeVisible()
  await press(finger, cancel, 2300)
  await expect.poll(() => counts(page)).toEqual({ cancels: 1, emergencies: 0 })
})

test('SOS : « Annuler l’alerte » ne s’annule ni d’une tape ni d’un appui d’1 s ; il faut 2 s', async ({ page }) => {
  await openChild(page, { kiosk: { deviceOwner: true, armed: true, locked: true }, screening: { available: true, held: true }, sos: RUNNING })
  const finger = await touchHold(page, 3100)
  const view = page.getByRole('dialog', { name: 'On prévient ta famille' })
  await expect(view).toBeVisible()
  await finger.up()
  await armedSoon(page)
  const cancel = centre((await view.locator('.cancel').boundingBox())!)
  await finger.tap(cancel)
  await press(finger, cancel, 1000)
  await page.waitForTimeout(1500)
  expect(await counts(page)).toEqual({ cancels: 0, emergencies: 0 })
  if (SHOTS) {
    await finger.cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [cancel] })
    await page.waitForTimeout(1000)
    await page.screenshot({ path: `${SHOTS}/sos-annuler-maintenu.png` })
    await finger.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await page.waitForTimeout(300)
  }
  await press(finger, cancel, 2300)
  await expect.poll(() => counts(page)).toEqual({ cancels: 1, emergencies: 0 })
})

test('SOS : appui réflexe sur « Appeler les secours » dans la première seconde ignoré, puis il appelle', async ({ page }) => {
  await openChild(page, { kiosk: { deviceOwner: true, armed: true, locked: true }, screening: { available: true, held: true }, sos: RUNNING })
  const finger = await touchHold(page, 3100)
  const view = page.getByRole('dialog', { name: 'On prévient ta famille' })
  await expect(view).toBeVisible()
  await finger.up()
  const emergency = centre((await view.locator('.call-emergency').boundingBox())!)
  await finger.tap(emergency)
  if (await page.locator('.sos-sent.arming').count()) expect(await counts(page)).toEqual({ cancels: 0, emergencies: 0 })
  else test.info().annotations.push({ type: 'lent', description: 'tape réflexe après l’armement' })
  await armedSoon(page)
  await page.evaluate(() => { (window as unknown as { sosEmergencies: number }).sosEmergencies = 0 })
  await finger.tap(emergency)
  await expect.poll(() => counts(page)).toEqual({ cancels: 0, emergencies: 1 })
})

test('SOS : un autre doigt posé une fois l’écran armé ne laisse pas passer le clic du doigt qui a tenu SOS', async ({ page }) => {
  await openChild(page, { kiosk: { deviceOwner: true, armed: true, locked: true }, screening: { available: true, held: true }, sos: RUNNING })
  await holdSos(page, 3300)
  await page.mouse.up()
  const view = page.getByRole('dialog', { name: 'On prévient ta famille' })
  await expect(view).toBeVisible()
  await armedSoon(page)
  // Événements du navigateur rejoués tels quels : un second doigt (7) se pose sur les étapes, puis
  // le clic du doigt resté posé depuis l'accueil (3, jamais posé sur cet écran) arrive sur les secours.
  const click = (pointerId: number) => page.evaluate((id) => {
    document.querySelector('.sos-sent .call-emergency')!.dispatchEvent(new PointerEvent('click', { bubbles: true, cancelable: true, pointerId: id, pointerType: 'touch', detail: 1 }))
  }, pointerId)
  await page.evaluate(() => {
    document.querySelector('.sos-sent .steps')!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 7, pointerType: 'touch' }))
  })
  await click(3)
  await page.waitForTimeout(200)
  expect(await counts(page)).toEqual({ cancels: 0, emergencies: 0 })
  await click(7)
  await expect.poll(() => counts(page)).toEqual({ cancels: 0, emergencies: 1 })
})

test('SOS au clavier : secours après l’armement ; « Annuler » en tenant Entrée 2 s', async ({ page }) => {
  await openChild(page, { kiosk: { deviceOwner: true, armed: true, locked: true }, screening: { available: true, held: true }, sos: RUNNING })
  await holdSos(page, 3300)
  await page.mouse.up()
  const view = page.getByRole('dialog', { name: 'On prévient ta famille' })
  await expect(view).toBeVisible()
  await view.locator('.call-emergency').focus()
  await page.keyboard.press('Enter')
  if (await page.locator('.sos-sent.arming').count()) expect(await counts(page)).toEqual({ cancels: 0, emergencies: 0 })
  await armedSoon(page)
  await page.evaluate(() => { (window as unknown as { sosEmergencies: number }).sosEmergencies = 0 })
  await page.keyboard.press('Enter')
  await expect.poll(() => counts(page)).toEqual({ cancels: 0, emergencies: 1 })
  await view.locator('.cancel').focus()
  await page.keyboard.press('Enter')
  await page.waitForTimeout(300)
  expect((await counts(page)).cancels).toBe(0)
  await page.keyboard.down('Enter')
  await page.waitForTimeout(2300)
  await page.keyboard.up('Enter')
  await expect.poll(() => counts(page)).toEqual({ cancels: 1, emergencies: 1 })
})

for (const [w, h] of [[800, 360], [640, 360]] as const) {
  test.describe(`écran couché ${w}×${h}, SOS en cours`, () => {
    test.use({ viewport: { width: w, height: h } })
    test('le doigt qui a tenu le SOS rond se lève sans rien annuler', async ({ page }) => {
      await openChild(page, { kiosk: { deviceOwner: true, armed: true, locked: true }, screening: { available: true, held: true }, sos: RUNNING })
      const finger = await touchHold(page, 3400)
      await expect(page.getByRole('dialog', { name: 'On prévient ta famille' })).toBeVisible()
      await finger.up()
      await page.waitForTimeout(800)
      expect(await counts(page)).toEqual({ cancels: 0, emergencies: 0 })
    })
  })
}
