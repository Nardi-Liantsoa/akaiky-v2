<script setup lang="ts">
import AppIcon from '../ui/AppIcon.vue'
import { summaryChanged } from '../../store/settingsSummary'
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { createSchedule, deleteSchedule, getSchedules, updateSchedule, type Schedule, type ScheduleInput } from '../../api/schedules'
import { useConfirm } from '../../composables/useConfirm'
import { useT } from '../../composables/useT'
import { errorText } from '../../lib/errors'
import { activeWindow, clock, daysSummary, fromTimeInput, toTimeInput } from '../../lib/schedule'
import { children } from '../../store/children'
import { formatClock, TZ } from '../../lib/format'
import { canManage } from '../../store/family'
import { contacts } from '../../store/contacts'
import AppButton from '../ui/AppButton.vue'
import ConfirmSheet from '../ui/ConfirmSheet.vue'
import FormField from '../ui/FormField.vue'
import SectionCard from '../ui/SectionCard.vue'
import StatusBlock from '../ui/StatusBlock.vue'
import ToggleSwitch from '../ui/ToggleSwitch.vue'
import FormBar from '../ui/FormBar.vue'

// Plages horaires « école » d'un enfant (NAR-148, maquette écran 8). Un gestionnaire les
// crée, modifie, active ou supprime ; un contact les voit. Le téléphone les applique seul.
const props = defineProps<{ childId: string }>()
const t = useT()

const items = ref<Schedule[]>([])
const status = ref<'loading' | 'ready' | 'error'>('loading')
const error = ref('')
// Enfant dont une écriture est en cours : seul lui est bloqué ; changer d'enfant ne
// bloque pas l'autre (sa liste est relue au retour, donc toujours exacte).
const saving = ref(new Set<string>())
const busy = computed(() => saving.value.has(props.childId))
// Formulaire : null fermé, 'new' pour une création, sinon l'identifiant modifié.
const editing = ref<string | null>(null)
const label = ref('')
const days = ref(0)
const start = ref('')
const end = ref('')
const formError = ref('')

let loadId = 0
async function load(childId: string) {
  const id = ++loadId
  status.value = 'loading'
  error.value = ''
  try {
    const list = await getSchedules(childId)
    if (id !== loadId) return
    items.value = list
    status.value = 'ready'
  } catch (e) {
    if (id !== loadId) return
    error.value = errorText(e, t.value)
    status.value = 'error'
  }
}
// Retrait confirmé par la feuille commune (NAR-184) : rien ne part avant « Confirmer ».
// Bouton qui a ouvert le formulaire (déclaré avant la première fermeture, lancée au montage).
let formOpener: HTMLElement | null = null
const confirming = useConfirm<Schedule>()
// Autre enfant : formulaire et confirmation refermés, liste rechargée.
watch(() => props.childId, (id) => { close(); confirming.close(); void load(id) }, { immediate: true })

// idea : plage proposée (maquette page 25, « Idées : Nuit 21:00 → 06:30, Devoirs »), formulaire prérempli.
function open(s?: Schedule, idea?: { label: string, days: number, startMin: number, endMin: number }) {
  formOpener = document.activeElement instanceof HTMLElement ? document.activeElement : null
  editing.value = s?.id ?? 'new'
  void nextTick(() => document.getElementById('schedule-label')?.focus())
  label.value = s?.label ?? idea?.label ?? t.value.schedules.defaultLabel
  days.value = s?.days ?? idea?.days ?? 0b0011111
  start.value = toTimeInput(s?.startMin ?? idea?.startMin ?? 8 * 60)
  end.value = toTimeInput(s?.endMin ?? idea?.endMin ?? 16 * 60)
  formError.value = ''
}
// Focus : sur le nom à l'ouverture, rendu au bouton qui a ouvert le formulaire à la fermeture.
function close() {
  editing.value = null
  formError.value = ''
  const back = formOpener
  formOpener = null
  void nextTick(() => { (back?.isConnected ? back : document.querySelector<HTMLElement>('.schedules .add'))?.focus() })
}
const toggleDay = (d: number) => { days.value ^= 1 << d }
// « Du lundi au vendredi · 9 h par jour » (PDF page 26).
const perDay = computed(() => {
  const a = fromTimeInput(start.value), b = fromTimeInput(end.value)
  if (a === null || b === null || a === b || !days.value) return ''
  const mins = (b - a + 1440) % 1440
  return t.value.schedules.perDay(daysSummary(days.value, t.value.schedules.days, t.value.schedules.everyDay), Math.floor(mins / 60), mins % 60)
})
const crossesMidnight = computed(() => {
  const a = fromTimeInput(start.value), b = fromTimeInput(end.value)
  return a !== null && b !== null && b < a
})

function input(): ScheduleInput | null {
  const startMin = fromTimeInput(start.value), endMin = fromTimeInput(end.value)
  const name = label.value.trim()
  if (!name || [...name].length > 30) { formError.value = t.value.schedules.invalidLabel; return null }
  if (!days.value) { formError.value = t.value.schedules.noDays; return null }
  if (startMin === null || endMin === null || startMin === endMin) { formError.value = t.value.schedules.invalidTimes; return null }
  const current = items.value.find((s) => s.id === editing.value)
  return { label: name, days: days.value, startMin, endMin, enabled: current?.enabled ?? true }
}

// Chaque écriture vise l'enfant affiché au moment du clic ; la réponse n'est appliquée
// que s'il l'est encore.
async function run(childId: string, action: () => Promise<void>) {
  if (saving.value.has(childId)) return
  saving.value.add(childId)
  error.value = ''
  try {
    await action()
  } catch (e) {
    if (childId === props.childId) { if (editing.value) formError.value = errorText(e, t.value); else error.value = errorText(e, t.value) }
  } finally {
    saving.value.delete(childId)
  }
}
function save() {
  const data = input()
  if (!data) return
  const childId = props.childId
  const id = editing.value
  void run(childId, async () => {
    const saved = id === 'new' ? await createSchedule(childId, data) : await updateSchedule(childId, id!, data)
    summaryChanged()
    if (childId !== props.childId) return
    items.value = id === 'new' ? [...items.value, saved] : items.value.map((s) => (s.id === saved.id ? saved : s))
    close()
  })
}
function toggle(s: Schedule) {
  const childId = props.childId
  void run(childId, async () => {
    const saved = await updateSchedule(childId, s.id, { label: s.label, days: s.days, startMin: s.startMin, endMin: s.endMin, enabled: !s.enabled })
    summaryChanged()
    if (childId === props.childId) items.value = items.value.map((x) => (x.id === saved.id ? saved : x))
  })
}
async function remove() {
  const s = confirming.target.value
  if (!s) return
  const childId = props.childId
  await run(childId, async () => {
    await deleteSchedule(childId, s.id)
    summaryChanged()
    if (childId === props.childId) items.value = items.value.filter((x) => x.id !== s.id)
  })
  // Erreur montrée dans la carte, feuille refermée (sauf si une autre a été ouverte
  // entre-temps, pour un autre enfant).
  if (confirming.target.value === s) confirming.close()
}
const summary = (s: Schedule) => t.value.schedules.summary(daysSummary(s.days, t.value.schedules.days, t.value.schedules.everyDay), clock(s.startMin), clock(s.endMin))
const sorted = computed(() => [...items.value].sort((a, b) => a.startMin - b.startMin))
// Refonte (NAR-267, maquette page 25) : « 07:30 → 16:30 · parents + SOS », « En cours jusqu'à 16:30 ».
const hhmm = toTimeInput
const childName = computed(() => children.items.find((c) => c.id === props.childId)?.firstName ?? '')
const now = ref(new Date())
const tick = setInterval(() => { now.value = new Date() }, 60_000)
onBeforeUnmount(() => clearInterval(tick))
// Fuseau de la famille : Madagascar (families.timezone n'est ni rendu ni modifiable par l'API, CLAUDE.md) ;
// l'heure de fin est écrite dans ce fuseau par Intl. Plage qui couvre toute la semaine : « En cours » sans heure.

const activeUntil = (s: Schedule): string | null => {
  if (!s.enabled) return null
  const w = activeWindow(now.value, [s], TZ)
  if (!w) return null
  return w.until ? t.value.schedules.activeUntil(formatClock(w.until)) : t.value.schedules.activeAlways
}
const IDEAS = computed(() => [
  { label: t.value.schedules.ideaNight, days: 0b1111111, startMin: 21 * 60, endMin: 6 * 60 + 30, withTime: true },
  { label: t.value.schedules.ideaHomework, days: 0b0011111, startMin: 17 * 60, endMin: 19 * 60, withTime: false }
])
// Aucun contact relié à un parent (owner, manager) : pendant une plage, personne ne
// pourra appeler l'enfant ni être appelé, hors secours (NAR-176). Dit avant que ça arrive.
const noParent = computed(() => items.value.some((s) => s.enabled) && contacts.childId === props.childId && contacts.status === 'ready'
  && !contacts.items.some((c) => c.memberRole === 'owner' || c.memberRole === 'manager'))
</script>

<template>
  <SectionCard id="plages" class="schedules" flat tabindex="-1" :title="t.schedules.title" :help="childName ? t.schedules.intro(childName) : t.schedules.hint">
    <StatusBlock v-if="status === 'error'" state="error" :text="`${t.schedules.loadError} ${error}`" @retry="load(childId)" />
    <template v-else>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <p v-if="noParent" class="warning" role="status">{{ t.schedules.noParent }}</p>
      <!-- Une carte par plage (maquette page 25) : nom, « En cours », interrupteur ; heures ; jours ; actions. -->
      <ul v-if="sorted.length && !editing" class="list" :aria-busy="status === 'loading'" :class="{ refreshing: status === 'loading' }">
        <li v-for="s in sorted" :key="s.id" class="item card" :class="{ off: !s.enabled }">
          <div class="item-head">
            <p class="name">{{ s.label }}</p>
            <span v-if="activeUntil(s)" class="active">{{ activeUntil(s) }}</span>
            <ToggleSwitch
              v-if="canManage()" class="toggle" :model-value="s.enabled" :label="t.schedules.toggle(s.label)" hide-label :disabled="busy"
              @update:model-value="toggle(s)"
            />
            <span v-else class="state">{{ s.enabled ? t.schedules.on : t.schedules.off }}</span>
          </div>
          <p class="when">{{ t.schedules.line(hhmm(s.startMin), hhmm(s.endMin)) }}<span class="visually-hidden"> · {{ summary(s) }}</span></p>
          <ul class="day-dots" aria-hidden="true">
            <li v-for="(letter, d) in t.schedules.dayLetters" :key="d" :class="{ on: !!(s.days & (1 << d)) }">{{ letter }}</li>
          </ul>
          <div v-if="canManage()" class="row-actions">
            <AppButton variant="ghost" small :disabled="busy" @click="open(s)"><AppIcon name="edit" :size="18" />{{ t.schedules.edit }}</AppButton>
            <AppButton variant="ghost" small class="danger" :disabled="busy" @click="confirming.ask(s, $event)"><AppIcon name="trash" :size="18" />{{ t.schedules.remove }}</AppButton>
          </div>
        </li>
      </ul>
      <StatusBlock v-else-if="status === 'ready' && !editing" state="empty" :text="t.schedules.empty" />
      <ConfirmSheet
        v-if="confirming.target.value" id="schedule-remove" confirm-icon="trash" :title="t.schedules.removeTitle(confirming.target.value.label)"
        :items="t.schedules.removeItems" :confirm="t.schedules.confirmRemove" :busy="busy" :opener="confirming.opener.value"
        @close="confirming.close()" @confirm="remove"
      />

      <!-- Plage en formulaire plein écran (PDF page 26) : nom, jours en ronds, début et fin, durée, barre du bas. -->
      <form v-if="editing" class="form" @submit.prevent="save">
        <div class="card form-card">
        <h3>{{ editing === 'new' ? t.schedules.add : t.schedules.editTitle }}</h3>
        <p v-if="formError" class="error" role="alert">{{ formError }}</p>
        <FormField id="schedule-label" :label="t.schedules.label" v-slot="{ control }">
          <input v-bind="control" v-model="label" class="input" type="text" autocomplete="off" />
        </FormField>
        <fieldset class="days">
          <legend>{{ t.schedules.daysLabel }}</legend>
          <button
            v-for="(letter, d) in t.schedules.dayLetters" :key="d" type="button" class="day"
            :aria-pressed="!!(days & (1 << d))" :aria-label="t.schedules.dayNames[d]" @click="toggleDay(d)"
          >{{ letter }}</button>
        </fieldset>
        <div class="times">
          <FormField id="schedule-start" :label="t.schedules.start" v-slot="{ control }">
            <input v-bind="control" v-model="start" class="input" type="time" required />
          </FormField>
          <FormField id="schedule-end" :label="t.schedules.end" v-slot="{ control }">
            <input v-bind="control" v-model="end" class="input" type="time" required />
          </FormField>
        </div>
        <p v-if="perDay" class="per-day">{{ perDay }}</p>
        <p v-if="crossesMidnight" class="note">{{ t.schedules.overnight }}</p>
        </div>
        <FormBar>
          <template #cancel><AppButton variant="ghost" :disabled="busy" @click="close">{{ t.schedules.cancel }}</AppButton></template>
          <AppButton type="submit" :disabled="busy">{{ t.schedules.save }}</AppButton>
        </FormBar>
      </form>
      <template v-else-if="canManage() && status === 'ready'">
        <AppButton variant="ghost" block class="btn-tinted add" @click="open()"><AppIcon name="plus" :size="20" />{{ t.schedules.add }}</AppButton>
        <p class="ideas">
          <span>{{ t.schedules.ideas }}</span>
          <button v-for="i in IDEAS" :key="i.label" type="button" class="idea" @click="open(undefined, i)">{{ i.withTime ? t.schedules.idea(i.label, hhmm(i.startMin), hhmm(i.endMin)) : i.label }}</button>
        </p>
      </template>
    </template>
  </SectionCard>
</template>

<style scoped>
.schedules {
  margin-top: 16px;
}
h3 {
  margin: 0 0 8px;
  font-size: 1rem;
  font-weight: 800;
}
.refreshing {
  opacity: 0.55;
  pointer-events: none;
}
.list {
  margin: 0 0 12px;
  padding: 0;
  list-style: none;
}
.item {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 12px;
  padding: 10px 0;
}
.item + .item {
  border-top: 1px solid var(--border);
}
.item.off .text {
  opacity: 0.6;
}
.text {
  flex: 1 1 160px;
  min-width: 0;
}
.name {
  margin: 0;
  font-weight: 800;
}
.when {
  margin: 2px 0 0;
  color: var(--text-soft);
}
.state {
  margin: 0;
  font-weight: 700;
}
.day:focus-visible {
  outline: 3px solid var(--accent);
  outline-offset: 2px;
}
.row-actions {
  display: flex;
  flex: 1 0 100%;
  gap: 8px;
}
.warning {
  margin: 0 0 12px;
  padding: 10px 14px;
  border-radius: 14px;
  background: var(--tint-butter);
  font-weight: 700;
}
.form {
  margin-top: 8px;
  padding-top: 12px;
  border-top: 1px solid var(--border);
}
.days {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 0 0 12px;
  padding: 0;
  border: 0;
}
.days legend {
  margin-bottom: 6px;
  font-weight: 700;
}
.day {
  min-width: var(--tap);
  min-height: var(--tap);
  padding: 0 8px;
  border: 2px solid var(--border-strong);
  border-radius: 999px;
  background: var(--surface);
  color: var(--text);
  font: inherit;
  font-weight: 800;
  cursor: pointer;
}
.day[aria-pressed='true'] {
  border-color: var(--accent);
  background: var(--accent);
  color: var(--on-color);
}
.times {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
.note {
  margin: 0 0 8px;
  color: var(--text-soft);
  font-weight: 700;
}
.form-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
/* Maquette page 25 (NAR-267). */
.list {
  display: grid;
  gap: var(--space-3);
}
.item.card {
  display: grid;
  gap: var(--space-2);
  padding: var(--space-4);
  border-bottom: 0;
}
.item-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}
.item-head .name {
  margin: 0;
  font-size: 1.15rem;
  font-weight: 900;
}
.item-head .toggle,
.item-head .state {
  margin-left: auto;
}
.active {
  padding: 2px 10px;
  border-radius: var(--radius-pill);
  background: var(--tint-mint);
  color: var(--call);
  font-size: var(--fs-small);
  font-weight: 800;
}
.when {
  margin: 0;
  color: var(--text-soft);
}
.day-dots {
  display: flex;
  gap: 6px;
  margin: var(--space-1) 0;
  padding: 0;
  list-style: none;
}
.day-dots li {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border-radius: 50%;
  background: var(--surface-muted);
  color: var(--text-soft);
  font-size: 0.78rem;
  font-weight: 900;
}
.day-dots li.on {
  background: var(--accent);
  color: var(--on-color);
}
.item.card .row-actions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--space-2);
}
.row-actions .danger {
  color: var(--danger);
}
.add {
  margin-top: var(--space-3);
}
.ideas {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  margin: var(--space-3) 0 0;
  color: var(--text-soft);
  font-size: var(--fs-small);
}
.idea {
  min-height: 32px;
  padding: 0 10px;
  border: 0;
  border-radius: var(--radius-pill);
  background: var(--surface-muted);
  color: var(--text);
  font: inherit;
  font-weight: 800;
  cursor: pointer;
}
.idea:focus-visible {
  outline: var(--focus-ring);
}
.form-card {
  display: grid;
  gap: var(--space-3);
  padding: var(--space-4);
}
/* Jours sur une ligne, en carrés arrondis (PDF page 26). */
.form .days {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: var(--space-1);
}
.form .day {
  width: auto;
  min-width: 0;
  height: var(--tap);
  padding: 0;
  border-radius: var(--radius-sm);
}
.per-day {
  margin: 0;
  color: var(--text-soft);
  font-size: var(--fs-small);
}
</style>
