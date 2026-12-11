<script setup lang="ts">
import { computed } from 'vue'
import type { SosRun } from '../../api/sos'
import { useT } from '../../composables/useT'
import { formatClock } from '../../lib/format'

// Déroulé du SOS natif sur le téléphone de l'enfant (NAR-255), dans l'ordre : heure (début +
// secondes) et étape ; contacts nommés par la liste actuelle, jamais de numéro ni de position.
// Partagé par l'écran de l'alerte en ligne et celui d'un SOS resté hors ligne (NAR-256).
const props = defineProps<{ runs: SosRun[], childName: string, story?: boolean }>()
// Frise en secondes (canvas, board 36, NAR-307) : depuis l'appui, les SMS regroupés en pastilles cochées,
// l'appel manqué grisé, le décroché en vert. Ni numéro ni position.
const secs = (n: number) => (n < 60 ? `${n} s` : `${Math.floor(n / 60)} min ${String(n % 60).padStart(2, '0')}`)
const story = computed(() => {
  const s = t.value.sosAlert
  const out: { key: string, at: string, kind: 'press' | 'sms' | 'call' | 'other', title: string, sub?: string, chips?: { who: string, ok: boolean }[], who?: string, tone: 'ok' | 'muted' | 'plain' }[] = []
  for (const [r, run] of props.runs.entries()) {
    out.push({ key: `${r}-press`, at: secs(0), kind: 'press', title: t.value.sosRun.pressed(props.childName), tone: 'plain' })
    const sms = run.steps.filter((st) => st.kind === 'sms')
    if (sms.length) out.push({ key: `${r}-sms`, at: secs(Math.min(...sms.map((x) => x.atS))), kind: 'sms', title: t.value.sosRun.smsWithPosition, chips: sms.map((x) => ({ who: x.contact || s.runRemoved, ok: x.result === 'sent' })), tone: 'plain' })
    run.steps.forEach((st, i) => {
      if (st.kind === 'sms') return
      const who = st.contact || s.runRemoved
      if (st.kind === 'call') out.push({ key: `${r}-${i}`, at: secs(st.atS), kind: 'call', who, title: t.value.sosRun.callTo(who), sub: st.result === 'answered' ? t.value.sosRun.picked : st.result === 'noAnswer' ? t.value.sosRun.noAnswerIn(25) : t.value.sosRun.callFailed, tone: st.result === 'answered' ? 'ok' : 'muted' })
      else out.push({ key: `${r}-${i}`, at: secs(st.atS), kind: 'other', title: st.kind === 'emergency' ? s.runEmergency : st.kind === 'incoming' ? s.runIncoming(props.childName) : st.kind === 'cancelled' ? s.runCancelled(props.childName) : s.runHandled, tone: st.kind === 'handled' || st.kind === 'incoming' ? 'ok' : 'plain' })
    })
  }
  return out
})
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
  <ol v-if="story && props.story" class="tl">
    <li v-for="e in story" :key="e.key" class="tl-row" :class="e.tone">
      <span class="tl-at">{{ e.at }}</span>
      <span class="tl-mark" :class="e.kind" aria-hidden="true">{{ e.kind === 'press' ? 'SOS' : e.who ? e.who.charAt(0).toLocaleUpperCase() : '' }}</span>
      <span class="tl-body">
        <strong>{{ e.title }}</strong>
        <span v-if="e.sub">{{ e.sub }}</span>
        <span v-if="e.chips" class="chips"><span v-for="c in e.chips" :key="c.who" class="chip" :class="{ ok: c.ok }">{{ `${c.who} ${c.ok ? '✓' : '✕'}` }}</span></span>
      </span>
    </li>
  </ol>
  <ol v-else-if="steps.length" class="run-steps">
    <li v-for="s in steps" :key="s.key" :class="{ muted: s.muted }"><span class="dot" aria-hidden="true" /><time>{{ s.time }}</time><span>{{ s.text }}</span></li>
  </ol>
</template>

<style scoped>
/* Canvas, board 36 (NAR-307). */
.tl {
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.tl-row {
  display: flex;
  align-items: flex-start;
  gap: 10px;
}
.tl-at {
  flex: none;
  width: 40px;
  padding-top: 8px;
  color: var(--k-mute, #5b5f6b);
  font-size: 13px;
  font-weight: 900;
}
.tl-mark {
  display: grid;
  flex: none;
  place-items: center;
  width: 34px;
  height: 34px;
  border-radius: 50%;
  background: var(--k-soft-fill, #ece6df);
  color: var(--k-ink, #1f2330);
  font-size: 14px;
  font-weight: 900;
}
.tl-mark.press {
  border-radius: 10px;
  background: var(--k-sos, #c7342b);
  color: #fff;
  font-size: 11px;
}
.tl-mark.sms {
  background: var(--k-butter, #fff1d6);
}
.ok .tl-mark.call {
  background: var(--k-green, #206b4a);
  color: #fff;
}
.tl-body {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.tl-body strong {
  font-size: 15px;
  font-weight: 900;
}
.tl-body > span {
  color: var(--k-soft, #464a55);
  font-size: 13px;
  font-weight: 700;
}
.muted .tl-body,
.muted .tl-mark {
  opacity: 0.6;
}
.ok .tl-body > span {
  color: var(--k-green-ink, #206b4a);
}
.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 4px;
}
.chip {
  padding: 4px 10px;
  border-radius: 999px;
  background: var(--k-empty, #efede6);
  font-size: 12px;
  font-weight: 900;
}
.chip.ok {
  background: var(--k-green-soft, #e3f2e8);
  color: var(--k-green-ink, #206b4a);
}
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
