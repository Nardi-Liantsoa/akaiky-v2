<script setup lang="ts">
import { computed } from 'vue'
import type { JournalItem } from '../../api/journal'
import { useT } from '../../composables/useT'
import { mgHour } from '../../lib/journalDay'

// « Activité de la journée » (« Journal plus vivant », NAR-290, page 1) : une barre par heure (Madagascar), de 6 h
// à 23 h (de minuit s'il y a eu de l'activité la nuit), hauteur selon le nombre d'événements chargés ; une heure
// avec un SOS en rouge. Décoratif pour les lecteurs d'écran (le total est dit dans le nom).
const props = defineProps<{ items: JournalItem[], total: number }>()
const t = useT()
const hours = computed(() => {
  const counts = new Map<number, { n: number, sos: boolean }>()
  for (const i of props.items) {
    const h = mgHour(i.at)
    const c = counts.get(h) ?? { n: 0, sos: false }
    c.n++
    if (i.kind === 'sos') c.sos = true
    counts.set(h, c)
  }
  const start = [...counts.keys()].some((h) => h < 6) ? 0 : 6
  const max = Math.max(1, ...[...counts.values()].map((c) => c.n))
  return Array.from({ length: 24 - start }, (_, k) => {
    const h = start + k
    const c = counts.get(h) ?? { n: 0, sos: false }
    return { h, n: c.n, sos: c.sos, pct: c.n ? 18 + Math.round((c.n / max) * 82) : 8 }
  })
})
const labels = computed(() => (hours.value[0].h === 0 ? [0, 6, 12, 18, 21] : [6, 10, 14, 18, 21]))
</script>

<template>
  <section class="activity card" :aria-label="t.parent.log.live.activityLabel(total)">
    <div class="top">
      <h2 class="title">{{ t.parent.log.live.activity }}</h2>
      <span class="count">{{ t.parent.log.events(total) }}</span>
    </div>
    <div class="bars" aria-hidden="true">
      <span v-for="b in hours" :key="b.h" class="bar" :class="{ sos: b.sos, zero: !b.n }" :style="{ height: `${b.pct}%` }" />
    </div>
    <div class="axis" aria-hidden="true">
      <span v-for="l in labels" :key="l" :style="{ left: `${((l - hours[0].h + 0.5) / hours.length) * 100}%` }">{{ `${l}h` }}</span>
    </div>
  </section>
</template>

<style scoped>
.activity {
  padding: var(--space-4);
}
.top {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-2);
}
.title {
  margin: 0;
  font-size: 1.05rem;
  font-weight: 900;
}
.count {
  color: var(--text-soft);
  font-size: 0.85rem;
  font-weight: 700;
}
.bars {
  display: flex;
  align-items: flex-end;
  gap: 4px;
  height: 84px;
  margin-top: var(--space-3);
}
.bar {
  flex: 1;
  min-width: 0;
  border-radius: 6px;
  background: color-mix(in srgb, var(--accent) 55%, var(--surface));
}
.bar.zero {
  background: var(--surface-muted);
}
.bar.sos {
  background: var(--sos);
}
.axis {
  position: relative;
  height: 18px;
  margin-top: 6px;
  color: var(--text-soft);
  font-size: 0.75rem;
  font-weight: 700;
}
.axis span {
  position: absolute;
  transform: translateX(-50%);
}
</style>
