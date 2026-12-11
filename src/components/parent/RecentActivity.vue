<script setup lang="ts">
import AppIcon from '../ui/AppIcon.vue'
import { onBeforeUnmount, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { getJournal, type JournalItem, type JournalToday } from '../../api/journal'
import { useT } from '../../composables/useT'
import { selectChild } from '../../store/children'
import LogItem from '../log/LogItem.vue'
import { locale } from '../../composables/useT'
import { formatClock, formatDay, relativeTime } from '../../lib/format'

// Frise de la carte de l'enfant (maquette « Carte Rasoa », NAR-289) : les trois derniers événements.
// En ligne : « Aujourd'hui » (journal du jour) ; hors ligne : « Dernière activité », tous jours confondus,
// avec la date. « Tout voir » ouvre le journal de cet enfant.
// lastSeenAt : première ligne de la frise (maquette) : « En ligne · il y a 2 min » ou « Dernière connexion · date ».
const props = defineProps<{ childId: string, offline: boolean, lastSeenAt: string, now: Date }>()
const t = useT()
const items = ref<JournalItem[] | null>(null)
// Nombres du jour (SOS, appels bloqués) : gardés sur la carte, comme l'ancienne ligne « Aujourd'hui » (NAR-252).
const today = ref<JournalToday | null>(null)
let generation = 0
async function load() {
  const mine = ++generation
  try {
    const page = await getJournal(props.childId, { limit: 2, counts: true, day: props.offline ? undefined : 'today' })
    if (mine !== generation) return
    items.value = page.items.slice(0, 2)
    if (page.today) today.value = page.today
  } catch { if (mine === generation && items.value === null) items.value = [] }
}
watch(() => [props.childId, props.offline], () => { items.value = null; void load() }, { immediate: true })
const timer = setInterval(() => { if (document.visibilityState === 'visible') void load() }, 60_000)
onBeforeUnmount(() => clearInterval(timer))
</script>

<template>
  <section class="recent" :class="{ offline }" :aria-labelledby="`recent-${childId}`">
    <header>
      <h3 :id="`recent-${childId}`">{{ offline ? t.parent.log.lastActivity : t.parent.log.todayTitle }}</h3>
      <span v-if="today && (today.sos || today.blocked)" class="chips">
        <span v-if="today.sos" class="chip sos">{{ t.children.card.sosChip(today.sos) }}</span>
        <span v-if="today.blocked" class="chip blocked">{{ t.children.card.blockedChip(today.blocked) }}</span>
      </span>
      <RouterLink class="all" :to="{ name: 'journal' }" @click="selectChild(childId)"><AppIcon name="history" :size="18" />{{ t.parent.log.seeAllShort }}</RouterLink>
    </header>
    <ul class="list">
      <li class="tl" :class="offline ? 'sos' : ''">
        <span class="tl-dot" aria-hidden="true" />
        <span class="tl-body">
          <span class="tl-title">{{ offline ? t.parent.log.lastConnection : t.children.card.online }}</span>
          <time class="tl-at" :datetime="lastSeenAt">{{ offline ? `${formatDay(lastSeenAt, locale)} · ${formatClock(new Date(lastSeenAt))}` : relativeTime(lastSeenAt, t, locale, now) }}</time>
        </span>
      </li>
      <LogItem v-for="i in items ?? []" :key="i.id" :item="i" :child-id="childId" :can-allow="false" timeline :with-date="offline" />
    </ul>
  </section>
</template>

<style scoped>
.recent {
  padding-top: var(--space-3);
  border-top: 1px solid var(--border);
}
header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: var(--space-1);
}
h3 {
  margin: 0;
  font-size: 1rem;
}
.all {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: var(--tap);
  color: var(--accent-deep);
  font-weight: 800;
  text-decoration: none;
}
.all :deep(svg) {
  color: inherit;
}
.list {
  margin: 0;
  padding: 0;
  list-style: none;
}
.none {
  margin: 0;
  color: var(--text-soft);
}
.tl {
  position: relative;
  display: flex;
  gap: var(--space-3);
  padding-bottom: var(--space-3);
}
.list :deep(.tl:not(:last-child))::before,
.tl:not(:last-child)::before {
  position: absolute;
  top: 14px;
  left: 5px;
  bottom: 0;
  width: 2px;
  background: var(--border);
  content: '';
}
.tl-dot {
  flex: none;
  width: 12px;
  height: 12px;
  margin-top: 4px;
  border-radius: 50%;
  background: var(--call);
}
.tl.sos .tl-dot {
  background: var(--accent-orange-deep);
}
.list :deep(.tl:first-child .tl-dot) {
  border-color: inherit;
}
.tl-body {
  display: grid;
}
.tl-title {
  font-weight: 800;
}
.tl-at {
  color: var(--text-soft);
  font-size: var(--fs-small);
}
.chips {
  display: flex;
  flex: 1;
  gap: 4px;
  margin-left: var(--space-2);
}
.chip {
  padding: 1px 8px;
  border-radius: 999px;
  font-size: 0.78rem;
  font-weight: 800;
}
.chip.sos {
  background: color-mix(in srgb, var(--sos) 14%, var(--surface));
  color: var(--sos-deep);
}
.chip.blocked {
  background: color-mix(in srgb, var(--accent-orange-deep) 14%, var(--surface));
  color: var(--accent-orange-deep);
}
</style>
