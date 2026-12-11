import { ref } from 'vue'

// Animation 20 du canvas (« Ajout dans une place libre ») : le contact qui vient d'être ajouté, pour que le
// cercle des contacts fasse grandir son avatar dans la place en pointillés à son retour. Oublié après 10 s.
const added = ref<{ id: string, at: number } | null>(null)

export function markAdded(id: string): void {
  added.value = { id, at: Date.now() }
}

export function isJustAdded(id: string, now = Date.now()): boolean {
  return !!added.value && added.value.id === id && now - added.value.at < 10_000
}
