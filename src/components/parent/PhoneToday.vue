<script setup lang="ts">
import { computed } from 'vue'
import type { EscapeEvent, PhoneEvent } from '../../api/devices'
import { useT } from '../../composables/useT'
import { formatClock } from '../../lib/format'
import { escapeTone, eventTone } from '../../lib/phoneState'

// « Aujourd'hui » de « Son téléphone » (NAR-313) : ce qui a changé sur le téléphone depuis minuit
// (heure de Madagascar), le plus récent en haut, une phrase et un point de couleur par événement.
// Mode simple (NAR-318, maquette 7) : les contournements du jour s'y mêlent à leur heure, et leur nombre en tête.
const props = defineProps<{ events: PhoneEvent[], escapes?: EscapeEvent[] }>()
const t = useT()
const d = computed(() => t.value.phoneDetail)

const duration = (min: number) => {
  const u = d.value.duration
  if (min < 60) return u.min(min)
  const h = Math.floor(min / 60)
  const m = min % 60
  return m ? u.hMin(h, m) : u.h(h)
}
function sentence(e: PhoneEvent): string {
  const ev = d.value.events
  switch (e.kind) {
    case 'plugged': return ev.plugged[e.source ?? 'any']
    case 'unplugged': return ev.unplugged
    case 'battery_low': return e.pct === null ? d.value.battery.low : ev.batteryLow(e.pct)
    case 'wifi_lost': return ev.wifiLost
    case 'wifi_back': return e.minutes === null ? ev.wifiBack : ev.wifiBackAfter(duration(e.minutes))
    case 'sim_removed': return ev.simRemoved
    case 'sim_back': return e.carrier ? ev.simBackCarrier(e.carrier) : ev.simBack
    case 'airplane_on': return ev.airplaneOn
    case 'airplane_off': return ev.airplaneOff
    case 'silent_on': return ev.silentOn
    case 'silent_off': return ev.silentOff
    case 'gap': return ev.gap(duration(e.minutes ?? 0))
  }
  return ''
}
const rows = computed(() => [
  ...props.events.map((e, i) => ({ key: `e-${e.at}-${e.kind}-${i}`, at: Date.parse(e.at), tone: eventTone(e.kind), text: sentence(e) })),
  ...(props.escapes ?? []).map((e, i) => ({ key: `x-${e.at}-${e.kind}-${i}`, at: Date.parse(e.at), tone: escapeTone(e.kind), text: Object.hasOwn(d.value.escapes, e.kind) ? d.value.escapes[e.kind] : '' }))
].filter((r) => r.text).sort((a, b) => b.at - a.at).map((r) => ({ ...r, time: formatClock(new Date(r.at)) })))
// « N sorties » : les sorties réelles seules (rouge), jamais le menu d'arrêt refermé par la garde (même règle que `escapesToday`).
const escapeCount = computed(() => (props.escapes ?? []).filter((e) => Object.hasOwn(d.value.escapes, e.kind) && escapeTone(e.kind) === 'bad').length)
</script>

<template>
  <section class="card today" :aria-label="d.today">
    <div class="head">
      <h2>{{ d.today }}</h2>
      <span v-if="escapeCount" class="count">{{ t.phoneState.partial.escapes(escapeCount) }}</span>
    </div>
    <p v-if="!rows.length" class="empty">{{ d.nothingToday }}</p>
    <ol v-else>
      <li v-for="r in rows" :key="r.key">
        <time>{{ r.time }}</time>
        <span class="dot" :class="r.tone" aria-hidden="true" />
        <span class="text">{{ r.text }}</span>
      </li>
    </ol>
  </section>
</template>

<style scoped>
.today {
  display: grid;
  gap: 4px;
  margin: 0;
  padding: 16px 18px;
  border-radius: 22px;
}
.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin: 0 0 6px;
}
.count {
  padding: 4px 10px;
  border-radius: 999px;
  background: var(--k-red-soft, #fbe7e1);
  color: var(--k-red-deep-ink, #a3261b);
  font-size: 14px;
  font-weight: 900;
}
h2 {
  margin: 0;
  font-size: 17px;
  font-weight: 900;
}
.empty {
  margin: 0;
  color: var(--k-soft, #464a55);
  font-weight: 700;
}
ol {
  margin: 0;
  padding: 0;
  list-style: none;
}
li {
  display: grid;
  grid-template-columns: 56px 14px 1fr;
  align-items: center;
  gap: 8px;
  padding: 10px 0;
  border-top: 1px solid var(--k-line, #e6e1d8);
  font-size: 15px;
  font-weight: 700;
}
time {
  color: var(--k-soft, #464a55);
  font-variant-numeric: tabular-nums;
}
.dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: var(--k-mute, #8a8478);
}
.dot.good {
  background: #4f9a6a;
}
.dot.bad {
  background: var(--k-red-ink, #c2412c);
}
.dot.warn {
  background: var(--k-gold-ink, #c98a1b);
}
.text {
  min-width: 0;
  overflow-wrap: anywhere;
}
</style>
