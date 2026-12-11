// Animations du canvas (NAR-310). Les animations lancées par element.animate() échappent à la
// règle CSS « animations réduites » de style.css : chaque appel passe par ces deux fonctions.
export const reducedMotion = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

// Glissement FLIP d'un élément déjà déplacé par le rendu : de son ancienne place (before) à la nouvelle.
export function slideFrom(el: HTMLElement | null, before: DOMRect | undefined, duration = 200) {
  if (!el || !before || typeof el.animate !== 'function' || reducedMotion()) return
  const now = el.getBoundingClientRect()
  const dx = before.left - now.left
  const dy = before.top - now.top
  if (!dx && !dy) return
  el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' })
}
