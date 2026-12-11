<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { getWeek, type ChildWeek } from '../../api/journal'
import { getTemplates } from '../../api/messages'
import PageHeader from '../../components/ui/PageHeader.vue'
import StatusBlock from '../../components/ui/StatusBlock.vue'
import { locale, useT } from '../../composables/useT'
import { dayKey, formatDay } from '../../lib/format'
import { quickText } from '../../lib/quickMessages'
import { dayNumber, parseDayKey, weekdayName, weekFocusDay } from '../../lib/weekSummary'
import { children, loadChildren, selectChild } from '../../store/children'
import { family } from '../../store/family'
import { journalView } from '../../store/journalView'

// « Sa semaine » (NAR-311, canvas « Encore plus loin », board F) : le détail de la carte du dimanche soir —
// quatre tuiles, trois lignes, et un lien vers le jour qui compte (le SOS, sinon le jour le plus actif).
// Tout membre. ?end= : un jour de la semaine voulue (valeur non fiable : validée, sinon la semaine par défaut).
const t = useT()
const route = useRoute()
const router = useRouter()
const childId = computed(() => String(route.params.id))
const child = computed(() => children.items.find((c) => c.id === childId.value) ?? null)
const end = computed(() => parseDayKey(route.query.end))
watch(() => family.status, (s) => { if (s === 'ready') void loadChildren() }, { immediate: true })

const week = ref<ChildWeek | null>(null)
const status = ref<'loading' | 'ready' | 'error'>('loading')
const favouriteText = ref<string | null>(null)
let gen = 0
async function load() {
  const mine = ++gen
  status.value = 'loading'
  try {
    const w = await getWeek(childId.value, end.value ?? undefined)
    if (mine !== gen) return
    week.value = w
    status.value = 'ready'
    favouriteText.value = null
    if (w.favouriteSlot) {
      const slot = w.favouriteSlot
      const custom = await getTemplates(childId.value).then((list) => list.find((x) => x.slot === slot)?.text ?? null).catch(() => null)
      if (mine === gen) favouriteText.value = quickText(slot, t.value.child.quick.texts, custom)
    }
  } catch {
    if (mine === gen) status.value = 'error'
  }
}
watch(() => [childId.value, end.value], () => { void load() }, { immediate: true })

const names = computed(() => t.value.schedules.dayNames)
const subtitle = computed(() => {
  const w = week.value
  if (!w) return undefined
  const endText = formatDay(`${w.end}T09:00:00Z`, locale.value)
  return w.start.slice(0, 7) === w.end.slice(0, 7)
    ? t.value.week.span(dayNumber(w.start), endText)
    : t.value.week.spanFull(formatDay(`${w.start}T09:00:00Z`, locale.value), endText)
})
const sosDay = computed(() => (week.value?.sosDays.length === 1 ? weekdayName(week.value.sosDays[0], names.value) : null))
const focus = computed(() => (week.value ? weekFocusDay(week.value) : null))

function openDay() {
  const day = focus.value
  if (!day) return
  selectChild(childId.value)
  // Journal ouvert sur ce jour, filtre « Tout » (même état que le retour d'un SOS, journalView).
  Object.assign(journalView, { filter: 'all', day: day === dayKey(new Date()) ? null : day, scroll: 0 })
  void router.push({ name: 'journal' })
}
</script>

<template>
  <section class="week-page">
    <PageHeader :back="{ name: 'espace' }" :back-label="t.week.back" :title="t.week.pageTitle" :subtitle="child ? `${child.firstName} · ${subtitle ?? ''}` : subtitle" />
    <StatusBlock v-if="status === 'error'" state="error" :text="t.week.loadError" @retry="load" />
    <StatusBlock v-else-if="status === 'loading' || !week" state="loading" />
    <template v-else>
      <div class="tiles" data-testid="week-tiles">
        <span class="tile calls"><strong>{{ week.totals.calls }}</strong><span>{{ t.week.calls(week.totals.calls) }}</span></span>
        <span class="tile messages"><strong>{{ week.totals.messages }}</strong><span>{{ t.week.messages(week.totals.messages) }}</span></span>
        <span class="tile sos"><strong>{{ week.totals.sos }}</strong><span>{{ t.week.sos(sosDay) }}</span></span>
        <span class="tile blocked"><strong>{{ week.totals.blocked }}</strong><span>{{ t.week.blockedTile(week.totals.blocked) }}</span></span>
      </div>
      <dl class="facts">
        <div class="fact"><dt>{{ t.week.busiest }}</dt><dd>{{ week.busiestDay ? t.week.dayValue(weekdayName(week.busiestDay, names)) : t.week.none }}</dd></div>
        <div class="fact"><dt>{{ t.week.favourite }}</dt><dd>{{ favouriteText ? t.week.quote(favouriteText) : t.week.none }}</dd></div>
        <div class="fact"><dt>{{ t.week.unlocks }}</dt><dd>{{ week.totals.unlocks ? t.week.unlocksValue(week.totals.unlocks, week.unlockMinutes) : t.week.none }}</dd></div>
      </dl>
      <button v-if="focus" type="button" class="see" @click="openDay">{{ t.week.seeDay(weekdayName(focus, names)) }}</button>
    </template>
  </section>
</template>

<style scoped>
/* Canvas « Encore plus loin », board F. */
.week-page {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.tiles {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.tile {
  display: flex;
  flex-direction: column;
  padding: 14px;
  border-radius: 18px;
}
.tile strong {
  font-size: 26px;
  font-weight: 900;
}
.tile span {
  font-size: 13px;
  font-weight: 800;
}
.calls { background: #e7eefb; color: #1f4fa3; }
.messages { background: #e3f2e8; color: #206b4a; }
.sos { background: #fde7e5; color: #a3261b; }
.blocked { background: #fbe3d2; color: #a5501f; }
.facts {
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 4px 14px;
  border-radius: 20px;
  background: var(--surface);
}
.fact {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 0;
  font-size: 14px;
  font-weight: 800;
}
.fact + .fact {
  border-top: 1px solid #efe9e1;
}
.fact dt {
  color: #5b5f6b;
}
.fact dd {
  margin: 0;
  text-align: right;
}
.see {
  min-height: 52px;
  border: 0;
  border-radius: 16px;
  background: #ece6df;
  color: #1f2330;
  font: inherit;
  font-size: 15px;
  font-weight: 900;
  cursor: pointer;
}
</style>
