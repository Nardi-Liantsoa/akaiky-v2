import { describe, expect, it, vi } from 'vitest'
import { computed, createSSRApp, h, type Ref } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { MESSAGES } from '../../i18n/messages'
import type { SosChannelState } from '../../native/alerts'

// Carte « Notifications » de Mon compte : l'état et son test dans un bloc, les alertes SOS (Android)
// dans un second, teinté selon leur état, avec le bouton de réglage seulement s'il y a à régler.
vi.mock('../../composables/useT', () => ({ useT: () => computed(() => MESSAGES.fr) }))
const state = vi.hoisted(() => ({ push: null as unknown, channel: null as unknown }))
vi.mock('../../lib/parentPush', async () => {
  const { ref } = await import('vue')
  state.push = ref('granted')
  state.channel = ref(null)
  return { pushState: state.push, sosChannel: state.channel, enablePush: vi.fn(), openSosSettings: vi.fn(), refreshSosChannel: vi.fn() }
})
const { default: NotificationsCard } = await import('./NotificationsCard.vue')
const p = MESSAGES.fr.push
async function render(push: string, channel: SosChannelState | null) {
  ;(state.push as Ref<string>).value = push
  ;(state.channel as Ref<SosChannelState | null>).value = channel
  return renderToString(createSSRApp({ render: () => h(NotificationsCard) }))
}
const ch = (o: Partial<SosChannelState>): SosChannelState => ({ exists: true, enabled: true, bypassDnd: false, dndOn: false, ...o })
// Bloc SOS teinté selon l'état (classe du ton, quel que soit l'ordre des classes).
const block = (html: string, tone: string) => (html.match(/class="([^"]*\bsos\b[^"]*)"/)?.[1].split(' ') ?? []).includes(tone)

describe('NotificationsCard', () => {
  it('activées, SOS autorisé en « Ne pas déranger » : bloc vert, pas de réglage proposé', async () => {
    const html = await render('granted', ch({ bypassDnd: true }))
    expect(html).toContain(p.on)
    expect(html).toContain(p.test)
    expect(block(html, 'ok')).toBe(true)
    expect(html).toContain(p.sosDndOn)
    expect(html).not.toContain(p.sosSettings)
    expect(html).not.toContain('role="alert"')
  })

  it('SOS muettes en « Ne pas déranger » : bloc d’avertissement avec son réglage', async () => {
    const html = await render('granted', ch({}))
    expect(block(html, 'warn')).toBe(true)
    expect(html).toContain(p.sosDndAsk)
    expect(html).toContain(p.sosSettings)
    expect(html).not.toContain('role="alert"')
  })

  it('« Ne pas déranger » actif sans contournement, ou canal coupé : bloc rouge lu tout de suite', async () => {
    const dnd = await render('granted', ch({ dndOn: true }))
    expect(block(dnd, 'alert')).toBe(true)
    expect(dnd).toMatch(/role="alert"/)
    expect(dnd).toContain(p.sosDndNow)
    const off = await render('granted', ch({ enabled: false }))
    expect(off).toMatch(/role="alert"/)
    expect(off).toContain(p.sosOff)
  })

  it('pas encore demandées : l’explication et le bouton ; iOS ou coque sans canal : pas de bloc SOS', async () => {
    const ask = await render('prompt', null)
    expect(ask).toContain(p.lead)
    expect(ask).toContain(p.enable)
    expect(ask).not.toContain(p.on)
    expect(await render('granted', null)).not.toContain('block sos')
  })
})
