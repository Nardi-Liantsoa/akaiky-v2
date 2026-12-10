<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { getJournal, type JournalToday } from '../../api/journal'
import { useT } from '../../composables/useT'
import { selectChild } from '../../store/children'
import AppIcon from '../ui/AppIcon.vue'

// Ligne « Aujourd'hui · 3 appels, 1 bloqué › » de la carte enfant (maquette 01, NAR-227) :
// nombres du jour lus avec le journal (une lecture, limit 1), relus au retour au premier plan
// et toutes les 2 minutes tant que la page est visible (une lecture agrégée par carte : pas
// plus souvent) ; le lien ouvre le journal de CET enfant. Relecture en échec : la ligne
// reste, sans nombres (le lien vers le journal marche toujours).
const props = defineProps<{ childId: string }>()
const t = useT()
const today = ref<JournalToday | null>(null)
let generation = 0
async function load() {
  const mine = ++generation
  const page = await getJournal(props.childId, { limit: 1, counts: true }).catch(() => null)
  if (mine === generation && page?.today) today.value = page.today
}
watch(() => props.childId, () => { today.value = null; void load() }, { immediate: true })
const timer = setInterval(() => { if (document.visibilityState === 'visible') void load() }, 120_000)
const onVisible = () => { if (document.visibilityState === 'visible') void load() }
document.addEventListener('visibilitychange', onVisible)
onBeforeUnmount(() => { clearInterval(timer); document.removeEventListener('visibilitychange', onVisible) })
</script>

<template>
  <!-- Refonte (NAR-265, maquette page 1) : « Aujourd'hui » puis des puces colorées (SOS en rouge,
       appels en bleu, bloqués en orange) ; la phrase complète reste le nom du lien. -->
  <RouterLink
    class="today-line" :to="{ name: 'journal' }"
    :aria-label="today ? t.parent.log.todayLine(today.calls, today.blocked, today.sos) : t.parent.log.todayTitle" @click="selectChild(childId)"
  >
    <span class="label">{{ t.parent.log.todayTitle }}</span>
    <span class="chips" aria-hidden="true">
      <template v-if="today">
        <span v-if="today.sos" class="chip sos">{{ t.children.card.sosChip(today.sos) }}</span>
        <span v-if="today.calls" class="chip calls">{{ t.children.card.callsChip(today.calls) }}</span>
        <span v-if="today.blocked" class="chip blocked">{{ t.children.card.blockedChip(today.blocked) }}</span>
        <span v-if="today.messages" class="chip messages">{{ t.children.card.messagesChip(today.messages) }}</span>
        <span v-if="today.unlocks" class="chip unlocks">{{ t.children.card.unlocksChip(today.unlocks) }}</span>
        <span v-if="!today.sos && !today.calls && !today.blocked && !today.messages && !today.unlocks" class="none">{{ t.children.card.nothing }}</span>
      </template>
    </span>
    <AppIcon name="chevron-right" :size="20" />
  </RouterLink>
</template>

<style scoped>
.today-line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  min-height: var(--tap);
  margin-top: var(--space-2);
  border-top: 1px solid var(--border);
  color: var(--text-soft);
  font-weight: 800;
  text-decoration: none;
}
.today-line:hover {
  color: var(--text);
}
.today-line:focus-visible {
  outline: var(--focus-ring);
  outline-offset: var(--focus-offset);
}
/* Puces du jour (maquette page 1). */
.label {
  flex: none;
}
.chips {
  display: flex;
  flex: 1;
  flex-wrap: wrap;
  gap: 4px 6px;
  min-width: 0;
  margin-left: var(--space-2);
}
.chip {
  padding: 1px 10px;
  border-radius: var(--radius-pill);
  font-size: var(--fs-small);
  font-weight: 800;
  white-space: nowrap;
}
.chip.sos {
  background: color-mix(in srgb, var(--sos) 14%, var(--surface-card));
  color: var(--sos-deep);
}
.chip.calls {
  background: var(--tint-sky);
  color: var(--navy);
}
.chip.blocked {
  background: var(--tint-peach);
  color: var(--accent-orange-deep);
}
.chip.messages {
  background: var(--tint-mint);
  color: var(--call);
}
.chip.unlocks {
  background: var(--surface-muted);
  color: var(--ink-soft);
}
.none {
  color: var(--text-soft);
  font-weight: 700;
}
</style>
