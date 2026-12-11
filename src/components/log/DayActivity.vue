<script setup lang="ts">
import { computed } from 'vue'
import type { JournalHour, JournalItem } from '../../api/journal'
import { useT } from '../../composables/useT'
import { mgHour } from '../../lib/journalDay'

// « Activité de la journée » (« Journal plus vivant », NAR-290, page 1) : une barre par heure (Madagascar), de 6 h
// à 23 h (de minuit s'il y a eu de l'activité la nuit). Hauteur : nombre d'événements de l'heure (appels, appels
// bloqués, sorties du verrou, messages, SOS) rapporté à l'heure la plus chargée du jour ; la part des SOS en rouge,
// en bas de la barre (une heure faite que de SOS est toute rouge, comme la maquette ; les autres événements restent
// visibles en vert : retour utilisateur du 11/12/2026). Nombres du serveur (`hours`, toutes pages) ; serveur antérieur : lignes chargées.
// Décoratif pour les lecteurs d'écran (le total est dit dans le nom).
const props = defineProps<{ items: JournalItem[], hours?: JournalHour[] | null, total: number }>()
const t = useT()
const bars = computed(() => {
  const counts = new Map<number, { n: number, sos: number }>()
  if (props.hours) for (const x of props.hours) counts.set(x.h, { n: x.n, sos: x.sos })
  else for (const i of props.items) {
    const h = mgHour(i.at)
    const c = counts.get(h) ?? { n: 0, sos: 0 }
    c.n++
    if (i.kind === 'sos' && (i.offline || i.status !== 'cancelled')) c.sos++
    counts.set(h, c)
  }
  // 6 h à 21 h comme la maquette ; étendu à minuit ou à 23 h s'il s'est passé quelque chose avant ou après.
  const start = [...counts.keys()].some((h) => h < 6) ? 0 : 6
  const end = [...counts.keys()].some((h) => h > 21) ? 23 : 21
  const max = Math.max(1, ...[...counts.values()].map((c) => c.n))
  return Array.from({ length: end - start + 1 }, (_, k) => {
    const h = start + k
    const c = counts.get(h) ?? { n: 0, sos: 0 }
    return { h, n: c.n, sosPct: c.n ? Math.round((Math.min(c.sos, c.n) / c.n) * 100) : 0, pct: c.n ? Math.max(11, Math.round((c.n / max) * 100)) : 8 }
  })
})
const labels = computed(() => {
  const first = bars.value[0].h, last = bars.value[bars.value.length - 1].h
  return first === 0 ? [0, 6, 12, 18, last] : [6, 10, 14, 18, last]
})
</script>

<template>
  <section class="activity card" :aria-label="t.parent.log.live.activityLabel(total)">
    <div class="top">
      <h2 class="title">{{ t.parent.log.live.activity }}</h2>
      <span class="count">{{ t.parent.log.events(total) }}</span>
    </div>
    <div class="bars" aria-hidden="true">
      <span v-for="b in bars" :key="b.h" class="bar" :class="{ zero: !b.n }" :style="{ height: `${b.pct}%` }"><span v-if="b.sosPct" class="sos" :style="{ height: `${b.sosPct}%` }" /></span>
    </div>
    <!-- Libellés centrés sous leur barre : même grille que les barres. -->
    <div class="axis" aria-hidden="true" :style="{ gridTemplateColumns: `repeat(${bars.length}, minmax(0, 1fr))` }">
      <span v-for="l in labels" :key="l" :style="{ gridColumn: `${l - bars[0].h + 1}` }">{{ `${l}h` }}</span>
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
  gap: 5px;
  height: 76px;
  margin-top: var(--space-3);
}
.bar {
  flex: 1;
  min-width: 0;
  border-radius: 7px;
  background: var(--journal-bar);
}
.bar.zero {
  background: var(--journal-empty);
}
.bar {
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  overflow: hidden;
}
.bar .sos {
  flex: none;
  background: var(--journal-red);
}
.axis {
  display: grid;
  column-gap: 5px;
  margin-top: 8px;
  color: var(--text-soft);
  font-size: 0.75rem;
  font-weight: 700;
}
.axis span {
  grid-row: 1;
  justify-self: center;
  white-space: nowrap;
}
</style>
