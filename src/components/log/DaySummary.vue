<script setup lang="ts">
import { computed } from 'vue'
import type { JournalFilter, JournalHour, JournalToday } from '../../api/journal'
import { useT } from '../../composables/useT'
import { daySummary } from '../../lib/daySummary'
import RollingNumber from '../ui/RollingNumber.vue'

// Résumé du jour (canvas, board 02, NAR-294) : une phrase construite à partir des nombres, trois compteurs teintés
// (appels, messages, bloqués) qui filtrent la chronologie, et l'activité par heure (vert, rouge pour les SOS).
const props = defineProps<{ today: JournalToday, hours?: JournalHour[] | null, part: 'morning' | 'day', modelValue: JournalFilter }>()
const emit = defineEmits<{ 'update:modelValue': [JournalFilter] }>()
const t = useT()
const sentence = computed(() => daySummary(props.today, props.part, t.value))
const counters = computed(() => [
  { key: 'calls' as const, n: props.today.calls, label: t.value.parent.log.story.calls(props.today.calls) },
  { key: 'messages' as const, n: props.today.messages, label: t.value.parent.log.story.messages(props.today.messages) },
  { key: 'blocked' as const, n: props.today.blocked, label: t.value.parent.log.story.blocked(props.today.blocked) }
])
const toggle = (k: JournalFilter) => emit('update:modelValue', props.modelValue === k ? 'all' : k)
// 8 h à 19 h (12 barres, comme le board) ; de 6 h à 21 h s'il s'est passé quelque chose avant ou après.
const bars = computed(() => {
  const counts = new Map((props.hours ?? []).map((x) => [x.h, x]))
  const wide = [...counts.keys()].some((h) => h < 8 || h > 19)
  const start = wide ? 6 : 8, end = wide ? 21 : 19
  const max = Math.max(1, ...[...counts.values()].map((c) => c.n))
  return Array.from({ length: end - start + 1 }, (_, k) => {
    const c = counts.get(start + k)
    return { h: start + k, height: c?.n ? Math.max(10, Math.round((c.n / max) * 38)) : 4, tone: c?.sos ? 'sos' : c?.n ? 'on' : 'off' }
  })
})
</script>

<template>
  <section class="summary card" :aria-label="sentence">
    <strong class="sentence">{{ sentence }}</strong>
    <div class="counters">
      <button
        v-for="c in counters" :key="c.key" type="button" class="counter" :class="c.key" :aria-pressed="modelValue === c.key"
        :aria-label="`${c.n} ${c.label} · ${t.parent.log.story.filterBy(t.parent.log.summary[c.key])}`" @click="toggle(c.key)"
      >
        <strong><RollingNumber :value="c.n" /></strong><span>{{ c.label }}</span>
      </button>
    </div>
    <div class="bars" role="img" :aria-label="t.parent.log.story.hoursLabel">
      <span v-for="(b, k) in bars" :key="b.h" class="bar" :class="b.tone" :style="{ height: `${b.height}px`, animationDelay: `${k * 80}ms` }" />
    </div>
  </section>
</template>

<style scoped>
.summary {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 16px;
  border-radius: 22px;
}
.sentence {
  font-size: 19px;
  font-weight: 900;
  line-height: 1.3;
}
.counters {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}
.counter {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  min-height: 48px;
  padding: 10px;
  border: 0;
  border-radius: 14px;
  font: inherit;
  text-align: left;
  cursor: pointer;
  animation: count-in var(--duree-petit, 200ms) var(--courbe-entree, ease-out);
}
@keyframes count-in {
  from { transform: scale(0.96); opacity: 0.6; }
}
.counter strong {
  font-size: 22px;
  font-weight: 900;
}
.counter span {
  font-size: 12px;
  font-weight: 800;
}
.counter.calls {
  background: var(--k-blue-soft, #e7eefb);
  color: var(--k-blue-ink, #1f4fa3);
}
.counter.messages {
  background: var(--k-green-soft, #e3f2e8);
  color: var(--k-green-ink, #206b4a);
}
.counter.blocked {
  background: var(--k-peach, #fbe3d2);
  color: var(--k-red-deep-ink, #a3261b);
}
.counter[aria-pressed='true'] {
  box-shadow: inset 0 0 0 2px currentColor;
}
.bars {
  display: flex;
  align-items: flex-end;
  gap: 4px;
  height: 44px;
  padding-top: 4px;
}
.bar {
  flex: 1;
  border-radius: 4px;
  background: var(--k-empty, #efede6);
  transform-origin: bottom;
  /* Barres d'activité (canvas, animation 15) : montent l'une après l'autre (80 ms d'écart) ; montrées
     d'emblée sous prefers-reduced-motion. */
  animation: bar-up var(--duree-progression, 600ms) var(--courbe-entree, ease-out) backwards;
}
@keyframes bar-up {
  from { transform: scaleY(0); }
}
.bar.off {
  border-radius: 2px;
}
.bar.on {
  background: #7eb99b;
}
.bar.sos {
  background: var(--k-red, #c2412c);
}
</style>
