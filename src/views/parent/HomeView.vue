<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import AppIcon from '../../components/ui/AppIcon.vue'
import ChildAvatar from '../../components/parent/ChildAvatar.vue'
import { formatClock, formatLongDate } from '../../lib/format'
import { auth } from '../../store/auth'
import { RouterLink } from 'vue-router'
import CreateFamily from '../../components/family/CreateFamily.vue'
import LoadError from '../../components/family/LoadError.vue'
import ChildCards from '../../components/parent/ChildCards.vue'
import TodayLog from '../../components/parent/TodayLog.vue'
import { DESKTOP, useMediaQuery } from '../../composables/useMediaQuery'
import { LOCALE_LIST, locale, useT } from '../../composables/useT'
import { errorText } from '../../lib/errors'
import { children, loadChildren, selectChild, selectedChild } from '../../store/children'
import { loadToHandle, toHandle } from '../../store/toHandle'
import { sosAlerts } from '../../store/sosAlerts'
import { formatPhone } from '../../lib/phone'

import { canManage, family, loadFamily } from '../../store/family'
import StatusBlock from '../../components/ui/StatusBlock.vue'

const t = useT()
// Ordinateur (NAR-223, maquette 02) : cartes à gauche, journal du jour de l'enfant choisi à droite.
const desktop = useMediaQuery(DESKTOP)
const aside = computed(() => (desktop.value ? selectedChild() ?? null : null))
// Prénom du compte (premier mot du nom) et date du jour, majuscule initiale (maquettes 01 et 02).
// Nom de l'app, le même dans les trois langues (comme la barre latérale).
const APP_NAME = 'Akaiky'
const firstName = computed(() => auth.user?.name.trim().split(/\s+/)[0] ?? '')
// Date relue chaque minute : elle change à minuit sur une page restée ouverte.
const now = ref(new Date())
const clock = setInterval(() => { now.value = new Date() }, 60_000)
onBeforeUnmount(() => clearInterval(clock))
const today = computed(() => { const d = formatLongDate(now.value, locale.value); return d.charAt(0).toLocaleUpperCase() + d.slice(1) })
onMounted(() => { void loadFamily() })
// Liste relue à chaque arrivée sur l'accueil (un autre parent a pu ajouter ou
// retirer un enfant) ; la liste connue reste affichée pendant l'appel.
watch(() => family.status, (s) => { if (s === 'ready') void loadChildren(true) }, { immediate: true })
// « À traiter » (maquette page 1) : relu quand la liste des enfants arrive, au retour au premier plan
// et toutes les 2 minutes.
watch(() => children.status, (s) => { if (s === 'ready') void loadToHandle() }, { immediate: true })
const todoTimer = setInterval(() => { if (document.visibilityState === 'visible' && children.status === 'ready') void loadToHandle() }, 120_000)
const onVisible = () => { if (document.visibilityState === 'visible' && children.status === 'ready') void loadToHandle() }
document.addEventListener('visibilitychange', onVisible)
onBeforeUnmount(() => { clearInterval(todoTimer); document.removeEventListener('visibilitychange', onVisible) })
// Pendant un SOS, l'alerte seule (maquette page 13).
const todo = computed(() => (sosAlerts.items.some((a) => a.status === 'active') ? null : toHandle.items[0] ?? null))
</script>

<template>
  <!-- Sans famille, l'accueil est l'étape de création (NAR-133). -->
  <!-- Seul écran parent sans onglets : « Mon compte » y reste atteignable (NAR-156), en lien discret à
       côté de la langue et de « Déconnexion » (NAR-228). -->
  <!-- Sans famille (refonte NAR-269, PDF page 10) : logo à gauche, initiale du compte à droite (vers Mon
       compte : langue, sécurité, déconnexion), puis la création. -->
  <template v-if="family.status === 'none'">
    <div class="onboard-head">
      <span class="brand"><span class="logo" aria-hidden="true">{{ APP_NAME[0] }}</span>{{ APP_NAME }}</span>
      <!-- Langue toujours à portée sur le premier écran (le malgache est la langue par défaut). -->
      <label class="lang">
        <AppIcon name="globe" :size="18" />
        <select v-model="locale" :aria-label="t.parent.account.language">
          <option v-for="l in LOCALE_LIST" :key="l" :value="l">{{ t.lang[l] }}</option>
        </select>
      </label>
      <RouterLink v-if="auth.user" class="me" :to="{ name: 'securite' }" :aria-label="t.parent.account.title">
        <ChildAvatar :name="auth.user.name" color="blue" :size="40" />
      </RouterLink>
    </div>
    <CreateFamily />
  </template>
  <LoadError v-else-if="family.status === 'error'" />
  <!-- Un seul bloc de chargement pour la famille puis les enfants : annoncé une fois. -->
  <section v-else>
    <!-- En-tête (refonte NAR-265) : la date, puis « Bonjour Hanta » en titre ; sur téléphone,
         l'initiale du compte à droite (vers Mon compte), sur ordinateur « Ajouter un enfant ». -->
    <header class="head">
      <div>
        <p class="over">{{ today }}</p>
        <h1>{{ t.parent.home.hello(firstName) }}</h1>
      </div>
      <RouterLink v-if="desktop && family.status === 'ready' && canManage() && children.items.length" class="btn btn-ghost" :to="{ name: 'enfant-nouveau' }">
        <AppIcon name="plus" :size="20" />{{ t.children.add }}
      </RouterLink>
      <RouterLink v-else-if="!desktop && auth.user" class="me" :to="{ name: 'securite' }" :aria-label="t.parent.account.title">
        <ChildAvatar :name="auth.user.name" color="blue" :size="48" />
      </RouterLink>
    </header>
    <StatusBlock
      v-if="family.status === 'ready' && children.status === 'error'" state="error"
      :text="`${t.children.loadError} ${errorText(children.error, t)}`" @retry="loadChildren(true)"
    />
    <template v-else-if="family.status === 'ready' && children.status === 'ready'">
      <!-- « N À TRAITER » (maquette page 1) : le dernier appel bloqué à autoriser ; ouvre le journal de l'enfant. -->
      <!-- Ouvre le journal d'aujourd'hui de l'enfant, filtré sur les appels bloqués. -->
      <RouterLink v-if="todo" class="todo" :to="{ name: 'journal', query: { kind: 'blocked' } }" @click="selectChild(todo.childId)">
        <span class="todo-icon" aria-hidden="true"><AppIcon name="blocked" :size="20" /></span>
        <span class="todo-text">
          <span class="todo-kicker">{{ t.parent.log.homeTodo.kicker(toHandle.items.length) }}</span>
          <strong>{{ t.parent.log.homeTodo.title(todo.childName, formatClock(new Date(todo.at))) }}</strong>
          <span class="todo-sub">{{ t.parent.log.homeTodo.sub(formatPhone(todo.phone ?? '')) }}</span>
        </span>
        <AppIcon name="chevron-right" :size="20" />
      </RouterLink>
      <div v-if="children.items.length" class="grid" :class="{ split: aside?.phoneLastSeenAt }">
        <ChildCards :add-in-header="desktop" :aside-id="aside?.phoneLastSeenAt ? aside.id : null" />
        <aside v-if="aside?.phoneLastSeenAt" class="aside">
          <!-- « Aujourd'hui · Fy » et « Tout le journal » en tête (NAR-271, PDF page 5). -->
          <TodayLog :key="aside.id" :child-id="aside.id" :heading="`${t.parent.log.todayTitle} · ${aside.firstName}`" />
        </aside>
      </div>
      <StatusBlock v-else state="empty" card :text="canManage() ? t.children.emptyManager : t.children.emptyMember">
        <template v-if="canManage()" #action>
          <RouterLink class="btn" :to="{ name: 'enfant-nouveau' }">{{ t.children.add }}</RouterLink>
        </template>
      </StatusBlock>
    </template>
    <StatusBlock v-else state="loading" fill />
  </section>
</template>

<style scoped>
.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  margin: var(--space-2) 0 var(--space-4);
}
.over {
  margin: 0;
  color: var(--text-soft);
  font-size: 1.1rem;
  font-weight: 700;
}
h1 {
  margin: 0;
}
.me {
  flex: none;
  border-radius: 50%;
}
.me:focus-visible {
  outline: var(--focus-ring);
  outline-offset: var(--focus-offset);
}
/* Ordinateur : deux colonnes, le journal reste à l'écran pendant le défilement des cartes. */
/* Sans journal à côté (enfant sans téléphone) : cartes à largeur de lecture, pas étirées. */
.grid:not(.split) {
  max-width: 720px;
}
.grid.split {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(280px, 400px);
  align-items: start;
  gap: var(--space-5);
}
.aside {
  position: sticky;
  /* Tablette native : sous la barre d'état. */
  top: calc(var(--space-5) + var(--safe-top));
}
.aside > :deep(*),
/* « .today:not(.bare) » du journal pose 16 px plus spécifiques : haut aligné sur la première carte. */
.aside > :deep(.today.today) {
  margin-top: 0;
}
.todo {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  margin-bottom: var(--space-3);
  padding: var(--space-3);
  border: 1px solid color-mix(in srgb, var(--accent-orange-deep) 30%, transparent);
  border-radius: var(--radius);
  background: color-mix(in srgb, var(--tint-peach) 45%, var(--surface-card));
  color: var(--text);
  text-decoration: none;
}
.todo:focus-visible {
  outline: var(--focus-ring);
  outline-offset: var(--focus-offset);
}
.todo-icon {
  display: grid;
  flex: none;
  place-items: center;
  width: 40px;
  height: 40px;
  border-radius: 50%;
  background: var(--accent-orange-deep);
  color: var(--on-color);
}
.todo-icon :deep(svg) {
  color: var(--on-color) !important;
}
.todo-text {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}
.todo-kicker {
  color: var(--accent-orange-deep);
  font-size: var(--fs-small);
  font-weight: 900;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}
.todo-sub {
  color: var(--text-soft);
  font-size: var(--fs-small);
}
.lang {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-left: auto;
  margin-right: var(--space-2);
  padding: 0 var(--space-2);
  border: 1.5px solid var(--border-strong);
  border-radius: var(--radius-pill);
  min-height: 40px;
}
.lang select {
  border: 0;
  background: none;
  color: var(--text);
  font: inherit;
  font-weight: 800;
}
.onboard-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: var(--space-4);
}
.brand {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  font-size: 1.2rem;
  font-weight: 900;
}
.logo {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  background: var(--accent);
  color: var(--on-color);
  font-size: 1rem;
}
</style>
