<script setup lang="ts">
import AppIcon from '../ui/AppIcon.vue'
import type { IconName } from '../ui/icons'
import { SCHEDULE_ICONS, SCHEDULE_ICON_NAME, iconForName, scheduleIcon, type ScheduleIcon } from '../../lib/scheduleIcons'
import { summaryChanged } from '../../store/settingsSummary'
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { createSchedule, reorderSchedules, deleteSchedule, getSchedules, updateSchedule, type Schedule, type ScheduleInput } from '../../api/schedules'
import { useConfirm } from '../../composables/useConfirm'
import { useT } from '../../composables/useT'
import { errorText } from '../../lib/errors'
import { activeWindow, clock, daysSummary, fromTimeInput, toTimeInput, weekMinute } from '../../lib/schedule'
import { children } from '../../store/children'
import { formatClock, minuteOfDay, TZ } from '../../lib/format'
import { canManage } from '../../store/family'
import { contacts } from '../../store/contacts'
import ConfirmSheet from '../ui/ConfirmSheet.vue'
import ChildSheet from '../parent/ChildSheet.vue'
import SectionCard from '../ui/SectionCard.vue'
import StatusBlock from '../ui/StatusBlock.vue'
import ToggleSwitch from '../ui/ToggleSwitch.vue'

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
// Canvas, boards 08 et 17 (NAR-301) : la liste d'abord ; ajout et modification dans une feuille du bas.
const sheetOpen = ref(false)
const sheetOpener = ref<HTMLElement | null>(null)
const label = ref('')
const days = ref(0)
const start = ref('')
const end = ref('')
const formError = ref('')
// Icône de la plage (maquette « Plages horaires ») et heure choisie pour ±15 et la frise.
const icon = ref<ScheduleIcon>('school')
const focusEnd = ref<'start' | 'end'>('start')
// Déclaré avant le premier close() (lancé au montage par le watch de l'enfant).
const iconPicked = ref(false)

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
const confirming = useConfirm<Schedule>()
// Autre enfant : formulaire et confirmation refermés, liste rechargée.
watch(() => props.childId, (id) => { close(); confirming.close(); void load(id) }, { immediate: true })

// idea : plage proposée (maquette page 25, « Idées : Nuit 21:00 → 06:30, Devoirs »), formulaire prérempli.
function open(s?: Schedule, idea?: { label: string, days: number, startMin: number, endMin: number }, e?: Event) {
  sheetOpener.value = (e?.currentTarget as HTMLElement | undefined) ?? null
  sheetOpen.value = true
  editing.value = s?.id ?? 'new'
  icon.value = (s?.icon as ScheduleIcon | null | undefined) ?? (idea ? 'moon' : 'school')
  iconPicked.value = !!s?.icon
  focusEnd.value = 'start'
  // Modifier une plage de la liste : le formulaire en haut de la page la reprend.
  if (s) void nextTick(() => document.getElementById('schedule-label')?.focus())
  label.value = s?.label ?? idea?.label ?? t.value.schedules.defaultLabel
  days.value = s?.days ?? idea?.days ?? 0b0011111
  start.value = toTimeInput(s?.startMin ?? idea?.startMin ?? 8 * 60)
  end.value = toTimeInput(s?.endMin ?? idea?.endMin ?? 16 * 60)
  formError.value = ''
}
// Focus : sur le nom à l'ouverture, rendu au bouton qui a ouvert le formulaire à la fermeture.
// Le formulaire reste ouvert (maquette) : fermer, c'est revenir à « Ajouter une plage » vierge.
function close() {
  sheetOpen.value = false
  editing.value = 'new'
  label.value = t.value.schedules.defaultLabel
  days.value = 0b0011111
  start.value = toTimeInput(8 * 60)
  end.value = toTimeInput(16 * 60)
  icon.value = 'school'
  iconPicked.value = false
  focusEnd.value = 'start'
  formError.value = ''
}
const toggleDay = (d: number) => { days.value ^= 1 << d }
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
  return { label: name, days: days.value, startMin, endMin, enabled: current?.enabled ?? true, icon: icon.value }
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
    if (childId === props.childId) { if (sheetOpen.value) formError.value = errorText(e, t.value); else error.value = errorText(e, t.value) }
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
    const saved = await updateSchedule(childId, s.id, { label: s.label, days: s.days, startMin: s.startMin, endMin: s.endMin, enabled: !s.enabled, icon: (s.icon as ScheduleIcon | null | undefined) ?? null })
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
const nowMin = computed(() => minuteOfDay(now.value))
// Aucun contact relié à un parent (owner, manager) : pendant une plage, personne ne
// pourra appeler l'enfant ni être appelé, hors secours (NAR-176). Dit avant que ça arrive.
const noParent = computed(() => items.value.some((s) => s.enabled) && contacts.childId === props.childId && contacts.status === 'ready'
  && !contacts.items.some((c) => c.memberRole === 'owner' || c.memberRole === 'manager'))

// --- Formulaire « Ajouter une plage » (maquette « Plages horaires », NAR-291) ---
const ICON_NAME = SCHEDULE_ICON_NAME
// L'icône suit le nom tapé (« Nuit » → lune) tant que le parent n'en a pas choisi une lui-même (iconPicked, plus haut).
watch(label, (name) => { if (iconPicked.value) return; const ic = iconForName(name); if (ic) icon.value = ic })
const pickIcon = (ic: ScheduleIcon) => { icon.value = ic; iconPicked.value = true }
const iconOfSchedule = (s: Schedule): IconName => scheduleIcon(s.icon)
const startMin = computed(() => fromTimeInput(start.value) ?? 8 * 60)
const endMin = computed(() => fromTimeInput(end.value) ?? 16 * 60)
// ±15 min sur l'heure choisie (début ou fin), dans la journée.
function nudge(which: 'start' | 'end', delta: number) {
  focusEnd.value = which
  const v = ((which === 'start' ? startMin.value : endMin.value) + delta + 1440) % 1440
  if (which === 'start') start.value = toTimeInput(v); else end.value = toTimeInput(v)
}
// Jours prédéfinis.
const setDays = (mask: number) => { days.value = mask }
// Plages types (puces) : nom gardé si déjà saisi.
const PRESETS = computed(() => [
  { key: 'morning', label: t.value.schedules.presets.morning, startMin: 7 * 60 + 30, endMin: 12 * 60 },
  { key: 'day', label: t.value.schedules.presets.day, startMin: 8 * 60, endMin: 16 * 60 },
  { key: 'evening', label: t.value.schedules.presets.evening, startMin: 18 * 60, endMin: 21 * 60 },
  { key: 'night', label: t.value.schedules.presets.night, startMin: 21 * 60, endMin: 6 * 60 + 30 }
])
const applyPreset = (p: { startMin: number, endMin: number }) => { start.value = toTimeInput(p.startMin); end.value = toTimeInput(p.endMin) }
const presetOn = (p: { startMin: number, endMin: number }) => p.startMin === startMin.value && p.endMin === endMin.value
// Frise : poignées de début et de fin, glissées par pas de 15 min.
const track = ref<HTMLElement | null>(null)
let draggingHandle: 'start' | 'end' | null = null
function grab(which: 'start' | 'end', e: PointerEvent) {
  draggingHandle = which
  focusEnd.value = which
  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
}
function slide(e: PointerEvent) {
  if (!draggingHandle || !track.value) return
  const r = track.value.getBoundingClientRect()
  const v = Math.round((Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * 1440) / 15) * 15 % 1440
  if (draggingHandle === 'start') start.value = toTimeInput(v); else end.value = toTimeInput(v)
}
const release = () => { draggingHandle = null }
const pct = (m: number) => (m / 1440) * 100
const span = computed(() => (endMin.value - startMin.value + 1440) % 1440)
const weekly = computed(() => {
  const n = [0, 1, 2, 3, 4, 5, 6].filter((d) => days.value & (1 << d)).length
  const mins = span.value * n
  return { h: Math.floor(span.value / 60), m: span.value % 60, wh: Math.floor(mins / 60), wm: mins % 60 }
})
const daysText = computed(() => (days.value ? daysSummary(days.value, t.value.schedules.days, t.value.schedules.everyDay) : ''))
const nowClock = computed(() => clock(nowMin.value))
const activeCount = computed(() => items.value.filter((s) => s.enabled).length)
const rowLine = (s: Schedule) => t.value.schedules.rowLine(daysSummary(s.days, t.value.schedules.days, t.value.schedules.everyDay), hhmm(s.startMin), hhmm(s.endMin), s.endMin < s.startMin)

// Horloge de 24 h (canvas, board 08) : un arc par plage active aujourd'hui (et la fin d'une plage de nuit
// commencée la veille), à la couleur de sa place dans la liste ; aiguille à l'heure de Madagascar.
const ARC_COLORS = ['#206b4a', '#2e46a8', '#c4572c', '#7a5bd1', '#b38300']
const RING = 2 * Math.PI * 80
const todayIdx = computed(() => Math.floor(weekMinute(now.value, TZ) / 1440) % 7)
const arcs = computed(() => {
  const d = todayIdx.value, prev = (d + 6) % 7
  const out: { key: string, color: string, dash: string, offset: number }[] = []
  sorted.value.forEach((s, i) => {
    if (!s.enabled) return
    const color = ARC_COLORS[i % ARC_COLORS.length]
    const arc = (from: number, to: number, k: string) => {
      const len = ((to - from) / 1440) * RING
      out.push({ key: `${s.id}-${k}`, color, dash: `${len} ${RING - len}`, offset: -(from / 1440) * RING })
    }
    if (s.days & (1 << d)) arc(s.startMin, s.endMin > s.startMin ? s.endMin : 1440, 'a')
    if (s.endMin < s.startMin && s.days & (1 << prev)) arc(0, s.endMin, 'b')
  })
  return out
})
const hand = computed(() => {
  const a = (nowMin.value / 1440) * 2 * Math.PI
  return { x: 100 + 62 * Math.sin(a), y: 100 - 62 * Math.cos(a) }
})
const nowActive = computed(() => sorted.value.find((s) => activeUntil(s)) ?? null)
const nextToday = computed(() => sorted.value
  .filter((s) => s.enabled && s.days & (1 << todayIdx.value) && s.startMin > nowMin.value)
  .sort((a, b) => a.startMin - b.startMin)[0] ?? null)
const colorOf = (s: Schedule) => ARC_COLORS[sorted.value.indexOf(s) % ARC_COLORS.length]
// Noms proposés (canvas, board 17) : le nom et son icône d'un toucher.
const NAME_CHIPS = ['school', 'pencil', 'moon', 'food'] as const
const pickName = (ic: (typeof NAME_CHIPS)[number]) => { label.value = t.value.schedules.icons[ic]; icon.value = ic; iconPicked.value = true }
</script>

<template>
  <SectionCard id="plages" class="schedules" flat tabindex="-1" :title="t.schedules.title">
    <!-- Maquette « Plages horaires » (NAR-291) : intro avec l'heure, formulaire toujours ouvert, liste dessous. -->
    <p class="intro">{{ t.schedules.introNow(childName) }}<strong>{{ nowClock }}</strong>.</p>
    <StatusBlock v-if="status === 'error'" state="error" :text="`${t.schedules.loadError} ${error}`" @retry="load(childId)" />
    <template v-else>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <p v-if="noParent" class="warning" role="status">{{ t.schedules.noParent }}</p>
      <!-- Horloge de 24 h (canvas, board 08). -->
      <section v-if="items.length" class="card clock-card" :aria-label="t.schedules.clockLabel">
        <svg width="168" height="168" viewBox="0 0 200 200" aria-hidden="true">
          <circle cx="100" cy="100" r="80" fill="none" stroke="var(--surface-muted)" stroke-width="22" />
          <circle v-for="a in arcs" :key="a.key" class="arc" cx="100" cy="100" r="80" fill="none" :stroke="a.color" stroke-width="22" :stroke-dasharray="a.dash" :stroke-dashoffset="a.offset" transform="rotate(-90 100 100)" />
          <line x1="100" y1="100" :x2="hand.x" :y2="hand.y" stroke="var(--journal-red, #c2412c)" stroke-width="4" stroke-linecap="round" />
          <circle cx="100" cy="100" r="7" fill="var(--journal-red, #c2412c)" />
        </svg>
        <span class="clock-text">
          <span class="clock-kicker">{{ t.schedules.now }}</span>
          <strong class="clock-title">{{ nowActive ? nowActive.label : t.schedules.clockFree }}</strong>
          <span v-if="nowActive" class="clock-sub">{{ activeUntil(nowActive) }}</span>
          <span class="clock-next">{{ nextToday ? t.schedules.clockNext(nextToday.label, hhmm(nextToday.startMin)) : t.schedules.clockNoMore }}</span>
        </span>
      </section>
      <!-- Plages de l'enfant : icône, nom, jours et heures, interrupteur, retrait ; toucher pour modifier. -->
      <div class="list-head"><h2 class="list-title">{{ t.schedules.listTitle(childName) }}</h2><span v-if="items.length" class="list-count">{{ t.schedules.activeCount(activeCount, items.length) }}</span></div>
      <ul v-if="sorted.length" ref="listEl" class="list" :aria-busy="status === 'loading'" :class="{ refreshing: status === 'loading' }">
        <li
          v-for="(s, i) in sorted" :key="s.id" :data-id="s.id" class="row card" :class="{ off: !s.enabled, held: dragging === s.id, editing: editing === s.id }"
          :style="dragging === s.id ? { transform: `translateY(${heldShift}px)` } : undefined"
        >
          <span
            v-if="canManage() && sorted.length > 1" class="grip" aria-hidden="true"
            @pointerdown="dragStart($event, s.id)" @pointermove="dragMove" @pointerup="dragEnd" @pointercancel="dragCancel"
          ><AppIcon name="grip" :size="18" /></span>
          <span class="r-bar" :style="{ background: colorOf(s) }" aria-hidden="true" />
          <span class="r-icon" :style="{ color: colorOf(s) }" aria-hidden="true"><AppIcon :name="iconOfSchedule(s)" :size="22" /></span>
          <component :is="canManage() ? 'button' : 'span'" :type="canManage() ? 'button' : undefined" class="r-text" :aria-label="canManage() ? t.schedules.editOne(s.label) : undefined" @click="canManage() && open(s, undefined, $event)">
            <span class="name">{{ s.label }}</span>
            <span class="r-line">{{ rowLine(s) }}</span>
            <span v-if="activeUntil(s)" class="active"><span class="a-dot" aria-hidden="true" />{{ activeUntil(s) }}</span>
          </component>
          <ToggleSwitch v-if="canManage()" class="toggle" :model-value="s.enabled" :label="t.schedules.toggle(s.label)" hide-label :disabled="busy" @update:model-value="toggle(s)" />
          <span v-else class="state">{{ s.enabled ? t.schedules.on : t.schedules.off }}</span>
          <button v-if="canManage()" type="button" class="trash" :aria-label="t.schedules.removeOne(s.label)" :disabled="busy" @click="confirming.ask(s, $event)"><AppIcon name="trash" :size="20" /></button>
          <span v-if="canManage() && sorted.length > 1" class="sr-move">
            <button v-if="i > 0" type="button" :disabled="busy" :aria-label="t.schedules.moveUp(s.label)" @click="moveSchedule(i, -1)"><AppIcon name="chevron-up" :size="22" /></button>
            <button v-if="i < sorted.length - 1" type="button" :disabled="busy" :aria-label="t.schedules.moveDown(s.label)" @click="moveSchedule(i, 1)"><AppIcon name="chevron-down" :size="22" /></button>
          </span>
        </li>
      </ul>
      <StatusBlock v-else-if="status === 'ready'" state="empty" :text="t.schedules.empty" />
      <button v-if="canManage()" type="button" class="add-btn" aria-haspopup="dialog" :disabled="busy" @click="open(undefined, undefined, $event)"><AppIcon name="plus" :size="20" />{{ t.schedules.add }}</button>
      <ChildSheet v-if="sheetOpen && canManage()" :title="editing === 'new' ? t.schedules.add : t.schedules.editTitle" :opener="sheetOpener" :close-disabled="busy" @close="close">
        <form id="schedule-form" class="form" @submit.prevent="save">
          <div class="name-chips">
            <button v-for="ic in NAME_CHIPS" :key="ic" type="button" class="name-chip" :class="{ on: label.trim() === t.schedules.icons[ic] }" @click="pickName(ic)"><AppIcon :name="ICON_NAME[ic]" :size="16" />{{ t.schedules.icons[ic] }}</button>
          </div>
          <p v-if="formError" class="error" role="alert">{{ formError }}</p>
          <label for="schedule-label" class="f-label">{{ t.schedules.label }}</label>
          <span class="name-field">
            <span class="name-icon" aria-hidden="true"><AppIcon :name="ICON_NAME[icon]" :size="20" /></span>
            <input id="schedule-label" v-model="label" class="input" type="text" autocomplete="off" />
          </span>
          <div class="f-row"><p class="f-label">{{ t.schedules.iconLabel }}</p><span class="f-side">{{ t.schedules.icons[icon] }}</span></div>
          <div class="icons" role="radiogroup" :aria-label="t.schedules.iconLabel">
            <button
              v-for="ic in SCHEDULE_ICONS" :key="ic" type="button" role="radio" class="ic" :class="{ on: icon === ic }"
              :aria-checked="icon === ic" :aria-label="t.schedules.icons[ic]" @click="pickIcon(ic)"
            ><AppIcon :name="ICON_NAME[ic]" :size="22" /></button>
          </div>
          <fieldset class="days">
            <legend class="f-label">{{ t.schedules.daysLabel }}</legend>
            <div class="day-row">
              <button
                v-for="(letter, d) in t.schedules.dayLetters" :key="d" type="button" class="day"
                :aria-pressed="!!(days & (1 << d))" :aria-label="t.schedules.dayNames[d]" @click="toggleDay(d)"
              >{{ letter }}</button>
            </div>
            <div class="day-presets">
              <button type="button" class="dp" :class="{ on: days === 31 }" @click="setDays(31)">{{ t.schedules.week }}</button>
              <button type="button" class="dp" :class="{ on: days === 96 }" @click="setDays(96)">{{ t.schedules.weekend }}</button>
              <button type="button" class="dp" :class="{ on: days === 127 }" @click="setDays(127)">{{ t.schedules.everyDay }}</button>
            </div>
          </fieldset>
          <div class="times">
            <div v-for="w in (['start', 'end'] as const)" :key="w" class="time" :class="{ on: focusEnd === w }" @click="focusEnd = w">
              <span class="t-label"><AppIcon name="sun" :size="14" />{{ w === 'start' ? t.schedules.start : t.schedules.end }}</span>
              <!-- Heure en 24 h (le champ du navigateur peut afficher AM/PM) ; le champ reste là pour le clavier. -->
              <strong class="t-value" aria-hidden="true">{{ w === 'start' ? start : end }}</strong>
              <input
                :id="`schedule-${w}`" :value="w === 'start' ? start : end" class="t-input visually-hidden" type="time" step="900" required
                :aria-label="w === 'start' ? t.schedules.start : t.schedules.end" @focus="focusEnd = w"
                @input="(e) => { const v = (e.target as HTMLInputElement).value; if (w === 'start') start = v; else end = v }"
              />
              <span class="t-steps">
                <button type="button" :aria-label="t.schedules.minus15(w === 'start' ? t.schedules.start : t.schedules.end)" @click.stop="nudge(w, -15)">{{ t.schedules.m15 }}</button>
                <button type="button" :aria-label="t.schedules.plus15(w === 'start' ? t.schedules.start : t.schedules.end)" @click.stop="nudge(w, 15)">{{ t.schedules.p15 }}</button>
              </span>
            </div>
          </div>
          <!-- Frise de 24 h : poignées de début et de fin, trait orange = maintenant. -->
          <div ref="track" class="slider" aria-hidden="true" @pointermove="slide" @pointerup="release" @pointercancel="release">
            <span class="s-night left" /><span class="s-night right" />
            <template v-if="endMin > startMin"><span class="s-range" :style="{ left: `${pct(startMin)}%`, width: `${pct(endMin - startMin)}%` }" /></template>
            <template v-else>
              <span class="s-range" :style="{ left: `${pct(startMin)}%`, width: `${100 - pct(startMin)}%` }" />
              <span class="s-range" :style="{ left: '0%', width: `${pct(endMin)}%` }" />
            </template>
            <span class="s-now" :style="{ left: `${pct(nowMin)}%` }" />
            <span class="s-handle" :class="{ on: focusEnd === 'start' }" :style="{ left: `${pct(startMin)}%` }" @pointerdown="grab('start', $event)"><span class="s-tip">{{ start }}</span></span>
            <span class="s-handle" :class="{ on: focusEnd === 'end' }" :style="{ left: `${pct(endMin)}%` }" @pointerdown="grab('end', $event)"><span class="s-tip">{{ end }}</span></span>
          </div>
          <div class="s-axis" aria-hidden="true"><span v-for="h in [0, 6, 12, 18, 24]" :key="h">{{ t.schedules.hourMark(h) }}</span></div>
          <p class="s-hint">{{ t.schedules.sliderHint }}</p>
          <div class="presets">
            <button v-for="p in PRESETS" :key="p.key" type="button" class="preset" :class="{ on: presetOn(p) }" @click="applyPreset(p)">{{ t.schedules.presetLabel(p.label, hhmm(p.startMin), hhmm(p.endMin)) }}</button>
          </div>
          <p v-if="days && span" class="total"><strong>{{ t.schedules.hoursShort(weekly.h, weekly.m) }}</strong>{{ t.schedules.totalLine(daysText, weekly.wh, weekly.wm) }}</p>
          <p v-if="crossesMidnight" class="note">{{ t.schedules.overnight }}</p>
          <button type="submit" class="submit" :disabled="busy"><AppIcon :name="editing === 'new' ? 'plus' : 'check'" :size="20" />{{ editing === 'new' ? t.schedules.addNamed(label.trim() || t.schedules.defaultLabel) : t.schedules.saveNamed(label.trim() || t.schedules.defaultLabel) }}</button>
          <p class="effect">{{ t.schedules.effect(childName) }}</p>
        </form>
      </ChildSheet>
      <p v-if="sorted.length > 1 && canManage()" class="drag-hint">{{ t.contacts.dragHintBefore }}<AppIcon name="grip" :size="16" />{{ t.contacts.dragHintAfter }}</p>
      <ConfirmSheet
        v-if="confirming.target.value" id="schedule-remove" confirm-icon="trash" :title="t.schedules.removeTitle(confirming.target.value.label)"
        :items="t.schedules.removeItems" :confirm="t.schedules.confirmRemove" :busy="busy" :opener="confirming.opener.value"
        @close="confirming.close()" @confirm="remove"
      />
    </template>
  </SectionCard>
</template>

<style scoped>
/* Canvas, boards 08 et 17 (NAR-301). Horaires et « En cours » sur une ligne. */
.r-line,
.active {
  white-space: nowrap;
}
.clock-card {
  display: flex;
  align-items: center;
  gap: 14px;
  margin-top: 14px;
  padding: 16px;
  border-radius: 24px;
}
.clock-card svg {
  flex: none;
}
.arc {
  animation: arc-in var(--duree-progression, 600ms) var(--courbe-entree, ease-out);
}
@keyframes arc-in {
  from { opacity: 0; }
}
.clock-text {
  display: grid;
  gap: 4px;
  min-width: 0;
}
.clock-kicker {
  color: var(--accent);
  font-size: 0.75rem;
  font-weight: 900;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}
.clock-title {
  font-size: 1.2rem;
  font-weight: 900;
  line-height: 1.2;
}
.clock-sub,
.clock-next {
  color: var(--text-soft);
  font-size: var(--fs-small);
  font-weight: 700;
}
.r-bar {
  flex: none;
  align-self: stretch;
  width: 6px;
  border-radius: var(--radius-pill);
}
.add-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  width: 100%;
  min-height: 52px;
  margin-top: 12px;
  border: 2px dashed color-mix(in srgb, var(--accent) 45%, var(--surface));
  border-radius: 16px;
  background: var(--accent-soft);
  color: var(--accent);
  font: inherit;
  font-weight: 900;
  cursor: pointer;
}
.add-btn :deep(svg) {
  color: inherit;
}
.name-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 4px;
}
.name-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 40px;
  padding: 0 14px;
  border: 0;
  border-radius: var(--radius-pill);
  background: var(--surface-muted);
  color: var(--text);
  font: inherit;
  font-weight: 800;
  cursor: pointer;
}
.name-chip.on {
  background: var(--accent);
  color: var(--accent-ink, #fff);
}
.name-chip :deep(svg) {
  color: inherit;
}
.effect {
  margin: 0;
  padding: 12px 14px;
  border-radius: 14px;
  background: var(--accent-soft);
  color: var(--text-soft);
  font-size: var(--fs-small);
  font-weight: 700;
}
/* Maquette « Plages horaires » (NAR-291). */
.intro {
  margin: 0 0 var(--space-4);
  padding-bottom: var(--space-4);
  border-bottom: 1px solid var(--border);
  line-height: 1.45;
}
.form {
  display: grid;
  min-width: 0;
  gap: 10px;
  padding: 18px;
  border-radius: 22px;
}
.form-title {
  margin: 0 0 4px;
  font-size: 1.2rem;
  font-weight: 900;
}
.f-label {
  margin: 6px 0 0;
  padding: 0;
  font-size: 0.92rem;
  font-weight: 900;
}
.f-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
}
.f-side {
  color: var(--text-soft);
  font-size: 0.85rem;
  font-weight: 700;
}
.name-field {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 56px;
  padding: 0 12px;
  border: 2px solid var(--journal-green);
  border-radius: 16px;
}
.name-icon {
  display: grid;
  flex: none;
  place-items: center;
  width: 36px;
  height: 36px;
  border-radius: 10px;
  background: var(--tint-mint);
  color: var(--journal-green);
}
.name-field .input {
  flex: 1;
  min-width: 0;
  border: 0;
  background: none;
  font-size: 1.05rem;
  outline: none;
}
.icons {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
  min-width: 0;
}
.ic {
  display: grid;
  place-items: center;
  /* Même taille que les icônes des messages rapides. */
  height: 48px;
  border: 2px solid #ddd6cb;
  border-radius: 14px;
  background: #faf8f3;
  color: var(--text);
  cursor: pointer;
}
/* Icône choisie : comme les messages rapides (fond blanc, bord vert épais, icône verte). */
.ic.on {
  border: 3px solid var(--journal-green);
  background: #fff;
  color: var(--journal-green);
}
.ic :deep(svg),
.name-icon :deep(svg),
.r-icon :deep(svg),
.submit :deep(svg),
.trash :deep(svg),
.t-label :deep(svg) {
  color: inherit;
}
.days {
  display: grid;
  gap: 10px;
  margin: 0;
  padding: 0;
  border: 0;
}
.day-row {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 6px;
}
.day {
  height: 44px;
  border: 2px solid #8f8a80;
  border-radius: 12px;
  background: var(--surface);
  color: var(--text);
  font: inherit;
  font-weight: 900;
  cursor: pointer;
}
.day[aria-pressed='true'] {
  border-color: var(--journal-green);
  background: var(--journal-green);
  color: #fff;
}
.day-presets,
.presets {
  display: flex;
  gap: 8px;
}
.presets {
  min-width: 0;
  overflow-x: auto;
  padding-bottom: 4px;
}
.dp,
.preset {
  flex: none;
  min-height: 40px;
  padding: 0 12px;
  border: 1.5px solid #ddd6cb;
  border-radius: var(--radius-pill);
  background: #faf8f3;
  color: var(--text);
  font: inherit;
  font-size: 0.85rem;
  font-weight: 800;
  cursor: pointer;
}
.dp.on,
.preset.on {
  border-color: var(--journal-green);
  background: var(--journal-green);
  color: #fff;
}
.times {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 10px;
  margin-top: 6px;
}
.time {
  position: relative;
  display: grid;
  min-width: 0;
  justify-items: center;
  gap: 4px;
  padding: 12px 8px;
  border: 2px solid #ddd6cb;
  border-radius: 18px;
  background: #faf8f3;
}
.time.on {
  border-color: var(--journal-green);
  background: #eef6f0;
}
.t-label {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 0.85rem;
  font-weight: 900;
}
.time.on .t-label {
  color: var(--journal-green);
}
.t-value {
  font-size: 1.8rem;
  font-weight: 900;
  text-align: center;
}
.t-steps {
  display: flex;
  gap: 8px;
}
.t-steps button {
  min-width: 48px;
  min-height: 40px;
  border: 1.5px solid #ddd6cb;
  border-radius: 12px;
  background: var(--surface);
  font: inherit;
  font-size: 0.85rem;
  font-weight: 800;
  cursor: pointer;
}
.slider {
  position: relative;
  height: 24px;
  margin: 34px 12px 0;
  border-radius: 12px;
  background: #ebe6dc;
  touch-action: none;
}
.s-night {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 25%;
  background: #ddd6c8;
}
.s-night.left { left: 0; border-radius: 12px 0 0 12px; }
.s-night.right { right: 0; border-radius: 0 12px 12px 0; }
.s-range {
  position: absolute;
  top: 0;
  bottom: 0;
  background: var(--journal-green);
}
.s-now {
  position: absolute;
  top: -4px;
  bottom: -4px;
  width: 3px;
  margin-left: -1.5px;
  background: #e0752c;
}
.s-handle {
  position: absolute;
  top: 50%;
  width: 30px;
  height: 30px;
  margin: -15px 0 0 -15px;
  border: 4px solid var(--journal-green);
  border-radius: 50%;
  background: #fff;
  cursor: grab;
}
.s-tip {
  position: absolute;
  bottom: 34px;
  left: 50%;
  padding: 2px 8px;
  border-radius: 8px;
  color: var(--text);
  font-size: 0.8rem;
  font-weight: 900;
  transform: translateX(-50%);
  white-space: nowrap;
}
.s-handle.on .s-tip {
  background: var(--journal-green);
  color: #fff;
}
.s-axis {
  display: flex;
  justify-content: space-between;
  margin: 6px 4px 0;
  color: var(--text-soft);
  font-size: 0.75rem;
  font-weight: 800;
}
.s-hint {
  margin: 0 4px;
  color: var(--text-soft);
  font-size: 0.78rem;
}
.total {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 4px 0 0;
  padding: 10px 12px;
  border-radius: 14px;
  background: #e8f2ea;
  font-size: 0.9rem;
  font-weight: 700;
}
.total strong {
  padding: 2px 10px;
  border-radius: 8px;
  background: var(--surface);
  font-weight: 900;
}
.note {
  margin: 0;
  color: var(--text-soft);
  font-size: 0.85rem;
}
.submit {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  min-height: 56px;
  margin-top: 8px;
  border: 0;
  border-radius: 16px;
  background: var(--journal-green);
  color: #fff;
  font: inherit;
  font-size: 1.05rem;
  font-weight: 900;
  cursor: pointer;
}
.cancel {
  min-height: 48px;
  border: 0;
  border-radius: 14px;
  background: #ece6df;
  color: var(--text-soft);
  font: inherit;
  font-weight: 900;
  cursor: pointer;
}
.list-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin: var(--space-5) 4px var(--space-2);
}
.list-title {
  margin: 0;
  font-size: 1.1rem;
  font-weight: 900;
}
.list-count {
  color: var(--text-soft);
  font-size: 0.85rem;
  font-weight: 700;
}
.list {
  display: grid;
  gap: 10px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px;
  border-radius: 18px;
}
.row.editing {
  box-shadow: inset 0 0 0 2px var(--journal-green);
}
.row.off .r-text {
  opacity: 0.55;
}
.r-icon {
  display: grid;
  flex: none;
  place-items: center;
  width: 46px;
  height: 46px;
  border-radius: 14px;
  background: var(--tint-mint);
  color: var(--journal-green);
}
.r-text {
  display: grid;
  flex: 1;
  justify-items: start;
  gap: 2px;
  min-width: 0;
  padding: 0;
  border: 0;
  background: none;
  color: var(--text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.name {
  font-size: 1.05rem;
  font-weight: 900;
}
.r-line {
  color: var(--text-soft);
  font-size: 0.88rem;
  font-weight: 600;
}
.active {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-top: 2px;
  padding: 2px 10px;
  border-radius: var(--radius-pill);
  background: var(--tint-mint);
  color: var(--journal-green);
  font-size: 0.78rem;
  font-weight: 800;
}
.a-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--journal-online);
}
.trash {
  display: grid;
  flex: none;
  place-items: center;
  width: 40px;
  height: var(--tap);
  border: 0;
  background: none;
  color: var(--text-soft);
  cursor: pointer;
}
.grip {
  display: inline-grid;
  flex: none;
  place-items: center;
  width: 20px;
  height: var(--tap);
  margin: 0 -6px 0 -4px;
  color: var(--text-mute);
  cursor: grab;
  touch-action: none;
}
.row.held {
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
.warning,
.error {
  margin: 0 0 var(--space-3);
  font-weight: 700;
}
.error { color: var(--danger); }
.warning { color: var(--accent-orange-deep); }
.refreshing { opacity: 0.6; }
.ic:focus-visible, .day:focus-visible, .dp:focus-visible, .preset:focus-visible, .t-steps button:focus-visible,
.submit:focus-visible, .cancel:focus-visible, .r-text:focus-visible, .trash:focus-visible {
  outline: var(--focus-ring);
  outline-offset: var(--focus-offset);
}
</style>
