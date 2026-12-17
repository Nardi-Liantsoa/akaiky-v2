// Appairage du téléphone de l'enfant (NAR-138). Le scan par un vrai téléphone
// relève de C04 (natif) ; ici, le parent obtient le QR sur le vrai serveur.
import { test, expect, newClient, isDesktop } from './support.mjs'

test('un parent crée sa famille, ajoute un enfant et obtient un QR d’appairage @C03 @C90', async ({ page }) => {
  await newClient(page)
  await page.goto('/espace')
  await page.getByLabel('Nom de la famille').fill('Famille Recette')
  await page.getByRole('button', { name: 'Continuer' }).click()
  await page.getByRole('link', { name: 'Ajouter un enfant' }).click()
  await page.getByLabel('Prénom').fill('Fy')
  // Formulaire « Nouvel enfant » (board 25, NAR-305) : consentement nommé, bouton « Ajouter Fy ».
  await page.getByRole('checkbox', { name: /autorité parentale sur Fy / }).check()
  await page.getByRole('button', { name: 'Ajouter Fy' }).click()
  await expect(page).toHaveURL(/\/espace$/)
  // Pas encore de téléphone : « Relier le téléphone de Fy » sur la carte (NAR-193). Ordinateur : le
  // menu « ⋯ » ne propose « Téléphone » qu'une fois un téléphone relié (NAR-195) ; téléphone : plus
  // de menu, la carte propose seulement « Relier » (canvas, board 01, NAR-293).
  if (isDesktop(page)) {
    await page.getByRole('button', { name: 'Actions pour Fy' }).click()
    await expect(page.getByRole('dialog', { name: 'Actions pour Fy' }).getByRole('link', { name: 'Téléphone' })).toHaveCount(0)
    await page.getByRole('button', { name: 'Fermer' }).click()
  }
  await page.getByRole(isDesktop(page) ? 'button' : 'link', { name: 'Relier le téléphone de Fy' }).click()
  // « Relier son téléphone » (board 28, NAR-305) : un écran par étape, le QR code à la quatrième (NAR-327).
  await expect(page.getByRole('heading', { name: 'Relier son téléphone' })).toBeVisible()
  // Quatre étapes (NAR-327) : préparer, remettre à zéro, six touches, puis le QR code.
  await page.getByRole('radio', { name: /Avec réinitialisation/ }).click()
  await page.getByRole('button', { name: 'Continuer', exact: true }).click()
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: /^(Continuer \(|Tout est prêt|J’ai l’écran de bienvenue|Le lecteur de QR est ouvert)/ }).click()
  await page.getByRole('button', { name: 'Afficher le QR code' }).click()
  await expect(page.getByRole('img', { name: 'QR code de configuration du téléphone' })).toBeVisible()
  await expect(page.getByText('Valable 15 minutes · usage unique')).toBeVisible()
  await expect(page.getByText('En attente du téléphone…')).toBeVisible()
})
