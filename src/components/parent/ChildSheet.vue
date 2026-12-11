<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { pushSheet } from '../../composables/useSheetStack'
import { useT } from '../../composables/useT'
import AppIcon from '../ui/AppIcon.vue'

// Feuille du bas (NAR-174) : menu d'un enfant, liste des enfants. Rendue dans <body>
// (jamais sous l'en-tête), inscrite dans la pile des feuilles (Échap, retour Android,
// défilement bloqué), fermée aussi par le fond ou le ×. Le focus y reste (Tab
// boucle dans la feuille) et revient au bouton qui l'a ouverte à la fermeture.
// opener : bouton qui a ouvert la feuille (le focus y revient ; sur iOS, un bouton
// touché ne prend pas le focus, d'où le passage explicite).
// alert : feuille de confirmation (NAR-184, ConfirmSheet), annoncée comme alertdialog ; ses
// boutons dans l'emplacement « actions ». closeDisabled : × grisé (envoi en cours).
// Refonte (NAR-263, maquette du 10/12/2026) : toute feuille du bas a une poignée et un × dans
// l'en-tête (plus de grand « Fermer »), un sous-titre facultatif. `centered` (confirmation sans
// mot de passe, ConfirmSheet) : boîte centrée, sans poignée ni ×, l'icône (emplacement `icon`)
// au-dessus du titre ; Échap, retour Android et fond la ferment comme une feuille.
// label : nom annoncé de la feuille s'il diffère du titre affiché (menu d'un enfant : « Fy » affiché,
// « Actions pour Fy » annoncé).
const props = defineProps<{ title: string, subtitle?: string, label?: string, opener?: HTMLElement | null, alert?: boolean, centered?: boolean, closeDisabled?: boolean, bold?: boolean }>()
const emit = defineEmits<{ close: [] }>()
const t = useT()
const sheet = ref<HTMLElement | null>(null)
const opener = props.opener ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null)
// closeDisabled : pendant un envoi, ni Échap, ni retour Android, ni le fond ne referment la feuille.
// Sortie animée (NAR-292) : la feuille descend et le fond s'éclaircit (--duree-petit) avant que le
// parent la retire ; sans attente avec « animations réduites » ou sans fenêtre (rendu serveur).
const closing = ref(false)
const reduced = () => typeof window === 'undefined' || !window.matchMedia || window.matchMedia('(prefers-reduced-motion: reduce)').matches
function dismiss() {
  if (closing.value) return
  if (reduced()) { emit('close'); return }
  closing.value = true
  window.setTimeout(() => emit('close'), 200)
}
const requestClose = () => { if (!props.closeDisabled) dismiss() }
const pop = pushSheet(requestClose)
// Focus hors de la feuille (lecteur d'écran, clic) : ramené dans la feuille.
const keepFocus = (e: FocusEvent) => { if (sheet.value && e.target instanceof Node && !sheet.value.contains(e.target)) sheet.value.focus() }
onMounted(() => {
  void nextTick(() => sheet.value?.focus())
  document.addEventListener('focusin', keepFocus)
})
onBeforeUnmount(() => {
  document.removeEventListener('focusin', keepFocus)
  pop()
  if (opener?.isConnected) opener.focus()
})

function trap(e: KeyboardEvent) {
  const focusable = sheet.value?.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]')
  if (!focusable?.length) return
  const first = focusable[0], last = focusable[focusable.length - 1]
  if (e.shiftKey && (document.activeElement === first || document.activeElement === sheet.value)) { e.preventDefault(); last.focus() }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
}
</script>

<template>
  <Teleport to="body">
    <div class="backdrop" :class="{ centered, closing }" data-fade @click.self="requestClose">
      <div ref="sheet" class="sheet" :class="{ centered, bold, closing }" :role="alert ? 'alertdialog' : 'dialog'" aria-modal="true" :aria-label="label ?? title" tabindex="-1" @keydown.tab="trap">
        <template v-if="centered">
          <slot name="icon" />
          <h2 class="dialog-title">{{ title }}</h2>
        </template>
        <template v-else>
          <span class="grip" aria-hidden="true" />
          <div class="head">
            <div class="titles">
              <h2>{{ title }}</h2>
              <p v-if="subtitle" class="subtitle">{{ subtitle }}</p>
            </div>
            <button type="button" class="close-icon" :aria-label="t.children.close" :disabled="closeDisabled" @click="dismiss">
              <AppIcon name="cross" :size="22" />
            </button>
          </div>
        </template>
        <slot />
        <slot name="actions" />
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.backdrop {
  position: fixed;
  inset: 0;
  z-index: 40;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  background: color-mix(in srgb, var(--ink) 40%, transparent);
}
/* Entrée et sortie (canvas « Animations », 8) : le fond s'assombrit, la feuille monte (--duree-feuille) ;
   à la fermeture, l'inverse en --duree-petit. Boîte centrée : légère mise à l'échelle. */
.backdrop {
  animation: akaiky-fade-in var(--duree-feuille) var(--courbe-entree);
}
.backdrop.closing {
  opacity: 0;
  transition: opacity var(--duree-petit) var(--courbe-sortie);
}
.sheet {
  animation: sheet-rise var(--duree-feuille) var(--courbe-entree);
}
.sheet.closing {
  transform: translateY(100%);
  transition: transform var(--duree-petit) var(--courbe-sortie);
}
.sheet.centered {
  animation-name: sheet-pop;
}
.sheet.centered.closing {
  transform: scale(0.96);
}
@keyframes sheet-rise {
  from { transform: translateY(100%); }
}
@keyframes sheet-pop {
  from { transform: scale(0.96); opacity: 0; }
}
.sheet {
  width: min(100%, 560px);
  max-height: 80vh;
  overflow-y: auto;
  padding: 10px calc(var(--gutter) + var(--safe-right)) calc(var(--safe-bottom) + 16px) calc(var(--gutter) + var(--safe-left));
  border-radius: 24px 24px 0 0;
  background: var(--surface);
  outline: none;
}
/* Poignée (maquette, pages 32 à 34) : signale une feuille du bas ; décorative. */
.grip {
  display: block;
  width: 40px;
  height: 5px;
  margin: 0 auto var(--space-3);
  border-radius: var(--radius-pill);
  background: var(--border-strong);
}
/* Boîte centrée (maquette, pages 36 à 50) : carte au milieu, marges autour, coins arrondis. */
.backdrop.centered {
  align-items: center;
  /* Zones sûres comprises : la carte ne passe jamais sous la barre d'état ni l'indicateur d'accueil. */
  padding: calc(var(--space-4) + var(--safe-top)) calc(var(--gutter) + var(--safe-right)) calc(var(--space-4) + var(--safe-bottom)) calc(var(--gutter) + var(--safe-left));
}
.sheet.centered {
  width: min(100%, 440px);
  /* Bornée à la place visible du fond (et non à 100vh, plus haut que l'écran sur iOS) : elle défile. */
  max-height: 100%;
  padding: var(--space-5);
  border-radius: 24px;
  box-shadow: var(--shadow-float);
}
h2 {
  margin: 0 0 12px;
}
.dialog-title {
  margin: var(--space-3) 0 var(--space-3);
  font-size: 1.35rem;
  line-height: 1.25;
  overflow-wrap: anywhere;
}
.head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-2);
  margin: 0 calc(-1 * var(--space-2)) var(--space-3) 0;
}
.titles {
  min-width: 0;
  padding-top: var(--space-2);
}
.head h2 {
  margin: 0;
  overflow-wrap: anywhere;
}
.subtitle {
  margin: 2px 0 0;
  color: var(--text-soft);
  font-size: var(--fs-small);
}
.close-icon {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: var(--tap);
  height: var(--tap);
  padding: 0;
  border: 0;
  border-radius: var(--radius-pill);
  background: none;
  color: var(--text);
  cursor: pointer;
}
/* Feuilles du journal (« Journal plus vivant », NAR-290) : titre appuyé, fermeture dans un rond gris. */
.bold .head h2 {
  font-size: 1.45rem;
  font-weight: 900;
}
.bold .subtitle {
  font-weight: 700;
}
.bold .close-icon {
  border-radius: 50%;
  background: var(--surface-muted);
}
.close-icon:disabled {
  opacity: 0.4;
  cursor: default;
}
.close-icon:focus-visible {
  outline: var(--focus-ring);
  outline-offset: calc(-1 * var(--focus-offset));
}
</style>
