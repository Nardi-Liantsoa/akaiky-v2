<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import type { Child } from '../../api/children'
import { getWeek, type ChildWeek } from '../../api/journal'
import ChildAvatar from './ChildAvatar.vue'
import { useT } from '../../composables/useT'
import { dayNumber, weekBars, weekdayName, weekSentence } from '../../lib/weekSummary'

// « La semaine de Rasoa » sur l'accueil (NAR-311, canvas « Encore plus loin », board F) : affichée le dimanche
// soir et le lundi matin (HomeView), sept barres et une phrase ; le toucher ouvre « Sa semaine ». En échec de
// lecture, la carte ne s'affiche pas (rien d'urgent ici).
const props = defineProps<{ child: Child }>()
const t = useT()
const week = ref<ChildWeek | null>(null)
watch(() => props.child.id, async (id) => {
  week.value = null
  const w = await getWeek(id).catch(() => null)
  if (id === props.child.id) week.value = w
}, { immediate: true })
const bars = computed(() => (week.value ? weekBars(week.value) : []))
const range = computed(() => {
  const w = week.value
  if (!w) return ''
  const names = t.value.schedules.dayNames
  return t.value.week.range(weekdayName(w.start, names), dayNumber(w.start), weekdayName(w.end, names), dayNumber(w.end))
})
const sentence = computed(() => (week.value ? weekSentence(week.value, t.value) : ''))
</script>

<template>
  <RouterLink
    v-if="week" class="week-card" data-testid="week-card"
    :to="{ name: 'semaine', params: { id: child.id }, query: { end: week.end } }" :aria-label="`${t.week.open(child.firstName)} · ${sentence}`"
  >
    <span class="head">
      <ChildAvatar :name="child.firstName" :color="child.avatarColor" :size="44" />
      <span class="titles"><strong>{{ t.week.title(child.firstName) }}</strong><span>{{ range }}</span></span>
    </span>
    <span class="bars" aria-hidden="true">
      <span v-for="b in bars" :key="b.day" class="bar" :class="b.tone" :style="{ height: `${b.pct}%` }" />
    </span>
    <span class="initials" aria-hidden="true"><span v-for="(l, i) in t.week.initials" :key="i">{{ l }}</span></span>
    <span class="sentence">{{ sentence }}</span>
  </RouterLink>
</template>

<style scoped>
/* Canvas « Encore plus loin », board F. */
.week-card {
  display: flex;
  flex-direction: column;
  gap: 14px;
  margin-bottom: 14px;
  padding: 18px;
  border-radius: 24px;
  background: var(--surface);
  color: #1f2330;
  text-decoration: none;
}
.head {
  display: flex;
  align-items: center;
  gap: 12px;
}
.titles {
  display: flex;
  flex-direction: column;
}
.titles strong {
  font-size: 18px;
  font-weight: 900;
}
.titles span {
  color: #5b5f6b;
  font-size: 13px;
  font-weight: 700;
}
.bars {
  display: flex;
  align-items: flex-end;
  gap: 6px;
  height: 70px;
}
.bar {
  flex: 1;
  border-radius: 6px;
  background: #efede6;
}
.bar.low { background: #b9dcc8; }
.bar.mid { background: #7eb99b; }
.bar.top { background: #206b4a; }
.bar.sos { background: #c2412c; }
.initials {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  margin-top: -8px;
  color: #8a8478;
  font-size: 11px;
  font-weight: 900;
  text-align: center;
}
.sentence {
  font-size: 15px;
  font-weight: 800;
  line-height: 1.4;
}
</style>
