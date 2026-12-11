<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, toRef, watch } from 'vue'
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router'
import { journalView, resetJournalView } from '../../store/journalView'
import { appendPage, getJournal, type JournalHour, JOURNAL_FILTERS, mergeFresh, nextOngoingEnd, type JournalFilter, type JournalItem, type JournalToday } from '../../api/journal'
import { markShownAsRead } from '../../api/messages'
import LoadError from '../../components/family/LoadError.vue'
import LogFilter from '../../components/log/LogFilter.vue'
import LogItem from '../../components/log/LogItem.vue'
import WeekStrip from '../../components/log/WeekStrip.vue'
import DayActivity from '../../components/log/DayActivity.vue'
import AllowNumberSheet from '../../components/log/AllowNumberSheet.vue'
import AppIcon from '../../components/ui/AppIcon.vue'
import { formatPhone, isE164 } from '../../lib/phone'
import { formatClock } from '../../lib/format'
import { contacts, loadContacts } from '../../store/contacts'
import { forgetPending } from '../../store/toHandle'
import ChildSwitcher from '../../components/parent/ChildSwitcher.vue'
import { locale, useT } from '../../composables/useT'
import { dayKey, formatDay, formatLongDate } from '../../lib/format'
import { dayLabel, dayName, dayPart, shiftDay, type DayPart } from '../../lib/journalDay'
import { children, loadChildren, selectedChild } from '../../store/children'
import { canManage, family, loadFamily } from '../../store/family'
import AppButton from '../../components/ui/AppButton.vue'
import { DESKTOP, useMediaQuery } from '../../composables/useMediaQuery'
import { lastSeen } from '../../lib/childStatus'
import { relativeTime } from '../../lib/format'
import { getJournalDays } from '../../api/journal'
import StatusBlock from '../../components/ui/StatusBlock.vue'

// Journal de l'enfant (NAR-152, maquette écran 9) : appels, appels bloqués, déverrouillages
// et messages d'un jour choisi (NAR-233), filtrables, par pages. Messages affichés = vus.
const t = useT()
const current = computed(selectedChild)
// Ordinateur (refonte web NAR-286, page 2) : barre jour + filtres en puces, chronologie à gauche, résumé du jour à droite.
const desktop = useMediaQuery(DESKTOP)
const PARTS = ['sos', 'calls', 'blocked', 'messages', 'unlocks'] as const
const chipCount = (key: JournalFilter): number | null => {
  const d = today.value
  if (!d) return null
  return key === 'all' ? PARTS.reduce((n, k) => n + (d[k] ?? 0), 0) : d[key] ?? 0
}
const alertCount = computed(() => (today.value ? (today.value.sos ?? 0) + (today.value.blocked ?? 0) : null))
// Filtre ouvert depuis l'accueil (« Message » de la carte, NAR-227) : ?kind=messages, lu une
// fois puis retiré de l'adresse (le filtre vit ensuite à l'écran seulement : un rechargement ne
// le rétablit pas). Valeur inconnue ignorée (entrée non fiable). Appliqué après le premier
// rendu : la zone role=status existe déjà, le filtre est annoncé.
const route = useRoute()
const router = useRouter()
// Filtre et jour gardés entre deux visites (journalView) : retour d'un SOS ouvert depuis le journal.
const filter = toRef(journalView, 'filter')
// Valeur inconnue (état gardé d'une version précédente pendant le développement) : « Tout ».
if (!(JOURNAL_FILTERS as readonly string[]).includes(journalView.filter)) journalView.filter = 'all'
async function takeQueryFilter() {
  const raw = Array.isArray(route.query.kind) ? route.query.kind[0] : route.query.kind
  if (raw === undefined) return
  const kind = (JOURNAL_FILTERS as readonly string[]).includes(String(raw)) ? String(raw) as JournalFilter : 'all'
  const { kind: _drop, ...rest } = route.query
  void router.replace({ query: rest })
  await nextTick()
  filter.value = kind
}
onMounted(takeQueryFilter)
watch(() => route.query.kind, (k) => { if (k !== undefined) void takeQueryFilter() })
// Jour affiché (NAR-233). null = aujourd'hui, décidé par le serveur (son horloge, jamais celle du
// téléphone) : « today » est envoyé (NAR-244 ; sans jour, le serveur rend tous les jours). Un autre jour est envoyé en « AAAA-MM-JJ ». todayKey (horloge
// du téléphone) ne sert qu'aux bornes et aux noms ; relu chaque minute et au retour sur l'écran :
// passé minuit, « aujourd'hui » suit tout seul.
// Écart en jours entre l'horloge du téléphone et le jour du serveur (NAR-244), appris à chaque
// chargement d'« aujourd'hui » : bornes et noms du sélecteur suivent le jour du serveur.
let skewDays = 0
const todayKey = ref(dayKey(new Date()))
const refreshToday = () => { todayKey.value = shiftDay(dayKey(new Date()), skewDays) }
const tick = setInterval(refreshToday, 60_000)
document.addEventListener('visibilitychange', refreshToday)
onBeforeUnmount(() => { clearInterval(tick); document.removeEventListener('visibilitychange', refreshToday) })
const day = toRef(journalView, 'day')
const isToday = computed(() => day.value === null)
// Date réellement affichée, rendue par le serveur : « Voir plus » et la relecture du « vu » la
// redemandent telle quelle (jamais « today » de nouveau : passé minuit, ce serait un autre jour).
const loadedDay = ref<string | null>(null)
const shownDay = computed({
  get: () => day.value ?? todayKey.value,
  set: (key: string) => { day.value = key === todayKey.value ? null : key }
})
// Minuit passé : un jour choisi qui devient aujourd'hui repasse à null ; aujourd'hui est relu.
watch(todayKey, (key, old) => {
  if (day.value === key) day.value = null
  else if (day.value === null && key !== old) void load()
})
const items = ref<JournalItem[]>([])
const next = ref<string | null>(null)
// Nombres du jour affiché (feuille du filtre) ; null pendant le chargement d'un autre enfant ou jour.
const today = ref<JournalToday | null>(null)
const hours = ref<JournalHour[] | null>(null)
const status = ref<'loading' | 'ready' | 'error'>('loading')
const loadingMore = ref(false)
const refreshing = ref(false)
let generation = 0
// Liste des enfants connue (famille et enfants chargés).
const listed = computed(() => family.status === 'ready' && children.status === 'ready')
// Chargement de la famille, des enfants ou de la première page du journal.
const loading = computed(() => family.status !== 'ready'
  || (children.status !== 'ready' && children.status !== 'error')
  || (listed.value && !!current.value && status.value === 'loading'))

onMounted(() => { void loadFamily() })
watch(() => family.status, (s) => { if (s === 'ready') void loadChildren(true) }, { immediate: true })

async function load() {
  const childId = current.value?.id
  if (!childId) return
  const mine = ++generation
  // Liste déjà affichée : gardée (estompée) pendant la relecture, jamais vidée, sinon
  // l'écran « clignote » à chaque filtre. Seul le tout premier chargement l'attend.
  if (status.value !== 'ready') status.value = 'loading'
  refreshing.value = true
  try {
    // Nombres du jour relus à chaque chargement (une seule requête légère) : la feuille du filtre
    // reste d'accord avec la liste, y compris après minuit.
    const page = await getJournal(childId, { kind: filter.value, counts: true, day: day.value ?? 'today' })
    if (mine !== generation) return
    loadedDay.value = page.day ?? day.value
    if (day.value === null && page.day) {
      const phone = dayKey(new Date())
      skewDays = Math.max(-1, Math.min(1, Math.round((Date.parse(page.day) - Date.parse(phone)) / 86_400_000)))
      todayKey.value = page.day
    }
    items.value = page.items
    next.value = page.next
    if (page.today) today.value = page.today
    hours.value = page.hours ?? null
    status.value = 'ready'
    // Données affichées : la liste redevient nette tout de suite (le « vu » suit en fond).
    refreshing.value = false
    if (await markShownAsRead(page.items) && mine === generation) {
      // « Vu par » relu : chaque élément déjà affiché est mis à jour par identifiant, la
      // liste et le curseur ne bougent pas (rien de perdu, rien de doublé).
      const fresh = await getJournal(childId, { kind: filter.value, day: loadedDay.value ?? day.value ?? 'today' }).catch(() => null)
      if (fresh && mine === generation) {
        items.value = mergeFresh(items.value, fresh.items)
      }
    }
  } catch {
    if (mine === generation) status.value = 'error'
  } finally {
    if (mine === generation) refreshing.value = false
  }
}
// Autre enfant : la liste précédente reste affichée, estompée et inactive, jusqu'à la
// nouvelle (pas de clignement) ; nombres du jour et curseur repartent de zéro.
watch(() => current.value?.id, () => { next.value = null; today.value = null; loadingMore.value = false; refreshing.value = true })
// Autre jour : même règle que le filtre (liste gardée estompée, curseur oublié).
watch(day, () => { next.value = null; today.value = null; loadingMore.value = false })
watch(() => [current.value?.id, filter.value, day.value] as const, () => { void load() }, { immediate: true })

// Sortie du verrou « en cours » affichée (NAR-253) : liste relue à son échéance (horloge du
// téléphone, 2 s de marge), pour ne jamais la montrer encore ouverte une fois finie.
let ongoingTimer: ReturnType<typeof setTimeout> | undefined
watch(items, (list) => {
  clearTimeout(ongoingTimer)
  const end = nextOngoingEnd(list)
  if (end !== null) ongoingTimer = setTimeout(() => { void load() }, Math.min(Math.max(0, end - Date.now()) + 2000, 15 * 60_000))
})
onBeforeUnmount(() => clearTimeout(ongoingTimer))

async function more() {
  const childId = current.value?.id
  // Pendant une relecture (filtre, enfant), le curseur est celui de l'ancienne liste.
  if (!childId || !next.value || loadingMore.value || refreshing.value) return
  const mine = generation
  loadingMore.value = true
  try {
    const page = await getJournal(childId, { kind: filter.value, before: next.value, day: loadedDay.value ?? day.value ?? 'today' })
    if (mine !== generation) return
    items.value = appendPage(items.value, page.items)
    next.value = page.next
    void markShownAsRead(page.items)
  } catch {
    // Bouton toujours là : nouvel essai possible.
  } finally {
    loadingMore.value = false
  }
}

// « À traiter » (refonte NAR-266, maquette page 3) : pour un gestionnaire, le dernier appel bloqué de
// chaque numéro complet qui n'est toujours pas un contact de l'enfant (liste des contacts relue), en
// tête, avec « Autoriser » ; ces lignes sortent de la chronologie. Les autres appels du même numéro
// y restent. Filtres « Tout » et « Bloqués » seulement. « Ignorer » attend NAR-264.
// Numéros autorisés ici : leur carte part tout de suite, sans attendre la relecture des contacts
// (un second toucher rouvrirait la feuille avec un rang faux, puis un doublon).
const allowedPhones = ref<string[]>([])
type Blocked = Extract<JournalItem, { kind: 'call_out' | 'call_in' | 'call_blocked' }>
watch(() => [current.value?.id, canManage()] as const, ([id, manager]) => { if (id && manager) void loadContacts(id, true) }, { immediate: true })
const toHandle = computed<Blocked[]>(() => {
  const child = current.value
  if (!child || !canManage() || (filter.value !== 'all' && filter.value !== 'blocked')) return []
  if (contacts.status !== 'ready' || contacts.childId !== child.id) return []
  const known = new Set([...contacts.items.map((c) => c.phone), ...allowedPhones.value])
  const seen = new Set<string>()
  const out: Blocked[] = []
  for (const i of items.value) {
    if (i.kind !== 'call_blocked' || i.contactId || !i.phone || !isE164(i.phone) || known.has(i.phone) || seen.has(i.phone)) continue
    seen.add(i.phone)
    out.push(i)
  }
  return out
})
const chronology = computed(() => { const ids = new Set(toHandle.value.map((i) => i.id)); return items.value.filter((i) => !ids.has(i.id)) })
const allowing = ref<{ item: Blocked, opener: HTMLElement | null } | null>(null)
const allowedMsg = ref('')
// Liste des contacts illisible : la chronologie garde l'ancien lien « Autoriser ce numéro » (formulaire).
const fallbackAllow = computed(() => canManage() && !!current.value && !(contacts.status === 'ready' && contacts.childId === current.value.id))
// Annonce oubliée à tout changement d'enfant, de filtre ou de jour.
watch(() => [current.value?.id, filter.value, day.value], () => { allowedMsg.value = ''; allowedPhones.value = [] })
const chronologyTitle = ref<HTMLElement | null>(null)
const todoTitle = ref<HTMLElement | null>(null)
const allowDay = computed(() => (isToday.value ? null : listLabel.value))
function openAllow(item: Blocked, e: MouseEvent) { allowedMsg.value = ''; allowing.value = { item, opener: e.currentTarget as HTMLElement } }
async function allowed() {
  const phone = allowing.value?.item.phone
  allowing.value = null
  if (!phone) return
  allowedPhones.value = [...allowedPhones.value, phone]
  if (current.value) forgetPending(current.value.id, phone)
  allowedMsg.value = t.value.parent.log.allowedNow(formatPhone(phone))
  // Sa carte disparaît avec son bouton : le focus va au titre de section qui reste.
  await nextTick()
  ;(todoTitle.value ?? chronologyTitle.value)?.focus()
}

// Position gardée en quittant le journal ; rendue au retour quand la liste est relue (le défilement de l'historique
// arrive avant elle). Gardée seulement vers un SOS : un autre écran repart du haut.
const restoreScroll = journalView.scroll
journalView.scroll = 0
// Vers un autre écran que le SOS : le journal repart de zéro (aujourd'hui, « Tout ») à la prochaine visite.
onBeforeRouteLeave((to) => {
  if (to.name === 'sos' || to.name === 'sos-run') { journalView.scroll = window.scrollY; return }
  resetJournalView()
})
if (restoreScroll) {
  const stopRestore = watch(status, async (st) => {
    if (st !== 'ready') return
    stopRestore()
    await nextTick()
    window.scrollTo(0, restoreScroll)
  })
}
// Hauteur du haut fixe : « Chronologie » se cale juste dessous.
const stickyTop = ref<HTMLElement | null>(null)
const stickyH = ref(0)
let sizer: ResizeObserver | null = null
watch(stickyTop, (el) => {
  sizer?.disconnect()
  if (!el || typeof ResizeObserver === 'undefined') return
  sizer = new ResizeObserver(() => { stickyH.value = el.offsetHeight })
  sizer.observe(el)
})
onBeforeUnmount(() => sizer?.disconnect())
// « Journal plus vivant » (NAR-290) : date en sur-titre, bandeau des SOS du jour, chronologie par moments.
const headDay = computed(() => { const l = sheetDay.value; return l.charAt(0).toLocaleUpperCase() + l.slice(1) })
const sosItems = computed(() => items.value.filter((i): i is Extract<JournalItem, { kind: 'sos' }> => i.kind === 'sos'))
const sosCount = computed(() => today.value?.sos ?? sosItems.value.filter((i) => i.offline || i.status !== 'cancelled').length)
// Texte « tous résolus » seulement quand tous les SOS du jour sont chargés (filtre et page peuvent en cacher).
const sosShown = computed(() => sosItems.value.filter((i) => i.offline || i.status !== 'cancelled'))
const sosAllLoaded = computed(() => sosShown.value.length >= sosCount.value)
const sosResolved = computed(() => sosShown.value.every((i) => (i.offline ? true : i.status !== 'active')))
const sosHandlers = computed(() => [...new Set(sosItems.value.flatMap((i) => (!i.offline && i.handledBy ? [i.handledBy] : [])))].join(', '))
const total = computed(() => chipCount('all') ?? items.value.length)
const parts = computed(() => {
  const out: { part: DayPart, items: JournalItem[] }[] = []
  for (const i of chronology.value) {
    const part = dayPart(i.at)
    const last = out[out.length - 1]
    if (last?.part === part) last.items.push(i)
    else out.push({ part, items: [i] })
  }
  return out
})
const seenShort = computed(() => relativeTime(current.value?.phoneLastSeenAt ?? null, t.value, locale.value, new Date(), globalThis.Intl, true))
// Dernière journée active (journée vide) : jours avec activité des 60 jours précédents, puis ses nombres.
const lastActive = ref<{ day: string, sos: boolean, counts: { total: number, sos: number } | null } | null>(null)
let lastGen = 0
watch(() => [current.value?.id, shownDay.value, status.value, items.value.length] as const, async ([id, d, st, n]) => {
  const mine = ++lastGen
  // Pendant la relecture (changement de jour), la carte affichée reste en place : elle ne disparaît pas pour
  // revenir, et sa ligne de nombres ne s'ajoute pas après coup (retour utilisateur du 11/12/2026).
  if (!id || n) { lastActive.value = null; return }
  if (st !== 'ready') return
  const before = shiftDay(d, -1)
  const res = await getJournalDays(id, shiftDay(before, -59), before).catch(() => null)
  const last = res?.days.at(-1)
  if (mine !== lastGen) return
  if (!last) { lastActive.value = null; return }
  if (lastActive.value?.day === last.day && lastActive.value.counts) { lastActive.value = { ...lastActive.value, sos: last.sos }; return }
  const page = await getJournal(id, { counts: true, limit: 1, day: last.day }).catch(() => null)
  if (mine !== lastGen) return
  const c = page?.today
  lastActive.value = { day: last.day, sos: last.sos, counts: c ? { total: c.calls + c.blocked + c.messages + c.unlocks + c.sos, sos: c.sos } : null }
}, { immediate: true })
const lastActiveLabel = computed(() => { if (!lastActive.value) return ''; const l = formatLongDate(new Date(`${lastActive.value.day}T09:00:00Z`), locale.value); return l.charAt(0).toLocaleUpperCase() + l.slice(1) })
// Nom du jour pour la liste (lecteurs d'écran) : le même que celui du sélecteur.
const listLabel = computed(() => dayName(shownDay.value, todayKey.value, t.value.parent.log, (d) => formatLongDate(d, locale.value)))
// Sous-titre de la feuille du filtre (maquette page 43) : « aujourd'hui, 10 décembre ».
const sheetDay = computed(() => { const l = dayLabel(shownDay.value, todayKey.value, t.value.parent.log, (d) => formatLongDate(d, locale.value), (d) => formatDay(d.toISOString(), locale.value)); return l.charAt(0).toLocaleLowerCase() + l.slice(1) })
</script>

<template>
  <LoadError v-if="family.status === 'error'" />
  <!-- Un seul bloc de chargement (famille, enfants puis journal) : annoncé une fois. -->
  <section v-else class="journal" :style="{ '--sticky-h': `${stickyH}px` }">
    <!-- Haut fixe au défilement (retour utilisateur du 11/12/2026) : date, titre, enfant et carte semaine restent
         à l'écran ; « Chronologie » et son filtre se calent dessous ; SOS du jour et activité défilent. -->
    <div ref="stickyTop" class="sticky-top">
    <!-- Sélecteur d'enfant à droite du titre, sur la même ligne (maquette 05, NAR-231). -->
    <div class="log-head">
      <span class="head-titles">
        <span v-if="listed && current" class="head-day">{{ headDay }}</span>
        <h1>{{ t.parent.log.title }}</h1>
      </span>
      <span v-if="listed && current" class="head-switch"><span v-if="desktop" class="switch-label">{{ t.parent.log.deskChild }}</span><ChildSwitcher context="log" /></span>
    </div>
    <template v-if="listed && current">
      <!-- Jour puis filtre, l'un sous l'autre (NAR-266) : le jour ouvre le calendrier ; le filtre ouvre une
           feuille de choix avec les nombres de ce jour (les anciennes tuiles, NAR-175, sont retirées). -->
      <!-- Carte semaine et calendrier (« Journal plus vivant », NAR-290), téléphone et ordinateur. -->
      <WeekStrip v-model="shownDay" :today-key="todayKey" :child-name="current.firstName" :child-id="current.id" :version="total" class="week-strip" />
    </template>
    </div>
    <template v-if="listed && current">
      <!-- SOS du jour : bandeau rouge, « Voir les SOS » filtre la chronologie. -->
      <section v-if="sosCount > 0 && status === 'ready'" class="sos-day" :aria-label="t.parent.log.live.sosDay(sosCount)">
        <span class="sos-icon" aria-hidden="true"><AppIcon name="warning" :size="24" /></span>
        <p class="sos-text">
          <strong>{{ t.parent.log.live.sosDay(sosCount) }}</strong>
          <span v-if="sosAllLoaded">{{ sosResolved ? t.parent.log.live.sosAllHandled(sosHandlers) : t.parent.log.live.sosSomeOpen }}</span>
        </p>
        <button v-if="filter !== 'sos'" type="button" class="sos-see" @click="filter = 'sos'">{{ t.parent.log.live.seeSos }}</button>
      </section>
      <!-- Filtre choisi : annoncé aux lecteurs d'écran (NAR-243). -->
      <p role="status" class="visually-hidden">{{ filter !== 'all' ? t.parent.log.activeFilter(t.parent.log.summary[filter]) : '' }}</p>
      <!-- Numéro autorisé depuis « À traiter » : annoncé, sa carte disparaît. -->
      <p role="status" class="visually-hidden">{{ allowedMsg }}</p>
    </template>
    <StatusBlock v-if="loading" state="loading" fill />
    <div v-else-if="listed && current" :class="{ 'desk-cols': desktop && (items.length || status === 'error') }">
      <div class="desk-main">
      <StatusBlock v-if="status === 'error'" state="error" :text="t.parent.log.loadError" @retry="load" />
      <!-- Jour vide (retour utilisateur du 11/12/2026) : pas de résumé, une grande carte qui occupe la place restante, le message au centre. -->
      <!-- Journée calme (« Journal plus vivant », page 2) : illustration, titre, texte et état du téléphone. -->
      <!-- Journée sans aucun événement (quel que soit le filtre) : la journée calme, sans chronologie. -->
      <template v-else-if="!items.length && (filter === 'all' || total === 0)">
      <section class="calm card" :class="{ 'with-last': !!lastActive }" aria-labelledby="calm-title">
        <svg class="calm-art" viewBox="0 0 160 110" aria-hidden="true">
          <circle cx="78" cy="56" r="46" fill="var(--accent-soft)" />
          <g stroke="var(--journal-sun)" stroke-width="3" stroke-linecap="round"><line x1="122" y1="6" x2="122" y2="13" /><line x1="140" y1="22" x2="133" y2="25" /><line x1="104" y1="12" x2="108" y2="18" /><line x1="140" y1="40" x2="133" y2="38" /></g>
          <circle cx="122" cy="32" r="12" fill="var(--journal-sun)" />
          <line x1="22" y1="100" x2="138" y2="100" stroke="color-mix(in srgb, var(--accent) 35%, transparent)" stroke-width="3" stroke-linecap="round" />
          <path d="M44 99V62h68v37" fill="var(--surface)" />
          <path d="M34 66 78 32l44 34" fill="none" stroke="var(--accent-deep)" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" />
          <path d="M46 62v37M110 62v37" stroke="var(--accent-deep)" stroke-width="4" stroke-linecap="round" />
          <rect x="70" y="76" width="16" height="23" rx="2" fill="var(--journal-door)" />
          <path d="M78 58c-3-4-9-2-8 2 1 3 8 7 8 7s7-4 8-7c1-4-5-6-8-2z" fill="var(--journal-red)" />
        </svg>
        <h2 id="calm-title" class="calm-title">{{ t.parent.log.live.calmTitle(current.firstName) }}</h2>
        <p class="calm-text">{{ isToday ? t.parent.log.live.calmText : t.parent.log.live.calmPast }}</p>
        <p v-if="isToday && current.phoneLastSeenAt" class="calm-pill"><span class="dot" aria-hidden="true" />{{ t.parent.log.live.protected(seenShort) }}</p>
      </section>
      <!-- Dernière journée active (maquette page 2) : le dernier jour avec de l'activité avant celui-ci (60 jours). -->
      <button v-if="lastActive" type="button" class="last-active card" :aria-label="t.parent.log.live.lastActiveOpen(lastActiveLabel)" @click="shownDay = lastActive.day">
        <span class="last-icon" :class="{ sos: lastActive.sos }" aria-hidden="true"><AppIcon :name="lastActive.sos ? 'warning' : 'list'" :size="22" /></span>
        <span class="last-text">
          <span class="last-kicker">{{ t.parent.log.live.lastActive }}</span>
          <strong>{{ lastActiveLabel }}</strong>
          <span class="last-sum">{{ lastActive.counts ? t.parent.log.live.lastActiveSummary(lastActive.counts.total, lastActive.counts.sos) : '\u00a0' }}</span>
        </span>
        <AppIcon name="chevron-right" :size="20" class="last-chev" />
      </button>
      </template>
      <!-- Filtre sans résultat : pas de chronologie (retour utilisateur du 11/12/2026), « Tout afficher » pour en sortir. -->
      <!-- Filtre sans résultat : rien d'affiché (retour utilisateur du 11/12/2026), seulement l'en-tête de la
           chronologie pour changer de filtre ou tout afficher. -->
      <div v-else-if="!items.length" class="chrono-head">
        <!-- Seulement si la journée a des événements que le filtre écarte. -->
        <span class="chrono-titles">
          <h2 class="chrono-title">{{ t.parent.log.live.chronology }}</h2>
          <span class="chrono-sub">{{ t.parent.log.events(0) }} · <button type="button" class="show-all" @click="filter = 'all'">{{ t.parent.log.live.showAll }}</button></span>
        </span>
        <LogFilter v-model="filter" compact :today="today" :day-label="sheetDay" :child-name="current.firstName" />
      </div>
      <!-- Un seul jour (NAR-233) : une carte qui défile (NAR-231), nommée pour les lecteurs
           d'écran ; atteignable au clavier. Clé avec jour, filtre et enfant : un autre contenu
           repart en haut. -->
      <div v-else class="days" :class="{ refreshing }" :aria-busy="refreshing">
        <section v-if="toHandle.length" class="todo" aria-labelledby="todo-title">
          <h2 id="todo-title" ref="todoTitle" class="kicker todo-title" tabindex="-1">{{ t.parent.log.toHandle(toHandle.length) }}</h2>
          <article v-for="b in toHandle" :key="b.id" class="todo-card">
            <div class="todo-head">
              <span class="todo-icon" aria-hidden="true"><AppIcon name="blocked" :size="22" /></span>
              <p class="todo-text">
                <strong>{{ t.parent.log.blockedAt(formatClock(new Date(b.at))) }}</strong>
                <span><span class="number" data-selectable>{{ formatPhone(b.phone ?? '') }}</span> {{ t.parent.log.notInContacts }}</span>
              </p>
            </div>
            <AppButton class="todo-allow" :aria-label="`${t.parent.log.allowShort} ${formatPhone(b.phone ?? '')}`" @click="openAllow(b, $event)">{{ t.parent.log.allowShort }}</AppButton>
          </article>
        </section>
        <DayActivity v-if="filter === 'all'" :items="items" :hours="hours" :total="total" class="activity-card" />
        <div v-if="chronology.length" class="chrono-head">
          <span class="chrono-titles">
            <h2 ref="chronologyTitle" class="chrono-title" tabindex="-1">{{ t.parent.log.live.chronology }}</h2>
            <span class="chrono-sub">{{ t.parent.log.events(filter === 'all' ? total : chronology.length) }} · <button type="button" class="show-all" :aria-pressed="filter === 'all'" @click="filter = 'all'">{{ t.parent.log.live.showAll }}</button></span>
          </span>
          <LogFilter v-model="filter" compact :today="today" :day-label="sheetDay" :child-name="current.firstName" />
        </div>
        <section v-for="(g, gi) in parts" :key="`${shownDay}-${filter}-${current.id}-${gi}`" class="part" :aria-label="`${t.parent.log.live.parts[g.part]} · ${listLabel}`">
          <h3 class="part-head"><span>{{ t.parent.log.live.parts[g.part] }}</span><span class="part-line" aria-hidden="true" /><span class="part-count">{{ t.parent.log.events(g.items.length) }}</span></h3>
          <ul class="card list rail-list">
            <LogItem v-for="i in g.items" :key="i.id" rail :item="i" :child-id="current.id" :can-allow="fallbackAllow" />
          </ul>
        </section>
        <AppButton v-if="next" variant="ghost" class="more" :disabled="loadingMore || refreshing" @click="more">{{ t.parent.log.more }}</AppButton>
      </div>
      </div>
      <!-- Résumé du jour (maquette web page 2). « Jours avec activité » attend le serveur (NAR-288). -->
      <aside v-if="desktop && (items.length || status === 'error')" class="desk-side">
        <!-- Maquette web page 2 : titre dans la carte, haut de la carte au niveau du premier titre de gauche. -->
        <section class="card summary" aria-labelledby="sum-title">
          <h2 id="sum-title" class="sum-title">{{ t.parent.log.deskSummary(formatDay(`${shownDay}T12:00:00Z`, locale)) }}</h2>
          <div class="sum-grid">
            <p class="sum"><strong>{{ chipCount('all') ?? '—' }}</strong><span>{{ t.parent.log.deskEvents }}</span></p>
            <p class="sum alerts" :class="{ on: (alertCount ?? 0) > 0 }"><strong>{{ alertCount ?? '—' }}</strong><span>{{ t.parent.log.deskAlerts }}</span></p>
          </div>
          <p v-if="isToday && current.phoneLastSeenAt" class="sum-note">{{ t.parent.log.deskLastSignal(lastSeen(current.phoneLastSeenAt, t, locale)) }}</p>
        </section>
      </aside>
    </div>
    <StatusBlock v-else-if="children.status === 'error'" state="error" :text="t.children.loadError" @retry="loadChildren(true)" />
    <StatusBlock v-else state="empty" card :text="t.parent.log.empty" />
    <AllowNumberSheet
      v-if="allowing && current" :child-id="current.id" :child-name="current.firstName" :phone="allowing.item.phone ?? ''"
      :at="allowing.item.at" :day="allowDay" :opener="allowing.opener" @close="allowing = null" @done="allowed"
    />
  </section>
</template>

<style scoped>
.sticky-top {
  position: sticky;
  top: 0;
  z-index: 5;
  margin: calc(-1 * var(--safe-top, 0px) - 8px) calc(-1 * var(--gutter)) 0;
  /* Marge sous la carte semaine dans le haut fixe : même espace avant « Chronologie » une fois calé. */
  padding: calc(var(--safe-top, 0px) + 8px) var(--gutter) var(--space-4);
  background: var(--bg);
}
.sticky-top .week-strip {
  margin-bottom: 0;
}
.chrono-head {
  position: sticky;
  top: var(--sticky-h, 0px);
  z-index: 4;
  margin-inline: calc(-1 * var(--gutter));
  padding: 0 var(--gutter) var(--space-3);
  background: var(--bg);
}
.head-titles {
  display: grid;
}
.head-day {
  color: var(--text-soft);
  font-size: 0.92rem;
  font-weight: 800;
}
.week-strip,
.sos-day {
  margin-bottom: var(--space-4);
}
.sos-day {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: var(--space-4);
  border-radius: var(--radius);
  background: var(--journal-red);
  color: var(--on-color);
}
.sos-icon :deep(svg) {
  color: var(--on-color, #fff);
}
.sos-icon {
  display: grid;
  flex: none;
  place-items: center;
  width: 44px;
  height: 44px;
  border-radius: 12px;
  background: rgb(255 255 255 / 20%);
}
.sos-text {
  display: grid;
  flex: 1;
  gap: 2px;
  min-width: 0;
  margin: 0;
  font-size: 0.82rem;
  font-weight: 600;
}
.sos-text strong {
  font-size: 1.05rem;
  font-weight: 900;
  line-height: 1.2;
}
.sos-see {
  flex: none;
  min-height: var(--tap);
  padding: 0 16px;
  border: none;
  border-radius: var(--radius-pill);
  background: var(--surface);
  color: var(--journal-red);
  font: inherit;
  font-weight: 800;
  cursor: pointer;
}
.activity-card {
  margin-bottom: var(--space-4);
}
.chrono-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}
.chrono-titles {
  display: grid;
}
.chrono-title {
  margin: 0;
  font-size: 1.3rem;
  font-weight: 900;
}
.chrono-title:focus-visible {
  outline: var(--focus-ring);
}
.chrono-sub {
  color: var(--text-soft);
  font-size: 0.85rem;
  font-weight: 700;
}
.show-all {
  padding: 0;
  border: none;
  background: none;
  color: inherit;
  font: inherit;
  cursor: pointer;
}
.last-active {
  display: flex;
  align-items: center;
  gap: 14px;
  width: 100%;
  margin-top: var(--space-4);
  padding: var(--space-4);
  border: none;
  color: var(--text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.last-icon {
  display: grid;
  flex: none;
  place-items: center;
  width: 48px;
  height: 48px;
  border-radius: 14px;
  background: var(--accent-soft);
  color: var(--journal-green);
}
.last-icon :deep(svg) {
  color: inherit;
}
.last-icon.sos {
  background: color-mix(in srgb, var(--journal-red) 14%, transparent);
  color: var(--journal-red);
}
.last-text {
  display: grid;
  flex: 1;
  min-width: 0;
}
.last-kicker,
.last-sum {
  color: var(--text-soft);
  font-size: 0.85rem;
  font-weight: 700;
}
.last-text strong {
  font-size: 1.05rem;
  font-weight: 900;
}
.last-chev {
  flex: none;
  color: var(--text-mute);
}
.last-active:focus-visible {
  outline: var(--focus-ring);
  outline-offset: var(--focus-offset);
}
.part-head {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: var(--space-3) 0 var(--space-2);
  color: var(--text-soft);
  font-size: 0.8rem;
  font-weight: 900;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}
.part-line {
  flex: 1;
  height: 1px;
  background: var(--border);
}
.part-count {
  letter-spacing: 0;
  text-transform: none;
}
.rail-list {
  padding-top: 4px;
  padding-bottom: 4px;
}
.calm {
  display: grid;
  align-content: center;
  justify-items: center;
  /* Toute la place restante (retour utilisateur du 11/12/2026) : sous l'en-tête et la carte semaine, au-dessus
     des onglets ; mesurée par le test (bas de la carte au ras des onglets). */
  min-height: calc(100dvh - var(--calm-offset, 356px) - var(--safe-top) - var(--safe-bottom));
  gap: var(--space-2);
  padding: var(--space-6) var(--space-4);
  text-align: center;
}
.calm-art {
  width: 200px;
  height: 138px;
}
.calm.with-last {
  min-height: calc(100dvh - var(--calm-offset, 356px) - 124px - var(--safe-top) - var(--safe-bottom));
}
.calm-title {
  margin: var(--space-2) 0 0;
  font-size: 1.3rem;
  font-weight: 900;
}
.calm-text {
  max-width: 30ch;
  margin: 0;
  color: var(--text-soft);
}
.calm-pill {
  color: var(--journal-green) !important;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin: var(--space-2) 0 0;
  padding: 6px 14px;
  border-radius: var(--radius-pill);
  background: var(--accent-soft);
  color: var(--accent-deep);
  font-size: 0.88rem;
  font-weight: 800;
}
.calm-pill .dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--accent);
}
.sos-see:focus-visible,
.show-all:focus-visible {
  outline: var(--focus-ring);
  outline-offset: var(--focus-offset);
}
.log-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
  margin: 8px 0 16px;
}
h1 {
  margin: 0;
}
.head-switch :deep(.switch) {
  margin-bottom: 0;
}
/* Jour puis filtre, l'un sous l'autre sur toute la largeur (refonte NAR-266, maquette page 3). */
.filters {
  display: grid;
  gap: var(--space-2);
  margin: 0 0 var(--space-4);
}
/* Titres de section (« À traiter · 1 », « Chronologie ») en petites capitales. */
.kicker:focus-visible {
  outline: var(--focus-ring);
  outline-offset: 2px;
}
.kicker {
  margin: var(--space-4) 0 var(--space-2);
  color: var(--text-soft);
  font-size: var(--fs-small);
  font-weight: 900;
  letter-spacing: 0.05em;
  text-transform: uppercase;
}
.todo-title {
  margin-top: 0;
  color: var(--accent-orange-deep);
}
.todo {
  display: grid;
  gap: var(--space-2);
}
.todo-card {
  display: grid;
  gap: var(--space-3);
  padding: var(--space-3);
  border: 1px solid color-mix(in srgb, var(--accent-orange-deep) 30%, transparent);
  border-radius: var(--radius);
  background: color-mix(in srgb, var(--tint-peach) 45%, var(--surface-card));
}
.todo-head {
  display: flex;
  align-items: flex-start;
  gap: var(--space-3);
}
.todo-icon {
  display: grid;
  flex: none;
  place-items: center;
  width: 44px;
  height: 44px;
  border-radius: 14px;
  background: var(--tint-peach);
  color: var(--accent-orange-deep);
}
.todo-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 0;
  min-width: 0;
}
.todo-text span {
  color: var(--text-soft);
  font-size: var(--fs-small);
}
.number {
  font-weight: 700;
  white-space: nowrap;
}
.list {
  list-style: none;
  margin: 0;
  padding: 4px 16px;
}
/* Liste à sa hauteur naturelle (02/12/2026) : plus de cadre défilant ; seule la page défile, et
   seulement quand le journal dépasse l'écran. */
.refreshing {
  opacity: 0.45;
  pointer-events: none;
  transition: opacity 0.15s;
}
.more {
  margin-top: 12px;
}
.switch-label {
  margin-right: var(--space-2);
  color: var(--text-soft);
  font-size: var(--fs-small);
  font-weight: 700;
}
.head-switch {
  display: inline-flex;
  align-items: center;
}
.bar {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2) var(--space-3);
  margin: 0 0 var(--space-4);
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius);
  background: var(--surface);
}
.bar-day {
  display: flex;
  align-items: center;
  gap: var(--space-3);
}
.today-link {
  min-height: var(--tap);
  border: 0;
  background: none;
  color: var(--accent-deep);
  font: inherit;
  font-weight: 800;
  cursor: pointer;
}
.bar-filter {
  flex: 0 1 320px;
}
.today-link:focus-visible {
  outline: var(--focus-ring);
}
.desk-cols {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 320px;
  align-items: start;
  gap: var(--space-4);
}
.desk-side {
  display: grid;
  gap: var(--space-4);
  /* Même retrait que le premier titre de la colonne de gauche (.kicker) : hauts alignés. */
  margin-top: var(--space-4);
}
.sum-title {
  margin: 0 0 var(--space-3);
}
/* « Voir plus » : bouton pointillé sur toute la largeur (maquette web page 2). */
.desk-cols .more {
  width: 100%;
  border: 1.5px dashed var(--border-strong);
  background: var(--surface);
  color: var(--accent-deep);
}
.summary {
  padding: var(--space-4);
}
.sum-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--space-2);
}
.sum {
  display: grid;
  margin: 0;
  padding: var(--space-3);
  border-radius: var(--radius-sm);
  background: var(--surface-muted);
}
.sum strong {
  font-size: 1.5rem;
}
.sum span {
  color: var(--text-soft);
  font-size: var(--fs-small);
  font-weight: 700;
}
.sum.alerts.on {
  background: color-mix(in srgb, var(--sos) 12%, var(--surface));
  color: var(--sos-deep);
}
.sum-note {
  margin: var(--space-3) 0 0;
  color: var(--text-soft);
  font-size: var(--fs-small);
}
.empty-big {
  display: grid;
  place-items: center;
  /* Téléphone : sous l'en-tête et les deux boutons du jour et du filtre, au-dessus des onglets. */
  min-height: calc(100dvh - 300px - var(--safe-top) - var(--safe-bottom));
  text-align: center;
}
@media (min-width: 1024px) {
  .calm {
    --calm-offset: 314px;
  }
  .empty-big {
    min-height: calc(100dvh - 260px);
  }
}
</style>
