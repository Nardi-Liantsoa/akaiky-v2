<script setup lang="ts">
import { computed, ref } from 'vue'
import type { JournalFilter, JournalToday } from '../../api/journal'
import { useT } from '../../composables/useT'
import ChildSheet from '../parent/ChildSheet.vue'
import AppIcon from '../ui/AppIcon.vue'
import type { IconName } from '../ui/icons'

// Filtre du journal (02/12/2026) : un bouton « [icône] Tout ▾ », à côté du jour, qui ouvre une feuille
// du bas (pile des feuilles : Échap, retour Android, focus rendu au bouton) avec un choix par sorte,
// son icône et son nombre pour le jour affiché (dit en tête de la feuille) ; « Tout » : le total.
// Appels bloqués et SOS : nombre en rouge dès 1, et un point rouge sur le bouton (lu aussi) pour
// qu'on les voie sans ouvrir la feuille. Un choix ferme la feuille. Remplace les tuiles (NAR-175),
// retirées.
// Refonte (NAR-266, maquette pages 3 et 43) : bouton « Tout · 7 événements » sous le jour, sur toute la
// largeur, nombre de SOS et d'appels bloqués en pastille rouge ; feuille « Filtrer le journal » (enfant et
// jour en sous-titre), nombres en pastilles, SOS en rouge et bloqués en orange dès 1.
const props = defineProps<{ modelValue: JournalFilter, today: JournalToday | null, dayLabel: string, childName: string }>()
const emit = defineEmits<{ 'update:modelValue': [JournalFilter] }>()
const t = useT()
const OPTIONS = ['all', 'sos', 'calls', 'blocked', 'messages', 'unlocks'] as const satisfies readonly JournalFilter[]
const ICONS: Record<(typeof OPTIONS)[number], IconName> = { all: 'list', sos: 'warning', calls: 'phone', blocked: 'blocked', messages: 'mail', unlocks: 'unlock' }
const label = (key: JournalFilter) => (key === 'all' ? t.value.parent.log.filterAll : t.value.parent.log.summary[key])
const PARTS = ['sos', 'calls', 'blocked', 'messages', 'unlocks'] as const
const count = (key: JournalFilter) => {
  const d = props.today
  if (!d) return null
  return key === 'all' ? PARTS.reduce((n, k) => n + (d[k] ?? 0), 0) : d[key] ?? 0
}
const alarming = (key: JournalFilter) => (key === 'blocked' || key === 'sos') && (count(key) ?? 0) > 0
const hasAlerts = computed(() => alarming('blocked') || alarming('sos'))
const alerts = computed(() => (count('blocked') ?? 0) + (count('sos') ?? 0))
const shown = computed(() => { const n = count(props.modelValue); return n === null ? current.value : `${current.value} · ${t.value.parent.log.events(n)}` })
const current = computed(() => label(props.modelValue))
const open = ref(false)
const opener = ref<HTMLElement | null>(null)
function show(e: MouseEvent) {
  opener.value = e.currentTarget as HTMLElement
  open.value = true
}
function pick(key: JournalFilter) {
  open.value = false
  if (key !== props.modelValue) emit('update:modelValue', key)
}
</script>

<template>
  <button
    type="button" class="pick" :class="{ active: modelValue !== 'all' }" aria-haspopup="dialog"
    :aria-label="t.parent.log.filterOpen(current) + (hasAlerts ? ` (${t.parent.log.filterHasAlerts})` : '')" @click="show"
  >
    <AppIcon :name="ICONS[modelValue]" :size="18" />
    <span class="text">{{ shown }}</span>
    <span v-if="hasAlerts" class="badge" aria-hidden="true">{{ alerts }}</span>
    <AppIcon name="chevron-down" :size="18" class="chevron" />
  </button>
  <ChildSheet v-if="open" :title="t.parent.log.filterSheetTitle" :subtitle="`${childName} · ${dayLabel}`" :opener="opener" @close="open = false">
    <ul class="options">
      <li v-for="key in OPTIONS" :key="key">
        <button type="button" class="option" :class="key" :aria-pressed="modelValue === key" @click="pick(key)">
          <span class="option-icon icon-chip" aria-hidden="true"><AppIcon :name="ICONS[key]" :size="20" /></span>
          <span class="name">{{ label(key) }}</span>
          <span v-if="count(key) !== null" class="count" :class="{ alert: alarming(key), [key]: true }">{{ count(key) }}</span>
          <AppIcon v-if="modelValue === key" name="check" :size="20" class="check" />
        </button>
      </li>
    </ul>
    <p class="note">{{ t.parent.log.filterNote }}</p>
  </ChildSheet>
</template>

<style scoped>
.pick {
  white-space: nowrap;
  display: inline-flex;
  /* Toute sa colonne (moitié de la ligne, à côté du jour). */
  width: 100%;
  min-width: 0;
  justify-content: flex-start;
  align-items: center;
  gap: 8px;
  min-height: var(--tap);
  padding: 0 14px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--surface);
  color: var(--text);
  font: inherit;
  font-weight: 800;
  cursor: pointer;
}
/* Filtre choisi : teinte d'accent (avec son nom et son icône : jamais la couleur seule). */
.pick.active {
  border-color: var(--accent);
  background: var(--accent-soft);
  color: var(--accent-deep);
}
.pick .chevron {
  flex: none;
  color: var(--text-mute);
}
.pick > .text {
  flex: 1;
  overflow: hidden;
  text-align: left;
  text-overflow: ellipsis;
}
.pick > :deep(svg) {
  flex: none;
}
@media (max-width: 359px) {
  .pick {
    gap: 6px;
    padding: 0 10px;
    font-size: 0.92rem;
  }
  .pick .chevron {
    display: none;
  }
}
/* Appels bloqués et SOS du jour : leur nombre en pastille rouge (dit aussi dans le nom du bouton). */
.badge {
  display: inline-grid;
  flex: none;
  place-items: center;
  min-width: 24px;
  height: 24px;
  padding: 0 6px;
  border-radius: var(--radius-pill);
  background: var(--sos);
  color: var(--on-color);
  font-size: var(--fs-small);
  font-weight: 900;
}
.note {
  margin: var(--space-2) var(--space-2) 0;
  color: var(--text-soft);
  font-size: var(--fs-small);
}
.pick:focus-visible,
.option:focus-visible {
  outline: var(--focus-ring);
  outline-offset: var(--focus-offset);
}
.options {
  margin: 0;
  padding: 0 var(--space-2) var(--space-2);
  list-style: none;
}
.option {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  min-height: 56px;
  padding: 8px 12px;
  border: none;
  border-radius: var(--radius-sm);
  background: none;
  color: var(--text);
  font: inherit;
  font-weight: 700;
  text-align: left;
  cursor: pointer;
}
.option[aria-pressed='true'] {
  background: var(--accent-soft);
  color: var(--accent-deep);
  font-weight: 800;
}
/* Pastilles teintées : les mêmes que les tuiles et les lignes du journal. */
.option-icon {
  display: grid;
  flex: none;
  place-items: center;
  width: 40px;
  height: 40px;
  border-radius: 12px;
  background: var(--surface-muted);
  color: var(--text);
}
.calls .option-icon { background: var(--tint-sky); }
.blocked .option-icon { background: color-mix(in srgb, var(--danger) 14%, transparent); color: var(--danger); }
.messages .option-icon { background: var(--tint-mint); }
.unlocks .option-icon { background: var(--tint-butter); }
.sos .option-icon { background: color-mix(in srgb, var(--sos) 14%, transparent); color: var(--sos); }
.name {
  flex: 1;
  min-width: 0;
}
.count {
  display: inline-grid;
  place-items: center;
  min-width: 28px;
  height: 24px;
  padding: 0 8px;
  border-radius: var(--radius-pill);
  background: var(--surface-muted);
  color: var(--text-soft);
  font-weight: 800;
  font-variant-numeric: tabular-nums;
}
/* Ce qui demande l'attention (maquette page 43) : SOS en rouge, appels bloqués en orange, dès 1. */
.count.alert.sos {
  background: var(--sos);
  color: var(--on-color);
}
.count.alert.blocked {
  background: var(--accent-orange-deep);
  color: var(--on-color);
}
.check {
  flex: none;
  color: var(--accent);
}
</style>
