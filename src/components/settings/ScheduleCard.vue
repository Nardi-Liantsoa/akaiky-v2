<script setup lang="ts">
import AppIcon from '../ui/AppIcon.vue'
import { summaryChanged } from '../../store/settingsSummary'
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { createSchedule, reorderSchedules, deleteSchedule, getSchedules, updateSchedule, type Schedule, type ScheduleInput } from '../../api/schedules'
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
// Ordre choisi par le parent (NAR-291), celui du serveur ; pendant un glisser, l'ordre provisoire.
// Au doigt et à la souris : poignée ⠿ (évènements de pointeur) ; au clavier : Monter / Descendre, visibles au focus.
const dragOrder = ref<string[] | null>(null)
const dragging = ref<string | null>(null)
const dragDy = ref(0)
const listEl = ref<HTMLUListElement | null>(null)
let startY = 0
let rowMids: { id: string, mid: number }[] = []
const sorted = computed(() => {
  const order = dragOrder.value
  if (!order) return items.value
  return order.map((id) => items.value.find((s) => s.id === id)).filter((s): s is Schedule => !!s)
})
function dragStart(e: PointerEvent, id: string) {
  if (busy.value || (e.pointerType === 'mouse' && e.button !== 0)) return
  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  startY = e.clientY
  rowMids = [...(listEl.value?.querySelectorAll<HTMLElement>('li[data-id]') ?? [])].map((li) => { const r = li.getBoundingClientRect(); return { id: li.dataset.id ?? '', mid: r.top + r.height / 2 } })
  dragOrder.value = items.value.map((s) => s.id)
  dragging.value = id
  dragDy.value = 0
}
function dragMove(e: PointerEvent) {
  if (!dragging.value || !dragOrder.value) return
  dragDy.value = e.clientY - startY
  const own = rowMids.find((r) => r.id === dragging.value)
  if (!own) return
  const y = own.mid + dragDy.value
  const others = rowMids.filter((r) => r.id !== dragging.value)
  const next = others.map((r) => r.id)
  next.splice(others.filter((r) => r.mid < y).length, 0, dragging.value)
  dragOrder.value = next
}
const heldShift = computed(() => {
  const own = rowMids.find((r) => r.id === dragging.value)
  const slot = dragOrder.value?.indexOf(dragging.value ?? '') ?? -1
  if (!own || slot < 0 || !rowMids[slot]) return 0
  return dragDy.value - (rowMids[slot].mid - own.mid)
})
function dragCancel() { dragging.value = null; dragDy.value = 0; dragOrder.value = null }
async function dragEnd() {
  const order = dragOrder.value
  dragging.value = null
  dragDy.value = 0
  if (!order) return
  if (order.every((id, i) => items.value[i]?.id === id)) { dragOrder.value = null; return }
  await saveOrder(order)
  dragOrder.value = null
}
async function moveSchedule(index: number, delta: number) {
  const target = index + delta
  if (busy.value || target < 0 || target >= items.value.length) return
  const ids = items.value.map((s) => s.id)
  ;[ids[index], ids[target]] = [ids[target], ids[index]]
  await saveOrder(ids)
}
async function saveOrder(ids: string[]) {
  const childId = props.childId
  if (saving.value.has(childId)) return
  saving.value.add(childId)
  error.value = ''
  try {
    await reorderSchedules(childId, ids)
    if (childId === props.childId) items.value = ids.map((id) => items.value.find((s) => s.id === id)).filter((s): s is Schedule => !!s)
  } catch (e) {
    if (childId === props.childId) { error.value = errorText(e, t.value); await load(childId) }
  } finally {
    saving.value.delete(childId)
  }
}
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
// Frise de 24 h : la plage (deux morceaux si elle passe minuit), foncée jusqu'à maintenant quand elle est en cours.
const nowMin = computed(() => { const p = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now.value); return Number(p.find((x) => x.type === 'hour')?.value) * 60 + Number(p.find((x) => x.type === 'minute')?.value) })
const nowPct = computed(() => (nowMin.value / 1440) * 100)
function segments(s: Schedule): { left: number, width: number, done: number }[] {
  const parts = s.endMin > s.startMin ? [[s.startMin, s.endMin]] : [[s.startMin, 1440], [0, s.endMin]]
  const on = !!activeUntil(s)
  // Temps écoulé depuis le début de la plage en cours (passage de minuit compris), réparti sur les morceaux.
  let elapsed = on ? (nowMin.value - s.startMin + 1440) % 1440 : 0
  return parts.filter(([a, b]) => b > a).map(([a, b]) => {
    const len = b - a
    const done = Math.min(len, Math.max(0, elapsed))
    elapsed -= len
    return { left: (a / 1440) * 100, width: (len / 1440) * 100, done: (done / len) * 100 }
  })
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
      <ul v-if="sorted.length && !editing" ref="listEl" class="list" :aria-busy="status === 'loading'" :class="{ refreshing: status === 'loading' }">
        <li
          v-for="(s, i) in sorted" :key="s.id" :data-id="s.id" class="item card" :class="{ off: !s.enabled, held: dragging === s.id }"
          :style="dragging === s.id ? { transform: `translateY(${heldShift}px)` } : undefined"
        >
          <!-- Maquette « Réglages – version vivante », page 6 : icône, nom et « En cours jusqu'à », interrupteur ;
               heures et « parents + SOS » ; frise de 24 h avec l'heure ; jours ; Modifier / Retirer. -->
          <div class="item-head">
            <!-- Poignée ⠿ (comme les contacts) : cachée aux lecteurs d'écran, qui ont Monter / Descendre. -->
            <span
              v-if="canManage() && sorted.length > 1" class="grip" aria-hidden="true"
              @pointerdown="dragStart($event, s.id)" @pointermove="dragMove" @pointerup="dragEnd" @pointercancel="dragCancel"
            ><AppIcon name="grip" :size="20" /></span>
            <span class="s-icon" aria-hidden="true"><AppIcon name="book" :size="22" /></span>
            <span class="s-titles">
              <p class="name">{{ s.label }}</p>
              <span v-if="activeUntil(s)" class="active"><span class="a-dot" aria-hidden="true" />{{ activeUntil(s) }}</span>
            </span>
            <ToggleSwitch
              v-if="canManage()" class="toggle" :model-value="s.enabled" :label="t.schedules.toggle(s.label)" hide-label :disabled="busy"
              @update:model-value="toggle(s)"
            />
            <span v-else class="state">{{ s.enabled ? t.schedules.on : t.schedules.off }}</span>
          </div>
          <p class="when"><strong>{{ t.schedules.span(hhmm(s.startMin), hhmm(s.endMin)) }}</strong><span class="who">{{ t.schedules.who }}</span><span class="visually-hidden"> · {{ summary(s) }}</span></p>
          <div class="frise" aria-hidden="true">
            <span v-for="(seg, k) in segments(s)" :key="k" class="seg" :style="{ left: `${seg.left}%`, width: `${seg.width}%`, '--done': `${seg.done}%` }" />
            <span v-if="activeUntil(s)" class="now" :style="{ left: `${nowPct}%` }" />
          </div>
          <div class="frise-labels" aria-hidden="true"><span v-for="h in [0, 6, 12, 18, 24]" :key="h">{{ t.schedules.hourMark(h) }}</span></div>
          <ul class="day-dots" aria-hidden="true">
            <li v-for="(letter, d) in t.schedules.dayLetters" :key="d" :class="{ on: !!(s.days & (1 << d)) }">{{ letter }}</li>
          </ul>
          <span v-if="canManage() && sorted.length > 1" class="sr-move">
            <button v-if="i > 0" type="button" :disabled="busy" :aria-label="t.schedules.moveUp(s.label)" @click="moveSchedule(i, -1)"><AppIcon name="chevron-up" :size="22" /></button>
            <button v-if="i < sorted.length - 1" type="button" :disabled="busy" :aria-label="t.schedules.moveDown(s.label)" @click="moveSchedule(i, 1)"><AppIcon name="chevron-down" :size="22" /></button>
          </span>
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
        <p v-if="sorted.length > 1" class="drag-hint">{{ t.contacts.dragHintBefore }}<AppIcon name="grip" :size="16" />{{ t.contacts.dragHintAfter }}</p>
        <button type="button" class="add" @click="open()"><AppIcon name="plus" :size="22" />{{ t.schedules.add }}</button>
        <p class="ideas-title">{{ t.schedules.ideasTitle }}</p>
        <p class="ideas">
          <button v-for="(i, k) in IDEAS" :key="i.label" type="button" class="idea" :class="k === 0 ? 'night' : 'homework'" @click="open(undefined, i)"><AppIcon :name="k === 0 ? 'moon' : 'book'" :size="18" />{{ i.withTime ? t.schedules.idea(i.label, hhmm(i.startMin), hhmm(i.endMin)) : i.label }}</button>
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
  gap: 10px;
  padding: 16px;
  border-radius: 20px;
  border-bottom: 0;
}
.item-head {
  display: flex;
  align-items: center;
  gap: 14px;
}
.s-icon {
  display: grid;
  flex: none;
  place-items: center;
  width: 48px;
  height: 48px;
  border-radius: 14px;
  background: var(--tint-mint);
  color: var(--journal-green);
}
.s-icon :deep(svg),
.idea :deep(svg),
.add :deep(svg) {
  color: inherit;
}
.s-titles {
  display: grid;
  flex: 1;
  justify-items: start;
  gap: 4px;
  min-width: 0;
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
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 2px 10px;
  border-radius: var(--radius-pill);
  background: var(--tint-mint);
  color: var(--journal-green);
  font-size: 0.8rem;
  font-weight: 800;
}
.a-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--journal-online);
}
.when {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin: 4px 0 0;
}
.when strong {
  font-size: 1rem;
  font-weight: 900;
}
.who {
  color: var(--text-soft);
  font-size: 0.85rem;
  font-weight: 800;
}
.frise {
  position: relative;
  height: 18px;
  border-radius: 9px;
  background: #e9e6e0;
}
.seg {
  position: absolute;
  top: 0;
  bottom: 0;
  border-radius: 9px;
  background: linear-gradient(90deg, var(--journal-green) var(--done), #7fc7a0 var(--done));
}
.now {
  position: absolute;
  top: -4px;
  bottom: -4px;
  width: 3px;
  margin-left: -1.5px;
  border-radius: 2px;
  background: var(--text);
}
.frise-labels {
  display: flex;
  justify-content: space-between;
  margin-top: -4px;
  color: var(--text-soft);
  font-size: 0.72rem;
  font-weight: 800;
}
.day-dots {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 8px;
  margin: 4px 0;
  padding: 0;
  list-style: none;
}
.day-dots li {
  display: grid;
  place-items: center;
  height: 36px;
  border-radius: 10px;
  background: var(--surface-muted);
  color: var(--text-soft);
  font-size: 0.85rem;
  font-weight: 900;
}
.day-dots li.on {
  background: var(--journal-green);
  color: #fff;
}
.item.card .row-actions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}
.item.card .row-actions :deep(button) {
  min-height: 48px;
  border: 0;
  border-radius: 14px;
  background: #e7edff;
  color: var(--settings-days);
  font-weight: 900;
}
.item.card .row-actions :deep(button.danger) {
  background: #fde8e6;
  color: #a3261b;
}
.item.card .row-actions :deep(svg) {
  color: inherit;
}
.grip {
  display: inline-grid;
  flex: none;
  place-items: center;
  width: 24px;
  height: var(--tap);
  margin: 0 -8px 0 -6px;
  color: var(--text-mute);
  cursor: grab;
  touch-action: none;
}
.item.card.held {
  position: relative;
  z-index: 2;
  box-shadow: var(--shadow-float);
}
.sr-move:not(:focus-within) {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
.sr-move {
  display: flex;
  gap: 8px;
}
.drag-hint {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  margin: var(--space-3) 0 0;
  color: var(--text-soft);
  font-size: 0.85rem;
  font-weight: 700;
}
.add {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  width: 100%;
  min-height: 56px;
  margin-top: var(--space-3);
  border: 2px dashed color-mix(in srgb, var(--journal-green) 45%, transparent);
  border-radius: 18px;
  background: #e3f5ea;
  color: var(--journal-green);
  font: inherit;
  font-size: 1.05rem;
  font-weight: 900;
  cursor: pointer;
}
.add:focus-visible,
.idea:focus-visible {
  outline: var(--focus-ring);
  outline-offset: var(--focus-offset);
}
.ideas-title {
  margin: var(--space-4) var(--space-1) var(--space-2);
  color: var(--text-soft);
  font-size: 0.8rem;
  font-weight: 900;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}
.ideas {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin: 0;
}
.idea {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;
  padding: 0 14px;
  border: 0;
  border-radius: 14px;
  font: inherit;
  font-weight: 900;
  cursor: pointer;
}
.idea.night {
  background: #e2e8fb;
  color: var(--settings-days);
}
.idea.homework {
  background: var(--tint-butter);
  color: #6b4a00;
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
