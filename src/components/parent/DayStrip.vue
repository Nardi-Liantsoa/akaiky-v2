<script setup lang="ts">
import { computed } from 'vue'
import { locale, useT } from '../../composables/useT'
import { dayKey, formatShortDay } from '../../lib/format'
import AppIcon from '../ui/AppIcon.vue'

// Bande « 12 derniers jours » de la carte hors ligne (maquette « Carte Rasoa », NAR-289). L'app ne garde pas
// l'historique des signes du téléphone (NAR-288) : vert = jour du dernier signe connu, hachuré = aucun signe
// depuis (certain), gris = jour antérieur sans information (jamais présenté comme « actif »).
// activeDays (NAR-299, `GET /api/children/:id/usage`) : jours où le téléphone a envoyé une activité (appel,
// message, SOS), donc certainement joignable ; comptés comme le jour du dernier signe.
// bare (canvas, board 12) : sans titre ni lettres des jours ; aujourd'hui, reçu, en vert foncé cerclé.
const props = defineProps<{ lastSeenAt: string, now: Date, activeDays?: string[], bare?: boolean }>()
const t = useT()
const active = computed(() => new Set(props.activeDays ?? []))
const days = computed(() => {
  const seen = dayKey(new Date(props.lastSeenAt))
  const today = dayKey(props.now)
  const base = Date.parse(`${today}T12:00:00Z`)
  return Array.from({ length: 12 }, (_, i) => {
    const d = new Date(base - (11 - i) * 86_400_000)
    const key = d.toISOString().slice(0, 10)
    const state = key === seen || active.value.has(key) ? 'seen' : key > seen ? 'none' : 'unknown'
    return { key, state, today: key === today, letter: t.value.children.card.weekLetters[(d.getUTCDay() + 6) % 7] }
  })
})
</script>

<template>
  <div class="strip" :class="{ bare }">
    <p v-if="!bare" class="head"><span>{{ t.children.card.lastDays(12) }}</span><span v-if="days.some((d) => d.state === 'none')" class="alert"><AppIcon name="alert-circle" :size="16" />{{ t.children.card.noSignSince(formatShortDay(lastSeenAt, locale)) }}</span></p>
    <ol aria-hidden="true">
      <li v-for="d in days" :key="d.key" :class="[d.state, { today: d.today }]"><span class="box" /><span v-if="!bare" class="letter">{{ d.letter }}</span></li>
    </ol>
  </div>
</template>

<style scoped>
.head {
  display: flex;
  justify-content: space-between;
  gap: var(--space-2);
  margin: 0 0 var(--space-2);
  color: var(--text-soft);
  flex-wrap: wrap;
  font-size: 0.8rem;
}
ol {
  display: grid;
  grid-template-columns: repeat(12, minmax(0, 1fr));
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
}
li {
  display: grid;
  justify-items: center;
  gap: 4px;
}
.box {
  width: 100%;
  aspect-ratio: 1;
  border-radius: 6px;
}
.seen .box {
  background: color-mix(in srgb, var(--call) 55%, var(--surface));
}
.bare .seen .box {
  background: var(--k-green, #206b4a);
}
.bare .today.seen .box {
  outline: 2px solid var(--k-green, #206b4a);
  outline-offset: 2px;
}
.bare .unknown .box,
.bare .none .box {
  border: 0;
  background: var(--k-bg, #efede6);
}
.unknown .box {
  background: var(--surface-muted);
}
.none .box {
  border: 1px solid color-mix(in srgb, var(--accent-orange-deep) 25%, transparent);
  background: repeating-linear-gradient(135deg, color-mix(in srgb, var(--accent-orange-deep) 12%, var(--surface)) 0 3px, var(--surface) 3px 6px);
}
.letter {
  color: var(--text-soft);
  font-size: 0.7rem;
  font-weight: 800;
}
.head .alert {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--sos-deep);
  font-weight: 700;
}
.head .alert :deep(svg) {
  color: var(--sos-deep) !important;
}
</style>
