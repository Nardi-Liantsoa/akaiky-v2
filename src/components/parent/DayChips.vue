<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { getJournal, type JournalItem } from '../../api/journal'
import { useT } from '../../composables/useT'
import { formatClock } from '../../lib/format'

// « Sa journée » (canvas, board 01, NAR-293) : les derniers échanges du jour en puces colorées,
// appels par contact, messages entre guillemets. Rien aujourd'hui : la section n'apparaît pas.
// pending (NAR-311, board A) : le téléphone du parent est sans Internet ; « Sa journée · en attente » et des
// formes grises à la place des puces, jamais un vide.
const props = defineProps<{ childId: string, pending?: boolean }>()
const t = useT()
const items = ref<JournalItem[]>([])
let gen = 0
watch(() => props.childId, async (id) => {
  const mine = ++gen
  items.value = []
  const page = await getJournal(id, { day: 'today', limit: 20 }).catch(() => null)
  if (mine === gen && page) items.value = page.items
}, { immediate: true })
const chips = computed(() => items.value.flatMap((i) => {
  const time = formatClock(new Date(i.at))
  if ((i.kind === 'call_in' || i.kind === 'call_out') && i.name) return [{ id: i.id, time, text: i.name, tone: 'call' }]
  if (i.kind === 'message') return [{ id: i.id, time, text: `« ${i.text ?? t.value.templates.label(i.slot)} »`, tone: 'msg' }]
  if (i.kind === 'call_blocked') return [{ id: i.id, time, text: t.value.children.card.unknownShort, tone: 'blocked' }]
  return []
}).slice(0, 3).reverse())
</script>

<template>
  <div v-if="pending" class="day">
    <span class="kicker">{{ t.homeStates.dayPending }}</span>
    <span class="bars" aria-hidden="true"><span style="width: 80%" /><span style="width: 60%" /><span style="width: 70%" /></span>
  </div>
  <div v-else-if="chips.length" class="day">
    <span class="kicker">{{ t.children.card.hisDay }}</span>
    <ul class="chips">
      <li v-for="c in chips" :key="c.id" class="chip"><span class="dot" :class="c.tone" aria-hidden="true" />{{ c.time }} {{ c.text }}</li>
    </ul>
  </div>
</template>

<style scoped>
.day {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-top: 10px;
  border-top: 1px solid var(--k-line, #efe9e1);
}
.kicker {
  color: var(--k-mute, #5b5f6b);
  font-size: 13px;
  font-weight: 900;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}
.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.chip {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 7px 10px;
  border-radius: 12px;
  background: var(--k-bg, #f6f3ee);
  font-size: 13px;
  font-weight: 800;
  animation: chip-in var(--duree-feuille, 280ms) var(--courbe-entree, ease-out);
}
@keyframes chip-in {
  from { opacity: 0; transform: translateY(8px); }
}
.dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
}
.dot.call {
  background: #2e6fd1;
}
.dot.msg {
  background: var(--k-green, #206b4a);
}
.dot.blocked {
  background: var(--k-red, #c2412c);
}
.bars {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.bars span {
  height: 14px;
  border-radius: 7px;
  background: #efede6;
}
</style>
