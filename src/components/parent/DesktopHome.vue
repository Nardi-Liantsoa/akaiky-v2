<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import type { Child } from '../../api/children'
import { getChildStatus, hasSilentAlert, type AlertKind } from '../../api/devices'
import { locale, useT } from '../../composables/useT'
import { severityRank, sortBySeverity } from '../../lib/childOrder'
import { lastSeen, statusLevel } from '../../lib/childStatus'
import { formatClock } from '../../lib/format'
import { initial, tintToken, colorToken, AVATAR_COLORS } from '../../lib/avatar'
import { shortDuration } from '../../lib/sosTime'
import { children, loadChildren, selectChild } from '../../store/children'
import { canManage, family } from '../../store/family'
import { activeSosFor } from '../../store/sosAlerts'
import AppIcon from '../ui/AppIcon.vue'
import ActivityStrip from './ActivityStrip.vue'
import ChildAvatar from './ChildAvatar.vue'
import ChildMenu from './ChildMenu.vue'
import PhoneStatus from './PhoneStatus.vue'
import TodayLog from './TodayLog.vue'

// Accueil sur ordinateur (canvas « Encore plus loin », board H, NAR-311 ; avant : refonte web NAR-285) :
// l'accueil approuvé du téléphone à l'échelle d'un écran large. Deux colonnes : la carte de l'enfant (mêmes
// pièces que sur téléphone : état, barre de la plage, « Appeler », « Où est … ? », « Réglages ») et « Sa
// journée » (événements du jour, « Journal › ») ; dessous, une carte par téléphone à relier avec « Afficher
// le QR code » tout de suite, et qui reçoit les SOS dans la famille. Plusieurs enfants reliés : une rangée,
// les plus urgents d'abord, choisit la carte affichée.
const t = useT()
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
// Seuls les enfants reliés ont une carte à deux colonnes ; les autres ont leur carte « à relier » (board H).
const linked = computed(() => sorted.value.filter((c) => c.phoneLastSeenAt))
const current = computed(() => linked.value.find((c) => c.id === picked.value) ?? linked.value[0] ?? null)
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
const silent = (c: Child) => hasSilentAlert(alertsFor[c.id])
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
// En ligne (comme la carte du téléphone) : tout va bien et un passage il y a moins de 20 minutes.
const onlineOf = (c: Child) => statusLevel(c.phoneLastSeenAt, alertsFor[c.id] ?? null) === 'ok' && !!c.phoneLastSeenAt && now.value.getTime() - Date.parse(c.phoneLastSeenAt) < 20 * 60_000
// Batterie de l'enfant affiché, lue par PhoneStatus (« En ligne · vu à 13:20 · batterie 74 % »).
const battery = ref<number | null>(null)
watch(() => current.value?.id, () => { battery.value = null })
const stateLine = computed(() => {
  const c = current.value
  if (!c?.phoneLastSeenAt) return ''
  const base = silent(c) ? t.value.children.card.offlineFor(since(c))
    : onlineOf(c) ? t.value.children.card.onlineSeen(formatClock(new Date(c.phoneLastSeenAt)))
    : lastSeen(c.phoneLastSeenAt, t.value, locale.value, now.value)
  return battery.value == null ? base : `${base} · ${t.value.children.card.battery(battery.value).toLocaleLowerCase()}`
})
const solo = computed(() => canManage() && (family.data?.members.length ?? 0) <= 1)
// Qui reçoit les SOS (pied de page du board H) : tous les membres de la famille, initiales en pile.
const members = computed(() => family.data?.members ?? [])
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
    <!-- Plusieurs enfants reliés : la rangée choisit la carte affichée (les plus urgents d'abord). -->
    <ul v-if="linked.length > 1" class="kids" :aria-label="d.kids(linked.length)" @pointerenter="holding = true" @pointerleave="holding = false" @focusin="holding = true" @focusout="holding = false">
      <li v-for="c in linked" :key="c.id">
        <button
          type="button" class="kid" :class="[`tone-${chip(c).tone}`, { on: current?.id === c.id }]"
          :aria-pressed="current?.id === c.id" @click="pick(c.id)"
        >
          <ChildAvatar :name="c.firstName" :color="c.avatarColor" :size="36" />
          <span class="kid-text"><strong>{{ c.firstName }}</strong><span v-if="chip(c).text" class="kid-chip">{{ chip(c).text }}</span></span>
        </button>
      </li>
    </ul>

    <div v-if="current" class="cols">
      <article :key="current.id" class="card fiche" :class="{ sos: sosOf(current) }">
        <header class="fiche-head">
          <span class="ring" :style="{ '--tint': tintToken(current.avatarColor) }">
            <ChildAvatar :name="current.firstName" :color="current.avatarColor" :size="60" />
          </span>
          <div class="who">
            <h2>{{ current.firstName }}</h2>
            <p class="seen" :class="{ online: onlineOf(current) && !silent(current), offline: silent(current) }">
              <span v-if="onlineOf(current) && !silent(current)" class="dot" aria-hidden="true" />{{ stateLine }}
            </p>
          </div>
          <span v-if="chip(current).text" class="kid-state" :class="`tone-${chip(current).tone}`">{{ chip(current).text }}</span>
          <button type="button" class="more" :aria-label="t.children.actions(current.firstName)" @click="openMenu(current, $event)">
            <AppIcon name="more" :size="22" />
          </button>
        </header>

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
        <template v-else>
          <!-- Barre de la plage en cours (même pièce que sur téléphone). -->
          <ActivityStrip :child="current" :online="onlineOf(current)" />
          <div class="actions">
            <a v-if="current.phone" class="act call" :href="`tel:${current.phone}`">{{ t.children.card.callChild(current.firstName) }}</a>
            <RouterLink
              v-else-if="canManage()" class="act call" :to="{ name: 'enfant', params: { id: current.id }, query: { focus: 'phone' } }"
              :aria-label="t.children.addPhoneToCall(current.firstName)"
            >{{ t.children.card.callChild(current.firstName) }}</RouterLink>
            <RouterLink class="act" :to="{ name: 'position', params: { id: current.id } }">{{ t.locate.menu(current.firstName) }}</RouterLink>
            <RouterLink class="act" :to="{ name: 'reglages' }" @click="selectChild(current.id)">{{ t.children.card.settings }}</RouterLink>
          </div>
        </template>
        <PhoneStatus
          :child-id="current.id" :name="current.firstName" boxed skip-silent
          @alerts="(k) => { if (k && current) alertsFor[current.id] = k }" @battery="(b) => { battery = b?.pct ?? null }"
        />
      </article>

      <aside class="side">
        <TodayLog :key="current.id" :child-id="current.id" :heading="t.children.card.hisDay" :link-text="`${d.journal} ›`" :limit="5" />
      </aside>
    </div>

    <div class="cols foot">
      <!-- Téléphone à relier (board H) : le QR tout de suite, l'ordinateur sert à le scanner. -->
      <article v-for="c in unlinked" :key="c.id" class="card pair-card">
        <span class="ghost" :style="{ '--ring': colorToken(c.avatarColor) }" aria-hidden="true">{{ initial(c.firstName) }}</span>
        <span class="pair-text"><strong>{{ c.firstName }}</strong><span>{{ t.children.card.toLink }}</span></span>
        <RouterLink v-if="canManage()" class="qr-btn" :to="{ name: 'telephone', params: { id: c.id } }" :aria-label="`${t.pairing.show} · ${c.firstName}`">{{ t.pairing.show }}</RouterLink>
      </article>
      <section v-if="solo" class="card solo" aria-labelledby="solo-title">
        <h2 id="solo-title">{{ d.soloTitle }}</h2>
        <p>{{ d.soloLead }}</p>
        <RouterLink class="btn btn-small" :to="{ name: 'famille-inviter' }"><AppIcon name="plus" :size="20" />{{ d.invite }}</RouterLink>
      </section>
      <RouterLink v-else-if="members.length" class="card receivers" :to="{ name: 'famille' }">
        <span class="stack" aria-hidden="true">
          <ChildAvatar v-for="(m, i) in members.slice(0, 3)" :key="m.userId" :name="m.name" :color="AVATAR_COLORS[i % AVATAR_COLORS.length]" :size="36" />
        </span>
        <span class="pair-text"><strong>{{ d.sosReceivers(members.length) }}</strong><span>{{ family.data?.name }}</span></span>
      </RouterLink>
    </div>
    <ChildMenu v-if="menuFor" :child="menuFor" :opener="menuOpener" :subtitle="menuFor.phoneLastSeenAt ? lastSeen(menuFor.phoneLastSeenAt, t, locale, now) : t.children.card.notLinked" @close="menuFor = null" />
  </div>
</template>

<style scoped>
/* Canvas « Encore plus loin », board H (NAR-311). */
.desktop-home {
  display: grid;
  gap: 18px;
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
  min-height: 64px;
  padding: var(--space-2) var(--space-4);
  border: 1.5px solid var(--border);
  border-radius: 18px;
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
.kid-chip {
  font-size: var(--fs-small);
  font-weight: 800;
}
.tone-alert .kid-chip {
  color: var(--sos-deep);
}
.tone-warn .kid-chip {
  color: var(--warning-ink);
}
.tone-ok .kid-chip {
  color: var(--call);
}
.cols {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-items: start;
  gap: 18px;
}
.card {
  padding: 20px;
  border-radius: 22px;
  background: var(--surface);
}
.fiche {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.fiche.sos {
  box-shadow: 0 0 0 2px var(--sos);
}
.fiche-head {
  display: flex;
  align-items: center;
  gap: 14px;
}
.ring {
  display: inline-flex;
  flex: none;
  border-radius: 50%;
  box-shadow: 0 0 0 4px var(--surface), 0 0 0 7px var(--tint);
}
.who {
  flex: 1;
  min-width: 0;
}
.who h2 {
  margin: 0;
  font-size: 24px;
  font-weight: 900;
  line-height: 1.1;
}
.seen {
  display: flex;
  align-items: center;
  gap: 7px;
  margin: 4px 0 0;
  color: var(--text-soft);
  font-size: 14px;
  font-weight: 800;
}
.seen.online {
  color: var(--k-green-ink, #206b4a);
}
.seen.offline {
  color: var(--accent-orange-deep);
}
.seen .dot {
  flex: none;
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: var(--journal-online);
}
.kid-state {
  flex: none;
  padding: 4px 10px;
  border-radius: var(--radius-pill);
  background: var(--surface-muted);
  font-size: 13px;
  font-weight: 900;
}
.kid-state.tone-alert {
  background: color-mix(in srgb, var(--sos) 14%, var(--surface-card));
  color: var(--sos-deep);
}
.kid-state.tone-warn {
  background: var(--warning-bg);
  color: var(--warning-ink);
}
.kid-state.tone-ok {
  background: var(--k-green-soft, #e3f2e8);
  color: var(--k-green-ink, #206b4a);
}
.more {
  display: grid;
  flex: none;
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
.actions {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}
.act {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 48px;
  padding: 6px 10px;
  border-radius: 14px;
  background: var(--k-soft-fill, #ece6df);
  color: var(--k-ink, #1f2330);
  font-size: 15px;
  font-weight: 900;
  line-height: 1.2;
  text-align: center;
  text-decoration: none;
  overflow-wrap: anywhere;
}
.act.call {
  background: var(--k-green, #206b4a);
  color: #fff;
}
.act:hover {
  text-decoration: none;
}
.act:focus-visible {
  outline: var(--focus-ring);
  outline-offset: var(--focus-offset);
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
  border-radius: 16px;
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
/* « Sa journée » : la colonne de droite reprend le journal du jour (5 événements). */
.side > :deep(.today.today) {
  margin-top: 0;
  padding: 20px;
  border-radius: 22px;
}
.side > :deep(.today h2) {
  font-size: 17px;
  font-weight: 900;
}
.pair-card,
.receivers {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 18px 20px;
  color: var(--text);
  text-decoration: none;
}
.receivers:hover {
  text-decoration: none;
}
.receivers:focus-visible {
  outline: var(--focus-ring);
  outline-offset: var(--focus-offset);
}
.ghost {
  display: grid;
  flex: none;
  place-items: center;
  width: 52px;
  height: 52px;
  border: 3px dashed color-mix(in srgb, var(--ring) 60%, var(--surface));
  border-radius: 50%;
  color: var(--ring);
  font-size: 20px;
  font-weight: 900;
}
.pair-text {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-width: 0;
}
.pair-text strong {
  font-size: 17px;
  font-weight: 900;
}
.pair-text span {
  color: var(--k-soft, #464a55);
  font-size: 13px;
  font-weight: 700;
}
.qr-btn {
  flex: none;
  padding: 12px 16px;
  border-radius: 14px;
  background: var(--k-blue-soft, #e3ebfa);
  color: var(--k-blue-ink, #1f4fa3);
  font-size: 14px;
  font-weight: 900;
  text-decoration: none;
}
.qr-btn:focus-visible {
  outline: var(--focus-ring);
  outline-offset: var(--focus-offset);
}
.stack {
  display: flex;
  flex: none;
}
.stack > :deep(.avatar) {
  box-shadow: 0 0 0 3px var(--surface);
}
.stack > :deep(.avatar + .avatar) {
  margin-left: -8px;
}
.solo {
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
