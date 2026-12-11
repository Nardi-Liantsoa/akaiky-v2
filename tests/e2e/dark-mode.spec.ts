import { expect, test, type Page } from '@playwright/test'
import { FAMILY, mockApi, USER } from './mock'

// Mode sombre (canvas « Encore plus loin », board D, NAR-311) : l'app parent suit le réglage du téléphone,
// sans option. Fond nuit, et chaque texte visible garde un contraste de 4.5:1 (3:1 pour un grand texte)
// sur son fond réel, sur l'accueil, le journal et l'écran de l'alerte SOS.
const ago = (s: number) => new Date(Date.now() - s * 1000).toISOString()
const FY = { id: '6f1c2b1e-0000-4000-8000-000000000101', firstName: 'Rasoa', avatarColor: 'orange', createdAt: '2026-11-10T10:00:00Z', parentCodeSetAt: '2026-11-12T10:00:00Z', remoteUnlockUntil: null, phoneLastSeenAt: ago(120), sosSiren: false, phone: '+261341234567' }
const TO_LINK = { ...FY, id: '6f1c2b1e-0000-4000-8000-000000000102', firstName: 'Rakoto', avatarColor: 'blue', phoneLastSeenAt: null, phone: null }
const SOS_ID = '6f1c2b1e-0000-4000-8000-0000000005a1'
const sos = { id: SOS_ID, childId: FY.id, startedAt: ago(12), endsAt: new Date(Date.now() + 14 * 60_000).toISOString(), cancelledAt: null, handledAt: null, status: 'active' }
const JOURNAL = [
  { id: '6f1c2b1e-0000-4000-8000-000000000501', kind: 'message', at: ago(600), slot: 1, readBy: [], readByMe: false },
  { id: '6f1c2b1e-0000-4000-8000-000000000502', kind: 'call_blocked', at: ago(1800), contactId: null, name: null, phone: '+261329876543', durationS: null },
  { id: '6f1c2b1e-0000-4000-8000-000000000503', kind: 'call_out', at: ago(3600), contactId: null, name: 'Maman', phone: '+261331234567', durationS: 134 }
]
function api(withSos: boolean) {
  return {
    'GET /api/auth/me': () => ({ body: { user: USER } }),
    'GET /api/auth/mfa/status': () => ({ body: { challenge: null } }),
    'GET /api/families/me': () => ({ body: FAMILY }),
    'GET /api/children': () => ({ body: [FY, TO_LINK] }),
    'GET /api/families/me/sos': () => ({ body: { alerts: withSos ? [sos] : [] } }),
    [`GET /api/sos/${SOS_ID}`]: () => ({ body: { ...sos, handledBy: null, position: null, events: [{ kind: 'coming', at: ago(5), name: 'Papa', isMe: false }], runs: [] } }),
    [`POST /api/sos/${SOS_ID}/seen`]: () => ({ body: { ...sos, handledBy: null, position: null, events: [] } }),
    [`GET /api/children/${FY.id}/status`]: () => ({ body: { devices: [{ id: '6f1c2b1e-0000-4000-8000-0000000000d1', model: 'Pixel 3a', batteryPct: 74, charging: false, network: 'wifi', simState: 'ready', statusAt: ago(120), alerts: [] }] } }),
    [`GET /api/children/${FY.id}/journal`]: () => ({ body: { items: JOURNAL, next: null } })
  }
}

// Textes visibles sous le seuil WCAG : couleur du texte composée sur le premier fond opaque des ancêtres.
async function lowContrast(page: Page) {
  return page.evaluate(() => {
    const ctx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true })!
    const rgba = (css: string) => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = '#000'; ctx.fillStyle = css; ctx.fillRect(0, 0, 1, 1); const d = ctx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255] }
    const over = (top: number[], under: number[]) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3]))
    const lum = (c: number[]) => { const [r, g, b] = c.map((v) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
    function background(el: Element | null): number[] {
      const layers: number[][] = []
      for (let e = el; e; e = e.parentElement) {
        const c = rgba(getComputedStyle(e).backgroundColor)
        if (c[3] > 0) layers.push(c)
        if (c[3] >= 1) break
      }
      let base = rgba(getComputedStyle(document.body).backgroundColor)
      for (const l of layers.reverse()) base = l[3] >= 1 ? l.slice(0, 3) : over(l, base)
      return base
    }
    const out: string[] = []
    for (const el of document.querySelectorAll<HTMLElement>('body *')) {
      if (el.closest('svg, [aria-hidden="true"], .visually-hidden')) continue
      const text = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent ?? '').join('').trim()
      if (!text) continue
      const style = getComputedStyle(el)
      const box = el.getBoundingClientRect()
      if (!box.width || !box.height || style.visibility === 'hidden' || box.bottom < 0 || box.top > innerHeight) continue
      let faded = false
      for (let e: HTMLElement | null = el; e; e = e.parentElement) if (parseFloat(getComputedStyle(e).opacity) < 1) faded = true
      if (faded) continue
      const bg = background(el)
      const fg = over(rgba(style.color), bg)
      const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x)
      const ratio = (a + 0.05) / (b + 0.05)
      const size = parseFloat(style.fontSize)
      const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700)
      if (ratio < (large ? 3 : 4.5)) out.push(`${el.tagName.toLowerCase()}.${el.className} « ${text.slice(0, 40)} » ${ratio.toFixed(2)} (${style.color} sur rgb(${bg.map(Math.round).join(',')}))`)
    }
    return out
  })
}
const bodyLuminance = (page: Page) => page.evaluate(() => {
  const m = getComputedStyle(document.body).backgroundColor.match(/\d+/g)!.map(Number)
  return (0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]) / 255
})

test.use({ colorScheme: 'dark', viewport: { width: 390, height: 1600 } })

for (const [name, path, withSos, heading] of [
  ['accueil', '/espace', false, /^(Bonjour|Bonsoir) Alice$/],
  ['journal', '/espace/journal', false, 'Journal'],
  ['alerte SOS', `/espace/sos/${SOS_ID}`, true, 'Rasoa a besoin d’aide'],
  ['accueil pendant un SOS (bandeau)', '/espace', true, /^(Bonjour|Bonsoir) Alice$/],
  ['réglages', '/espace/reglages', false, 'Réglages'],
  ['famille', '/espace/famille', false, 'Famille']
] as const) {
  test(`mode sombre, ${name} : fond nuit, textes lisibles (contraste ≥ 4.5:1)`, async ({ page }) => {
    await mockApi(page, api(withSos))
    await page.goto(path)
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible()
    await page.waitForLoadState('networkidle')
    expect(await bodyLuminance(page)).toBeLessThan(0.15)
    expect(await lowContrast(page)).toEqual([])
  })
}

test('mode clair inchangé : fond crème', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await mockApi(page, api(false))
  await page.goto('/espace')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(246, 243, 238)')
})
