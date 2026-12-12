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
import { daysSummary, fromTimeInput, slideHandle, toTimeInput } from '../../lib/schedule'
import { dayView } from '../../lib/scheduleDay'
import { plageAround } from '../../lib/plageAround'
import { children } from '../../store/children'
import { minuteOfDay, TZ } from '../../lib/format'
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
  // Fin à 00:00 : la journée finit à minuit, pas le lendemain.
  return a !== null && b !== null && b < a && b !== 0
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
  const close = Math.abs(pct(startMin.value) - pct(endAt.value)) < 5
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
    draggingHandle = left === dayShape.value ? 'start' : 'end'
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
// Fin à minuit (00:00) : la fin de la journée, poignée tout à droite ; la plage reste « de jour ».
const endAt = computed(() => (endMin.value === 0 ? 1440 : endMin.value))
const dayShape = computed(() => endAt.value > startMin.value)

// Horloge de 24 h (canvas, board 08) : un arc par plage active aujourd'hui (et la fin d'une plage de nuit
// commencée la veille), à la couleur de sa place dans la liste ; aiguille à l'heure de Madagascar.
const ARC_COLORS = ['#206b4a', '#2e46a8', '#c4572c', '#7a5bd1', '#b38300']
const RING = 2 * Math.PI * 80
// Maquettes « horloge v4 à v6 » (12/12/2026) : la journée de la famille (scheduleDay.ts). Arcs : passé estompé,
// reste à la couleur de la plage ; point rouge à l'heure actuelle.
const view = computed(() => dayView(now.value, sorted.value, TZ))
const V = computed(() => t.value.schedules.v)
const dur = (min: number) => V.value.dur(Math.floor(min / 60), min % 60)
const leftOf = (s: Schedule) => (s.endMin - view.value.minute + 1440) % 1440
const untilAt = (at: number) => (at - view.value.minute + 1440) % 1440
const progressOf = (s: Schedule) => { const span = (s.endMin - s.startMin + 1440) % 1440 || 1440; return Math.min(100, Math.max(0, ((span - leftOf(s)) / span) * 100)) }
const shownNext = computed(() => view.value.upcoming.slice(0, 3))
const moreNext = computed(() => Math.max(0, view.value.upcoming.length - 3))
// Rien aujourd'hui (v5) : la prochaine plage, un autre jour.
const soon = computed(() => {
  if (view.value.today.length) return null
  const n = plageAround(now.value, sorted.value.filter((s) => s.enabled), TZ).next
  if (!n) return null
  const rule = sorted.value.find((s) => s.enabled && s.label === n.label && s.startMin === n.startMin)
  return { label: n.label, when: V.value.nextDay(t.value.schedules.days[(view.value.day + n.dayOffset) % 7], hhmm(n.startMin)), color: rule ? colorOf(rule) : ARC_COLORS[0] }
})
const arcs = computed(() => {
  const d = view.value.day, prev = (d + 6) % 7, m = view.value.minute
  const out: { key: string, color: string, dash: string, offset: number, faded: boolean }[] = []
  const piece = (key: string, color: string, from: number, to: number, faded: boolean) => {
    if (to <= from) return
    const len = ((to - from) / 1440) * RING
    out.push({ key, color, dash: `${len} ${RING - len}`, offset: -(from / 1440) * RING, faded })
  }
  // Passé estompé, à venir plein.
  const span = (key: string, color: string, from: number, to: number) => {
    piece(`${key}-p`, color, from, Math.min(to, Math.max(from, m)), true)
    piece(`${key}-f`, color, Math.max(from, m), to, false)
  }
  sorted.value.forEach((s) => {
    if (!s.enabled) return
    const color = colorOf(s)
    if (s.days & (1 << d)) span(s.id, color, s.startMin, s.endMin > s.startMin ? s.endMin : 1440)
    if (s.endMin < s.startMin && s.days & (1 << prev)) span(`${s.id}-b`, color, 0, s.endMin)
  })
  return out
})
const dot = computed(() => {
  const a = (view.value.minute / 1440) * 2 * Math.PI
  return { x: 100 + 80 * Math.sin(a), y: 100 - 80 * Math.cos(a) }
})
const TICKS = Array.from({ length: 24 }, (_, h) => {
  const a = (h / 24) * 2 * Math.PI, major = h % 6 === 0, r1 = major ? 63 : 66
  return { h, major, x1: 100 + r1 * Math.sin(a), y1: 100 - r1 * Math.cos(a), x2: 100 + 69 * Math.sin(a), y2: 100 - 69 * Math.cos(a) }
})
const badgeOf = (r: { s: Schedule, phase: string }) => (r.phase === 'done' ? V.value.done : r.phase === 'now' ? (r.s === view.value.primary ? V.value.runningLeft(dur(leftOf(r.s))) : V.value.running) : '')
const timesOf = (s: Schedule) => `${hhmm(s.startMin)} → ${hhmm(s.endMin)}${s.endMin < s.startMin ? ' (+1)' : ''}`
const showDay = () => document.getElementById('plages-today')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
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
const headerLine = computed(() => t.value.schedules.headerNow(t.value.schedules.dayNames[view.value.day], hhmm(nowMin.value)))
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
        <svg class="dial" viewBox="0 0 200 200" aria-hidden="true">
          <circle cx="100" cy="100" r="80" fill="none" stroke="#efede6" stroke-width="20" />
          <circle v-for="a in arcs" :key="a.key" class="arc" cx="100" cy="100" r="80" fill="none" :stroke="a.color" :stroke-opacity="a.faded ? 0.35 : 1" stroke-width="20" :stroke-dasharray="a.dash" :stroke-dashoffset="a.offset" transform="rotate(-90 100 100)" />
          <line v-for="k in TICKS" :key="k.h" :x1="k.x1" :y1="k.y1" :x2="k.x2" :y2="k.y2" :stroke="k.major ? '#5b5f6b' : '#b9b2a6'" :stroke-width="k.major ? 2.5 : 1" stroke-linecap="round" />
          <text x="100" y="52" text-anchor="middle" class="h">{{ t.schedules.hourMark(0) }}</text>
          <text x="156" y="104" text-anchor="end" class="h">{{ t.schedules.hourMark(6) }}</text>
          <text x="100" y="156" text-anchor="middle" class="h">{{ t.schedules.hourMark(12) }}</text>
          <text x="44" y="104" text-anchor="start" class="h">{{ t.schedules.hourMark(18) }}</text>
          <text x="100" y="106" text-anchor="middle" class="c-time">{{ hhmm(view.minute) }}</text>
          <text x="100" y="122" text-anchor="middle" class="c-day">{{ t.schedules.dayNames[view.day].toLocaleLowerCase() }}</text>
          <circle :cx="dot.x" :cy="dot.y" r="8" fill="#c2412c" stroke="#fff" stroke-width="3" />
        </svg>
        <div class="clock-text">
          <!-- v4 / v6 : une plage en cours. -->
          <template v-if="view.primary">
            <span class="clock-kicker">{{ t.schedules.now }}</span>
            <strong class="clock-title">{{ plageTitle(view.primary.label, t) }}</strong>
            <span class="clock-times">{{ timesOf(view.primary) }}</span>
            <span class="clock-bar" aria-hidden="true"><span :style="{ width: `${progressOf(view.primary)}%`, background: colorOf(view.primary) }" /></span>
            <strong class="clock-left">{{ V.left(dur(leftOf(view.primary))) }}</strong>
          </template>
          <!-- v5 : rien aujourd'hui. -->
          <template v-else-if="!view.today.length">
            <span class="clock-kicker muted">{{ V.todayKicker }}</span>
            <strong class="clock-title">{{ V.nothing }}</strong>
            <span class="clock-times">{{ V.enjoy }}</span>
          </template>
          <template v-else>
            <span class="clock-kicker">{{ t.schedules.now }}</span>
            <strong class="clock-title">{{ V.noneNow }}</strong>
          </template>
          <span class="clock-rule" aria-hidden="true" />
          <template v-if="view.today.length">
            <span class="clock-kicker muted">{{ V.then }}</span>
            <ul v-if="shownNext.length" class="next-list">
              <li v-for="u in shownNext" :key="u.s.id">
                <span class="n-bar" :style="{ background: colorOf(u.s) }" aria-hidden="true" />
                <span class="n-time">{{ hhmm(u.at) }}</span>
                <strong class="n-name">{{ u.s.label }}</strong>
                <span class="n-in">{{ u.relay ? V.until(hhmm(u.s.endMin)) : V.inTime(dur(untilAt(u.at))) }}</span>
              </li>
            </ul>
            <span v-else-if="view.freeFrom !== null" class="clock-none">{{ V.freeFrom(hhmm(view.freeFrom)) }}</span>
            <button v-if="moreNext" type="button" class="clock-link" @click="showDay">{{ V.more(moreNext) }}</button>
          </template>
          <template v-else>
            <span class="clock-kicker muted">{{ V.soon }}</span>
            <span v-if="soon" class="next-one"><span class="n-bar" :style="{ background: soon.color }" aria-hidden="true" /><span class="n-time">{{ soon.when }}</span><strong class="n-name">{{ soon.label }}</strong></span>
            <button v-if="canManage()" type="button" class="clock-link" aria-haspopup="dialog" :disabled="busy" @click="open(undefined, undefined, $event)">{{ V.addActivity }}</button>
          </template>
        </div>
      </section>
      <!-- Maquette « liste améliorée » (12/12/2026) : aujourd'hui dans l'ordre des heures (terminée, en cours, chevauchement),
           puis les autres jours. -->
      <template v-if="sorted.length">
        <h3 v-if="view.today.length" id="plages-today" class="sec today">{{ V.todaySection(t.schedules.dayNames[view.day]) }}</h3>
        <ul v-if="view.today.length" class="list" :aria-busy="status === 'loading'" :class="{ refreshing: status === 'loading' }">
          <li
            v-for="r in view.today" :key="r.s.id" :data-id="r.s.id" class="row" :class="[r.phase, { primary: r.s === view.primary }]"
            :style="r.s === view.primary ? { '--c': colorOf(r.s) } : undefined"
          >
            <span class="r-bar" :style="{ background: colorOf(r.s) }" aria-hidden="true" />
            <component :is="canManage() ? 'button' : 'span'" :type="canManage() ? 'button' : undefined" class="r-text" :aria-label="canManage() ? t.schedules.editOne(r.s.label) : undefined" @click="canManage() && open(r.s, undefined, $event)">
              <span class="r-icon" :style="{ background: tint(r.s), color: colorOf(r.s) }" aria-hidden="true"><AppIcon :name="iconOfSchedule(r.s)" :size="22" /></span>
              <span class="r-words">
                <span class="r-head"><strong class="name">{{ r.s.label }}</strong><span v-if="badgeOf(r)" class="badge" :class="r.phase" :style="r.phase === 'now' ? { background: colorOf(r.s) } : undefined">{{ badgeOf(r) }}</span></span>
                <span class="r-line">{{ timesOf(r.s) }}</span>
                <span v-if="r.overlap && r.phase !== 'done'" class="overlap"><AppIcon name="warning" :size="16" />{{ V.overlaps(r.overlap.label, hhmm(r.overlap.from), hhmm(r.overlap.to)) }}</span>
              </span>
            </component>
            <ToggleSwitch v-if="canManage()" class="toggle" :model-value="optimistic[r.s.id] ?? r.s.enabled" :label="t.schedules.toggle(r.s.label)" hide-label :disabled="busy" @update:model-value="toggle(r.s)" />
            <span v-else class="state">{{ r.s.enabled ? t.schedules.on : t.schedules.off }}</span>
          </li>
        </ul>
        <h3 v-if="view.others.length && view.today.length" class="sec">{{ V.otherDays }}</h3>
        <ul v-if="view.others.length" class="list" :aria-busy="status === 'loading'" :class="{ refreshing: status === 'loading' }">
          <li v-for="s in view.others" :key="s.id" :data-id="s.id" class="row" :class="{ off: !s.enabled }">
            <span class="r-bar" :style="{ background: colorOf(s) }" aria-hidden="true" />
            <component :is="canManage() ? 'button' : 'span'" :type="canManage() ? 'button' : undefined" class="r-text" :aria-label="canManage() ? t.schedules.editOne(s.label) : undefined" @click="canManage() && open(s, undefined, $event)">
              <span class="r-icon" :style="{ background: tint(s), color: colorOf(s) }" aria-hidden="true"><AppIcon :name="iconOfSchedule(s)" :size="22" /></span>
              <span class="r-words">
                <span class="r-head"><strong class="name">{{ s.label }}</strong><span v-if="!s.enabled" class="badge done">{{ V.off }}</span></span>
                <span class="r-line">{{ listLine(s) }}</span>
              </span>
            </component>
            <ToggleSwitch v-if="canManage()" class="toggle" :model-value="optimistic[s.id] ?? s.enabled" :label="t.schedules.toggle(s.label)" hide-label :disabled="busy" @update:model-value="toggle(s)" />
            <span v-else class="state">{{ s.enabled ? t.schedules.on : t.schedules.off }}</span>
          </li>
        </ul>
      </template>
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
              <template v-if="dayShape"><span class="s-range" :style="{ left: `${pct(startMin)}%`, width: `${pct(endAt - startMin)}%` }" /></template>
              <template v-else>
                <span class="s-range" :style="{ left: `${pct(startMin)}%`, width: `${100 - pct(startMin)}%` }" />
                <span class="s-range" :style="{ left: '0%', width: `${pct(endMin)}%` }" />
              </template>
              <span class="s-handle" :style="{ left: `${pct(startMin)}%` }" @pointerdown="grab('start', $event)" />
              <span class="s-handle" :style="{ left: `${pct(endAt)}%` }" @pointerdown="grab('end', $event)" />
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
  flex-wrap: wrap;
  align-items: center;
  gap: 16px;
  margin-bottom: 12px;
  padding: 16px;
  border-radius: 24px;
  background: var(--surface);
}
.dial {
  flex: none;
  width: 208px;
  height: 208px;
  margin: 0 auto;
}
.h {
  fill: var(--k-ink, #1f2330);
  font-family: inherit;
  font-size: 10px;
  font-weight: 900;
}
.c-time {
  fill: var(--k-ink, #1f2330);
  font-family: inherit;
  font-size: 20px;
  font-weight: 900;
}
.c-day {
  fill: var(--k-mute, #7a7468);
  font-family: inherit;
  font-size: 10px;
  font-weight: 700;
}
.arc {
  animation: arc-in var(--duree-progression, 600ms) var(--courbe-entree, ease-out);
}
@keyframes arc-in {
  from { opacity: 0; }
}
.clock-text {
  display: flex;
  flex: 1 1 190px;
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
.clock-kicker.muted {
  color: var(--k-mute, #7a7468);
}
.clock-title {
  font-size: 26px;
  font-weight: 900;
  line-height: 1.15;
}
.clock-times {
  color: var(--k-mute, #7a7468);
  font-size: 15px;
  font-weight: 700;
}
.clock-bar {
  display: block;
  height: 8px;
  border-radius: 999px;
  background: var(--k-empty, #efede6);
  overflow: hidden;
}
.clock-bar span {
  display: block;
  height: 100%;
  border-radius: inherit;
}
.clock-left {
  font-size: 18px;
  font-weight: 900;
}
.clock-rule {
  display: block;
  height: 1px;
  margin: 6px 0 2px;
  background: var(--k-line, #e6e1d6);
}
.next-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.next-list li,
.next-one {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 15px;
}
.n-bar {
  flex: none;
  width: 4px;
  height: 22px;
  border-radius: 2px;
}
.n-time {
  flex: none;
  color: var(--k-mute, #7a7468);
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.n-name {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  font-weight: 900;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.n-in {
  flex: none;
  color: var(--k-mute, #7a7468);
  font-size: 13px;
  font-weight: 700;
}
.clock-none {
  color: var(--k-mute, #7a7468);
  font-size: 15px;
  font-weight: 700;
}
.clock-link {
  align-self: flex-start;
  min-height: 40px;
  padding: 0;
  border: 0;
  background: none;
  color: var(--k-blue-ink2, #2e46a8);
  font: inherit;
  font-size: 15px;
  font-weight: 900;
  cursor: pointer;
}
/* Maquette « liste améliorée ». */
.sec {
  margin: 14px 4px 8px;
  color: var(--k-mute, #7a7468);
  font-size: 13px;
  font-weight: 900;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}
.sec.today {
  color: var(--k-green-ink, #206b4a);
  scroll-margin-top: 80px;
}
.r-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
}
.badge {
  padding: 2px 8px;
  border-radius: 999px;
  color: #fff;
  font-size: 11px;
  font-weight: 900;
  letter-spacing: 0.03em;
  text-transform: uppercase;
}
.badge.done {
  background: var(--k-empty, #ece9e3);
  color: var(--k-mute, #7a7468);
}
.row.done .r-text {
  opacity: 0.55;
}
.row.done .badge {
  opacity: 1;
}
.row.primary {
  box-shadow: inset 0 0 0 2px var(--c);
}
.overlap {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-top: 6px;
  padding: 4px 8px;
  border-radius: 8px;
  background: #fbeee8;
  color: #b3401e;
  font-size: 13px;
  font-weight: 800;
}
.overlap :deep(svg) {
  flex: none;
  color: inherit !important;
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
