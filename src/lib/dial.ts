// Ouvre le composeur du téléphone sur ce numéro (bouton « Appeler » d'une notification, NAR-311) :
// même lien `tel:` que les boutons d'appel des écrans, que la coque passe au composeur. Le numéro
// vient toujours de l'API (jamais de la notification) ; E.164 seulement.
const E164 = /^\+[1-9]\d{6,14}$/
export function dial(phone: string | null | undefined): boolean {
  if (!phone || !E164.test(phone)) return false
  window.location.href = `tel:${phone}`
  return true
}
