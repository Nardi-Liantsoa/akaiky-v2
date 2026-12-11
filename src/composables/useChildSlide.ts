import { ref, watch, type Ref } from 'vue'
import { children } from '../store/children'

export type ChildSlide = 'kid-next' | 'kid-prev'

// Changer d'enfant (canvas, animation 11, NAR-310) : sens du glissement du contenu, d'après la
// place des deux enfants dans la liste (suivant : le contenu arrive de la droite), ou d'après le
// geste quand l'écran a été glissé (force, avant le changement : la liste reboucle). Transitions
// Classes `kid-next` / `kid-prev` (style.css), posées sur le contenu remonté ; sous prefers-reduced-motion, l'élément porte data-fade
// et apparaît en fondu de 200 ms.
export function useChildSlide(childId: Ref<string | undefined | null>) {
  const name = ref<ChildSlide>('kid-next')
  let forced: ChildSlide | null = null
  watch(childId, (now, before) => {
    if (!now || !before) return
    const ids = children.items.map((c) => c.id)
    name.value = forced ?? (ids.indexOf(now) < ids.indexOf(before) ? 'kid-prev' : 'kid-next')
    forced = null
  }, { flush: 'sync' })
  return { name, force: (dir: ChildSlide) => { forced = dir } }
}
