<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import type { Child } from '../../api/children'
import { getSchedules, type Schedule } from '../../api/schedules'
import { useT } from '../../composables/useT'
import { TZ } from '../../lib/format'
import { activeWindow, clock, weekMinute } from '../../lib/schedule'
import { selectChild } from '../../store/children'
import AppIcon from '../ui/AppIcon.vue'
import { scheduleIcon } from '../../lib/scheduleIcons'

// Activités en cours sur la carte de l'enfant (retour utilisateur du 11/12/2026) : les plages horaires actives
// maintenant (heure de Madagascar), la première en tête avec le temps restant, les autres nommées dessous ; le
// bandeau ouvre les plages de l'enfant. Téléphone hors ligne : en gris, « prévue jusqu'à », état non confirmé
// (le téléphone applique ses plages hors ligne, mais rien ne dit qu'il est allumé). Rien quand aucune plage ne court.
const props = defineProps<{ child: Child, online: boolean }>()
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
// Canvas, board 01 et animation 2 (NAR-293) : la plage en cours avance en barre (part écoulée).
const done = computed(() => {
  const first = running.value[0]
  if (!first) return 0
  const span = (first.endMin - first.startMin + 1440) % 1440 || 1440
  return Math.min(100, Math.max(0, ((span - left.value) / span) * 100))
})
</script>

<template>
  <RouterLink v-if="running.length" class="strip" :class="{ off: !online }" :to="{ name: 'reglages-plages' }" @click="selectChild(child.id)">
    <span class="stack" aria-hidden="true">
      <span v-for="(r, i) in running.slice(0, 2)" :key="r.id" class="bubble" :class="`b${i}`"><AppIcon :name="scheduleIcon(r.icon)" :size="16" /></span>
      <span v-if="running.length > 2" class="bubble more">{{ `+${running.length - 2}` }}</span>
    </span>
    <span class="txt">
      <strong>{{ online ? s.left(running[0].label, Math.floor(left / 60), left % 60) : s.planned(running[0].label, clock(running[0].endMin)) }}</strong>
      <span v-if="online" class="track" aria-hidden="true"><span class="fill" :style="{ transform: `scaleX(${done / 100})` }" /></span>
      <span>{{ online ? [t.schedules.who, ...running.slice(1).map((r) => r.label)].join(' · ') : s.unconfirmed }}</span>
    </span>
    <AppIcon class="chev" name="chevron-right" :size="20" />
  </RouterLink>
</template>

<style scoped>
.strip {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: var(--space-3);
  padding: 12px 14px;
  border-radius: 16px;
  background: #fbe8df;
  color: #8f3a14;
  text-decoration: none;
}
.track {
  display: block;
  height: 8px;
  margin: 6px 0 4px;
  overflow: hidden;
  border-radius: var(--radius-pill);
  background: color-mix(in srgb, currentColor 18%, transparent);
}
.fill {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: currentColor;
  transform-origin: left;
  animation: fill-in var(--duree-progression, 600ms) var(--courbe-entree, ease-out);
  transition: transform var(--duree-progression, 600ms) var(--courbe-entree, ease-out);
}
@keyframes fill-in {
  from { transform: scaleX(0); }
}
.strip.off {
  background: var(--surface-muted);
  color: var(--text-soft);
}
.strip:focus-visible {
  outline: var(--focus-ring);
  outline-offset: var(--focus-offset);
}
.stack {
  display: flex;
  flex: none;
}
.bubble {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  margin-left: -8px;
  border: 2px solid #fbe8df;
  border-radius: 50%;
  background: #c4572c;
  color: #fff;
  font-size: 0.8rem;
  font-weight: 900;
}
.bubble:first-child {
  margin-left: 0;
}
.bubble.b1 {
  background: #d98962;
}
.bubble.more {
  background: #ecb59b;
  color: #8f3a14;
}
.off .bubble {
  border-color: var(--surface-muted);
  background: #b9b5b0;
}
.bubble :deep(svg),
.chev :deep(svg) {
  color: inherit;
}
.txt {
  display: grid;
  flex: 1;
  min-width: 0;
}
.txt strong {
  font-size: 1rem;
  font-weight: 900;
}
.off .txt strong {
  color: var(--text);
}
.txt span {
  font-size: 0.88rem;
  font-weight: 700;
}
.chev {
  flex: none;
}
</style>
