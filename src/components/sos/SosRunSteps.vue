<script setup lang="ts">
import { computed } from 'vue'
import type { SosRun } from '../../api/sos'
import { useT } from '../../composables/useT'
import { formatClock } from '../../lib/format'

// Déroulé du SOS natif sur le téléphone de l'enfant (NAR-255), dans l'ordre : heure (début +
// secondes) et étape ; contacts nommés par la liste actuelle, jamais de numéro ni de position.
// Partagé par l'écran de l'alerte en ligne et celui d'un SOS resté hors ligne (NAR-256).
const props = defineProps<{ runs: SosRun[], childName: string }>()
const t = useT()
const steps = computed(() => {
  const s = t.value.sosAlert
  return props.runs.flatMap((run, r) => run.steps.map((st, i) => {
    const start = Date.parse(run.startedAt)
    const who = st.contact || s.runRemoved
    const text = st.kind === 'sms' ? (st.result === 'sent' ? s.runSmsSent(who) : st.result === 'pending' ? s.runSmsPending(who) : s.runSmsFailed(who))
      : st.kind === 'call' ? (st.result === 'answered' ? s.runAnswered(who) : st.result === 'noAnswer' ? s.runNoAnswer(who) : s.runCallFailed(who))
        : st.kind === 'emergency' ? s.runEmergency : st.kind === 'incoming' ? s.runIncoming(props.childName)
          : st.kind === 'cancelled' ? s.runCancelled(props.childName) : s.runHandled
    const ok = st.result === 'sent' || st.result === 'answered' || st.kind === 'handled' || st.kind === 'incoming'
    return { key: `${r}-${i}`, time: formatClock(new Date(start + st.atS * 1000)), text, muted: !ok }
  }))
})
</script>

<template>
  <ol v-if="steps.length" class="run-steps">
    <li v-for="s in steps" :key="s.key" :class="{ muted: s.muted }"><span class="dot" aria-hidden="true" /><time>{{ s.time }}</time><span>{{ s.text }}</span></li>
  </ol>
</template>

<style scoped>
.run-steps {
  display: grid;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}
.run-steps li {
  display: flex;
  gap: var(--space-3);
  font-weight: 700;
}
.run-steps li.muted {
  color: var(--text-soft);
  font-weight: 600;
}
.run-steps time {
  flex: none;
  color: var(--text-mute);
  font-variant-numeric: tabular-nums;
}
.run-steps {
  position: relative;
}
/* Frise (refonte NAR-270, PDF page 29) : un point par étape, reliés par un trait. */
.run-steps li {
  position: relative;
  align-items: baseline;
}
.dot {
  position: relative;
  z-index: 1;
  flex: none;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: var(--call);
  transform: translateY(1px);
}
.run-steps li.muted .dot {
  background: var(--text-mute);
}
.run-steps li:not(:last-child)::before {
  position: absolute;
  top: 12px;
  left: 4px;
  width: 2px;
  height: calc(100% + var(--space-2));
  background: var(--border);
  content: '';
}
</style>
