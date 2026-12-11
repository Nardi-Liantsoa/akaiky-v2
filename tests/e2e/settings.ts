import { expect, type Page } from '@playwright/test'

// Réglages (NAR-185) : résumé d'abord, puis la page d'une section par sa ligne.
export const summary = (page: Page) => page.getByRole('navigation', { name: 'Sections des réglages' })
// Canvas, board 03 (NAR-295) : tuiles « Qui l'appelle », « Ses messages », « Ses applis », « Ses horaires »,
// puis « Code parent » et « Si … appuie sur SOS » ; le titre de la page reste celui de la section.
const TILE: Record<string, string> = { 'Contacts autorisés': 'Qui l’appelle', 'Messages rapides': 'Ses messages', Applications: 'Ses applis', 'Plages horaires': 'Ses horaires', SOS: 'Si .+ appuie sur SOS' }
export const row = (page: Page, title: string) => summary(page).getByRole('link', { name: new RegExp(`^${TILE[title] ?? title}`) })

export async function openSection(page: Page, title: string) {
  await page.goto('/espace/reglages')
  await row(page, title).click()
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible()
}
