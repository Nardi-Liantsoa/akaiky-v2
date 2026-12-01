import { describe, expect, it, vi } from 'vitest'
import { computed, createSSRApp, h, ref } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { MESSAGES } from '../../i18n/messages'
import type { SosChannelState } from '../../native/alerts'

// Carte « Notifications » de Mon compte : une ligne par sorte de notification, état des alertes SOS
// (Android) en une ligne, consigne longue seulement quand une action est attendue.
vi.mock('../../composables/useT', () => ({ useT: () => computed(() => MESSAGES.fr) }))
const state = vi.hoisted(() => ({ push: null as unknown, channel: null as unknown }))
vi.mock('../../lib/parentPush', async () => {
  const { ref: r } = await import('vue')
  state.push = r('granted')
  state.channel = r(null)
  return { pushState: state.push, sosChannel: state.channel, enablePush: vi.fn(), openSosSettings: vi.fn(), refreshSosChannel: vi.fn() }
})
const { default: NotificationsCard } = await import('./NotificationsCard.vue')
const p = MESSAGES.fr.push
const alertWith = (text: string) => new RegExp(`role="alert"[^>]*>${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`)
async function render(push: string, channel: SosChannelState | null) {
  ;(state.push as ReturnType<typeof ref>).value = push
  ;(state.channel as ReturnType<typeof ref>).value = channel
  return renderToString(createSSRApp({ render: () => h(NotificationsCard) }))
}
const ch = (o: Partial<SosChannelState>): SosChannelState => ({ exists: true, enabled: true, bypassDnd: false, dndOn: false, ...o })

describe('NotificationsCard', () => {
  it('activées : pastille, ligne « Messages et alertes » avec « Tester » ; SOS autorisé en « Ne pas déranger » : rien à régler', async () => {
    const html = await render('granted', ch({ bypassDnd: true }))
    expect(html).toContain(p.stateOn)
    expect(html).toContain(p.generalTitle)
    expect(html).toContain(`aria-label="${p.testLabel}"`)
    expect(html).toContain(p.sosDndOn)
    expect(html).not.toContain(p.sosSettings)
    expect(html).not.toContain(p.sosHint)
    expect(html).not.toContain('role="alert"')
  })

  it('SOS muettes en « Ne pas déranger » : avertissement, « Régler » et la consigne', async () => {
    const html = await render('granted', ch({}))
    expect(html).toContain(p.sosDndAsk)
    expect(html).toContain(`aria-label="${p.sosSettingsLabel}"`)
    expect(html).toContain(p.sosHint)
    expect(html).not.toContain('role="alert"')
  })

  it('« Ne pas déranger » actif sans contournement, ou canal coupé : alerte lue tout de suite', async () => {
    expect(await render('granted', ch({ dndOn: true }))).toMatch(alertWith(p.sosDndNow))
    const off = await render('granted', ch({ enabled: false }))
    expect(off).toMatch(alertWith(p.sosOff))
    // Canal coupé : la consigne « Ne pas déranger » ne servirait à rien.
    expect(off).not.toContain(p.sosHint)
  })

  it('pas encore demandées : l’explication et le bouton seulement ; iOS ou coque sans canal : pas de ligne SOS', async () => {
    const ask = await render('prompt', null)
    expect(ask).toContain(p.lead)
    expect(ask).toContain(p.enable)
    expect(ask).not.toContain(p.stateOn)
    expect(await render('granted', null)).not.toContain(p.sosChannel)
    // Indisponibles (coque sans Firebase) : ni « Activées » ni « Désactivées ».
    const none = await render('unavailable', null)
    expect(none).toContain(p.unavailable)
    expect(none).not.toContain(p.stateOff)
  })
})
