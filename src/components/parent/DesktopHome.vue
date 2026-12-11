<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import type { Child } from '../../api/children'
import { getChildStatus, type AlertKind } from '../../api/devices'
import { locale, useT } from '../../composables/useT'
import { severityRank, sortBySeverity } from '../../lib/childOrder'
import { lastSeen, statusLevel } from '../../lib/childStatus'
import { shortDuration } from '../../lib/sosTime'
import { children, loadChildren, selectChild } from '../../store/children'
import { canManage, family } from '../../store/family'
import { activeSosFor } from '../../store/sosAlerts'
import AppIcon from '../ui/AppIcon.vue'
import ChildAvatar from './ChildAvatar.vue'
import ChildDesktopTiles from './ChildDesktopTiles.vue'
import ChildMenu from './ChildMenu.vue'
import PhoneStatus from './PhoneStatus.vue'
import TodayLog from './TodayLog.vue'

// Accueil sur ordinateur (refonte web NAR-285, maquette web page 1) : rangée des enfants, les plus
// urgents d'abord (un clic affiche la fiche) ; fiche de l'enfant choisi (alerte « ne répond plus » et
// ses actions, dernier état connu, protection active) ; carte des téléphones à relier ; à droite, la
// dernière activité de l'enfant et, pour une famille d'un seul membre, l'invitation d'un proche.
const t = useT()
const router = useRouter()
const d = computed(() => t.value.children.desktop)
// Alertes ouvertes par enfant relié (rang de la rangée) : lues ici pour tous, et par la fiche pour
// l'enfant affiché ; null tant que l'état n'est pas lu (rang inconnu, jamais deviné).
const alertsFor = reactive<Record<string, AlertKind[] | null>>({})
async function loadAlerts() {
  await Promise.all(children.items.filter((c) => c.phoneLastSeenAt && c.id !== current.value?.id).map(async (c) => {
    try {
      const res = await getChildStatus(c.id)
      alertsFor[c.id] = res.devices.some((x) => x.statusAt) ? res.devices.flatMap((x) => x.alerts.map((a) => a.kind)) : null
    } catch { if (alertsFor[c.id] === undefined) alertsFor[c.id] = null }
  }))
}
const now = ref(new Date())
const timer = setInterval(() => {
  now.value = new Date()
  if (document.visibilityState === 'visible') { void loadChildren(true); void loadAlerts() }
}, 60_000)
const onVisible = () => { if (document.visibilityState === 'visible') { now.value = new Date(); void loadChildren(true); void loadAlerts() } }
document.addEventListener('visibilitychange', onVisible)
onBeforeUnmount(() => { clearInterval(timer); document.removeEventListener('visibilitychange', onVisible) })

const sosOf = (c: Child) => !!activeSosFor(c.id)
// Rangée figée tant que le pointeur ou le focus y est : un bouton ne se déplace jamais sous le clic.
const holding = ref(false)
const sorted = computed(() => sortBySeverity(
  children.items,
  (c) => (holding.value ? null : sosOf(c) ? -1 : severityRank(c.phoneLastSeenAt, alertsFor[c.id] ?? null)),
  children.order
))
watch(() => sorted.value.map((c) => c.id).join(','), () => { children.order = sorted.value.map((c) => c.id) }, { immediate: true })
// Fiche affichée : l'enfant cliqué dans la rangée, sinon le plus urgent (maquette web : « les plus urgents
// d'abord »), pas le dernier choisi ailleurs.
const picked = ref<string | null>(null)
const current = computed(() => sorted.value.find((c) => c.id === picked.value) ?? sorted.value[0] ?? null)
// Une fois les états lus, la fiche par défaut est retenue : une relecture qui change l'ordre ne la remplace pas.
let settled = false
watch(() => children.items.filter((c) => c.phoneLastSeenAt).every((c) => alertsFor[c.id] !== undefined), (ready) => {
  if (ready && !settled && current.value) { settled = true; picked.value = current.value.id }
}, { immediate: true })
const sosFor = (c: Child) => activeSosFor(c.id)
// Après `current` : la lecture des alertes saute l'enfant affiché (lu par PhoneStatus).
watch(() => children.items.map((c) => c.id).join(','), () => { void loadAlerts() }, { immediate: true })
function pick(id: string) { picked.value = id; selectChild(id) }
const unlinked = computed(() => sorted.value.filter((c) => !c.phoneLastSeenAt))
const silent = (c: Child) => !!alertsFor[c.id]?.includes('silent')
// Durée depuis le dernier passage : en jours au-delà d'un jour (« depuis 8 jours »).
function since(c: Child): string {
  const ms = now.value.getTime() - Date.parse(c.phoneLastSeenAt ?? '')
  return ms >= 86_400_000 ? d.value.days(Math.floor(ms / 86_400_000)) : shortDuration(ms, t.value)
}
type Tone = 'alert' | 'warn' | 'ok' | 'none'
function chip(c: Child): { text: string, tone: Tone } {
  if (sosOf(c)) return { text: t.value.children.card.sos, tone: 'alert' }
  if (!c.phoneLastSeenAt) return { text: d.value.toLink, tone: 'warn' }
  const level = statusLevel(c.phoneLastSeenAt, alertsFor[c.id] ?? null)
  if (level === 'alert') return { text: d.value.offlineFor(since(c)), tone: 'alert' }
  if (level === 'warn') return { text: t.value.children.levels.warn, tone: 'warn' }
  if (level === 'ok') return { text: t.value.children.levels.ok, tone: 'ok' }
  return { text: '', tone: 'none' }
}
const solo = computed(() => canManage() && (family.data?.members.length ?? 0) <= 1)
const menuFor = ref<Child | null>(null)
const menuOpener = ref<HTMLElement | null>(null)
function openMenu(c: Child, e: MouseEvent) {
  menuOpener.value = e.currentTarget instanceof HTMLElement ? e.currentTarget : null
  menuFor.value = c
}
watch(() => children.items, (items) => { if (menuFor.value && !items.some((c) => c.id === menuFor.value?.id)) menuFor.value = null })
</script>

<template>
  <div class="desktop-home">
    <div class="kids-head">
      <h2 class="label">{{ d.kids(children.items.length) }}</h2>
      <p class="hint">{{ d.clickHint }}</p>
    </div>
    <ul class="kids" @pointerenter="holding = true" @pointerleave="holding = false" @focusin="holding = true" @focusout="holding = false">
      <li v-for="c in sorted" :key="c.id">
        <button
          type="button" class="kid" :class="[`tone-${chip(c).tone}`, { on: current?.id === c.id }]"
          :aria-pressed="current?.id === c.id" @click="pick(c.id)"
        >
          <ChildAvatar :name="c.firstName" :color="c.avatarColor" :size="36" />
          <span class="kid-text"><strong>{{ c.firstName }}</strong><span v-if="chip(c).text" class="kid-state">{{ chip(c).text }}</span></span>
        </button>
      </li>
    </ul>

    <div class="cols">
      <div class="main">
        <article v-if="current" :key="current.id" class="card fiche">
          <header class="fiche-head">
            <ChildAvatar :name="current.firstName" :color="current.avatarColor" :size="56" />
            <div class="who">
              <h2>{{ current.firstName }}</h2>
              <p v-if="current.phoneLastSeenAt" class="seen">{{ lastSeen(current.phoneLastSeenAt, t, locale, now) }}</p>
              <p v-else class="seen">{{ t.children.card.notLinked }}</p>
            </div>
            <button v-if="canManage() || current.phoneLastSeenAt" type="button" class="more" :aria-label="t.children.actions(current.firstName)" @click="openMenu(current, $event)">
              <AppIcon name="more" :size="22" />
            </button>
          </header>

          <template v-if="current.phoneLastSeenAt">
            <!-- SOS en cours (comme la carte du téléphone, maquette page 13) : l'alerte d'abord. -->
            <div v-if="sosFor(current)" class="offline" role="alert">
              <p class="offline-title"><AppIcon name="warning" :size="22" />{{ t.children.card.sos }}</p>
              <div class="row">
                <RouterLink class="btn btn-small" :to="{ name: 'sos', params: { id: sosFor(current)?.id } }">{{ t.sosRun.openAlert }}</RouterLink>
                <a v-if="current.phone" class="btn btn-ghost btn-small" :href="`tel:${current.phone}`">{{ d.callName(current.firstName) }}</a>
                <RouterLink class="btn btn-ghost btn-small" :to="{ name: 'position', params: { id: current.id } }">{{ t.locate.menu(current.firstName) }}</RouterLink>
              </div>
            </div>
            <!-- Ne répond plus (maquette web page 1) : bandeau rouge avec ses actions. -->
            <div v-else-if="silent(current)" class="offline" role="alert">
              <p class="offline-title"><AppIcon name="signal-off" :size="22" />{{ d.offlineTitle(current.firstName, since(current)) }}</p>
              <p class="offline-hint">{{ d.offlineHint(current.firstName) }}</p>
              <div class="row">
                <a v-if="current.phone" class="btn btn-small" :href="`tel:${current.phone}`">{{ d.callName(current.firstName) }}</a>
                <RouterLink v-else-if="canManage()" class="btn btn-small" :to="{ name: 'enfant', params: { id: current.id }, query: { focus: 'phone' } }" :aria-label="t.children.addPhoneToCall(current.firstName)">{{ d.callName(current.firstName) }}</RouterLink>
                <RouterLink class="btn btn-ghost btn-small" :to="{ name: 'journal', query: { kind: 'messages' } }" @click="selectChild(current.id)">{{ d.sendMessage }}</RouterLink>
                <RouterLink class="btn btn-ghost btn-small" :to="{ name: 'position', params: { id: current.id } }">{{ d.lastPosition }}</RouterLink>
              </div>
            </div>
            <div v-else class="row">
              <a v-if="current.phone" class="btn btn-small" :href="`tel:${current.phone}`"><AppIcon name="call" :size="20" />{{ d.callName(current.firstName) }}</a>
              <RouterLink
                v-else-if="canManage()" class="btn btn-small" :to="{ name: 'enfant', params: { id: current.id }, query: { focus: 'phone' } }"
                :aria-label="t.children.addPhoneToCall(current.firstName)"
              ><AppIcon name="call" :size="20" />{{ d.callName(current.firstName) }}</RouterLink>
              <RouterLink class="btn btn-tinted btn-small" :to="{ name: 'journal', query: { kind: 'messages' } }" @click="selectChild(current.id)"><AppIcon name="mail" :size="20" />{{ t.children.message }}</RouterLink>
              <RouterLink class="btn btn-ghost btn-small" :to="{ name: 'position', params: { id: current.id } }"><AppIcon name="pin" :size="20" />{{ t.locate.menu(current.firstName) }}</RouterLink>
            </div>
            <PhoneStatus :child-id="current.id" :name="current.firstName" boxed skip-silent @alerts="(k) => { if (k && current) alertsFor[current.id] = k }" />
            <ChildDesktopTiles v-if="!sosOf(current)" :child="current" />
          </template>
          <div v-else class="no-phone">
            <p>{{ t.children.noPhoneYet(current.firstName) }}</p>
            <div class="row">
              <button v-if="canManage()" type="button" class="btn" @click="router.push({ name: 'telephone', params: { id: current.id } })">
                <AppIcon name="qr" :size="20" />{{ d.linkOf(current.firstName) }}
              </button>
              <a v-if="current.phone" class="btn btn-ghost" :href="`tel:${current.phone}`"><AppIcon name="call" :size="20" />{{ d.callName(current.firstName) }}</a>
            </div>
          </div>
        </article>

        <section v-if="unlinked.length && canManage()" class="card to-link" aria-labelledby="to-link-title">
          <h2 id="to-link-title">{{ d.toLinkTitle(unlinked.length) }}</h2>
          <p class="lead">{{ d.toLinkLead }}</p>
          <ul>
            <li v-for="c in unlinked" :key="c.id">
              <ChildAvatar :name="c.firstName" :color="c.avatarColor" :size="36" />
              <strong>{{ c.firstName }}</strong>
              <RouterLink class="btn btn-small" :to="{ name: 'telephone', params: { id: c.id } }" :aria-label="d.linkOf(c.firstName)">{{ d.link }}</RouterLink>
            </li>
          </ul>
        </section>
      </div>

      <aside class="side">
        <TodayLog
          v-if="current?.phoneLastSeenAt" :key="current.id" :child-id="current.id"
          :heading="d.lastActivity(current.firstName)" :link-text="`${d.journal} →`"
        />
        <section v-if="solo" class="solo" aria-labelledby="solo-title">
          <h2 id="solo-title">{{ d.soloTitle }}</h2>
          <p>{{ d.soloLead }}</p>
          <RouterLink class="btn btn-small" :to="{ name: 'famille-inviter' }"><AppIcon name="plus" :size="20" />{{ d.invite }}</RouterLink>
        </section>
      </aside>
    </div>
    <ChildMenu v-if="menuFor" :child="menuFor" :opener="menuOpener" :subtitle="menuFor.phoneLastSeenAt ? lastSeen(menuFor.phoneLastSeenAt, t, locale, now) : t.children.card.notLinked" @close="menuFor = null" />
  </div>
</template>

<style scoped>
.desktop-home {
  display: grid;
  gap: var(--space-4);
  /* Densité de la maquette web (texte courant plus petit que sur téléphone). */
  font-size: var(--fs-small);
}
.kids-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-3);
}
.label {
  margin: 0;
  color: var(--text-soft);
  font-size: var(--fs-small);
  font-weight: 900;
  letter-spacing: 0.05em;
  text-transform: uppercase;
}
.hint {
  margin: 0;
  color: var(--text-soft);
  font-size: var(--fs-small);
}
.kids {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  margin: 0;
  padding: 0;
  list-style: none;
}
.kid {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  min-width: 180px;
  min-height: 72px;
  padding: var(--space-2) var(--space-4);
  border: 1.5px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--surface);
  color: var(--text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.kid.on {
  border: 2px solid var(--accent);
}
.kid.on.tone-alert {
  border-color: var(--sos);
}
.kid:focus-visible {
  outline: var(--focus-ring);
}
.kid-text {
  display: grid;
}
.kid-state {
  font-size: var(--fs-small);
  font-weight: 800;
}
.tone-alert .kid-state {
  color: var(--sos-deep);
}
.tone-warn .kid-state {
  color: var(--warning-ink);
}
.tone-ok .kid-state {
  color: var(--call);
}
.cols {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 340px;
  align-items: start;
  gap: var(--space-4);
}
.main,
.side {
  display: grid;
  gap: var(--space-4);
}
.side > :deep(.today.today) {
  margin-top: 0;
}
.card {
  padding: var(--space-4) var(--space-5);
  border-radius: var(--radius);
  background: var(--surface);
  box-shadow: 0 2px 10px rgb(0 0 0 / 8%);
}
.fiche {
  display: grid;
  gap: var(--space-3);
}
.fiche-head {
  display: flex;
  align-items: center;
  gap: var(--space-3);
}
.who {
  flex: 1;
  min-width: 0;
}
.who h2 {
  margin: 0;
  font-size: 1.4rem;
}
.seen {
  margin: 0;
  color: var(--text-soft);
  font-size: var(--fs-small);
}
.more {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border: 0;
  border-radius: 50%;
  background: var(--surface-muted);
  color: var(--text);
  cursor: pointer;
}
.more:focus-visible {
  outline: var(--focus-ring);
}
.row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
.offline {
  display: grid;
  gap: var(--space-2);
  padding: var(--space-4);
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--sos) 12%, var(--surface));
}
.offline-title {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin: 0;
  color: var(--sos-deep);
  font-weight: 900;
}
.offline-hint {
  margin: 0;
  color: var(--text-soft);
}
.no-phone p {
  margin: 0 0 var(--space-3);
  color: var(--text-soft);
}
.to-link h2 {
  margin: 0;
  font-size: 1.1rem;
}
.to-link .lead {
  margin: var(--space-1) 0 var(--space-3);
  color: var(--text-soft);
}
.to-link ul {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
  gap: var(--space-3);
  margin: 0;
  padding: 0;
  list-style: none;
}
.to-link li {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-3);
  border-radius: var(--radius-sm);
  background: var(--surface-muted);
}
.to-link li strong {
  flex: 1;
}
.solo {
  padding: var(--space-4) var(--space-5);
  border-radius: var(--radius);
  background: color-mix(in srgb, var(--accent) 12%, var(--surface));
}
.solo h2 {
  margin: 0 0 var(--space-2);
  font-size: 1.1rem;
}
.solo p {
  margin: 0 0 var(--space-3);
  color: var(--text-soft);
}
</style>
