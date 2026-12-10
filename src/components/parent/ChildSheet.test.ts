import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { computed, createSSRApp, h, type Component } from 'vue'
import { renderToString, type SSRContext } from 'vue/server-renderer'
import { MESSAGES } from '../../i18n/messages'

// Textes en français, sans le module de langue (qui touche document et localStorage).
vi.mock('../../composables/useT', () => ({ useT: () => computed(() => MESSAGES.fr) }))

// Document minimal (élément actif, pile des feuilles) : rendu serveur sans DOM simulé.
beforeAll(() => {
  vi.stubGlobal('HTMLElement', class {})
  vi.stubGlobal('document', { activeElement: null, addEventListener: () => {}, removeEventListener: () => {}, body: { style: {} } })
})

async function render(props: Record<string, unknown>) {
  const { default: ChildSheet } = await import('./ChildSheet.vue')
  const ctx: SSRContext = {}
  await renderToString(createSSRApp({ render: () => h(ChildSheet as Component, props, { default: () => h('p', 'contenu') }) }), ctx)
  return (ctx.teleports?.body ?? '').replace(/<!--[^>]*-->/g, '').replace(/ data-v-[0-9a-f]+/g, '')
}
const buttons = (html: string) => [...html.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)].map(([, attrs, inner]) => ({ attrs, inner }))

afterEach(async () => {
  const { closeAllSheets } = await import('../../composables/useSheetStack')
  closeAllSheets()
  vi.resetModules()
})

describe('ChildSheet', () => {
  // Refonte (NAR-263) : toute feuille a la poignée et le × ; plus de grand « Fermer ».
  it('feuille du bas : poignée, titre et × nommé « Fermer » dans l’en-tête, sans grand bouton', async () => {
    for (const props of [{ title: 'Actions pour Fy', closeIcon: true }, { title: 'Actions pour Fy' }]) {
      const html = await render(props)
      const [close, ...rest] = buttons(html)
      expect(rest).toEqual([])
      expect(close.attrs).toContain('class="close-icon"')
      expect(close.attrs).toContain('aria-label="Fermer"')
      expect(close.attrs).toContain('type="button"')
      // Icône du jeu commun, sans texte visible.
      expect(close.inner).toMatch(/^\s*<svg[\s\S]*<\/svg>\s*$/)
      expect(html).toContain('<span class="grip" aria-hidden="true"></span>')
      // Titre et × dans le même en-tête, avant le contenu.
      expect(html).toMatch(/<div class="head"><div class="titles"><h2>Actions pour Fy<\/h2><\/div><button[^>]*class="close-icon"[\s\S]*<\/div><p>contenu<\/p>/)
      expect(html).not.toContain('btn-ghost')
    }
  })

  it('sous-titre sous le titre', async () => {
    const html = await render({ title: 'Filtrer le journal', subtitle: 'Fy · aujourd’hui' })
    expect(html).toContain('<h2>Filtrer le journal</h2><p class="subtitle">Fy · aujourd’hui</p>')
  })

  it('boîte centrée : ni poignée ni ×, titre après l’icône', async () => {
    const html = await render({ title: 'Retirer Fy ?', alert: true, centered: true })
    expect(html).toContain('class="centered sheet" role="alertdialog"')
    expect(html).not.toContain('grip')
    expect(html).not.toContain('close-icon')
    expect(html).toContain('<h2 class="dialog-title">Retirer Fy ?</h2>')
  })
})
