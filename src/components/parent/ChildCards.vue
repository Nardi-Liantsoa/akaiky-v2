<script setup lang="ts">
import { colorToken } from '../../lib/avatar'
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import type { Child } from '../../api/children'
import type { AlertKind } from '../../api/devices'
import { locale, useT } from '../../composables/useT'
import { severityRank, sortBySeverity } from '../../lib/childOrder'
import { lastSeen, LEVEL_ICON, statusLevel } from '../../lib/childStatus'
import { children, loadChildren, selectChild } from '../../store/children'
import { activeSosFor } from '../../store/sosAlerts'
import { canManage } from '../../store/family'
import ChildAvatar from './ChildAvatar.vue'
import PhoneStatus from './PhoneStatus.vue'
import LastPositionCard from './LastPositionCard.vue'
import ActivityStrip from './ActivityStrip.vue'
import PhoneLinkCard from './PhoneLinkCard.vue'
import RecentActivity from './RecentActivity.vue'
import { formatClock, formatDay, relativeTime } from '../../lib/format'
import { shortDuration } from '../../lib/sosTime'
import AppButton from '../ui/AppButton.vue'
import AppIcon from '../ui/AppIcon.vue'

// Enfants de la famille sur l'accueil (NAR-174) : une carte par enfant, empilées. La carte
// de l'enfant sélectionné est dépliée (« Aujourd'hui ») ; toucher une autre carte la
// sélectionne. « ⋯ » (gestionnaires) : modifier, téléphone, code parent.
// NAR-193 : cartes rangées par gravité (`sortBySeverity`) ; à partir de deux enfants,
// « Aujourd'hui » est replié sur chaque carte et s'ouvre à la demande ; une carte sans
// téléphone propose de le relier (gestionnaires) et n'a pas de journal.
// Sur ordinateur, l'accueil est DesktopHome (refonte web NAR-285).
const t = useT()
const router = useRouter()
// Alertes ouvertes lues par PhoneStatus, par enfant (NAR-192) : la pastille en dépend, sans
// second chargement. Absentes ou null tant que l'état n'est pas lu, après un échec ou sans
// relevé : niveau inconnu, pastille réservée.
const alertsFor = reactive<Record<string, AlertKind[] | null>>({})
const level = (c: Child) => statusLevel(c.phoneLastSeenAt, alertsFor[c.id] ?? null)
// SOS en cours non pris en charge (refonte NAR-265, maquette page 13) : pastille et anneau rouges,
// « Appeler Fy » et « Où est Fy ? » à la place des actions habituelles.
const sosOf = (c: Child) => activeSosFor(c.id)
// Anneau autour de l'avatar (maquette) : vert en sécurité, jaune à vérifier, rouge (ne répond plus, SOS).
const ring = (c: Child) => (sosOf(c) ? 'alert' : !c.phoneLastSeenAt ? 'unlinked' : silentOf(c) ? 'offline' : level(c) ?? 'none')
// Maquette « Carte Rasoa » (NAR-289) : hors ligne = le téléphone ne répond plus (alerte « silence ») ;
// en ligne = tout va bien et un passage il y a moins de 20 minutes.
function silentOf(c: Child) { return !!alertsFor[c.id]?.includes('silent') }
function onlineOf(c: Child) { return level(c) === 'ok' && !!c.phoneLastSeenAt && now.value.getTime() - Date.parse(c.phoneLastSeenAt) < 20 * 60_000 }
// Pas « en ligne » et état connu : la frise et la carte parlent de dernière connexion (jamais pendant le chargement).
function staleOf(c: Child) { return level(c) !== null && !onlineOf(c) }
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
    <li v-for="c in cards" :key="c.id" class="card child" :class="[{ open: c.id === children.selectedId }, sosOf(c) ? 'level-sos' : level(c) && `level-${level(c)}`]">
      <div class="head">
        <!-- Prénom en titre (navigation par titres) ; enfant affiché : aria-current. -->
        <h2 class="title">
          <button
            type="button" class="select" :aria-current="c.id === children.selectedId ? 'true' : undefined"
            @click="selectChild(c.id)"
          >
            <!-- Anneaux animés (hors ligne, pas relié) de la couleur de l'avatar (retour utilisateur du 11/12/2026). -->
            <span class="avatar" :class="`ring-${ring(c)}`" :style="{ '--ring': colorToken(c.avatarColor) }">
              <ChildAvatar :name="c.firstName" :color="c.avatarColor" :size="52" />
              <!-- Maquette « Carte Rasoa » (NAR-289) : point vert en ligne, réseau barré hors ligne. -->
              <span v-if="!sosOf(c) && onlineOf(c)" class="badge online" aria-hidden="true" />
              <span v-else-if="!sosOf(c) && silentOf(c)" class="badge offline" aria-hidden="true"><AppIcon name="signal-off" :size="12" /></span>
              <span v-else-if="!c.phoneLastSeenAt" class="badge unlinked" aria-hidden="true"><AppIcon name="smartphone" :size="12" /></span>
            </span>
            <span class="who">
              <!-- Prénom et pastille sur une ligne, puis « vu à … » (maquette page 1, NAR-262).
                   Sans téléphone : « Téléphone pas encore relié » en texte simple. -->
              <span class="name-line">
                <span class="name">{{ c.firstName }}</span>
                <template v-if="c.phoneLastSeenAt && !(!sosOf(c) && (onlineOf(c) || silentOf(c) || level(c) === null))">
                  <span v-if="sosOf(c)" class="pill alert"><span class="dot" aria-hidden="true" />{{ t.children.card.sos }}</span>
                  <span v-else-if="level(c)" class="pill" :class="level(c)">
                    <AppIcon v-if="level(c) !== 'ok'" :name="LEVEL_ICON[level(c) ?? 'none']" :size="16" /><span v-else class="dot" aria-hidden="true" />{{ t.children.levels[level(c) ?? 'none'] }}
                  </span>
                  <!-- Niveau pas encore lu : place de « En sécurité » gardée, rien n'est annoncé. -->
                  <span v-else class="pill ok pending" aria-hidden="true"><span class="dot" />{{ t.children.levels.ok }}</span>
                </template>
              </span>
              <!-- Maquette « Carte Relier le téléphone » (NAR-289) : pastille ambre. -->
              <span v-if="!c.phoneLastSeenAt" class="pill unlinked"><span class="dot" aria-hidden="true" />{{ t.children.card.notLinked }}</span>
              <!-- En ligne / hors ligne (NAR-289) : l'état sous le prénom, puis le dernier passage. -->
              <template v-else-if="!sosOf(c) && silentOf(c)">
                <span class="state offline" role="alert">{{ t.children.card.offlineFor(sinceText(c)) }}<span class="visually-hidden">{{ ` ${t.children.desktop.offlineHint(c.firstName)}` }}</span></span>
                <span class="status">{{ t.children.card.seenLong(formatDay(c.phoneLastSeenAt, locale), formatClock(new Date(c.phoneLastSeenAt))) }}</span>
              </template>
              <!-- État pas encore lu : la ligne de l'état est réservée (la carte ne bouge pas à son arrivée). -->
              <template v-else-if="!sosOf(c) && level(c) === null">
                <span class="state pending" aria-hidden="true">&nbsp;</span>
                <span class="status">{{ lastSeen(c.phoneLastSeenAt, t, locale, now) }}</span>
              </template>
              <template v-else-if="!sosOf(c) && onlineOf(c)">
                <span class="state online"><span class="dot" aria-hidden="true" />{{ t.children.card.online }}</span>
                <span class="status">{{ t.children.card.activeAgo(relativeTime(c.phoneLastSeenAt, t, locale, now)) }}</span>
              </template>
              <span v-else class="status"><span class="seen">{{ sosOf(c) ? t.children.card.liveSos : lastSeen(c.phoneLastSeenAt, t, locale, now) }}</span></span>
            </span>
          </button>
        </h2>
        <!-- Menu : gestionnaires, et tout membre dès qu'un téléphone est relié (« Où est … ? », NAR-205). -->
        <!-- Crayon « Modifier le profil » (gestionnaires) sur toutes les cartes : le menu « ⋯ » est retiré du téléphone
             (retour utilisateur du 11/12/2026) ; le journal est dans « Tout voir », le téléphone dans Réglages. -->
        <RouterLink v-if="canManage()" class="edit" :to="{ name: 'enfant', params: { id: c.id } }" :aria-label="t.children.card.editOf(c.firstName)">
          <AppIcon name="edit" :size="20" />
        </RouterLink>
      </div>
      <!-- Bandeau d'alerte, puis Appeler et Message, puis pastilles du téléphone (maquette 01,
           NAR-227) ; « Aujourd'hui · N appels, N bloqués › » ouvre le journal de l'enfant. -->
      <PhoneStatus
        v-if="c.phoneLastSeenAt" :child-id="c.id" :name="c.firstName" :boxed="!!sosOf(c)" :layout="sosOf(c) ? 'line' : silentOf(c) ? 'none' : 'tiles'"
        :skip-silent="!sosOf(c) && silentOf(c)" @alerts="alertsFor[c.id] = $event"
      >
        <template #actions>
          <!-- Sans numéro, « Appeler » mène à sa saisie (gestionnaires) : jamais un bouton sans effet. -->
          <div class="actions">
            <a v-if="c.phone" class="btn call" :href="`tel:${c.phone}`" :aria-label="t.children.callChild(c.firstName)">
              <AppIcon name="call" :size="20" />{{ sosOf(c) ? t.children.card.callChild(c.firstName) : t.children.call }}
            </a>
            <RouterLink
              v-else-if="canManage()" class="btn call" :to="{ name: 'enfant', params: { id: c.id }, query: { focus: 'phone' } }"
              :aria-label="t.children.addPhoneToCall(c.firstName)"
            >
              <AppIcon name="call" :size="20" />{{ t.children.call }}
            </RouterLink>
            <!-- SOS en cours : « Où est Fy ? » remplace « Message » (maquette page 13). -->
            <RouterLink v-if="sosOf(c)" class="btn btn-soft" :to="{ name: 'position', params: { id: c.id } }">
              <AppIcon name="pin" :size="20" />{{ t.locate.menu(c.firstName) }}
            </RouterLink>
            <RouterLink
              v-else class="btn btn-soft" :to="{ name: 'journal', query: { kind: 'messages' } }"
              :aria-label="t.children.messageChild(c.firstName)" @click="selectChild(c.id)"
            >
              <AppIcon name="mail" :size="20" />{{ t.children.message }}
            </RouterLink>
          </div>
          <p v-if="!sosOf(c) && silentOf(c)" class="call-note">{{ t.children.card.callMayFail }}</p>
          <!-- Activités en cours (plages horaires), lien vers les plages ; grisées hors ligne. -->
          <ActivityStrip v-if="!sosOf(c) && c.phoneLastSeenAt" :child="c" :online="onlineOf(c)" />
          <!-- Maquette « Carte Rasoa » (NAR-289) : la dernière position, puis Code parent et Réglages, puis la frise ;
               pas pendant un SOS. -->
          <template v-if="!sosOf(c)">
            <LastPositionCard :child="c" :offline="staleOf(c)" />
            <!-- Téléphone et 12 derniers jours dans une même carte, sous la carte (retours utilisateur du 11/12/2026). -->
            <PhoneLinkCard :child="c" :now="now" :can-open="canManage()" />
            <nav class="duo" :aria-label="t.children.card.shortcuts(c.firstName)">
              <RouterLink v-if="canManage()" class="duo-btn" :to="{ name: 'reglages-code-parent' }" @click="selectChild(c.id)">
                <AppIcon name="lock" :size="20" class="lock" />{{ t.children.parentCode }}
              </RouterLink>
              <!-- Réglages : ouvert à tout membre (l'onglet l'est ; un contact y lit sans modifier). -->
              <RouterLink class="duo-btn" :to="{ name: 'reglages' }" @click="selectChild(c.id)">
                <AppIcon name="cog" :size="20" />{{ t.children.card.settings }}
              </RouterLink>
            </nav>
            <RecentActivity :child-id="c.id" :offline="staleOf(c)" :last-seen-at="c.phoneLastSeenAt" :now="now" />
          </template>
        </template>
      </PhoneStatus>
      <!-- Aucun téléphone (NAR-193, maquette 01) : texte pour tous, « Relier le téléphone » pour les gestionnaires. -->
      <div v-if="!c.phoneLastSeenAt" class="no-phone">
        <!-- Encadré : téléphone dessiné, pourquoi relier (en gras ce qu'on y gagne), les trois étapes, 5 min. -->
        <div class="pair-box">
          <div class="pair-lead">
            <svg class="pair-phone" viewBox="0 0 56 64" aria-hidden="true">
              <rect x="6" y="2" width="34" height="58" rx="6" />
              <rect x="13" y="12" width="7" height="7" rx="1.5" class="q" /><rect x="24" y="12" width="7" height="7" rx="1.5" class="q" />
              <rect x="13" y="23" width="7" height="7" rx="1.5" class="q" /><rect x="25" y="25" width="3" height="3" class="o" /><rect x="29" y="25" width="3" height="3" class="b" />
              <path d="M44 20 q5 6 0 12 M48 16 q9 10 0 20" class="w" />
            </svg>
            <p>{{ t.children.card.pairLeadA }}<strong>{{ t.children.card.pairCall }}</strong>{{ t.children.card.pairLeadB }}<strong>{{ t.children.card.pairAlerts }}</strong>{{ t.children.card.pairLeadC }}</p>
          </div>
          <div class="pair-steps">
            <ol>
              <li v-for="(s, i) in t.children.card.pairSteps" :key="s"><span class="n" aria-hidden="true">{{ i + 1 }}</span>{{ s }}</li>
            </ol>
            <span class="pair-time"><AppIcon name="clock" :size="16" />{{ t.children.card.pairTime }}</span>
          </div>
        </div>
        <AppButton v-if="canManage()" block class="pair-btn" @click="router.push({ name: 'telephone', params: { id: c.id } })">
          <AppIcon name="qr" :size="22" />{{ t.children.card.pairOf(c.firstName) }}<AppIcon name="chevron-right" :size="20" />
        </AppButton>
        <!-- Numéro connu sans téléphone relié (cas absent de la maquette) : l'appel reste possible, en secondaire. -->
        <a v-if="c.phone" class="btn btn-block btn-ghost call" :href="`tel:${c.phone}`" :aria-label="t.children.callChild(c.firstName)">
          <AppIcon name="call" :size="20" />{{ t.children.call }}
        </a>
      </div>
    </li>
    <li v-if="canManage()">
      <RouterLink class="add" :to="{ name: 'enfant-nouveau' }"><AppIcon name="plus" :size="20" />{{ t.children.add }}</RouterLink>
    </li>
  </ul>
</template>

<style scoped>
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
/* Bord de la couleur de l'alerte (maquette 01, NAR-227) : à vérifier en jaune, ne répond plus en rouge. */
.child.level-warn {
  box-shadow: 0 0 0 2px var(--accent-yellow);
}
/* Bordure rouge pour un SOS en cours seulement ; un téléphone qui ne répond plus garde sa pastille et
   son anneau rouges, sans bordure (demande utilisateur du 11/12/2026). */
.child.level-sos {
  box-shadow: 0 0 0 2px var(--sos);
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
  color: var(--accent-orange-deep);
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
  overflow-wrap: anywhere;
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
</style>
