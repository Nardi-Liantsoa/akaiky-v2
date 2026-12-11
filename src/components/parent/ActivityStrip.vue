<script setup lang="ts">
import { plageTitle } from '../../lib/plageTitle'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import type { Child } from '../../api/children'
import { getSchedules, type Schedule } from '../../api/schedules'
import { useT } from '../../composables/useT'
import { TZ } from '../../lib/format'
import { activeWindow, toTimeInput, weekMinute } from '../../lib/schedule'
import { selectChild } from '../../store/children'

// Activités en cours sur la carte de l'enfant (retour utilisateur du 11/12/2026) : les plages horaires actives
// maintenant (heure de Madagascar), la première en tête avec le temps restant, les autres nommées dessous ; le
// bandeau ouvre les plages de l'enfant. Téléphone hors ligne : en gris, « prévue jusqu'à », état non confirmé
// (le téléphone applique ses plages hors ligne, mais rien ne dit qu'il est allumé). Rien quand aucune plage ne court.
// planned (NAR-311) : le téléphone du parent est sans Internet ; la plage est dite « prévue jusqu'à ».
const props = defineProps<{ child: Child, online: boolean, planned?: boolean }>()
const t = useT()
const list = ref<Schedule[]>([])
let gen = 0
watch(() => props.child.id, async (id) => {
  const mine = ++gen
  list.value = []
  const res = await getSchedules(id).catch(() => null)
  if (mine === gen && res) list.value = res
}, { immediate: true })
const now = ref(Date.now())
const timer = setInterval(() => { now.value = Date.now() }, 30_000)
onBeforeUnmount(() => clearInterval(timer))
const running = computed(() => {
  const at = new Date(now.value)
  return list.value.filter((s) => s.enabled && activeWindow(at, [s], TZ))
})
const left = computed(() => {
  const first = running.value[0]
  if (!first) return 0
  const m = weekMinute(new Date(now.value), TZ) % 1440
  return (first.endMin - m + 1440) % 1440
})
const s = computed(() => t.value.children.card.activity)
const clock2 = toTimeInput
// Canvas, board 01 et animation 2 (NAR-293) : la plage en cours avance en barre (part écoulée).
const done = computed(() => {
  const first = running.value[0]
  if (!first) return 0
  const span = (first.endMin - first.startMin + 1440) % 1440 || 1440
  return Math.min(100, Math.max(0, ((span - left.value) / span) * 100))
})
</script>

<template>
  <!-- Canvas, board 01 (NAR-293) : la plage en barre qui avance, avec la règle qu'elle applique en clair. -->
  <RouterLink v-if="running.length" class="strip" :class="{ off: !online }" :to="{ name: 'reglages-plages' }" @click="selectChild(child.id)">
    <span class="top">
      <!-- Parent sans Internet (NAR-311, board A) : « École prévue jusqu'à 16:00 », sans prétendre la vérifier. -->
      <strong>{{ planned ? s.planned(running[0].label, clock2(running[0].endMin)) : plageTitle(running[0].label, t) }}</strong>
      <span v-if="!planned" class="left">{{ online ? t.children.card.remaining(Math.floor(left / 60), left % 60) : s.unconfirmed }}</span>
    </span>
    <span class="track" aria-hidden="true"><span class="fill" :style="{ transform: `scaleX(${done / 100})` }" /></span>
    <span class="foot"><span>{{ clock2(running[0].startMin) }}</span><span>{{ t.children.card.onlyParents }}</span><span>{{ clock2(running[0].endMin) }}</span></span>
  </RouterLink>
</template>

<style scoped>
.strip {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 14px;
  border-radius: 18px;
  background: var(--k-green-soft, #e3f2e8);
  color: var(--k-ink, #1f2330);
  text-decoration: none;
}
.strip.off {
  background: var(--surface-muted);
  color: var(--text-soft);
}
.top {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}
.top strong {
  font-size: 17px;
  font-weight: 900;
}
.left {
  color: var(--k-green-ink, #206b4a);
  font-size: 14px;
  font-weight: 900;
}
.track {
  display: block;
  height: 8px;
  overflow: hidden;
  border-radius: 999px;
  background: #c6e6d3;
}
.fill {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--k-green, #206b4a);
  transform-origin: left;
  animation: fill-in var(--duree-progression, 600ms) var(--courbe-entree, ease-out);
  transition: transform var(--duree-progression, 600ms) var(--courbe-entree, ease-out);
}
@keyframes fill-in {
  from { transform: scaleX(0); }
}
.off .left,
.off .fill {
  color: inherit;
  background: currentColor;
}
.off .left {
  background: none;
}
.foot {
  display: flex;
  justify-content: space-between;
  gap: 6px;
  color: var(--k-green-deep-ink, #3f5a4b);
  font-size: 12px;
  font-weight: 800;
}
</style>
