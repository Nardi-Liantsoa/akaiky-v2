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
import { canManage } from '../../store/family'
import { continuesAfter, plageAround } from '../../lib/plageAround'
import { formatLongDate } from '../../lib/format'
import { locale } from '../../composables/useT'
import AppIcon from '../ui/AppIcon.vue'

// Activités en cours sur la carte de l'enfant (retour utilisateur du 11/12/2026) : les plages horaires actives
// maintenant (heure de Madagascar), la première en tête avec le temps restant, les autres nommées dessous ; le
// bandeau ouvre les plages de l'enfant. Téléphone hors ligne : en gris, « prévue jusqu'à », état non confirmé
// (le téléphone applique ses plages hors ligne, mais rien ne dit qu'il est allumé). Rien quand aucune plage ne court.
// planned (NAR-311) : le téléphone du parent est sans Internet ; la plage est dite « prévue jusqu'à ».
const props = defineProps<{ child: Child, online: boolean, planned?: boolean }>()
const t = useT()
const list = ref<Schedule[]>([])
// Plages lues (revue « Cartes enfants ») : « Aucune activité prévue » seulement une fois la liste connue.
const loaded = ref(false)
let gen = 0
watch(() => props.child.id, async (id) => {
  const mine = ++gen
  list.value = []
  loaded.value = false
  const res = await getSchedules(id).catch(() => null)
  if (mine === gen && res) { list.value = res; loaded.value = true }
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
// Hors plage (revue « Cartes enfants », pages 5 et 6) : « Temps libre » avec la plage finie et la suivante ;
// sans plage active du tout, « Aucune activité prévue ».
const enabled = computed(() => list.value.filter((x) => x.enabled))
const around = computed(() => plageAround(new Date(now.value), enabled.value, TZ))
// Une autre plage en cours qui continue après la première : elle prend le relais (« Ensuite : Repos jusqu'à 17:45 »).
const relay = computed(() => continuesAfter(new Date(now.value), running.value, TZ))
const nextWhen = computed(() => {
  const n = around.value.next
  if (!n) return ''
  const f = t.value.children.card.free, time = clock2(n.startMin)
  if (n.dayOffset === 0) return f.todayAt(time)
  if (n.dayOffset === 1) return f.tomorrowAt(time)
  return f.dayAt(formatLongDate(new Date(now.value + n.dayOffset * 86_400_000), locale.value), time)
})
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
  <!-- Revue « Cartes enfants » (page 1) : la plage en barre qui avance, les heures aux deux bouts, la règle en clair. -->
  <RouterLink v-if="running.length" class="strip" :class="{ off: !online }" :to="{ name: 'reglages-plages' }" @click="selectChild(child.id)">
    <span class="top">
      <!-- Parent sans Internet (NAR-311, board A) : « École prévue jusqu'à 16:00 », sans prétendre la vérifier. -->
      <strong>{{ planned ? s.planned(running[0].label, clock2(running[0].endMin)) : plageTitle(running[0].label, t) }}</strong>
      <span v-if="!planned" class="left">{{ online ? t.children.card.remaining(Math.floor(left / 60), left % 60) : s.unconfirmed }}</span>
    </span>
    <span class="track" aria-hidden="true"><span class="fill" :style="{ transform: `scaleX(${done / 100})` }" /></span>
    <span class="foot"><span>{{ clock2(running[0].startMin) }}</span><span>{{ clock2(running[0].endMin) }}</span></span>
    <span class="rule"><AppIcon name="lock" :size="16" />{{ t.children.card.onlyParents }}</span>
    <!-- Revue du 12/12/2026 : la plage suivante d'aujourd'hui, et combien d'autres encore. -->
    <span v-if="relay || (around.next && around.next.dayOffset === 0)" class="then">
      <span v-if="relay" class="then-text">{{ s.then }} <strong>{{ relay.label }}</strong> {{ s.thenUntil(clock2(relay.endMin)) }}</span>
      <span v-else-if="around.next" class="then-text">{{ s.then }} <strong>{{ around.next.label }}</strong> {{ s.thenAt(clock2(around.next.startMin)) }}</span>
      <span v-if="around.laterToday" class="more">{{ s.moreToday(around.laterToday) }}<AppIcon name="chevron-right" :size="14" /></span>
    </span>
  </RouterLink>
  <!-- Page 5 : temps libre, la plage finie, la suivante, tous ses contacts. -->
  <RouterLink v-else-if="loaded && enabled.length" class="free" :to="{ name: 'reglages-plages' }" @click="selectChild(child.id)">
    <span class="top">
      <strong>{{ t.children.card.free.title }}</strong>
      <span v-if="around.ended" class="ended">{{ t.children.card.free.ended(around.ended.label.toLocaleLowerCase(), clock2(around.ended.endMin)) }}</span>
    </span>
    <span v-if="around.next" class="line"><AppIcon name="calendar" :size="18" />{{ t.children.card.free.next(around.next.label, nextWhen) }}</span>
    <span class="line all"><AppIcon name="unlock" :size="18" />{{ t.children.card.free.allContacts }}</span>
  </RouterLink>
  <!-- Page 6 : aucune plage. -->
  <div v-else-if="loaded" class="none">
    <strong>{{ t.children.card.noPlage.title }}</strong>
    <span>{{ t.children.card.noPlage.text }}</span>
    <RouterLink v-if="canManage()" class="add" :to="{ name: 'reglages-plages' }" @click="selectChild(child.id)"><AppIcon name="plus" :size="20" />{{ t.children.card.noPlage.add }}</RouterLink>
  </div>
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
  font-size: 13px;
  font-weight: 800;
}
.rule,
.line {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 14px;
  font-weight: 800;
}
.rule {
  color: var(--k-green-deep-ink, #3f5a4b);
}
.then {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 4px;
  padding-top: 10px;
  border-top: 1px solid color-mix(in srgb, var(--k-green-deep-ink, #3f5a4b) 18%, transparent);
  color: var(--k-soft, #464a55);
  font-size: 14px;
  font-weight: 700;
}
.then-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.then-text::before {
  content: '→ ';
}
.then strong {
  color: var(--k-ink, #1f2330);
  font-weight: 900;
}
.more {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 0;
  padding: 3px 6px 3px 9px;
  border-radius: 999px;
  background: var(--k-card, #fff);
  color: var(--k-green-ink, #206b4a);
  font-size: 12px;
  font-weight: 900;
}
.more :deep(svg) {
  color: inherit !important;
}
.rule :deep(svg),
.line :deep(svg),
.add :deep(svg) {
  flex: none;
  color: inherit !important;
}
/* Revue « Cartes enfants », pages 5 et 6. */
.free,
.none {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 16px;
  border: 2px solid var(--k-line, #ece6df);
  border-radius: 18px;
  color: var(--k-ink, #1f2330);
  text-decoration: none;
}
.free .top strong,
.none strong {
  font-size: 18px;
  font-weight: 900;
}
.ended {
  color: var(--k-mute, #5b5f6b);
  font-size: 14px;
  font-weight: 900;
}
.line {
  color: var(--k-soft, #464a55);
}
.line.all {
  color: var(--k-green-ink, #206b4a);
}
.none {
  border-style: dashed;
}
.none span {
  color: var(--k-mute, #5b5f6b);
  font-size: 14px;
  font-weight: 700;
  line-height: 1.4;
}
.add {
  display: inline-flex;
  align-self: flex-start;
  align-items: center;
  gap: 8px;
  min-height: 44px;
  padding: 0 16px;
  border-radius: 14px;
  background: var(--k-green-soft, #e3f2e8);
  color: var(--k-green-ink, #206b4a);
  font-weight: 900;
  text-decoration: none;
}
</style>
