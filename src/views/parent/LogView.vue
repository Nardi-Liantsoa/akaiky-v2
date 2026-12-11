<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { appendPage, getJournal, JOURNAL_FILTERS, mergeFresh, nextOngoingEnd, type JournalFilter, type JournalItem, type JournalToday } from '../../api/journal'
import { markShownAsRead } from '../../api/messages'
import LoadError from '../../components/family/LoadError.vue'
import LogFilter from '../../components/log/LogFilter.vue'
import LogItem from '../../components/log/LogItem.vue'
import DayPicker from '../../components/log/DayPicker.vue'
import AllowNumberSheet from '../../components/log/AllowNumberSheet.vue'
import AppIcon from '../../components/ui/AppIcon.vue'
import { formatPhone, isE164 } from '../../lib/phone'
import { formatClock } from '../../lib/format'
import { contacts, loadContacts } from '../../store/contacts'
import { forgetPending } from '../../store/toHandle'
import ChildSwitcher from '../../components/parent/ChildSwitcher.vue'
import { locale, useT } from '../../composables/useT'
import { dayKey, formatDay, formatLongDate } from '../../lib/format'
import { dayLabel, dayName, shiftDay } from '../../lib/journalDay'
import { children, loadChildren, selectedChild } from '../../store/children'
import { canManage, family, loadFamily } from '../../store/family'
import AppButton from '../../components/ui/AppButton.vue'
import { DESKTOP, useMediaQuery } from '../../composables/useMediaQuery'
import { lastSeen } from '../../lib/childStatus'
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
const filter = ref<JournalFilter>('all')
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
const day = ref<string | null>(null)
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

// Nom du jour pour la liste (lecteurs d'écran) : le même que celui du sélecteur.
const listLabel = computed(() => dayName(shownDay.value, todayKey.value, t.value.parent.log, (d) => formatLongDate(d, locale.value)))
// Sous-titre de la feuille du filtre (maquette page 43) : « aujourd'hui, 10 décembre ».
const sheetDay = computed(() => { const l = dayLabel(shownDay.value, todayKey.value, t.value.parent.log, (d) => formatLongDate(d, locale.value), (d) => formatDay(d.toISOString(), locale.value)); return l.charAt(0).toLocaleLowerCase() + l.slice(1) })
</script>

<template>
  <LoadError v-if="family.status === 'error'" />
  <!-- Un seul bloc de chargement (famille, enfants puis journal) : annoncé une fois. -->
  <section v-else>
    <!-- Sélecteur d'enfant à droite du titre, sur la même ligne (maquette 05, NAR-231). -->
    <div class="log-head">
      <h1>{{ t.parent.log.title }}</h1>
      <span v-if="listed && current && children.items.length > 1" class="head-switch"><span v-if="desktop" class="switch-label">{{ t.parent.log.deskChild }}</span><ChildSwitcher context="log" /></span>
    </div>
    <template v-if="listed && current">
      <!-- Jour puis filtre, l'un sous l'autre (NAR-266) : le jour ouvre le calendrier ; le filtre ouvre une
           feuille de choix avec les nombres de ce jour (les anciennes tuiles, NAR-175, sont retirées). -->
      <div v-if="!desktop" class="filters">
        <DayPicker v-model="shownDay" :today-key="todayKey" />
        <LogFilter v-model="filter" :today="today" :day-label="sheetDay" :child-name="current.firstName" />
      </div>
      <!-- Ordinateur : une barre, le jour (calendrier, sans flèches : décision du 02/12) et « Aujourd'hui »,
           puis le filtre du téléphone. -->
      <div v-else class="bar">
        <div class="bar-day">
          <DayPicker v-model="shownDay" :today-key="todayKey" />
          <button v-if="!isToday" type="button" class="today-link" @click="shownDay = todayKey">{{ t.parent.log.today }}</button>
        </div>
        <!-- Même filtre que sur téléphone (bouton et feuille de choix), demande utilisateur du 11/12/2026. -->
        <div class="bar-filter"><LogFilter v-model="filter" :today="today" :day-label="sheetDay" :child-name="current.firstName" /></div>
      </div>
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
      <StatusBlock v-else-if="!items.length" state="empty" card class="empty-big" :text="isToday && filter === 'all' ? t.parent.log.empty : t.parent.log.emptyDay" />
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
        <template v-if="chronology.length">
          <h2 ref="chronologyTitle" class="kicker" tabindex="-1">{{ t.parent.log.chronology }}</h2>
          <ul :key="`${shownDay}-${filter}-${current.id}`" class="card list" :aria-label="listLabel">
            <LogItem v-for="i in chronology" :key="i.id" :item="i" :child-id="current.id" :can-allow="fallbackAllow" />
          </ul>
        </template>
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
  .empty-big {
    min-height: calc(100dvh - 260px);
  }
}
</style>
