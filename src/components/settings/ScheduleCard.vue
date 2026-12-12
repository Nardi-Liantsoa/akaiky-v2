<script setup lang="ts">
import { plageTitle } from '../../lib/plageTitle'
import AppIcon from '../ui/AppIcon.vue'
import type { IconName } from '../ui/icons'
import { SCHEDULE_ICON_NAME, iconForName, scheduleIcon, type ScheduleIcon } from '../../lib/scheduleIcons'
import { summaryChanged } from '../../store/settingsSummary'
import { afterSave } from '../../composables/useConfigSync'
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { createSchedule, reorderSchedules, deleteSchedule, getSchedules, updateSchedule, type Schedule, type ScheduleInput } from '../../api/schedules'
import { useConfirm } from '../../composables/useConfirm'
import { useT } from '../../composables/useT'
import { errorText } from '../../lib/errors'
import { activeWindow, daysSummary, fromTimeInput, toTimeInput, weekMinute, slideHandle } from '../../lib/schedule'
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
// Départ rapide quand l'enfant n'a aucune plage (NAR-311) : l'école à 7:00, 7:30 ou 8:00.
const QUICK_STARTS = [7 * 60, 7 * 60 + 30, 8 * 60]
function open(s?: Schedule, idea?: { label: string, days: number, startMin: number, endMin: number, icon?: ScheduleIcon }, e?: Event) {
  sheetOpener.value = (e?.currentTarget as HTMLElement | undefined) ?? null
  sheetOpen.value = true
  editing.value = s?.id ?? 'new'
  icon.value = (s?.icon as ScheduleIcon | null | undefined) ?? idea?.icon ?? (idea ? 'moon' : 'school')
  iconPicked.value = !!s?.icon
  freeName.value = !!s && !chipOf(s.label)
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
    afterSave(childId)
    if (childId !== props.childId) return
    items.value = id === 'new' ? [...items.value, saved] : items.value.map((s) => (s.id === saved.id ? saved : s))
    close()
  })
}
// Interrupteur anticipé (canvas, animation 6, NAR-310) : la valeur voulue s'affiche tout de suite
// (aria-checked compris), la réponse du serveur la confirme ; refus : elle revient, erreur affichée.
const optimistic = ref<Record<string, boolean>>({})
function toggle(s: Schedule) {
  const childId = props.childId
  if (saving.value.has(childId)) return
  optimistic.value = { ...optimistic.value, [s.id]: !s.enabled }
  void run(childId, async () => {
    const saved = await updateSchedule(childId, s.id, { label: s.label, days: s.days, startMin: s.startMin, endMin: s.endMin, enabled: !s.enabled, icon: (s.icon as ScheduleIcon | null | undefined) ?? null })
    summaryChanged()
    afterSave(childId)
    if (childId === props.childId) items.value = items.value.map((x) => (x.id === saved.id ? saved : x))
  }).finally(() => { const rest = { ...optimistic.value }; delete rest[s.id]; optimistic.value = rest })
}
// « Supprimer cette plage » (board 17) : la feuille se ferme, la confirmation prend le relais.
function askRemove(e: Event) {
  const target = items.value.find((x) => x.id === editing.value)
  if (!target) return
  const opener = sheetOpener.value ?? (e.currentTarget as HTMLElement)
  close()
  confirming.ask(target)
  confirming.opener.value = opener
}
async function remove() {
  const s = confirming.target.value
  if (!s) return
  const childId = props.childId
  await run(childId, async () => {
    await deleteSchedule(childId, s.id)
    summaryChanged()
    afterSave(childId)
    if (childId === props.childId) items.value = items.value.filter((x) => x.id !== s.id)
  })
  // Erreur montrée dans la carte, feuille refermée (sauf si une autre a été ouverte
  // entre-temps, pour un autre enfant).
  if (confirming.target.value === s) confirming.close()
}
// Ordre choisi par le parent (NAR-291), celui du serveur. Canvas, board 08 : ni poubelle ni poignée sur
// la ligne ; la place se change dans la feuille de la plage (Monter / Descendre).
const sorted = computed(() => items.value)
const editIndex = computed(() => items.value.findIndex((x) => x.id === editing.value))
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
const iconOfSchedule = (s: Schedule): IconName => scheduleIcon(s.icon)
const startMin = computed(() => fromTimeInput(start.value) ?? 8 * 60)
const endMin = computed(() => fromTimeInput(end.value) ?? 16 * 60)
// Frise : poignées de début et de fin, glissées par pas de 15 min.
const track = ref<HTMLElement | null>(null)
let draggingHandle: 'start' | 'end' | 'auto' | null = null
let grabX = 0
// Poignées qui se touchent (moins de 5 % d'écart) : celle du dessus serait toujours prise ; le sens du geste choisit
// (retour du 12/12/2026) : vers la gauche l'heure la plus tôt, vers la droite la plus tard.
function grab(which: 'start' | 'end', e: PointerEvent) {
  const close = Math.abs(pct(startMin.value) - pct(endMin.value)) < 5
  draggingHandle = close ? 'auto' : which
  grabX = e.clientX
  if (!close) focusEnd.value = which
  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
}
function slide(e: PointerEvent) {
  if (!draggingHandle || !track.value) return
  if (draggingHandle === 'auto') {
    if (Math.abs(e.clientX - grabX) < 3) return
    const left = e.clientX < grabX
    const dayShape = endMin.value > startMin.value
    draggingHandle = left === dayShape ? 'start' : 'end'
    focusEnd.value = draggingHandle
  }
  const r = track.value.getBoundingClientRect()
  const v = Math.round((Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * 1440) / 15) * 15
  // Une poignée s'arrête à l'autre : début et fin ne s'intervertissent jamais (retour du 12/12/2026).
  const next = slideHandle(draggingHandle, v, startMin.value, endMin.value)
  if (draggingHandle === 'start') start.value = toTimeInput(next); else end.value = toTimeInput(next)
}
const release = () => { draggingHandle = null }
const pct = (m: number) => (m / 1440) * 100
const span = computed(() => (endMin.value - startMin.value + 1440) % 1440)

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
// Noms proposés (canvas, board 17) : le nom et son icône d'une touche ; « Autre… » ouvre le champ libre.
const NAME_CHIPS = ['school', 'pencil', 'moon', 'food'] as const
const chipOf = (name: string) => NAME_CHIPS.find((ic) => t.value.schedules.names[ic] === name.trim()) ?? null
const freeName = ref(false)
const pickName = (ic: (typeof NAME_CHIPS)[number]) => { freeName.value = false; label.value = t.value.schedules.names[ic]; icon.value = ic; iconPicked.value = true }
function pickOther() { freeName.value = true; if (chipOf(label.value)) label.value = ''; iconPicked.value = false; void nextTick(() => document.getElementById('schedule-label')?.focus()) }
// Réglette : les autres plages actives qui partagent un jour, en fond ; la première nommée dessous.
const others = computed(() => items.value.filter((s) => s.id !== editing.value && s.enabled && (s.days & days.value)))
const othersParts = computed(() => others.value.flatMap((s) => (s.endMin > s.startMin ? [{ key: s.id, left: pct(s.startMin), width: pct(s.endMin - s.startMin) }]
  : [{ key: `${s.id}-a`, left: pct(s.startMin), width: 100 - pct(s.startMin) }, { key: `${s.id}-b`, left: 0, width: pct(s.endMin) }])))
const durationText = computed(() => t.value.schedules.hoursShort(Math.floor(span.value / 60), span.value % 60))
const effect = computed(() => t.value.schedules.effectLong(daysSummaryLong(days.value), childName.value, hhmm(startMin.value), hhmm(endMin.value)))
function daysSummaryLong(mask: number): string {
  const n = t.value.schedules.dayNames
  if (mask === 127) return t.value.schedules.everyDayLong
  const on = [0, 1, 2, 3, 4, 5, 6].filter((d) => mask & (1 << d))
  const run = on.length > 2 && on.every((d, i) => i === 0 || d === on[i - 1] + 1)
  return run ? t.value.schedules.fromTo(n[on[0]].toLowerCase(), n[on.at(-1)!].toLowerCase()) : t.value.schedules.onDays(on.map((d) => n[d].toLowerCase()).join(', '))
}
const tint = (s: Schedule) => `color-mix(in srgb, ${colorOf(s)} 14%, #fff)`
// Ligne de la liste : « Lun–Ven · 08:00 → 16:00 ».
const listLine = (s: Schedule) => `${daysSummary(s.days, t.value.schedules.days, t.value.schedules.everyDay)} · ${hhmm(s.startMin)} → ${hhmm(s.endMin)}${s.endMin < s.startMin ? ' (+1)' : ''}`
const leftNow = (s: Schedule) => { const m = (s.endMin - nowMin.value + 1440) % 1440; return t.value.schedules.stillLeft(Math.floor(m / 60), m % 60) }
const headerLine = computed(() => t.value.schedules.headerNow(t.value.schedules.dayNames[todayIdx.value], hhmm(nowMin.value)))
</script>

<template>
  <SectionCard id="plages" class="schedules" flat tabindex="-1" :title="t.schedules.title">
    <!-- Canvas, boards 08 et 17 (NAR-301) : horloge du jour, liste, ajout et modification dans une feuille. -->
    <p class="intro">{{ headerLine }}</p>
    <StatusBlock v-if="status === 'error'" state="error" :text="`${t.schedules.loadError} ${error}`" @retry="load(childId)" />
    <template v-else>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <p v-if="noParent" class="warning" role="status">{{ t.schedules.noParent }}</p>
      <section v-if="items.length" class="clock-card" :aria-label="t.schedules.clockLabel">
        <svg width="168" height="168" viewBox="0 0 200 200" aria-hidden="true">
          <circle cx="100" cy="100" r="80" fill="none" stroke="#efede6" stroke-width="22" />
          <circle v-for="a in arcs" :key="a.key" class="arc" cx="100" cy="100" r="80" fill="none" :stroke="a.color" stroke-width="22" :stroke-dasharray="a.dash" :stroke-dashoffset="a.offset" transform="rotate(-90 100 100)" />
          <line x1="100" y1="100" :x2="hand.x" :y2="hand.y" stroke="#c2412c" stroke-width="4" stroke-linecap="round" />
          <circle cx="100" cy="100" r="7" fill="#c2412c" />
          <text x="100" y="12" text-anchor="middle" class="h">{{ t.schedules.hourMark(0) }}</text>
          <text x="194" y="104" text-anchor="end" class="h">6</text>
          <text x="100" y="198" text-anchor="middle" class="h">12</text>
          <text x="6" y="104" class="h">18</text>
        </svg>
        <span class="clock-text">
          <span class="clock-kicker">{{ t.schedules.now }}</span>
          <strong class="clock-title">{{ nowActive ? plageTitle(nowActive.label, t) : t.schedules.clockFree }}</strong>
          <span v-if="nowActive" class="clock-sub">{{ leftNow(nowActive) }}</span>
          <span class="clock-next">{{ nextToday ? t.schedules.clockNext(nextToday.label, hhmm(nextToday.startMin)) : t.schedules.clockNoMore }}</span>
        </span>
      </section>
      <ul v-if="sorted.length" class="list" :aria-busy="status === 'loading'" :class="{ refreshing: status === 'loading' }">
        <li v-for="s in sorted" :key="s.id" :data-id="s.id" class="row" :class="{ off: !s.enabled }">
          <span class="r-bar" :style="{ background: colorOf(s) }" aria-hidden="true" />
          <component :is="canManage() ? 'button' : 'span'" :type="canManage() ? 'button' : undefined" class="r-text" :aria-label="canManage() ? t.schedules.editOne(s.label) : undefined" @click="canManage() && open(s, undefined, $event)">
            <span class="r-icon" :style="{ background: tint(s), color: colorOf(s) }" aria-hidden="true"><AppIcon :name="iconOfSchedule(s)" :size="22" /></span>
            <span class="r-words">
              <strong class="name">{{ s.label }}</strong>
              <span class="r-line">{{ listLine(s) }}</span>
            </span>
          </component>
          <ToggleSwitch v-if="canManage()" class="toggle" :model-value="optimistic[s.id] ?? s.enabled" :label="t.schedules.toggle(s.label)" hide-label :disabled="busy" @update:model-value="toggle(s)" />
          <span v-else class="state">{{ s.enabled ? t.schedules.on : t.schedules.off }}</span>
        </li>
      </ul>
      <!-- Canvas « Encore plus loin », board G (NAR-311) : aucune plage, on demande l'heure de l'école et la
           plage « École » (lundi → vendredi, jusqu'à 16:00) s'ouvre préremplie, rien n'est enregistré avant « Ajouter ». -->
      <div v-else-if="status === 'ready' && canManage()" class="quick">
        <h3 class="quick-q">{{ t.homeStates.schedulesEmpty.question }}</h3>
        <div class="quick-times">
          <button
            v-for="m in QUICK_STARTS" :key="m" type="button" class="quick-time" aria-haspopup="dialog" :disabled="busy"
            :aria-label="t.homeStates.schedulesEmpty.startAt(hhmm(m))" @click="open(undefined, { label: t.schedules.names.school, days: 0b0011111, startMin: m, endMin: 16 * 60, icon: 'school' }, $event)"
          >{{ hhmm(m) }}</button>
        </div>
        <p class="quick-hint">{{ t.homeStates.schedulesEmpty.hint }}</p>
      </div>
      <StatusBlock v-else-if="status === 'ready'" state="empty" :text="t.schedules.empty" />
      <button v-if="canManage()" type="button" class="add-btn" aria-haspopup="dialog" :disabled="busy" @click="open(undefined, undefined, $event)">{{ t.schedules.addPlus }}</button>
      <p class="rule">{{ t.schedules.ruleLine(childName) }}</p>
      <ChildSheet v-if="sheetOpen && canManage()" :title="editing === 'new' ? t.schedules.newTitle : t.schedules.editTitle" :opener="sheetOpener" :close-disabled="busy" @close="close">
        <form id="schedule-form" class="form" @submit.prevent="save">
          <p v-if="formError" class="error" role="alert">{{ formError }}</p>
          <div class="name-chips" role="group" :aria-label="t.schedules.label">
            <button v-for="ic in NAME_CHIPS" :key="ic" type="button" class="name-chip" :aria-pressed="!freeName && label.trim() === t.schedules.names[ic]" @click="pickName(ic)"><AppIcon v-if="!freeName && label.trim() === t.schedules.names[ic]" :name="ICON_NAME[ic]" :size="16" />{{ t.schedules.names[ic] }}</button>
            <button type="button" class="name-chip" :aria-pressed="freeName" @click="pickOther">{{ t.schedules.other }}</button>
          </div>
          <span v-if="freeName" class="name-field">
            <label for="schedule-label" class="visually-hidden">{{ t.schedules.label }}</label>
            <input id="schedule-label" v-model="label" class="input" type="text" autocomplete="off" :placeholder="t.schedules.label" />
          </span>
          <fieldset class="days">
            <legend class="visually-hidden">{{ t.schedules.daysLabel }}</legend>
            <button
              v-for="(letter, d) in t.schedules.dayLetters" :key="d" type="button" class="day"
              :aria-pressed="!!(days & (1 << d))" :aria-label="t.schedules.dayNames[d]" @click="toggleDay(d)"
            >{{ letter }}</button>
          </fieldset>
          <div class="time-box">
            <div class="tb-head">
              <label class="tb-end" for="schedule-start"><span class="tb-k">{{ t.schedules.from }}</span><strong>{{ start }}</strong></label>
              <span class="tb-dur">{{ durationText }}</span>
              <label class="tb-end right" for="schedule-end"><span class="tb-k">{{ t.schedules.to }}</span><strong>{{ end }}</strong></label>
            </div>
            <!-- Clavier : champs d'heure (cachés), pas de 15 min. -->
            <input id="schedule-start" :value="start" class="visually-hidden" type="time" step="900" required :aria-label="t.schedules.start" @input="start = ($event.target as HTMLInputElement).value" />
            <input id="schedule-end" :value="end" class="visually-hidden" type="time" step="900" required :aria-label="t.schedules.end" @input="end = ($event.target as HTMLInputElement).value" />
            <div ref="track" class="slider" aria-hidden="true" @pointermove="slide" @pointerup="release" @pointercancel="release">
              <span v-for="o in othersParts" :key="o.key" class="s-other" :style="{ left: `${o.left}%`, width: `${o.width}%` }" />
              <template v-if="endMin > startMin"><span class="s-range" :style="{ left: `${pct(startMin)}%`, width: `${pct(endMin - startMin)}%` }" /></template>
              <template v-else>
                <span class="s-range" :style="{ left: `${pct(startMin)}%`, width: `${100 - pct(startMin)}%` }" />
                <span class="s-range" :style="{ left: '0%', width: `${pct(endMin)}%` }" />
              </template>
              <span class="s-handle" :style="{ left: `${pct(startMin)}%` }" @pointerdown="grab('start', $event)" />
              <span class="s-handle" :style="{ left: `${pct(endMin)}%` }" @pointerdown="grab('end', $event)" />
            </div>
            <div class="s-axis" aria-hidden="true"><span v-for="h in [0, 6, 12, 18, 24]" :key="h">{{ t.schedules.hourMark(h) }}</span></div>
            <span v-if="others.length" class="s-others">{{ t.schedules.alreadyPlanned(others[0].label, hhmm(others[0].startMin), hhmm(others[0].endMin)) }}</span>
            <span v-if="crossesMidnight" class="s-others">{{ t.schedules.overnight }}</span>
          </div>
          <p v-if="days" class="effect">{{ effect }}</p>
          <div v-if="editIndex >= 0 && sorted.length > 1" class="place-row">
            <span class="pl-text">{{ t.schedules.placeOf(editIndex + 1, sorted.length) }}</span>
            <button type="button" class="pl-btn" :disabled="busy || editIndex === 0" :aria-label="t.schedules.moveUp(sorted[editIndex].label)" @click="moveSchedule(editIndex, -1)"><AppIcon name="chevron-up" :size="22" /></button>
            <button type="button" class="pl-btn" :disabled="busy || editIndex === sorted.length - 1" :aria-label="t.schedules.moveDown(sorted[editIndex].label)" @click="moveSchedule(editIndex, 1)"><AppIcon name="chevron-down" :size="22" /></button>
          </div>
          <button type="submit" class="submit" :disabled="busy">{{ editing === 'new' ? t.schedules.addNamed(label.trim() || t.schedules.defaultLabel) : t.schedules.saveNamed(label.trim() || t.schedules.defaultLabel) }}</button>
          <button v-if="editing !== 'new'" type="button" class="delete-link" :disabled="busy" @click="askRemove($event)">{{ t.schedules.deleteThis }}</button>
        </form>
      </ChildSheet>
      <ConfirmSheet
        v-if="confirming.target.value" id="schedule-remove" confirm-icon="trash" :title="t.schedules.removeTitle(confirming.target.value.label)"
        :items="t.schedules.removeItems" :confirm="t.schedules.confirmRemove" :busy="busy" :opener="confirming.opener.value"
        @close="confirming.close()" @confirm="remove"
      />
    </template>
  </SectionCard>
</template>

<style scoped>
/* Canvas, boards 08 et 17 (NAR-301). */
.intro {
  margin: 0 0 12px;
  color: var(--k-mute, #5b5f6b);
  font-size: 13px;
  font-weight: 700;
}
.error {
  margin: 0 0 12px;
  color: var(--danger);
  font-weight: 800;
}
.warning {
  margin: 0 0 12px;
  padding: 12px 14px;
  border-radius: 16px;
  background: var(--tint-peach);
  font-weight: 800;
}
.clock-card {
  display: flex;
  align-items: center;
  gap: 14px;
  margin-bottom: 12px;
  padding: 16px;
  border-radius: 24px;
  background: var(--surface);
}
.clock-card svg {
  flex: none;
}
.h {
  fill: var(--k-mute, #5b5f6b);
  font-family: inherit;
  font-size: 11px;
  font-weight: 800;
}
.arc {
  animation: arc-in var(--duree-progression, 600ms) var(--courbe-entree, ease-out);
}
@keyframes arc-in {
  from { opacity: 0; }
}
.clock-text {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}
.clock-kicker {
  color: var(--k-green-ink, #206b4a);
  font-size: 12px;
  font-weight: 900;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}
.clock-title {
  font-size: 20px;
  font-weight: 900;
  line-height: 1.2;
}
.clock-sub {
  color: var(--k-soft, #464a55);
  font-size: 14px;
  font-weight: 700;
}
.clock-next {
  color: var(--k-blue-ink2, #2e46a8);
  font-size: 13px;
  font-weight: 800;
}
.list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.refreshing {
  opacity: 0.6;
}
.row {
  position: relative;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 14px;
  border-radius: 18px;
  background: var(--surface);
}
.row.off .r-text {
  opacity: 0.55;
}
.r-bar {
  flex: none;
  width: 6px;
  height: 40px;
  border-radius: 999px;
}
.r-text {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  gap: 12px;
  min-width: 0;
  min-height: 48px;
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.r-icon {
  display: grid;
  flex: none;
  place-items: center;
  width: 40px;
  height: 40px;
  border-radius: 12px;
}
.r-icon :deep(svg) {
  color: inherit !important;
}
.r-words {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.name {
  font-size: 16px;
  font-weight: 900;
}
.r-line {
  color: var(--k-soft, #464a55);
  font-size: 13px;
  font-weight: 700;
}
.state {
  color: var(--text-soft);
  font-weight: 800;
}
.toggle {
  flex: none;
}
/* Place dans la liste, dans la feuille de la plage (canvas, board 08). */
.place-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  border-radius: 16px;
  background: #f6f3ee;
}
.pl-text {
  flex: 1;
  font-size: 14px;
  font-weight: 800;
}
.pl-btn {
  display: grid;
  place-items: center;
  width: var(--tap);
  height: var(--tap);
  border: 0;
  border-radius: 12px;
  background: #ffffff;
  color: #1f2330;
  cursor: pointer;
}
.pl-btn:disabled {
  opacity: 0.4;
  cursor: default;
}
.sr-move {
  position: absolute;
  right: 80px;
  display: flex;
  gap: 4px;
  opacity: 0;
  pointer-events: none;
}
.sr-move:focus-within {
  opacity: 1;
  pointer-events: auto;
}
.sr-move button {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border: 0;
  border-radius: 12px;
  background: var(--surface-muted);
  color: var(--text);
}
.add-btn {
  width: 100%;
  min-height: 52px;
  margin-top: 12px;
  border: 2px dashed #8cbfa2;
  border-radius: 16px;
  background: var(--k-green-soft, #e3f2e8);
  color: var(--k-green-ink, #206b4a);
  font: inherit;
  font-size: 16px;
  font-weight: 900;
  cursor: pointer;
}
.rule {
  margin: 12px 0 0;
  color: var(--k-mute, #5b5f6b);
  font-size: 13px;
  font-weight: 700;
  line-height: 1.4;
  text-align: center;
}
.form {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.name-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.name-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 40px;
  padding: 8px 12px;
  border: 0;
  border-radius: 999px;
  background: var(--k-bg, #f6f3ee);
  color: var(--k-ink, #1f2330);
  font: inherit;
  font-size: 14px;
  font-weight: 800;
  cursor: pointer;
}
.name-chip[aria-pressed='true'] {
  background: var(--k-green, #206b4a);
  color: #fff;
  font-weight: 900;
}
.name-chip :deep(svg) {
  color: inherit !important;
}
.name-field .input {
  width: 100%;
}
.days {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 6px;
  margin: 0;
  padding: 0;
  border: 0;
}
.day {
  height: 42px;
  min-width: 0;
  border: 0;
  border-radius: 12px;
  background: var(--k-bg, #f6f3ee);
  color: var(--k-ink, #1f2330);
  font: inherit;
  font-size: 14px;
  font-weight: 900;
  cursor: pointer;
}
.day[aria-pressed='true'] {
  background: var(--k-green, #206b4a);
  color: #fff;
}
.time-box {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px;
  border-radius: 20px;
  background: var(--k-bg, #f6f3ee);
}
.tb-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
}
.tb-end {
  display: flex;
  flex-direction: column;
  cursor: pointer;
}
.tb-end.right {
  align-items: flex-end;
}
.tb-k {
  color: var(--k-mute, #5b5f6b);
  font-size: 12px;
  font-weight: 900;
  text-transform: uppercase;
}
.tb-end strong {
  font-size: 30px;
  font-weight: 900;
}
.tb-dur {
  color: var(--k-green-ink, #206b4a);
  font-size: 14px;
  font-weight: 900;
}
.slider {
  position: relative;
  height: 30px;
  border-radius: 10px;
  background: #e6e0d6;
  touch-action: none;
}
.s-range {
  position: absolute;
  top: 0;
  bottom: 0;
  border-radius: 10px;
  background: var(--k-green, #206b4a);
}
.s-other {
  position: absolute;
  top: 8px;
  bottom: 8px;
  border-radius: 4px;
  background: #9fb0e6;
}
.s-handle {
  position: absolute;
  top: -4px;
  width: 14px;
  height: 38px;
  margin-left: -7px;
  border-radius: 7px;
  background: var(--k-card, #fff);
  box-shadow: 0 1px 4px rgb(0 0 0 / 0.25);
  cursor: grab;
}
.s-handle::before {
  content: '';
  position: absolute;
  inset: -6px -16px;
}
.s-axis {
  display: flex;
  justify-content: space-between;
  color: var(--k-mute, #5b5f6b);
  font-size: 11px;
  font-weight: 800;
}
.s-others {
  color: var(--k-blue-ink2, #2e46a8);
  font-size: 12px;
  font-weight: 800;
}
.effect {
  margin: 0;
  padding: 12px 14px;
  border-radius: 16px;
  background: var(--k-green-soft, #e3f2e8);
  color: var(--k-green-deep-ink, #3f5a4b);
  font-size: 13px;
  font-weight: 800;
}
.submit {
  min-height: 54px;
  border: 0;
  border-radius: 16px;
  background: var(--k-green, #206b4a);
  color: #fff;
  font: inherit;
  font-size: 16px;
  font-weight: 900;
  cursor: pointer;
}
.delete-link {
  align-self: center;
  min-height: 44px;
  padding: 8px;
  border: 0;
  background: none;
  color: var(--k-red-deep-ink, #a3261b);
  font: inherit;
  font-size: 14px;
  font-weight: 900;
  cursor: pointer;
}
/* Canvas « Encore plus loin », board G (NAR-311) : départ rapide sans plage. */
.quick {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 18px 16px;
  border-radius: 20px;
  background: #fff;
  text-align: center;
}
.quick-q {
  margin: 0;
  font-size: 18px;
  font-weight: 900;
}
.quick-times {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}
.quick-time {
  min-height: 52px;
  border: 0;
  border-radius: 16px;
  background: #e3f2e8;
  color: #206b4a;
  font: inherit;
  font-size: 18px;
  font-weight: 900;
  cursor: pointer;
}
.quick-time:focus-visible {
  outline: var(--focus-ring);
  outline-offset: var(--focus-offset);
}
.quick-hint {
  margin: 0;
  color: #5b5f6b;
  font-size: 13px;
  font-weight: 700;
}
</style>
