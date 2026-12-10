<script setup lang="ts">
import { computed, ref } from 'vue'
import { locale, useT } from '../../composables/useT'
import { formatDay, formatLongDate } from '../../lib/format'
import { clampDay, dayBounds, dayLabel, dayName } from '../../lib/journalDay'
import AppIcon from '../ui/AppIcon.vue'

// Sélecteur de jour du journal (NAR-233, design créé d'après le sélecteur d'enfant) : un bouton
// « [calendrier] jour affiché », à côté du filtre (02/12/2026 : sans flèches jour précédent /
// suivant). 90 jours au plus, jamais demain. Le bouton ouvre le calendrier natif du champ date
// (showPicker). Sans showPicker (WebView Android < 99), le champ, invisible, couvre le bouton :
// le toucher l'ouvre.
// todayKey : aujourd'hui, tenu à jour par l'écran (passage de minuit compris).
const props = defineProps<{ modelValue: string, todayKey: string }>()
const emit = defineEmits<{ 'update:modelValue': [string] }>()
const t = useT()
const bounds = computed(() => dayBounds(props.todayKey))
const label = computed(() => dayName(props.modelValue, props.todayKey, t.value.parent.log, (d) => formatLongDate(d, locale.value)))
// Affiché avec sa date (maquette page 3) ; le nom du bouton garde le jour seul.
const shown = computed(() => dayLabel(props.modelValue, props.todayKey, t.value.parent.log, (d) => formatLongDate(d, locale.value), (d) => formatDay(d.toISOString(), locale.value)))
const canShowPicker = typeof HTMLInputElement !== 'undefined' && 'showPicker' in HTMLInputElement.prototype
const field = ref<HTMLInputElement | null>(null)
function pick(e: Event) {
  if (!(e.target instanceof HTMLInputElement)) return
  const day = clampDay(e.target.value, props.todayKey)
  if (day) emit('update:modelValue', day)
  // Champ vidé ou hors bornes : il reprend le jour affiché (Vue ne le réécrit pas, rien n'a changé).
  else e.target.value = props.modelValue
}
function open() {
  const input = field.value
  if (!input) return
  try { input.showPicker() } catch { input.focus() }
}
</script>

<template>
  <div class="day-picker" role="group" :aria-label="t.parent.log.dayPicker.label">
    <button type="button" class="current" :aria-label="t.parent.log.dayPicker.pick(label)" @click="open">
      <AppIcon name="calendar" :size="20" />
      <span>{{ shown }}</span>
      <AppIcon name="chevron-down" :size="18" class="chevron" />
    </button>
    <input
      ref="field" class="native" :class="{ cover: !canShowPicker }" type="date" :value="modelValue" :min="bounds.min" :max="bounds.max"
      :aria-label="t.parent.log.dayPicker.field" tabindex="-1" @change="pick"
    >
  </div>
</template>

<style scoped>
.day-picker {
  position: relative;
  display: flex;
  /* Toute la largeur, au-dessus du filtre (NAR-266). */
  min-width: 0;
}
.current {
  display: inline-flex;
  flex: 1;
  min-width: 0;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: var(--tap);
  padding: 0 14px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--surface);
  color: var(--text);
  font: inherit;
  font-weight: 800;
  white-space: nowrap;
  cursor: pointer;
}
/* Date longue (« mardi 10 novembre ») : coupée par une ellipse plutôt que de pousser le filtre. */
.current span {
  overflow: hidden;
  text-overflow: ellipsis;
}
.current .chevron {
  color: var(--text-mute);
}
.current > :deep(svg) {
  flex: none;
}
/* Très petit écran (320 px) : sans chevron, un peu plus serré, « Aujourd'hui » tient en entier. */
@media (max-width: 359px) {
  .current {
    gap: 6px;
    padding: 0 10px;
    font-size: 0.92rem;
  }
  .current .chevron {
    display: none;
  }
}
/* Champ natif sous le bouton : porte le calendrier, invisible. */
.native {
  position: absolute;
  left: 50%;
  bottom: 0;
  width: 1px;
  height: 1px;
  opacity: 0;
  pointer-events: none;
}
/* Sans showPicker : le champ couvre le bouton (le toucher ouvre le calendrier). */
.native.cover {
  inset: 0;
  width: auto;
  height: 100%;
  pointer-events: auto;
}
.current:focus-visible {
  outline: var(--focus-ring);
  outline-offset: var(--focus-offset);
}
</style>
