<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { getJournal, type JournalItem } from '../../api/journal'
import { useT } from '../../composables/useT'
import { formatClock } from '../../lib/format'
import { quickText } from '../../lib/quickMessages'
import { selectChild } from '../../store/children'
import AppIcon from '../ui/AppIcon.vue'

// « Sa journée » (revue « Cartes enfants — avant après », 11/12/2026) : frise verticale, une icône ronde par
// événement, l'heure, une phrase ; les trois derniers, puis « Afficher tout (N) » vers le journal. Journée vide :
// encadré en pointillés « Rien de nouveau aujourd'hui ». Téléphone muet : « Dernière position connue » si elle est
// du jour (`positionAt`). pending (NAR-311, board A) : le téléphone du parent est sans Internet.
const props = defineProps<{ childId: string, pending?: boolean, positionAt?: string | null, muted?: boolean }>()
const t = useT()
const items = ref<JournalItem[] | null>(null)
let gen = 0
watch(() => props.childId, async (id) => {
  const mine = ++gen
  items.value = null
  const page = await getJournal(id, { day: 'today', limit: 50 }).catch(() => null)
  if (mine === gen) items.value = page ? page.items : []
}, { immediate: true })

type Row = { id: string, at: string, icon: 'phone' | 'chat' | 'blocked' | 'unlock' | 'siren' | 'pin', tone: string, text: string }
const rows = computed<Row[]>(() => {
  const c = t.value.children.card.day
  const list: Row[] = (items.value ?? []).flatMap((i): Row[] => {
    if (i.kind === 'call_in') return [{ id: i.id, at: i.at, icon: 'phone', tone: 'call', text: c.callFrom(i.name ?? c.unknown) }]
    if (i.kind === 'call_out') return [{ id: i.id, at: i.at, icon: 'phone', tone: 'call', text: c.callTo(i.name ?? c.unknown) }]
    if (i.kind === 'call_blocked') return [{ id: i.id, at: i.at, icon: 'blocked', tone: 'blocked', text: c.blocked }]
    if (i.kind === 'message') return [{ id: i.id, at: i.at, icon: 'chat', tone: 'msg', text: `« ${quickText(i.slot, t.value.child.quick.texts, i.text)} »` }]
    if (i.kind === 'unlock') return [{ id: i.id, at: i.at, icon: 'unlock', tone: 'neutral', text: c.unlock }]
    if (i.kind === 'sos') return [{ id: i.id, at: i.at, icon: 'siren', tone: 'sos', text: c.sos }]
    return []
  })
  if (props.muted && props.positionAt) list.push({ id: 'position', at: props.positionAt, icon: 'pin', tone: 'neutral', text: c.lastPosition })
  return list.sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
})
const shown = computed(() => rows.value.slice(-3))
</script>

<template>
  <div v-if="pending" class="day">
    <span class="kicker">{{ t.homeStates.dayPending }}</span>
    <span class="bars" aria-hidden="true"><span style="width: 80%" /><span style="width: 60%" /><span style="width: 70%" /></span>
  </div>
  <div v-else-if="items" class="day">
    <span class="kicker">{{ t.children.card.hisDay }}</span>
    <ol v-if="shown.length" class="rows">
      <li v-for="r in shown" :key="r.id" class="row">
        <span class="ic" :class="r.tone" aria-hidden="true"><AppIcon :name="r.icon" :size="18" /></span>
        <time class="at" :datetime="r.at">{{ formatClock(new Date(r.at)) }}</time>
        <span class="text">{{ r.text }}</span>
      </li>
    </ol>
    <div v-else class="empty">
      <span class="e-ic" aria-hidden="true"><AppIcon name="clock" :size="22" /></span>
      <strong>{{ t.children.card.day.emptyTitle }}</strong>
      <span>{{ t.children.card.day.emptyText }}</span>
    </div>
    <RouterLink v-if="rows.length > 3" class="all" :to="{ name: 'journal' }" @click="selectChild(childId)">{{ t.children.card.day.showAll(rows.length) }}</RouterLink>
  </div>
</template>

<style scoped>
.day {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding-top: 12px;
  border-top: 1px solid var(--k-line, #efe9e1);
}
.kicker {
  color: var(--k-mute, #5b5f6b);
  font-size: 13px;
  font-weight: 900;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}
.rows {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.row {
  position: relative;
  display: flex;
  align-items: center;
  gap: 14px;
  animation: row-in var(--duree-feuille, 280ms) var(--courbe-entree, ease-out);
}
/* Trait de la frise entre deux pastilles. */
.row:not(:last-child)::after {
  content: '';
  position: absolute;
  left: 15px;
  top: 32px;
  width: 2px;
  height: 10px;
  background: var(--k-line, #e6dccf);
}
@keyframes row-in {
  from { opacity: 0; transform: translateY(8px); }
}
.ic {
  display: grid;
  flex: none;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  background: var(--k-bg, #f6f3ee);
  color: var(--k-mute, #5b5f6b);
}
.ic :deep(svg) {
  color: inherit !important;
}
.ic.call {
  background: var(--k-call-bg, #e7eefb);
  color: var(--k-call, #2e5fb8);
}
.ic.msg {
  background: var(--k-msg-bg, #f3e9df);
  color: var(--k-msg, #8a5a2b);
}
.ic.blocked,
.ic.sos {
  background: var(--k-peach, #fbe3d2);
  color: var(--k-red, #c2412c);
}
.at {
  flex: none;
  font-size: 15px;
  font-weight: 900;
}
.text {
  min-width: 0;
  color: var(--k-soft, #464a55);
  font-size: 15px;
  font-weight: 800;
  overflow-wrap: anywhere;
}
.empty {
  display: grid;
  justify-items: center;
  gap: 6px;
  padding: 20px 14px;
  border: 2px dashed var(--k-line, #e6dccf);
  border-radius: 18px;
  text-align: center;
}
.e-ic {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  margin-bottom: 4px;
  border-radius: 50%;
  background: var(--k-bg, #f6f3ee);
  color: var(--k-mute, #5b5f6b);
}
.e-ic :deep(svg) {
  color: inherit !important;
}
.empty strong {
  font-size: 16px;
  font-weight: 900;
}
.empty span {
  color: var(--k-mute, #5b5f6b);
  font-size: 13px;
  font-weight: 700;
}
.all {
  display: grid;
  place-items: center;
  min-height: 44px;
  border-radius: 14px;
  background: var(--k-bg, #f3efe9);
  color: inherit;
  font-weight: 900;
  text-decoration: none;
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
