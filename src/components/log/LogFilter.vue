<script setup lang="ts">
import { computed, ref } from 'vue'
import type { JournalFilter, JournalToday } from '../../api/journal'
import { useT } from '../../composables/useT'
import ChildSheet from '../parent/ChildSheet.vue'
import AppIcon from '../ui/AppIcon.vue'
import type { IconName } from '../ui/icons'

// Filtre du journal (02/12/2026) : un bouton « Afficher : Tout ▾ » qui ouvre une feuille du bas
// (pile des feuilles : Échap, retour Android, focus rendu au bouton) avec un choix par sorte,
// son icône et son nombre du jour. Un choix ferme la feuille. Remplace les tuiles cliquables
// (NAR-175), restées comme nombres du jour.
const props = defineProps<{ modelValue: JournalFilter, today: JournalToday | null }>()
const emit = defineEmits<{ 'update:modelValue': [JournalFilter] }>()
const t = useT()
const OPTIONS = ['all', 'sos', 'calls', 'blocked', 'messages', 'unlocks'] as const satisfies readonly JournalFilter[]
const ICONS: Record<(typeof OPTIONS)[number], IconName> = { all: 'list', sos: 'warning', calls: 'phone', blocked: 'blocked', messages: 'mail', unlocks: 'unlock' }
const label = (key: JournalFilter) => (key === 'all' ? t.value.parent.log.filterAll : t.value.parent.log.summary[key])
const count = (key: JournalFilter) => (key === 'all' || !props.today ? null : props.today[key] ?? 0)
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
  <div class="log-filter">
    <span class="caption" aria-hidden="true">{{ t.parent.log.filterLabel }}</span>
    <button type="button" class="pick" :class="{ active: modelValue !== 'all' }" aria-haspopup="dialog" :aria-label="t.parent.log.filterOpen(current)" @click="show">
      <AppIcon :name="ICONS[modelValue]" :size="18" />
      <span>{{ current }}</span>
      <AppIcon name="chevron-down" :size="18" class="chevron" />
    </button>
  </div>
  <ChildSheet v-if="open" :title="t.parent.log.filterTitle" :opener="opener" close-icon @close="open = false">
    <ul class="options">
      <li v-for="key in OPTIONS" :key="key">
        <button type="button" class="option" :class="key" :aria-pressed="modelValue === key" @click="pick(key)">
          <span class="option-icon" aria-hidden="true"><AppIcon :name="ICONS[key]" :size="20" /></span>
          <span class="name">{{ label(key) }}</span>
          <span v-if="count(key) !== null" class="count">{{ count(key) }}</span>
          <AppIcon v-if="modelValue === key" name="check" :size="20" class="check" />
        </button>
      </li>
    </ul>
  </ChildSheet>
</template>

<style scoped>
.log-filter {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin: 0 0 var(--space-4);
}
.caption {
  color: var(--text-soft);
  font-weight: 700;
}
.pick {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: var(--tap);
  padding: 0 14px;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-pill);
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
  color: var(--text-mute);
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
  color: var(--text-soft);
  font-weight: 800;
  font-variant-numeric: tabular-nums;
}
.check {
  flex: none;
  color: var(--accent);
}
</style>
