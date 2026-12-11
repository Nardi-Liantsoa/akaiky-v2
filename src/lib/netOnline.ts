import { readonly, ref } from 'vue'

// Téléphone du parent avec ou sans Internet (NAR-311, canvas « Encore plus loin », board A) : d'après le
// navigateur (`navigator.onLine` et ses événements). Sert aux cartes de l'accueil, qui disent alors
// « non vérifié » au lieu d'un faux « en ligne ». Le bandeau « Pas d'Internet » est ailleurs (coquille).
const state = ref(typeof navigator === 'undefined' ? true : navigator.onLine !== false)
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => { state.value = true })
  window.addEventListener('offline', () => { state.value = false })
}
export const netOnline = readonly(state)
