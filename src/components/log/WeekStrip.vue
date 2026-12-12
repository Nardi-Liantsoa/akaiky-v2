<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { locale, useT } from '../../composables/useT'
import { formatLongDate, formatMonthYear, formatWeekdayShort } from '../../lib/format'
import { dayBounds, dayDate, monthGrid, shiftDay, shiftMonth, weekDays } from '../../lib/journalDay'
import { getJournalDays } from '../../api/journal'
import ChildSheet from '../parent/ChildSheet.vue'
import AppIcon from '../ui/AppIcon.vue'
import { slideFrom } from '../../lib/motion'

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
// « Semaine du 7 décembre » : jour et mois du lundi de la semaine affichée.
const weekStartLabel = computed(() => formatLongDate(dayDate(days.value[0]), locale.value).split(' ').slice(1).join(' '))
const inRange = (d: string) => d >= bounds.value.min && d <= bounds.value.max
const long = (d: string) => formatLongDate(dayDate(d), locale.value)
function pick(d: string) { if (inRange(d) && d !== props.modelValue) emit('update:modelValue', d) }
// Semaine précédente : le même jour 7 jours plus tôt (au plus tôt le premier jour gardé) ; suivante : 7 jours plus tard,
// au plus tard aujourd'hui, impossible sur la semaine en cours.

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
function show(e?: Event) { opener.value = (e?.currentTarget as HTMLElement | undefined) ?? null; shownMonth.value = props.modelValue.slice(0, 7); open.value = true }
defineExpose({ show })
// Jour choisi (canvas, animation 16, NAR-310) : le fond vert glisse (200 ms) de l'ancien jour au nouveau
// dans la même semaine (FLIP, comme la pastille des onglets) ; sur place sous prefers-reduced-motion.
const strip = ref<HTMLElement | null>(null)
watch(() => props.modelValue, async (_now, before) => {
  const from = strip.value?.querySelector<HTMLElement>('.sel')?.getBoundingClientRect()
  if (!days.value.includes(before)) return
  await nextTick()
  slideFrom(strip.value?.querySelector<HTMLElement>('.sel') ?? null, from)
})
// Résumé du mois et dernier SOS (canvas, board 27).
const inMonth = computed(() => [...marks.value.entries()].filter(([d]) => d.startsWith(shownMonth.value)))
const sosInMonth = computed(() => inMonth.value.filter(([, m]) => m === 'sos').length)
const monthSummary = computed(() => t.value.parent.log.live.monthSummary(inMonth.value.length, sosInMonth.value))
const lastSos = computed(() => inMonth.value.filter(([, m]) => m === 'sos').map(([d]) => d).sort().at(-1) ?? null)
const formatWeekdayDay = (d: string) => { const w = formatLongDate(dayDate(d), locale.value).split(' ')[0]; return `${w.charAt(0).toLocaleUpperCase()}${w.slice(1)} ${Number(d.slice(8))}` }
function choose(d: string) { pick(d); open.value = false }
// Classe de la case : « active » pour un jour avec activité, jamais « on » (réservé au jour choisi :
// bug du 12/12/2026, les jours actifs paraissaient choisis).
const cellMark = (d: string) => { const m = marks.value.get(d); return m === 'on' ? 'active' : m ?? 'calm' }
</script>

<template>
  <!-- Une seule racine : la classe posée par l'écran (marge sous la carte) s'y applique. -->
  <div>
  <section class="week card" :aria-label="t.parent.log.dayPicker.label">
    <!-- Canvas, board 02 (NAR-294) : la semaine seule, en barrettes colorées ; le calendrier s'ouvre par la date de l'en-tête. -->
    <h2 class="visually-hidden">{{ month }}</h2>
    <!-- Maquette du 12/12/2026 : « Semaine du 7 décembre » et « Voir le mois » (le calendrier du mois). -->
    <div class="week-head">
      <span class="week-of">{{ t.parent.log.live.weekOf(weekStartLabel) }}</span>
      <button type="button" class="see-month" aria-haspopup="dialog" @click="show($event)">{{ t.parent.log.live.seeMonth }}<AppIcon name="chevron-right" :size="18" /></button>
    </div>
    <ul ref="strip" class="days" :aria-label="t.parent.log.live.weekLabel">
      <li v-for="d in days" :key="d">
        <button
          type="button" class="day" :class="{ on: d === modelValue, today: d === todayKey }" :disabled="!inRange(d)"
          :aria-pressed="d === modelValue" :aria-label="long(d)" @click="pick(d)"
        >
          <span v-if="d === modelValue" class="sel" aria-hidden="true" />
          <span class="wd" aria-hidden="true">{{ formatWeekdayShort(d, locale).toLocaleUpperCase() }}</span>
          <span class="num" aria-hidden="true">{{ Number(d.slice(8)) }}</span>
          <span class="mark" :class="marks.get(d)" aria-hidden="true" />
        </button>
      </li>
    </ul>
  </section>
  <ChildSheet v-if="open" bold :title="formatMonthYear(shownMonth, locale)" :subtitle="monthSummary" :label="t.parent.log.live.calendarTitle" :opener="opener" @close="open = false">
    <div class="cal">
      <div class="cal-nav">
        <button type="button" class="nav-btn" :disabled="!canPrev" :aria-label="t.parent.log.live.prevMonth" @click="shownMonth = shiftMonth(shownMonth, -1)"><AppIcon name="chevron-left" :size="20" /></button>
        <!-- Le résumé du mois est déjà sous le titre de la feuille : pas de doublon ici. -->
        <span class="cal-month" />
        <button type="button" class="nav-btn" :disabled="!canNext" :aria-label="t.parent.log.live.nextMonth" @click="shownMonth = shiftMonth(shownMonth, 1)"><AppIcon name="chevron-right" :size="20" /></button>
      </div>
      <div class="grid">
        <span v-for="(l, i) in letters" :key="`l${i}`" class="letter" aria-hidden="true">{{ l }}</span>
        <template v-for="(d, i) in grid" :key="d ?? `e${i}`">
          <span v-if="!d" />
          <button
            v-else type="button" class="cell" :class="[cellMark(d), { picked: d === modelValue, today: d === todayKey, future: d > todayKey }]" :disabled="!inRange(d)"
            :aria-pressed="d === modelValue" :aria-label="long(d)" @click="choose(d)"
          >{{ Number(d.slice(8)) }}</button>
        </template>
      </div>
      <p class="legend" aria-hidden="true"><span><span class="sw on" />{{ t.parent.log.live.legendActivityShort }}</span><span><span class="sw sos" />{{ t.parent.log.live.legendSos }}</span><span><span class="sw calm" />{{ t.parent.log.live.legendCalm }}</span></p>
      <button v-if="lastSos" type="button" class="last-sos" @click="choose(lastSos)">
        <span class="ls-badge" aria-hidden="true">SOS</span>
        <span class="ls-text"><strong>{{ t.parent.log.live.lastSosDay(formatWeekdayDay(lastSos)) }}</strong><span>{{ t.parent.log.live.seeThisDay }}</span></span>
      </button>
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
  /* Maquette du 12/12/2026 : une barrette sous chaque jour, grise sans activité, verte avec, rouge avec un SOS. */
  width: 18px;
  height: 4px;
  min-height: 4px;
  border-radius: 2px;
  background: var(--k-line, #e8e3da);
}
.day:disabled .mark {
  visibility: hidden;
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
.cell.picked .mark.on,
.cell.picked .mark.sos {
  background: var(--accent-ink, var(--k-card, #fff));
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
  color: var(--accent-ink, #fff);
}
/* Fond du jour choisi : un élément à part, sous le texte, pour pouvoir glisser d'un jour à l'autre. */
.day {
  position: relative;
  isolation: isolate;
}
.sel {
  position: absolute;
  inset: 0;
  z-index: -1;
  border-radius: inherit;
  background: var(--journal-green);
}
.day.on .wd {
  color: inherit;
}
.week-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 10px;
}
.week-of {
  color: var(--k-mute, #5b5f6b);
  font-size: 14px;
  font-weight: 800;
}
.see-month {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  min-height: 44px;
  padding: 0;
  border: 0;
  background: none;
  color: var(--k-green-ink, #206b4a);
  font: inherit;
  font-size: 15px;
  font-weight: 900;
  cursor: pointer;
}
.see-month :deep(svg) {
  color: inherit !important;
}
/* Aujourd'hui : contour en tirets (maquette du 12/12/2026). */
.day.today:not(.on) {
  outline: 2px dashed var(--k-green, #206b4a);
  outline-offset: -2px;
}
.day:disabled {
  /* Jours à venir : grisés clair, comme dans le calendrier du mois. */
  color: #c2bcb1;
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
  /* Aujourd'hui : contour en tirets, distinct de la date choisie (bordure pleine). */
  outline: 2px dashed var(--k-green, #206b4a);
  outline-offset: -4px;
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
/* Canvas, boards 02 et 27 (NAR-294). */
.week {
  padding: 10px 8px;
  border-radius: 20px;
}
.days {
  gap: 4px;
}
.day .mark {
  width: 18px;
  height: 4px;
  border-radius: 2px;
  background: var(--k-empty, #efede6);
}
.day .mark.on {
  background: #7eb99b;
}
.day .mark.sos {
  background: var(--k-red, #c2412c);
}
.day.on {
  border-radius: 14px;
  background: var(--k-green, #206b4a);
}
.day.on .mark,
.day.on .mark.on,
.day.on .mark.sos {
  background: var(--k-card, #fff);
}
.cal-month {
  color: var(--k-mute, #5b5f6b);
  font-size: 13px;
  font-weight: 700;
}
.cell {
  height: 42px;
  border-radius: 12px;
  font-size: 15px;
  font-weight: 800;
}
.cell.calm {
  background: var(--k-bg, #f6f3ee);
}
.cell.active {
  background: #b9dcc8;
}
.cell.sos {
  background: var(--k-red-soft, #f6c9c1);
  color: #8f2219;
}
.cell.future {
  background: none;
  color: #c2bcb1;
}
.cell.picked,
.cell[aria-pressed='true'] {
  /* Date choisie : un petit point vert sous le chiffre, sans fond ni bordure ; la case garde la teinte du jour
     (décision du 12/12/2026). */
  position: relative;
  font-weight: 900;
}
.cell.picked::after,
.cell[aria-pressed='true']::after {
  content: '';
  position: absolute;
  bottom: 5px;
  left: 50%;
  width: 6px;
  height: 6px;
  margin-left: -3px;
  border-radius: 50%;
  background: var(--k-green, #206b4a);
}
.legend .sw {
  display: inline-block;
  width: 12px;
  height: 12px;
  border-radius: 4px;
}
.sw.on {
  background: #b9dcc8;
}
.sw.sos {
  background: var(--k-red-soft, #f6c9c1);
}
.sw.calm {
  background: var(--k-bg, #f6f3ee);
}
.last-sos {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  margin-top: 14px;
  padding: 12px 14px;
  border: 0;
  border-radius: 16px;
  background: var(--k-red-soft, #fde7e5);
  color: var(--k-ink, #1f2330);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.ls-badge {
  display: grid;
  flex: none;
  place-items: center;
  width: 36px;
  height: 36px;
  border-radius: 50%;
  background: var(--k-sos, #c7342b);
  color: #fff;
  font-size: 11px;
  font-weight: 900;
}
.ls-text {
  display: flex;
  flex-direction: column;
}
.ls-text strong {
  font-size: 14px;
  font-weight: 900;
}
.ls-text span {
  color: #6b3a35;
  font-size: 12px;
  font-weight: 700;
}
.today-btn {
  /* Même écart que sous la légende (14 px) : les deux boutons du bas ne se touchent plus. */
  margin-top: 14px;
  min-height: 52px;
  border: 0;
  border-radius: 16px;
  background: var(--k-soft-fill, #ece6df);
  color: var(--k-ink, #1f2330);
  font-size: 16px;
  font-weight: 900;
}
</style>
