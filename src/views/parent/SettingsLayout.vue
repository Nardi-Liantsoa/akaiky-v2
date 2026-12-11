<script setup lang="ts">
import { computed, onMounted, provide, ref, watch } from 'vue'
import { RouterLink, RouterView, useRoute, useRouter } from 'vue-router'
import LoadError from '../../components/family/LoadError.vue'
import ChildSwitcher from '../../components/parent/ChildSwitcher.vue'
import BackLink from '../../components/ui/BackLink.vue'
import StatusBlock from '../../components/ui/StatusBlock.vue'
import { DESKTOP, useMediaQuery } from '../../composables/useMediaQuery'
import { useT } from '../../composables/useT'
import SettingsView from './SettingsView.vue'
import { sectionTitle, SETTINGS_SECTIONS } from '../../lib/settingsSections'
import { children, loadChildren, selectChild, selectedChild } from '../../store/children'
import { accentToken, initial, tintToken } from '../../lib/avatar'
import { formatLongDate } from '../../lib/format'
import { locale } from '../../composables/useT'
import { loadContacts } from '../../store/contacts'
import { getSchedules, type Schedule } from '../../api/schedules'
import { activeWindow } from '../../lib/schedule'
import { TZ } from '../../lib/format'
import { plageTitle } from '../../lib/plageTitle'
import { canManage, family, loadFamily } from '../../store/family'
import { useChildSlide } from '../../composables/useChildSlide'

// Cadre de Réglages (NAR-185), commun au résumé et aux pages de section : enfant affiché
// (sélecteur en haut, même sélection partout), un seul bloc de chargement pour la famille
// puis les enfants, contacts de l'enfant (résumé, section Contacts, alerte des plages).
const t = useT()
const route = useRoute()
const router = useRouter()
// Ordinateur (NAR-223, maquette 05) : maître/détail. La liste des sections reste montée à
// gauche (rien n'est relu en changeant de section), la section ouverte à droite ; chaque
// section garde son adresse. « Réglages » seul ouvre la première section, sans entrée
// d'historique de plus. Téléphone et tablette : une page par section, comme avant.
const desktop = useMediaQuery(DESKTOP)
const todayLine = computed(() => { const d = formatLongDate(new Date(), locale.value); return d.charAt(0).toLocaleUpperCase() + d.slice(1) })
// Glisser à gauche ou à droite sur le résumé change d'enfant (board 24) ; jamais dans une section.
let startX = 0, startY = 0
function onTouchStart(e: TouchEvent) { startX = e.touches[0].clientX; startY = e.touches[0].clientY }
function onTouchEnd(e: TouchEvent) {
  if (section.value || children.items.length < 2) return
  const dx = e.changedTouches[0].clientX - startX, dy = e.changedTouches[0].clientY - startY
  if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.5) return
  const i = children.items.findIndex((c) => c.id === current.value?.id)
  const next = children.items[(i + (dx < 0 ? 1 : -1) + children.items.length) % children.items.length]
  if (next) { slide.force(dx < 0 ? 'kid-next' : 'kid-prev'); selectChild(next.id) }
}
watch(() => [desktop.value, route.name] as const, ([wide, name]) => {
  if (wide && name === 'reglages') void router.replace({ name: SETTINGS_SECTIONS[0].route })
}, { immediate: true })
const current = computed(selectedChild)
// Changer d'enfant sur le résumé (canvas, animation 11, NAR-310) : le contenu glisse dans le sens du
// geste ou du choix ; jamais dans une section ni sur ordinateur (rien n'y est remonté).
const slide = useChildSlide(computed(() => current.value?.id))
const bodyKey = computed(() => (!desktop.value && !section.value ? current.value?.id ?? '' : 'fixed'))
const bodyTransition = ref<string>('')
// Seulement quand on change d'enfant, jamais au premier affichage (sinon le contenu déborde à droite pendant 280 ms).
watch(() => current.value?.id, (now, before) => { bodyTransition.value = now && before && !desktop.value && !section.value ? slide.name.value : '' }, { flush: 'sync' })
const section = computed(() => route.meta.settingsSection)
// Page d'une section : sa carte porte le h1. Tant qu'elle n'est pas affichée (chargement,
// erreur, aucun enfant), le cadre le pose lui-même : un h1 par page, toujours.
const showsCard = computed(() => family.status === 'ready' && children.status === 'ready' && !!current.value)
// Canvas, boards 05 à 08 : sur téléphone, l'en-tête reprend la tuile (« Qui peut l'appeler », « Ses messages »,
// « Ses applis », « Ses horaires ») ; le menu ordinateur garde le nom de la section.
// Canvas, board 29 : sous chaque enfant de la rangée, la plage en cours (« À l'école »), sinon relié ou à relier.
const kidPlages = ref<Record<string, Schedule[]>>({})
watch(() => children.items.map((c) => c.id).join(','), async () => {
  if (children.items.length < 2) return
  for (const c of children.items) {
    const res = await getSchedules(c.id).catch(() => null)
    if (res) kidPlages.value = { ...kidPlages.value, [c.id]: res }
  }
}, { immediate: true })
function kidStatus(c: { id: string, phoneLastSeenAt: string | null }): string {
  if (!c.phoneLastSeenAt) return t.value.parent.settings.toLink
  const running = (kidPlages.value[c.id] ?? []).find((s) => s.enabled && activeWindow(new Date(), [s], TZ))
  return running ? plageTitle(running.label, t.value) : t.value.parent.settings.linked
}
const heading = computed(() => {
  const l = t.value.parent.settings.live
  if (section.value && !desktop.value) {
    const page = { contacts: l.pageContacts, templates: l.tileMessages, apps: l.tileApps, schedules: l.tileSchedules } as Partial<Record<string, string>>
    if (page[section.value]) return page[section.value]!
  }
  return section.value ? sectionTitle(section.value, t.value) : t.value.parent.settings.title
})
// Téléphone (refonte NAR-267, maquette page 20) : « ‹ Contacts autorisés » en tête de page, le titre
// de la section devient le h1 du cadre ; la carte de section ne le répète pas (SectionCard).
const titleInHeader = computed(() => !desktop.value && !!section.value)
provide('sectionTitleInHeader', titleInHeader)

onMounted(() => { void loadFamily() })
watch(() => family.status, (s) => { if (s === 'ready') void loadChildren(true) }, { immediate: true })
// Contacts de l'enfant sélectionné, relus à chaque arrivée dans Réglages et à chaque changement d'enfant.
watch(() => current.value?.id, (id) => { if (id) void loadContacts(id, true) }, { immediate: true })
</script>

<template>
  <LoadError v-if="family.status === 'error'" />
  <!-- Un seul arbre pour le téléphone et l'ordinateur (NAR-223) : passer 1024 px (tablette
       tournée) ne recrée ni la liste ni la section ouverte, la saisie en cours reste. -->
  <section v-else class="settings" :class="{ desktop }" @touchstart.passive="onTouchStart" @touchend.passive="onTouchEnd">
    <!-- Plus d'onglet Réglages (11/12/2026) : « ‹ Accueil » en tête du résumé, téléphone et ordinateur. -->
    <!-- Maquette « Réglages – version vivante » (NAR-291) : « ‹ Accueil » et l'enfant sur une ligne, puis le titre. -->
    <div v-if="desktop" class="home-row">
      <BackLink class="home-link" :to="{ name: 'espace' }" :label="t.parent.home.title" :aria-label="t.parent.home.backLabel" />
      <span v-if="!desktop && showsCard && current" class="head-switch"><ChildSwitcher /></span>
    </div>
    <header v-if="desktop" class="head">
      <h1>{{ t.parent.settings.title }}</h1>
      <span v-if="showsCard && current" class="head-switch"><ChildSwitcher /></span>
    </header>
    <!-- Téléphone : sélecteur d'enfant à droite du titre (ou du retour dans une section), sur la
         même ligne, comme sur ordinateur et dans le journal (NAR-231). -->
    <template v-else>
      <div v-if="section" class="head back-row">
        <span class="back-title">
          <BackLink class="round" :to="{ name: 'reglages' }" label="" :aria-label="t.parent.settings.backLabel" />
          <span class="titles">
            <h1>{{ heading }}</h1>
          </span>
        </span>
        <span v-if="showsCard && current" class="head-switch"><ChildSwitcher /></span>
      </div>
      <!-- Canvas, boards 03 et 24 (NAR-295) : la date au-dessus de « Réglages » ; un enfant : sa pastille à droite ;
           plusieurs : une rangée pour choisir, et glisser l'écran change d'enfant. -->
      <div v-if="!section" class="head summary-head">
        <span class="titles">
          <span class="over">{{ todayLine }}</span>
          <h1>{{ heading }}</h1>
        </span>
        <span v-if="showsCard && current && children.items.length === 1" class="head-switch"><ChildSwitcher /></span>
      </div>
      <div v-if="!section && showsCard && children.items.length > 1" class="kids" role="group" :aria-label="t.parent.settings.pickChild">
        <button
          v-for="c in children.items" :key="c.id" type="button" class="kid" :class="{ on: c.id === current?.id }" :aria-pressed="c.id === current?.id"
          :style="c.id === current?.id ? { background: tintToken(c.avatarColor) } : undefined" @click="selectChild(c.id)"
        >
          <span class="kid-av" aria-hidden="true" :class="{ dashed: !c.phoneLastSeenAt }" :style="{ '--ring': accentToken(c.avatarColor), background: c.phoneLastSeenAt ? accentToken(c.avatarColor) : 'transparent' }">{{ initial(c.firstName) }}</span>
          <span class="kid-text"><strong>{{ c.firstName }}</strong><span>{{ kidStatus(c) }}</span></span>
        </button>
      </div>
      <p v-if="!section && showsCard && children.items.length > 1" class="swipe-hint">{{ t.parent.settings.swipeHint }}</p>
    </template>
    <StatusBlock v-if="family.status === 'ready' && children.status === 'error'" state="error" :text="t.children.loadError" @retry="loadChildren(true)" />
    <template v-else-if="family.status === 'ready' && children.status === 'ready'">
      <StatusBlock v-if="!children.items.length" state="empty" card :text="t.contacts.noChild">
        <template v-if="canManage()" #action>
          <RouterLink class="btn" :to="{ name: 'enfant-nouveau' }">{{ t.children.add }}</RouterLink>
        </template>
      </StatusBlock>
      <div v-else-if="current" :key="bodyKey" class="body" :class="bodyTransition" data-fade @animationend.self="bodyTransition = ''">
        <div v-if="desktop" class="master"><SettingsView :child="current" /></div>
        <div class="detail">
          <RouterView v-if="!desktop || route.name !== 'reglages'" :child="current" v-bind="section ? { level: desktop ? 2 : 1 } : {}" />
        </div>
      </div>
    </template>
    <StatusBlock v-else state="loading" fill />
  </section>
</template>

<style scoped>
/* Canvas, boards 03 et 24 (NAR-295). */
.summary-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.summary-head .titles {
  display: flex;
  flex-direction: column;
}
.over {
  color: var(--k-mute, #5b5f6b);
  font-size: 14px;
  font-weight: 800;
}
.kids {
  display: flex;
  gap: 10px;
  margin-bottom: 8px;
  padding: 6px;
  border-radius: 22px;
  background: var(--surface);
}
.kid {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 10px;
  min-width: 0;
  min-height: 56px;
  padding: 8px 10px;
  border: 0;
  border-radius: 16px;
  background: none;
  color: var(--k-ink, #1f2330);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.kid-av {
  display: grid;
  flex: none;
  place-items: center;
  width: 40px;
  height: 40px;
  border-radius: 50%;
  color: #fff;
  font-weight: 900;
  box-sizing: border-box;
}
.kid-av.dashed {
  border: 3px dashed var(--ring);
  color: var(--ring);
}
.kid-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
  /* Prénom long en malgache (board C, NAR-311) : le texte passe sous l'initiale plutôt que d'être coupé. */
  flex: 1 1 auto;
}
.kid {
  flex-wrap: wrap;
}
.kid-text strong {
  font-size: 16px;
  font-weight: 900;
}
.kid-text span {
  color: var(--k-mute, #5b5f6b);
  font-size: 12px;
  font-weight: 800;
}
.swipe-hint {
  margin: 0 0 12px;
  color: var(--k-mute, #5b5f6b);
  font-size: 13px;
  font-weight: 700;
  text-align: center;
}
.home-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  margin-bottom: var(--space-2);
}
.home-link {
  margin: 0 0 0 calc(-1 * var(--space-2));
  color: var(--text-soft);
  font-weight: 700;
}
.head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  /* Un vrai écart entre le sélecteur d'enfant et les cartes (NAR-232). */
  margin-bottom: var(--space-5);
}
.head h1 {
  margin: 0;
}
/* « ‹ Titre » (maquette page 20) : retour en icône seule, titre de la section à côté. */
.back-title {
  display: flex;
  flex: 1;
  align-items: center;
  gap: var(--space-1);
  min-width: 0;
}
.back-title :deep(.back) {
  justify-content: center;
  min-width: 40px;
  margin: 0 0 0 calc(-1 * var(--space-2));
  padding: 0;
  color: var(--text);
}
.titles {
  display: grid;
  gap: 2px;
  min-width: 0;
}
.titles .sub {
  color: var(--text-soft);
  font-size: 0.85rem;
  font-weight: 700;
  line-height: 1.3;
}
.back-title :deep(.back.round) {
  flex: none;
  width: 44px;
  min-width: 44px;
  height: 44px;
  min-height: 44px;
  margin: 0 var(--space-2) 0 0;
  border-radius: 50%;
  background: var(--surface);
  box-shadow: 0 1px 3px rgb(0 0 0 / 6%);
}
.back-title h1 {
  font-size: 1.45rem;
  line-height: 1.1;
  hyphens: manual;
  overflow-wrap: normal;
}
/* Un seul enfant : son nom à la place du sélecteur (Réglages dit toujours de qui il s'agit). */
.head-switch {
  margin-left: auto;
}
.head-switch :deep(.switch) {
  margin-bottom: 0;
}
.back-row {
  margin-bottom: var(--space-4);
}
.back-row :deep(.back) {
  margin: 0;
}
.desktop .body {
  display: grid;
  grid-template-columns: minmax(280px, 380px) minmax(0, 1fr);
  align-items: start;
  gap: var(--space-5);
}
.master {
  position: sticky;
  /* Tablette native : sous la barre d'état. */
  top: calc(var(--space-5) + var(--safe-top));
}
.back-row + h1 {
  margin: 0 0 var(--space-4);
}
</style>
