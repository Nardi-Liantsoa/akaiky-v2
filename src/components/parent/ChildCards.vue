<script setup lang="ts">
import { colorToken, initial, tintToken } from '../../lib/avatar'
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import type { Child } from '../../api/children'
import { hasSilentAlert, type AlertKind } from '../../api/devices'
import { locale, useT } from '../../composables/useT'
import { severityRank, sortBySeverity } from '../../lib/childOrder'
import { lastSeen, statusLevel } from '../../lib/childStatus'
import { children, loadChildren, selectChild } from '../../store/children'
import { activeSosFor } from '../../store/sosAlerts'
import { canManage } from '../../store/family'
import ChildAvatar from './ChildAvatar.vue'
import PhoneStatus from './PhoneStatus.vue'
import ActivityStrip from './ActivityStrip.vue'
import DayChips from './DayChips.vue'
import { formatClock, formatDay } from '../../lib/format'
import type { PhoneReading } from '../../api/devices'
import { netOnline } from '../../lib/netOnline'
import { getPosition } from '../../api/location'
import BackOnlineToggle from './BackOnlineToggle.vue'
import { shortDuration } from '../../lib/sosTime'
import AppIcon from '../ui/AppIcon.vue'
import { phoneTone, type PhoneTone } from '../../lib/phoneTone'

// Enfants de la famille sur l'accueil (NAR-174) : une carte par enfant, empilées. La carte
// de l'enfant sélectionné est dépliée (« Aujourd'hui ») ; toucher une autre carte la
// sélectionne. « ⋯ » (gestionnaires) : modifier, téléphone, code parent.
// NAR-193 : cartes rangées par gravité (`sortBySeverity`) ; à partir de deux enfants,
// « Aujourd'hui » est replié sur chaque carte et s'ouvre à la demande ; une carte sans
// téléphone propose de le relier (gestionnaires) et n'a pas de journal.
// Sur ordinateur, l'accueil est DesktopHome (refonte web NAR-285).
const t = useT()
// Alertes ouvertes lues par PhoneStatus, par enfant (NAR-192) : la pastille en dépend, sans
// second chargement. Absentes ou null tant que l'état n'est pas lu, après un échec ou sans
// relevé : niveau inconnu, pastille réservée.
const alertsFor = reactive<Record<string, AlertKind[] | null>>({})
const batteryFor = reactive<Record<string, { pct: number | null, charging: boolean | null } | null>>({})
// Dernier relevé connu par enfant (NAR-311) : « Ce qu'on savait à 12:15 » et « Me prévenir quand il revient ».
const readingFor = reactive<Record<string, PhoneReading | null>>({})
const level = (c: Child) => statusLevel(c.phoneLastSeenAt, alertsFor[c.id] ?? null)
// SOS en cours non pris en charge (refonte NAR-265, maquette page 13) : pastille et anneau rouges,
// « Appeler Fy » et « Où est Fy ? » à la place des actions habituelles.
const sosOf = (c: Child) => activeSosFor(c.id)
// Canvas « Après » (accueil en SOS) : l'enfant en alerte reste en tête, réduit à son nom et « SOS en cours »
// (le bandeau porte Appeler et Voir l'alerte) ; les autres passent en retrait ; batterie, actualiser, relier
// et « Ajouter un enfant » disparaissent tant que l'alerte dure.
const anySos = computed(() => children.items.some((c) => !!sosOf(c)))
const retreatOf = (c: Child) => anySos.value && !sosOf(c)
// Maquette « Carte Rasoa » (NAR-289) : hors ligne = le téléphone ne répond plus (alerte « silence ») ;
// en ligne = tout va bien et un passage il y a moins de 20 minutes.
function silentOf(c: Child) { return hasSilentAlert(alertsFor[c.id]) }
// Canvas « Encore plus loin », board A (NAR-311) : téléphone du parent sans Internet. Rien ne disparaît :
// les dernières infos restent, grisées et datées, « non vérifié » au lieu d'un faux « en ligne ».
const offline = computed(() => !netOnline.value)
// Téléphone de l'enfant muet (et parent en ligne) : avatar gris, durée du silence, dernier état connu.
const mutedOf = (c: Child) => !offline.value && !sosOf(c) && silentOf(c)
const sameDay = (iso: string) => formatDay(iso, locale.value) === formatDay(now.value.toISOString(), locale.value)
// Revue « Cartes enfants » (page 2) : « Aucun signal depuis 15:16 » et une phrase selon la dernière batterie connue.
function silentTitle(c: Child) { return t.value.children.card.silent.title(formatClock(new Date(c.phoneLastSeenAt ?? ''))) }
function silentLine(c: Child) {
  const s = t.value.children.card.silent, pct = readingFor[c.id]?.batteryPct ?? batteryFor[c.id]?.pct ?? null
  return pct === null ? s.other : pct >= 80 ? s.full : pct < 20 ? s.low : s.other
}
// Dernière position connue du jour, pour « Sa journée » d'un téléphone muet (lue une fois quand il devient muet).
const positionAt = reactive<Record<string, string | null>>({})
async function loadPosition(id: string) {
  if (id in positionAt) return
  positionAt[id] = null
  const p = await getPosition(id).catch(() => null)
  const at = p?.position?.recordedAt ?? null
  positionAt[id] = at && sameDay(at) ? at : null
}
// Pastille de l'avatar (décision utilisateur du 11/12/2026) : l'état du téléphone, comme la ligne sous le prénom.
// SOS en cours : rouge ; batterie faible ou carte SIM absente : orange ; en ligne : vert ; muet, pas vu depuis
// 20 min, état pas encore lu ou parent sans Internet : gris.
function presenceTone(c: Child): PhoneTone {
  return phoneTone({ sos: !!sosOf(c), parentOffline: offline.value, alerts: alertsFor[c.id] ?? null, lastSeenAt: Date.parse(c.phoneLastSeenAt ?? '') || null, now: now.value.getTime(), batteryPct: batteryFor[c.id]?.pct ?? null, charging: batteryFor[c.id]?.charging ?? null })
}
// En ligne : vu depuis moins de 20 min et pas « ne répond plus ». Une batterie faible ou une carte SIM absente ne
// rend pas le téléphone hors ligne (bug du 11/12/2026 : « Téléphone hors ligne » affiché avec 11 % de batterie).
function onlineOf(c: Child) { return alertsFor[c.id] !== undefined && alertsFor[c.id] !== null && !silentOf(c) && !!c.phoneLastSeenAt && now.value.getTime() - Date.parse(c.phoneLastSeenAt) < 20 * 60_000 }
// Pas « en ligne » et état connu : la frise et la carte parlent de dernière connexion (jamais pendant le chargement).
function sinceText(c: Child) {
  const ms = now.value.getTime() - Date.parse(c.phoneLastSeenAt ?? '')
  return ms >= 86_400_000 ? t.value.children.desktop.days(Math.floor(ms / 86_400_000)) : shortDuration(ms, t.value)
}
// Ordre affiché : repart de celui déjà montré (gardé dans le store), un état inconnu garde
// sa place ; aux mêmes états, une relecture ne déplace rien.
// Focus clavier dans la liste : l'ordre affiché est gardé (une carte déplacée perdrait le
// focus, le DOM la réinsère) ; le tri reprend dès que le focus quitte la liste.
const holding = ref(false)
function onFocusIn(e: FocusEvent) {
  try { holding.value = e.target instanceof Element && e.target.matches(':focus-visible') } catch { holding.value = false }
}
function onFocusOut(e: FocusEvent) {
  const list = e.currentTarget as HTMLElement
  if (!(e.relatedTarget instanceof Node && list.contains(e.relatedTarget))) holding.value = false
}
const cards = computed(() => sortBySeverity(
  children.items,
  // SOS en cours (NAR-265) : la carte passe en tête, avant tout autre état.
  (c) => (holding.value ? null : sosOf(c) ? -1 : severityRank(c.phoneLastSeenAt, alertsFor[c.id] ?? null)),
  children.order
))
watch(() => cards.value.map((c) => c.id).join(','), () => { children.order = cards.value.map((c) => c.id) }, { immediate: true })
// Heure courante, relue chaque minute : « vu à … aujourd'hui » change de jour à minuit.
const now = ref(new Date())
// « Téléphone vu à … » relu chaque minute tant que l'accueil est ouvert (le téléphone
// passe toutes les minutes ; un retrait par un autre parent se voit aussi).
const timer = setInterval(() => {
  now.value = new Date()
  if (document.visibilityState === 'visible') void loadChildren(true)
}, 60_000)
// Retour au premier plan : relu tout de suite, sans attendre la minute suivante.
const onVisible = () => { if (document.visibilityState === 'visible') { now.value = new Date(); void loadChildren(true) } }
document.addEventListener('visibilitychange', onVisible)
onBeforeUnmount(() => { clearInterval(timer); document.removeEventListener('visibilitychange', onVisible) })
</script>

<template>
  <ul class="cards" @focusin="onFocusIn" @focusout="onFocusOut">
    <li v-for="c in cards" :key="c.id" class="card child" :class="[{ open: c.id === children.selectedId, unlinked: !c.phoneLastSeenAt, retreat: retreatOf(c) }, sosOf(c) ? 'level-sos' : level(c) && `level-${level(c)}`]">
      <!-- Canvas, board 01 (NAR-293) : anneau à sa couleur, l'état en une ligne, la batterie en petite pile. -->
      <div class="head">
        <!-- Revue « Zones » (L, 12/12/2026) : chaque zone ouvre ce qu'elle montre. Avatar et son crayon → Modifier ;
             prénom, état et chevron → Son téléphone. Contact : l'avatar sélectionne seulement. -->
        <component
          :is="canManage() ? RouterLink : 'button'" :type="canManage() ? undefined : 'button'" class="select"
          :tabindex="canManage() && c.phoneLastSeenAt ? undefined : -1" :aria-hidden="canManage() && c.phoneLastSeenAt ? undefined : 'true'" :aria-label="canManage() && c.phoneLastSeenAt ? t.children.card.editOf(c.firstName) : undefined"
          :to="canManage() ? { name: 'enfant', params: { id: c.id } } : undefined" @click="selectChild(c.id)"
        >
          <span class="avatar" :class="{ dashed: !c.phoneLastSeenAt }" :style="{ '--ring': colorToken(c.avatarColor), '--tint': tintToken(c.avatarColor) }">
            <ChildAvatar v-if="c.phoneLastSeenAt" :name="c.firstName" :color="c.avatarColor" :size="60" />
            <span v-else class="ghost">{{ initial(c.firstName) }}</span>
            <!-- Pastille d'état sur l'avatar, selon le téléphone ; crayon du gestionnaire à sa place sur une carte reliée. -->
            <span v-if="c.phoneLastSeenAt" class="presence" :class="[presenceTone(c), { top: canManage() }]" />
            <span v-if="c.phoneLastSeenAt && canManage()" class="edit-badge" aria-hidden="true"><AppIcon name="edit" :size="14" /></span>
          </span>
        </component>
        <RouterLink v-if="c.phoneLastSeenAt" class="who phone-zone" :to="{ name: 'telephone', params: { id: c.id } }" :aria-current="c.id === children.selectedId ? 'true' : undefined" @click="selectChild(c.id)">
          <h2 class="title"><span class="name">{{ c.firstName }}</span></h2>
          <span class="visually-hidden">{{ `${t.children.card.phoneOf(c.firstName)} : ` }}</span>
          <span v-if="sosOf(c)" class="pill alert"><span class="dot" aria-hidden="true" />{{ `${t.children.card.sos} · ${t.children.card.liveSos.toLocaleLowerCase()}` }}</span>
          <span v-else-if="offline" class="state stale">{{ t.homeStates.unverified(formatClock(new Date(c.phoneLastSeenAt))) }}</span>
          <span v-else-if="silentOf(c)" class="state offline" role="alert">{{ t.children.card.offlineFor(sinceText(c)) }}<span class="visually-hidden">{{ ` ${t.children.desktop.offlineHint(c.firstName)}` }}</span></span>
          <span v-else-if="onlineOf(c)" class="state online">{{ t.children.card.online }}</span>
          <span v-else class="status">{{ lastSeen(c.phoneLastSeenAt, t, locale, now) }}</span>
        </RouterLink>
        <div v-else class="who">
          <h2 class="title">
            <component
              :is="canManage() ? RouterLink : 'button'" :type="canManage() ? undefined : 'button'" class="name-link name" :to="canManage() ? { name: 'enfant', params: { id: c.id } } : undefined"
              :aria-current="c.id === children.selectedId ? 'true' : undefined" :aria-label="canManage() ? t.children.card.editOf(c.firstName) : undefined" @click="selectChild(c.id)"
            >{{ c.firstName }}</component>
          </h2>
          <span v-if="!anySos" class="segs" aria-hidden="true"><span class="on" /><span /><span /></span>
          <span class="status">{{ t.children.card.toLink }}</span>
        </div>
        <!-- Batterie : seulement quand elle est faible (sinon « Son téléphone » la montre). -->
        <RouterLink v-if="!anySos && c.phoneLastSeenAt && (batteryFor[c.id]?.pct ?? 100) < 20" class="pile low" :class="{ stale: offline }" :to="{ name: 'telephone', params: { id: c.id } }" :aria-label="`${t.children.card.battery(batteryFor[c.id]!.pct!)} · ${t.children.card.phoneOf(c.firstName)}`">
          <span class="cell" aria-hidden="true"><span :style="{ width: `${batteryFor[c.id]!.pct}%` }" /></span>
          <span aria-hidden="true">{{ batteryFor[c.id]!.pct }} %</span>
        </RouterLink>
        <RouterLink v-if="c.phoneLastSeenAt" class="chev" :to="{ name: 'telephone', params: { id: c.id } }" tabindex="-1" aria-hidden="true"><AppIcon name="chevron-right" :size="22" /></RouterLink>
        <RouterLink v-if="!anySos && !c.phoneLastSeenAt && canManage()" class="link-btn" :to="{ name: 'telephone', params: { id: c.id } }" :aria-label="t.children.card.pairOf(c.firstName)">{{ t.children.card.link }}</RouterLink>
      </div>
      <PhoneStatus
        v-if="c.phoneLastSeenAt && !anySos" :child-id="c.id" :name="c.firstName" :boxed="!!sosOf(c)" :layout="sosOf(c) ? 'line' : 'none'"
        :skip-silent="!sosOf(c) && silentOf(c)" skip-battery @alerts="alertsFor[c.id] = $event" @battery="batteryFor[c.id] = $event" @reading="readingFor[c.id] = $event"
      >
        <template #actions>
          <div class="body">
            <ActivityStrip v-if="!sosOf(c) && !mutedOf(c)" :child="c" :online="onlineOf(c) && !offline" :planned="offline" />
            <!-- Board A (NAR-311) : ce qu'on savait au dernier signal, daté. -->
            <!-- Revue « Cartes enfants » (page 2) : encadré pêche, l'heure du dernier signal et ce qu'on en déduit. -->
            <div v-if="mutedOf(c)" class="knew">
              <AppIcon name="alert-circle" :size="22" />
              <span class="k-text"><strong>{{ silentTitle(c) }}</strong><span>{{ silentLine(c) }}</span></span>
            </div>
            <div class="actions">
              <a v-if="c.phone" class="btn call" :href="`tel:${c.phone}`"><AppIcon name="phone" :size="18" />{{ t.children.card.callChild(c.firstName) }}</a>
              <RouterLink v-else-if="canManage()" class="btn call" :to="{ name: 'enfant', params: { id: c.id }, query: { focus: 'phone' } }" :aria-label="t.children.addPhoneToCall(c.firstName)"><AppIcon name="phone" :size="18" />{{ t.children.card.callChild(c.firstName) }}</RouterLink>
              <!-- Sans Internet, la position ne peut pas être demandée : seul « Appeler » reste (board A). -->
              <RouterLink v-if="!offline || sosOf(c)" class="btn soft" :to="{ name: 'position', params: { id: c.id } }"><AppIcon name="pin" :size="18" />{{ t.locate.menu(c.firstName) }}</RouterLink>
            </div>
            <p v-if="offline && c.phone" class="call-note center">{{ t.homeStates.callNoInternet }}</p>
            <!-- Décision utilisateur du 11/12/2026 : gardé sous les actions du téléphone muet (NAR-311). -->
            <BackOnlineToggle v-if="mutedOf(c)" :child-id="c.id" :watching="readingFor[c.id]?.backOnlineWatch ?? false" />
            <DayChips v-if="!sosOf(c)" :child-id="c.id" :pending="offline" :muted="mutedOf(c)" :position-at="mutedOf(c) ? (loadPosition(c.id), positionAt[c.id]) : null" />
          </div>
        </template>
      </PhoneStatus>
    </li>
    <li v-if="canManage() && !anySos">
      <RouterLink class="add" :to="{ name: 'enfant-nouveau' }"><AppIcon name="plus" :size="20" />{{ t.children.add }}</RouterLink>
    </li>
  </ul>
</template>

<style scoped>
/* Canvas, board 01 (NAR-293). */
.cards > li.card.child {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 16px;
  border-radius: 24px;
}
.cards > li.card.child.unlinked {
  padding: 14px 16px;
}
.head {
  display: flex;
  align-items: center;
  gap: 14px;
}
.head .who {
  flex: 1 1 auto;
}
.head .select {
  flex: none;
  width: auto;
}
.head .title {
  flex: none;
}
/* Revue « Zones » (L) : prénom, état et chevron = une seule zone vers « Son téléphone » ; avatar et crayon = Modifier. */
.phone-zone {
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 2px;
  min-width: 0;
  min-height: 56px;
  color: inherit;
  text-decoration: none;
}
.phone-zone .title {
  flex: none;
}
.chev {
  display: grid;
  flex: none;
  place-items: center;
  width: 32px;
  min-height: 48px;
  color: var(--ink-soft, #8a8f99);
  text-decoration: none;
}
.avatar {
  position: relative;
}
.edit-badge :deep(svg) {
  color: var(--text) !important;
}
.edit-badge {
  position: absolute;
  right: -4px;
  bottom: -4px;
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  border: 1px solid var(--line, #e2ddd4);
  border-radius: 50%;
  background: var(--surface-card, #fff);
  color: var(--text);
  box-shadow: 0 1px 3px rgb(0 0 0 / 12%);
}
/* Prénom (carte non reliée) : ouvre le profil. */
.name-link {
  /* Cible tactile de 48 px sans déplacer la carte. */
  display: inline-flex;
  align-items: center;
  min-width: 48px;
  min-height: 48px;
  margin-block: -10px;
}
.name-link,
.state-link {
  align-self: flex-start;
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  text-decoration: none;
  cursor: pointer;
}
.pile {
  text-decoration: none;
}
.title {
  flex: 1 1 auto;
  min-width: 0;
  margin: 0;
}
.select {
  display: flex;
  align-items: center;
  gap: 14px;
  width: 100%;
  text-decoration: none;
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.head .avatar {
  flex: none;
  padding: 0;
  border: 0;
  border-radius: 50%;
}
/* Revue « Cartes enfants » : pastille d'état en bas à droite de l'avatar, verte en ligne, grise sinon. */
.presence {
  position: absolute;
  right: -2px;
  bottom: -2px;
  width: 18px;
  height: 18px;
  border: 3px solid var(--surface);
  border-radius: 50%;
  background: #9aa0aa;
}
.presence.on {
  background: #2f9e64;
}
/* Gestionnaire : le crayon prend le coin du bas, la pastille d'état passe en haut. */
.presence.top {
  top: -2px;
  bottom: auto;
}
.presence.warn {
  background: var(--k-orange, #e07b39);
}
.presence.lost {
  background: var(--sos, #c7342b);
}
.presence.sos {
  background: var(--sos, #c7342b);
}
.head .avatar.dashed {
  box-shadow: none;
}
.ghost {
  display: grid;
  place-items: center;
  width: 52px;
  height: 52px;
  border: 3px dashed color-mix(in srgb, var(--ring) 60%, var(--k-card, #fff));
  border-radius: 50%;
  box-sizing: border-box;
  color: var(--ring);
  font-size: 22px;
  font-weight: 900;
}
.who {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.name {
  font-size: 24px;
  font-weight: 900;
  line-height: 1.1;
}
.unlinked .name {
  font-size: 18px;
}
.state {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 14px;
  font-weight: 800;
}
.state.online {
  color: var(--k-green-ink, #206b4a);
}
.state.online .dot {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: #2f9e64;
  animation: breathe 2s var(--courbe-entree, ease-out) infinite;
}
@keyframes breathe {
  0% { box-shadow: 0 0 0 0 rgb(47 158 100 / 0.5); }
  70%, 100% { box-shadow: 0 0 0 8px rgb(47 158 100 / 0); }
}
.status {
  color: var(--k-soft, #464a55);
  font-size: 13px;
  font-weight: 700;
}
.segs {
  display: flex;
  gap: 4px;
}
.segs span {
  width: 26px;
  height: 6px;
  border-radius: 999px;
  background: var(--k-blue-soft, #dde6f6);
}
.segs .on {
  background: #2e6fd1;
}
.pile {
  display: flex;
  flex: none;
  align-items: center;
  gap: 6px;
  align-self: flex-start;
  margin-top: 6px;
  color: var(--k-mute, #5b5f6b);
  font-size: 15px;
  font-weight: 900;
}
.cell {
  display: block;
  width: 30px;
  height: 16px;
  padding: 1px;
  border: 2px solid #8f8a80;
  border-radius: 4px;
  box-sizing: border-box;
}
.cell span {
  display: block;
  height: 100%;
  border-radius: 2px;
  background: #2f9e64;
}
.pile.low .cell span {
  background: var(--k-red, #c2412c);
}
.link-btn {
  display: grid;
  flex: none;
  place-items: center;
  min-height: 48px;
  padding: 0 14px;
  border-radius: 14px;
  background: var(--k-blue-soft, #e3ebfa);
  color: var(--k-blue-ink, #1f4fa3);
  font-size: 14px;
  font-weight: 900;
  text-decoration: none;
}
.body {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.actions .btn {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 52px;
  padding: 0 6px;
  letter-spacing: -0.01em;
  border: 0;
  border-radius: 16px;
  font-size: 15px;
  font-weight: 900;
  text-align: center;
  text-decoration: none;
}
.actions .call {
  background: var(--k-green, #206b4a);
  color: #fff;
}
.actions .soft {
  background: var(--k-soft-fill, #ece6df);
  color: var(--k-ink, #1f2330);
}
.actions {
  margin: var(--space-3) 0 var(--space-1);
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
  gap: var(--space-2);
}
.actions:empty {
  display: none;
}
/* Action secondaire teintée (maquette 01) : fond --accent-soft, encre --accent-deep (≥ 4.5:1). */
.btn-soft {
  background: var(--accent-soft);
  color: var(--accent-deep);
}
.cards {
  display: flex;
  flex-direction: column;
  gap: 12px;
  list-style: none;
  margin: 0;
  padding: 0;
}
.child {
  padding: 12px 12px 12px 16px;
  transition: box-shadow 0.15s;
}
/* Carte sélectionnée (NAR-192) : sans bord (maquette page 1, NAR-262) ; elle se distingue par « Aujourd'hui ». */
/* Plus de bordure jaune pour une alerte du téléphone (décision utilisateur du 11/12/2026) : la pastille de l'avatar suffit. */
/* Bordure rouge pour un SOS en cours seulement ; un téléphone qui ne répond plus garde sa pastille et
   son anneau rouges, sans bordure (demande utilisateur du 11/12/2026). */
.child.level-sos {
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--sos) 35%, transparent);
}
/* Canvas « Après » : « SOS en cours · position en direct » en texte rouge, sans fond. */
.child.level-sos .pill.alert {
  padding: 0;
  background: none;
  color: var(--sos-deep);
  font-size: var(--fs-small);
  white-space: normal;
}
.child.level-sos .pill.alert .dot {
  background: var(--sos);
}
/* Les autres enfants en retrait pendant l'alerte. */
.cards > li.card.child.retreat {
  padding: 12px 16px;
  background: color-mix(in srgb, var(--surface-card) 55%, transparent);
  box-shadow: none;
  opacity: 0.75;
}
.retreat .avatar {
  transform: scale(0.75);
  margin: -8px;
}
.retreat .name {
  color: var(--ink-soft);
}
/* Anneau autour de l'avatar (refonte NAR-265) : la couleur de l'état, détachée par un liseré blanc. */
.avatar {
  display: inline-flex;
  flex: none;
  padding: 2px;
  border: 3px solid transparent;
  border-radius: 50%;
}
.avatar.ring-ok {
  border-color: var(--call);
}
.avatar.ring-warn {
  border-color: var(--accent-yellow);
}
.avatar.ring-alert {
  border-color: var(--sos);
}
.avatar {
  position: relative;
}
.avatar.ring-offline {
  /* Injoignable (retours utilisateur du 11/12/2026) : l'anneau tourne comme un chargement, un arc orange sur
     un anneau pâle (maquette « Carte Rasoa ») ; seul l'anneau tourne, jamais l'initiale. */
  border-color: color-mix(in srgb, var(--ring, var(--accent-orange-deep)) 25%, transparent);
}
.avatar.ring-offline::before {
  position: absolute;
  inset: -3px;
  border: 3px solid transparent;
  border-top-color: var(--ring, var(--accent-orange-deep));
  border-left-color: var(--ring, var(--accent-orange-deep));
  border-radius: 50%;
  /* Chargement en continu tant que le téléphone est injoignable (décision utilisateur du 11/12/2026). */
  animation: reaching 1.6s linear infinite;
  content: '';
}
@keyframes reaching {
  to { transform: rotate(360deg); }
}
@media (prefers-reduced-motion: reduce) {
  .avatar.ring-offline::before {
    animation: none;
  }
}
.badge {
  position: absolute;
  right: -2px;
  bottom: -2px;
  display: grid;
  place-items: center;
  width: 18px;
  height: 18px;
  border: 2px solid var(--surface);
  border-radius: 50%;
}
.badge.online {
  background: var(--call);
}
/* Animation 1 (NAR-293) : halo qui s'élargit autour de la pastille « en ligne », 2 s en boucle. */
.badge.online {
  animation: presence-halo 2s var(--courbe-entree, ease-out) infinite;
}
@keyframes presence-halo {
  0% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--call) 55%, transparent); }
  70%, 100% { box-shadow: 0 0 0 12px color-mix(in srgb, var(--call) 0%, transparent); }
}

.badge.offline {
  background: var(--surface);
  color: var(--accent-orange-deep);
}
.state {
  display: flex;
  align-items: center;
  height: 22px;
  font-weight: 800;
}
.state.online {
  color: var(--call);
}
.state.offline {
  color: var(--k-orange, #b4500f);
}
.call-note {
  margin: calc(-1 * var(--space-1)) 0 0;
  color: var(--text-soft);
  font-size: var(--fs-small);
}
.duo {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
  gap: var(--space-2);
}
.duo-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  min-height: var(--tap);
  border-radius: var(--radius-sm);
  background: var(--surface-muted);
  color: var(--text);
  font-weight: 800;
  text-decoration: none;
}
.duo-btn .lock {
  color: var(--accent-orange-deep);
}
.duo-btn:focus-visible {
  outline: var(--focus-ring);
}
.dot {
  width: 8px;
  height: 8px;
  margin: 0 2px 0 4px;
  border-radius: 50%;
  background: currentColor;
}
/* Raccourcis (maquette page 1) : trois tuiles égales, icône de couleur au-dessus du libellé. */
.shortcuts {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(90px, 1fr));
  gap: var(--space-2);
  margin: var(--space-2) 0 var(--space-1);
}
.shortcut {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-height: 64px;
  padding: var(--space-2);
  border-radius: var(--radius-sm);
  background: var(--surface-muted);
  color: var(--text);
  font-size: var(--fs-small);
  font-weight: 800;
  text-align: center;
  text-decoration: none;
}
.shortcut:focus-visible {
  outline: 3px solid var(--accent);
  outline-offset: 2px;
}
.head {
  display: flex;
  align-items: center;
  gap: 8px;
}
.select {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 14px;
  min-height: 64px;
  padding: 0;
  border: 0;
  background: none;
  color: var(--text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.title {
  flex: 1;
  /* Peut rétrécir (360 px, polices Linux plus larges) : le crayon reste dans la carte. */
  min-width: 0;
  margin: 0;
  font: inherit;
}
.select {
  width: 100%;
}
.who {
  min-width: 0;
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.name {
  font-size: 1.35rem;
  font-weight: 900;
  overflow-wrap: break-word;
}
.name-line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 10px;
}
.status {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px 8px;
  margin-top: 2px;
  color: var(--text-soft);
  font-weight: 700;
  font-size: var(--fs-small);
}
.pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 10px 2px 6px;
  border-radius: var(--radius-pill);
  font-weight: 800;
  white-space: nowrap;
}
.pill.ok {
  background: var(--tint-mint);
  color: var(--call);
}
.pill.warn {
  background: var(--warning-bg);
  color: var(--warning-ink);
}
.pill.alert {
  background: color-mix(in srgb, var(--sos) 14%, var(--surface-card));
  color: var(--sos-deep);
}
.pill.none {
  background: var(--surface-muted);
  color: var(--ink-soft);
}
.pill.pending {
  visibility: hidden;
}
.seen {
  white-space: nowrap;
}
.no-phone {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  margin: var(--space-2) 0 var(--space-1);
}
.no-phone p {
  margin: 0;
  color: var(--text-soft);
}
.call,
.btn-soft {
  text-decoration: none;
}
.select:focus-visible,
.add:focus-visible {
  outline: 3px solid var(--accent);
  outline-offset: 2px;
}
.add {
  /* Lien simple centré (maquette page 1), plus de tuile en pointillés. */
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  min-height: var(--tap);
  border-radius: var(--radius-sm);
  color: var(--accent-deep);
  font-weight: 800;
  text-decoration: none;
}
.badge.unlinked {
  background: var(--surface);
  color: var(--text-soft);
}
.avatar.ring-unlinked {
  border-color: transparent;
}
/* Pas encore relié (retour utilisateur du 11/12/2026) : l'anneau en tirets tourne comme un chargement. */
.avatar.ring-unlinked::before {
  position: absolute;
  inset: -3px;
  border: 3px dashed var(--ring, var(--accent-yellow, #e0a526));
  border-radius: 50%;
  animation: reaching 8s linear infinite;
  content: '';
}
@media (prefers-reduced-motion: reduce) {
  .avatar.ring-unlinked::before {
    animation: none;
  }
}
.pill.unlinked {
  align-self: flex-start;
  font-size: 0.8rem;
  background: color-mix(in srgb, var(--accent-yellow, #e0a526) 18%, var(--surface));
  color: var(--warning-ink);
}
.pill.unlinked .dot {
  background: var(--accent-yellow, #e0a526);
}
.edit {
  /* Même place sur toutes les cartes (retour utilisateur du 11/12/2026) : en haut à droite, au niveau du prénom. */
  align-self: flex-start;
  margin-top: var(--space-1);
  display: grid;
  flex: none;
  place-items: center;
  width: var(--tap);
  height: var(--tap);
  border: 1px solid color-mix(in srgb, var(--accent) 25%, transparent);
  border-radius: 50%;
  background: color-mix(in srgb, var(--accent) 10%, var(--surface));
  color: var(--accent-deep);
}
.edit:focus-visible {
  outline: var(--focus-ring);
}
.pair-box {
  display: grid;
  gap: var(--space-3);
  padding: var(--space-3) var(--space-4);
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--accent) 8%, var(--surface));
}
.pair-lead {
  display: flex;
  align-items: center;
  gap: var(--space-3);
}
.pair-lead p {
  margin: 0;
}
.pair-phone {
  flex: none;
  width: 48px;
  height: 56px;
}
.pair-phone rect:first-child {
  fill: var(--surface);
  stroke: var(--accent-deep);
  stroke-width: 3;
}
.pair-phone .q {
  fill: var(--accent);
}
.pair-phone .o {
  fill: var(--accent-orange-deep);
}
.pair-phone .b {
  fill: var(--icon-call, #4a78c2);
}
.pair-phone .w {
  fill: none;
  stroke: color-mix(in srgb, var(--accent) 45%, transparent);
  stroke-width: 2.5;
  stroke-linecap: round;
}
.pair-steps {
  display: flex;
  /* Écran étroit (polices Linux plus larges, 360 px) : « 5 min » passe à la ligne plutôt que de déborder. */
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}
.pair-steps ol {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.pair-steps li {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 6px 2px 2px;
  white-space: nowrap;
  border-radius: 999px;
  background: var(--surface);
  font-size: 0.75rem;
  font-weight: 800;
}
/* Trait entre deux étapes (maquette). */
.pair-steps li + li::before {
  width: 6px;
  height: 2px;
  margin: 0 2px 0 -6px;
  background: color-mix(in srgb, var(--accent) 35%, transparent);
  content: '';
}
.pair-steps .n {
  display: grid;
  place-items: center;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: var(--accent-deep);
  color: var(--surface);
  font-size: 0.75rem;
}
.pair-time {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: none;
  font-size: 0.75rem;
  font-weight: 800;
}
.pair-btn {
  justify-content: center;
}
/* Textes malgaches plus longs (board C, NAR-311) : le bouton « Ampifandraiso » passe sous le prénom plutôt que
   de couper un mot ; un état long passe à la ligne. */
.head {
  flex-wrap: wrap;
}
.title {
  flex: 1 1 180px;
}
.link-btn {
  margin-left: auto;
}
.status {
  overflow-wrap: break-word;
}
/* Canvas « Encore plus loin », board A (NAR-311). */
.head .avatar.muted {
  box-shadow: 0 0 0 4px var(--surface), 0 0 0 7px #e6dccf;
  filter: grayscale(1);
}
.state.stale {
  color: #6f6a62;
  font-size: 13px;
}
.pile.stale {
  filter: grayscale(1);
  color: #8f8a80;
}
.knew {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 16px;
  border-radius: 18px;
  background: var(--k-peach-soft, #fdf0e6);
  color: var(--k-brown, #6b4a3a);
}
.knew > :deep(svg) {
  flex: none;
  color: var(--k-orange, #b4500f) !important;
}
.k-text {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.k-text strong {
  color: var(--k-ink, #1f2330);
}
.knew strong {
  font-size: 15px;
  font-weight: 900;
}
.knew span {
  font-size: 13px;
  font-weight: 700;
  line-height: 1.4;
}
.call-note.center {
  margin: 0;
  color: #5b5f6b;
  font-size: 12px;
  font-weight: 700;
  text-align: center;
}
</style>
<style>
/* Icônes des boutons de la carte (revue « Cartes enfants ») : couleur du texte du bouton. */
.cards .actions .btn svg {
  flex: none;
  color: inherit !important;
}
</style>
