<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { locale, useT } from '../../composables/useT'
import { formatLongDate, formatMonthYear, formatWeekdayShort } from '../../lib/format'
import { dayBounds, dayDate, monthGrid, shiftDay, shiftMonth, weekDays } from '../../lib/journalDay'
import { getJournalDays } from '../../api/journal'
import ChildSheet from '../parent/ChildSheet.vue'
import AppIcon from '../ui/AppIcon.vue'

// Carte semaine du journal (« Journal plus vivant », NAR-290, pages 1, 2 et 4) : mois du jour choisi, bouton
// « Calendrier » qui ouvre la feuille « Choisir une date » (grille du mois, jamais demain, 90 jours au plus,
// « Revenir à aujourd'hui »), puis les 7 jours de la semaine, le choisi en plein. Les points « activité » et
// « SOS » sous les jours : GET /children/:id/journal/days (point vert = activité ce jour-là, rouge = un SOS) ;
// serveur antérieur ou erreur : pas de points.
// version : change quand le journal relu change (nombre du jour) ; les points de la semaine affichée sont relus.
const props = defineProps<{ modelValue: string, todayKey: string, childName: string, childId: string, version?: number }>()
const emit = defineEmits<{ 'update:modelValue': [string] }>()
const t = useT()
const bounds = computed(() => dayBounds(props.todayKey))
const days = computed(() => weekDays(props.modelValue, props.todayKey))
const month = computed(() => formatMonthYear(props.modelValue.slice(0, 7), locale.value))
const inRange = (d: string) => d >= bounds.value.min && d <= bounds.value.max
const long = (d: string) => formatLongDate(dayDate(d), locale.value)
function pick(d: string) { if (inRange(d) && d !== props.modelValue) emit('update:modelValue', d) }
// Semaine précédente : le même jour 7 jours plus tôt (au plus tôt le premier jour gardé) ; suivante : 7 jours plus tard,
// au plus tard aujourd'hui, impossible sur la semaine en cours.
const canPrevWeek = computed(() => days.value[0] > bounds.value.min)
const canNextWeek = computed(() => !days.value.includes(props.todayKey))
function prevWeek() { const d = shiftDay(props.modelValue, -7); pick(d < bounds.value.min ? bounds.value.min : d) }
function nextWeek() { const d = shiftDay(props.modelValue, 7); pick(d > props.todayKey ? props.todayKey : d) }

const open = ref(false)
const opener = ref<HTMLElement | null>(null)
const shownMonth = ref(props.modelValue.slice(0, 7))
watch(open, (o) => { if (o) shownMonth.value = props.modelValue.slice(0, 7) })
const grid = computed(() => monthGrid(shownMonth.value))
const letters = computed(() => weekDays('2026-11-30', '2026-12-06').map((d) => formatWeekdayShort(d, locale.value).charAt(0).toLocaleUpperCase()))
const canPrev = computed(() => `${shownMonth.value}-01` > bounds.value.min)
const canNext = computed(() => shownMonth.value < props.todayKey.slice(0, 7))
// Points des jours : lus par plage (semaine affichée, mois du calendrier), gardés par enfant.
const marks = ref(new Map<string, 'sos' | 'on'>())
const asked = new Set<string>()
async function loadMarks(from: string, to: string) {
  const lo = from < bounds.value.min ? bounds.value.min : from
  const hi = to > props.todayKey ? props.todayKey : to
  const key = `${props.childId}:${lo}:${hi}`
  if (lo > hi || asked.has(key)) return
  asked.add(key)
  const childId = props.childId
  const res = await getJournalDays(childId, lo, hi).catch(() => null)
  if (!res || childId !== props.childId) { asked.delete(key); return }
  const next = new Map(marks.value)
  for (let d = lo; d <= hi; d = shiftDay(d, 1)) next.delete(d)
  for (const d of res.days) next.set(d.day, d.sos ? 'sos' : 'on')
  marks.value = next
}
watch(() => props.childId, () => { marks.value = new Map(); asked.clear() })
watch(() => [props.childId, days.value[0], props.todayKey] as const, () => { void loadMarks(days.value[0], days.value[6]) }, { immediate: true })
watch(() => props.version, () => { asked.clear(); void loadMarks(days.value[0], days.value[6]) })
watch(() => [open.value, shownMonth.value] as const, ([o, m]) => { if (o) void loadMarks(`${m}-01`, shiftDay(`${shiftMonth(m, 1)}-01`, -1)) })
function show(e: MouseEvent) { opener.value = e.currentTarget as HTMLElement; open.value = true }
function choose(d: string) { pick(d); open.value = false }
</script>

<template>
  <!-- Une seule racine : la classe posée par l'écran (marge sous la carte) s'y applique. -->
  <div>
  <section class="week card" :aria-label="t.parent.log.dayPicker.label">
    <div class="top">
      <h2 class="month">{{ month }}</h2>
      <!-- Semaine précédente / suivante (« suivante » grisée sur la semaine en cours), puis le calendrier en icône. -->
      <span class="nav">
        <button type="button" class="arrow" :disabled="!canPrevWeek" :aria-label="t.parent.log.live.prevWeek" @click="prevWeek"><AppIcon name="chevron-left" :size="22" /></button>
        <button type="button" class="arrow" :disabled="!canNextWeek" :aria-label="t.parent.log.live.nextWeek" @click="nextWeek"><AppIcon name="chevron-right" :size="22" /></button>
        <button type="button" class="cal-btn" aria-haspopup="dialog" :aria-label="t.parent.log.live.calendar" @click="show"><AppIcon name="calendar" :size="22" /></button>
      </span>
    </div>
    <ul class="days" :aria-label="t.parent.log.live.weekLabel">
      <li v-for="d in days" :key="d">
        <button
          type="button" class="day" :class="{ on: d === modelValue }" :disabled="!inRange(d)"
          :aria-pressed="d === modelValue" :aria-label="long(d)" @click="pick(d)"
        >
          <span class="wd" aria-hidden="true">{{ formatWeekdayShort(d, locale).toLocaleUpperCase() }}</span>
          <span class="num" aria-hidden="true">{{ Number(d.slice(8)) }}</span>
          <span class="mark" :class="marks.get(d)" aria-hidden="true" />
        </button>
      </li>
    </ul>
  </section>
  <ChildSheet v-if="open" bold :title="t.parent.log.live.calendarTitle" :subtitle="t.parent.log.live.calendarSub(childName)" :opener="opener" @close="open = false">
    <div class="cal">
      <div class="cal-nav">
        <button type="button" class="nav-btn" :disabled="!canPrev" :aria-label="t.parent.log.live.prevMonth" @click="shownMonth = shiftMonth(shownMonth, -1)"><AppIcon name="chevron-left" :size="20" /></button>
        <h3 class="cal-month" aria-live="polite">{{ formatMonthYear(shownMonth, locale) }}</h3>
        <button type="button" class="nav-btn" :disabled="!canNext" :aria-label="t.parent.log.live.nextMonth" @click="shownMonth = shiftMonth(shownMonth, 1)"><AppIcon name="chevron-right" :size="20" /></button>
      </div>
      <div class="grid">
        <span v-for="(l, i) in letters" :key="`l${i}`" class="letter" aria-hidden="true">{{ l }}</span>
        <template v-for="(d, i) in grid" :key="d ?? `e${i}`">
          <span v-if="!d" />
          <button
            v-else type="button" class="cell" :class="{ on: d === modelValue, today: d === todayKey }" :disabled="!inRange(d)"
            :aria-pressed="d === modelValue" :aria-label="long(d)" @click="choose(d)"
          ><span>{{ Number(d.slice(8)) }}</span><span class="mark" :class="marks.get(d)" aria-hidden="true" /></button>
        </template>
      </div>
      <p class="legend" aria-hidden="true"><span><span class="mark sos" />{{ t.parent.log.live.legendSos }}</span><span><span class="mark on" />{{ t.parent.log.live.legendActivity }}</span></p>
      <button type="button" class="today-btn" @click="choose(todayKey)">{{ t.parent.log.live.backToToday }}</button>
    </div>
  </ChildSheet>
  </div>
</template>

<style scoped>
.week {
  padding: var(--space-3) var(--space-4) var(--space-3);
}
.top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  margin-bottom: var(--space-2);
}
.month {
  margin: 0;
  font-size: 1.1rem;
  font-weight: 900;
}
.cal-btn :deep(svg) {
  color: inherit;
}
.nav {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.arrow {
  display: grid;
  place-items: center;
  width: var(--tap);
  height: var(--tap);
  border: none;
  border-radius: 12px;
  background: none;
  color: var(--text);
  cursor: pointer;
}
.arrow :deep(svg) {
  color: inherit;
}
.arrow:disabled {
  color: var(--text-mute);
  opacity: 0.45;
  cursor: default;
}
.arrow:focus-visible {
  outline: var(--focus-ring);
  outline-offset: var(--focus-offset);
}
.cal-btn {
  color: var(--journal-green) !important;
  display: grid;
  place-items: center;
  width: 52px;
  height: 52px;
  margin-left: 4px;
  border: none;
  border-radius: 16px;
  background: var(--accent-soft);
  color: var(--accent-deep);
  font: inherit;
  font-weight: 800;
  cursor: pointer;
}
.days {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.day .mark {
  min-height: 6px;
}
.day {
  max-width: 48px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  width: 100%;
  min-height: 60px;
  padding: 6px 0;
  border: none;
  border-radius: 14px;
  background: none;
  color: var(--text);
  font: inherit;
  cursor: pointer;
}
.day .wd {
  color: var(--text-soft);
  font-size: 0.72rem;
  font-weight: 800;
}
.day .num {
  font-size: 1.2rem;
  font-weight: 900;
}
.mark {
  width: 6px;
  height: 6px;
  border-radius: 50%;
}
.mark.on {
  background: var(--journal-bar);
}
.mark.sos {
  background: var(--journal-red);
}
.day.on .mark.on,
.day.on .mark.sos,
.cell.on .mark.on,
.cell.on .mark.sos {
  background: var(--accent-ink, #fff);
}
.legend {
  display: flex;
  justify-content: center;
  gap: var(--space-4);
  margin: 0 0 var(--space-3);
  color: var(--text-soft);
  font-size: 0.82rem;
  font-weight: 700;
}
.legend > span {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.day.on {
  background: var(--journal-green);
  color: var(--accent-ink, #fff);
}
.day.on .wd {
  color: inherit;
}
.day:disabled {
  color: var(--text-mute);
  cursor: default;
}
.cal {
  padding: 0 var(--space-2) var(--space-2);
}
.cal-nav {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 4px;
  border-radius: var(--radius-sm);
  background: var(--surface-muted);
}
.cal-month {
  margin: 0;
  font-size: 1.05rem;
  font-weight: 900;
}
.nav-btn {
  display: grid;
  place-items: center;
  width: var(--tap);
  height: var(--tap);
  border: none;
  border-radius: 12px;
  background: var(--surface);
  color: var(--text);
  cursor: pointer;
}
.nav-btn:disabled {
  background: none;
  color: var(--text-mute);
  cursor: default;
}
.grid {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 6px;
  margin: var(--space-3) 0;
  text-align: center;
}
.letter {
  color: var(--text-soft);
  font-size: 0.8rem;
  font-weight: 800;
}
.cell {
  width: 100%;
  max-width: 48px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  min-height: var(--tap);
  border: 2px solid transparent;
  border-radius: 14px;
  background: none;
  color: var(--text);
  font: inherit;
  font-weight: 800;
  cursor: pointer;
}
.cell.today {
  border-color: var(--journal-green);
}
.cell.on {
  background: var(--journal-green);
  color: var(--accent-ink, #fff);
}
.cell:disabled {
  color: var(--text-mute);
  font-weight: 600;
  cursor: default;
}
.today-btn {
  width: 100%;
  min-height: 52px;
  border: none;
  border-radius: 16px;
  background: var(--journal-green);
  color: var(--accent-ink, #fff);
  font: inherit;
  font-weight: 800;
  cursor: pointer;
}
.cal-btn:focus-visible,
.day:focus-visible,
.cell:focus-visible,
.nav-btn:focus-visible,
.today-btn:focus-visible {
  outline: var(--focus-ring);
  outline-offset: var(--focus-offset);
}
</style>
