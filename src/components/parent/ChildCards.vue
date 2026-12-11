<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import type { Child } from '../../api/children'
import type { AlertKind } from '../../api/devices'
import { locale, useT } from '../../composables/useT'
import { severityRank, sortBySeverity } from '../../lib/childOrder'
import { lastSeen, LEVEL_ICON, statusLevel } from '../../lib/childStatus'
import { children, loadChildren, selectChild } from '../../store/children'
import { activeSosFor } from '../../store/sosAlerts'
import ChildDesktopTiles from './ChildDesktopTiles.vue'
import { canManage } from '../../store/family'
import ChildAvatar from './ChildAvatar.vue'
import ChildMenu from './ChildMenu.vue'
import PhoneStatus from './PhoneStatus.vue'
import TodaySummary from './TodaySummary.vue'
import AppButton from '../ui/AppButton.vue'
import AppIcon from '../ui/AppIcon.vue'

// Enfants de la famille sur l'accueil (NAR-174) : une carte par enfant, empilées. La carte
// de l'enfant sélectionné est dépliée (« Aujourd'hui ») ; toucher une autre carte la
// sélectionne. « ⋯ » (gestionnaires) : modifier, téléphone, code parent.
// NAR-193 : cartes rangées par gravité (`sortBySeverity`) ; à partir de deux enfants,
// « Aujourd'hui » est replié sur chaque carte et s'ouvre à la demande ; une carte sans
// téléphone propose de le relier (gestionnaires) et n'a pas de journal.
// addInHeader : « + Ajouter un enfant » est dans l'en-tête de la page (ordinateur, maquette 02) ;
// la tuile en pointillés de fin de liste n'est pas répétée.
// asideId : enfant dont le journal du jour est dans la colonne de droite (ordinateur) ; sa ligne « Aujourd'hui » est masquée.
defineProps<{ addInHeader?: boolean, asideId?: string | null }>()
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
const ring = (c: Child) => (sosOf(c) ? 'alert' : level(c) ?? 'none')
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
const menuFor = ref<Child | null>(null)
const menuOpener = ref<HTMLElement | null>(null)
function openMenu(c: Child, e: MouseEvent) {
  menuOpener.value = e.currentTarget instanceof HTMLElement ? e.currentTarget : null
  menuFor.value = c
}
// Sous-titre du menu (maquette page 32) : l'état de l'enfant, puis son dernier passage.
const menuSubtitle = computed(() => {
  const c = menuFor.value
  if (!c) return ''
  if (!c.phoneLastSeenAt) return t.value.children.card.notLinked
  const state = sosOf(c) ? t.value.children.card.sos : level(c) ? t.value.children.levels[level(c) ?? 'none'] : ''
  return [state, lastSeen(c.phoneLastSeenAt, t.value, locale.value, now.value)].filter(Boolean).join(' · ')
})
// Enfant retiré entre-temps (relecture) : son menu se ferme, jamais d'action sur un autre.
watch(() => children.items, (items) => { if (menuFor.value && !items.some((c) => c.id === menuFor.value?.id)) menuFor.value = null })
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
  <ul class="cards" :class="{ wide: addInHeader }" @focusin="onFocusIn" @focusout="onFocusOut">
    <li v-for="c in cards" :key="c.id" class="card child" :class="[{ open: c.id === children.selectedId }, sosOf(c) ? 'level-alert' : level(c) && `level-${level(c)}`]">
      <div class="head">
        <!-- Prénom en titre (navigation par titres) ; enfant affiché : aria-current. -->
        <h2 class="title">
          <button
            type="button" class="select" :aria-current="c.id === children.selectedId ? 'true' : undefined"
            @click="selectChild(c.id)"
          >
            <span class="avatar" :class="`ring-${ring(c)}`"><ChildAvatar :name="c.firstName" :color="c.avatarColor" :size="52" /></span>
            <span class="who">
              <!-- Prénom et pastille sur une ligne, puis « vu à … » (maquette page 1, NAR-262).
                   Sans téléphone : « Téléphone pas encore relié » en texte simple. -->
              <span class="name-line">
                <span class="name">{{ c.firstName }}</span>
                <template v-if="c.phoneLastSeenAt">
                  <span v-if="sosOf(c)" class="pill alert"><span class="dot" aria-hidden="true" />{{ t.children.card.sos }}</span>
                  <span v-else-if="level(c)" class="pill" :class="level(c)">
                    <AppIcon v-if="level(c) !== 'ok'" :name="LEVEL_ICON[level(c) ?? 'none']" :size="16" /><span v-else class="dot" aria-hidden="true" />{{ t.children.levels[level(c) ?? 'none'] }}
                  </span>
                  <!-- Niveau pas encore lu : place de « En sécurité » gardée, rien n'est annoncé. -->
                  <span v-else class="pill ok pending" aria-hidden="true"><span class="dot" />{{ t.children.levels.ok }}</span>
                </template>
              </span>
              <span v-if="!c.phoneLastSeenAt" class="status">{{ t.children.card.notLinked }}</span>
              <span v-else class="status"><span class="seen">{{ sosOf(c) ? t.children.card.liveSos : lastSeen(c.phoneLastSeenAt, t, locale, now) }}</span></span>
            </span>
          </button>
        </h2>
        <!-- Menu : gestionnaires, et tout membre dès qu'un téléphone est relié (« Où est … ? », NAR-205). -->
        <button v-if="canManage() || c.phoneLastSeenAt" type="button" class="more" :aria-label="t.children.actions(c.firstName)" @click="openMenu(c, $event)">
          <AppIcon name="more" :size="22" />
        </button>
      </div>
      <!-- Bandeau d'alerte, puis Appeler et Message, puis pastilles du téléphone (maquette 01,
           NAR-227) ; « Aujourd'hui · N appels, N bloqués › » ouvre le journal de l'enfant. -->
      <PhoneStatus v-if="c.phoneLastSeenAt" :child-id="c.id" :name="c.firstName" @alerts="alertsFor[c.id] = $event">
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
          <!-- Raccourcis (maquette page 1) : Où est Fy ?, Code parent, Réglages ; pas pendant un SOS. -->
          <!-- Ordinateur (NAR-271, PDF page 5) : tuiles et raccourcis élargis. -->
          <ChildDesktopTiles v-if="addInHeader && !sosOf(c)" :child="c" />
          <nav v-else-if="!sosOf(c)" class="shortcuts" :aria-label="t.children.card.shortcuts(c.firstName)">
            <RouterLink class="shortcut" :to="{ name: 'position', params: { id: c.id } }">
              <AppIcon name="pin" :size="22" /><span>{{ t.locate.menu(c.firstName) }}</span>
            </RouterLink>
            <RouterLink v-if="canManage()" class="shortcut" :to="{ name: 'reglages-code-parent' }" @click="selectChild(c.id)">
              <AppIcon name="lock" :size="22" /><span>{{ t.children.parentCode }}</span>
            </RouterLink>
            <!-- Réglages : ouvert à tout membre (l'onglet l'est ; un contact y lit sans modifier). -->
            <RouterLink class="shortcut" :to="{ name: 'reglages' }" @click="selectChild(c.id)">
              <AppIcon name="sliders" :size="22" /><span>{{ t.children.card.settings }}</span>
            </RouterLink>
          </nav>
        </template>
      </PhoneStatus>
      <!-- Ordinateur : l'enfant affiché a son journal du jour dans la colonne de droite (PDF page 5). -->
      <TodaySummary v-if="c.phoneLastSeenAt && !sosOf(c) && c.id !== asideId" :child-id="c.id" />
      <!-- Aucun téléphone (NAR-193, maquette 01) : texte pour tous, « Relier le téléphone » pour les gestionnaires. -->
      <div v-if="!c.phoneLastSeenAt" class="no-phone">
        <p>{{ t.children.noPhoneYet(c.firstName) }}</p>
        <AppButton v-if="canManage()" :block="!addInHeader" @click="router.push({ name: 'telephone', params: { id: c.id } })">
          <AppIcon name="qr" :size="22" />{{ t.children.card.pairOf(c.firstName) }}
        </AppButton>
        <!-- Numéro connu sans téléphone relié (cas absent de la maquette) : l'appel reste possible, en secondaire. -->
        <a v-if="c.phone" class="btn btn-block btn-ghost call" :href="`tel:${c.phone}`" :aria-label="t.children.callChild(c.firstName)">
          <AppIcon name="call" :size="20" />{{ t.children.call }}
        </a>
      </div>
    </li>
    <li v-if="canManage() && !addInHeader">
      <RouterLink class="add" :to="{ name: 'enfant-nouveau' }"><AppIcon name="plus" :size="20" />{{ t.children.add }}</RouterLink>
    </li>
  </ul>
  <ChildMenu v-if="menuFor" :child="menuFor" :opener="menuOpener" :subtitle="menuSubtitle" @close="menuFor = null" />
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
.child.level-alert {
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
.more:hover {
  background: var(--surface-muted);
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
  margin: 0;
  font: inherit;
}
.select {
  width: 100%;
}
.who {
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
.more {
  flex: none;
  width: var(--tap);
  height: var(--tap);
  /* « ⋯ » discret (maquette 01) : sans contour, fond au survol seulement. */
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--text-soft);
  font: inherit;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  cursor: pointer;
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
.more:focus-visible,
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
.wide .no-phone {
  flex-direction: row;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) var(--space-3);
}
.wide .no-phone p {
  flex: 1 1 260px;
  margin: 0;
}
.wide .no-phone .call {
  width: auto;
}
</style>
