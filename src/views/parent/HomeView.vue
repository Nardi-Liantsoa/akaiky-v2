<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import AppIcon from '../../components/ui/AppIcon.vue'
import ChildAvatar from '../../components/parent/ChildAvatar.vue'
import { memberColor } from '../../lib/avatar'
import { formatClock, formatDay, minuteOfDay, TZ } from '../../lib/format'
import { weekMinute } from '../../lib/schedule'
import { auth } from '../../store/auth'
import { RouterLink } from 'vue-router'
import CreateFamily from '../../components/family/CreateFamily.vue'
import LoadError from '../../components/family/LoadError.vue'
import ChildCards from '../../components/parent/ChildCards.vue'
import WeekCard from '../../components/parent/WeekCard.vue'
import { weekCardVisible } from '../../lib/weekSummary'
import DesktopHome from '../../components/parent/DesktopHome.vue'
import HomeSkeleton from '../../components/parent/HomeSkeleton.vue'
import { DESKTOP, useMediaQuery } from '../../composables/useMediaQuery'
import { LOCALE_LIST, locale, useT } from '../../composables/useT'
import { errorText } from '../../lib/errors'
import { children, loadChildren, selectChild } from '../../store/children'
import { loadToHandle, toHandle } from '../../store/toHandle'
import { sosAlerts } from '../../store/sosAlerts'

import { canManage, family, loadFamily } from '../../store/family'
import StatusBlock from '../../components/ui/StatusBlock.vue'

const t = useT()
// Ordinateur (NAR-223, maquette 02) : cartes à gauche, journal du jour de l'enfant choisi à droite.
const desktop = useMediaQuery(DESKTOP)
// Prénom du compte (premier mot du nom) et date du jour, majuscule initiale (maquettes 01 et 02).
// Nom de l'app, le même dans les trois langues (comme la barre latérale).
const APP_NAME = 'Akaiky'
const firstName = computed(() => auth.user?.name.trim().split(/\s+/)[0] ?? '')
// Date relue chaque minute : elle change à minuit sur une page restée ouverte.
const now = ref(new Date())
const clock = setInterval(() => { now.value = new Date() }, 60_000)
onBeforeUnmount(() => clearInterval(clock))
// « La semaine de … » (NAR-311, board F) : en tête de l'accueil le dimanche soir et le lundi matin, puis rangée.
const weekShown = computed(() => weekCardVisible(now.value))
const night = computed(() => { const h = Math.floor(minuteOfDay(now.value) / 60); return h < 6 || h >= 18 })
// Ordinateur (canvas « Encore plus loin », board H, NAR-311) : le jour et la date (« Vendredi 11 décembre · 13:25 »).
const greetLine = computed(() => {
  const day = t.value.schedules.dayNames[Math.floor(weekMinute(now.value, TZ) / 1440) % 7]
  return `${desktop.value ? `${day} ${formatDay(now.value.toISOString(), locale.value)}` : day} · ${formatClock(now.value)}`
})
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
        <ChildAvatar :name="auth.user.name" :color="memberColor(auth.user.id)" :size="40" />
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
        <!-- Canvas, board 01 (NAR-293) : soleil le jour, lune le soir, et l'heure de Madagascar. -->
        <p class="over"><AppIcon :name="night ? 'moon' : 'sun'" :size="16" class="sky" />{{ greetLine }}</p>
        <h1>{{ night ? t.parent.home.helloEvening(firstName) : t.parent.home.hello(firstName) }}</h1>
      </div>
      <!-- Ordinateur (board H, NAR-311) : l'alerte « à traiter » à droite du titre, puis « Ajouter un enfant ». -->
      <div v-if="desktop && family.status === 'ready'" class="head-side">
        <RouterLink v-if="todo && children.status === 'ready'" class="todo todo-desk" :to="{ name: 'journal', query: { kind: 'blocked' } }" @click="selectChild(todo.childId)">
          <span class="todo-text"><strong>{{ `${t.parent.log.homeTodo.unknownCalled(todo.childName)} · ${formatClock(new Date(todo.at))}` }}</strong></span>
          <span class="todo-see">{{ t.parent.log.homeTodo.see }}</span>
        </RouterLink>
        <RouterLink v-if="canManage() && children.items.length" class="btn btn-ghost" :to="{ name: 'enfant-nouveau' }">
          <AppIcon name="plus" :size="20" />{{ t.children.add }}
        </RouterLink>
      </div>
      <RouterLink v-else-if="!desktop && auth.user" class="me" :to="{ name: 'securite' }" :aria-label="t.parent.account.title">
        <ChildAvatar :name="auth.user.name" :color="memberColor(auth.user.id)" :size="48" />
      </RouterLink>
    </header>
    <StatusBlock
      v-if="family.status === 'ready' && children.status === 'error'" state="error"
      :text="`${t.children.loadError} ${errorText(children.error, t)}`" @retry="loadChildren(true)"
    />
    <template v-else-if="family.status === 'ready' && children.status === 'ready'">
      <!-- « N À TRAITER » (maquette page 1) : le dernier appel bloqué à autoriser ; ouvre le journal de l'enfant. -->
      <!-- Ouvre le journal d'aujourd'hui de l'enfant, filtré sur les appels bloqués. -->
      <!-- Canvas, board 01 : l'alerte parle de l'enfant (« Un inconnu a appelé Rasoa »). -->
      <RouterLink v-if="todo && !desktop" class="todo" :to="{ name: 'journal', query: { kind: 'blocked' } }" @click="selectChild(todo.childId)">
        <span class="todo-icon" aria-hidden="true"><AppIcon name="blocked" :size="18" /></span>
        <span class="todo-text">
          <strong>{{ t.parent.log.homeTodo.unknownCalled(todo.childName) }}</strong>
          <span class="todo-sub">{{ t.parent.log.homeTodo.didntRing(formatClock(new Date(todo.at))) }}</span>
        </span>
        <span class="todo-see">{{ t.parent.log.homeTodo.see }}</span>
      </RouterLink>
      <template v-if="weekShown"><WeekCard v-for="c in children.items" :key="c.id" :child="c" /></template>
      <!-- Ordinateur (refonte web NAR-285) : enfants par urgence, fiche, dernière activité. -->
      <DesktopHome v-if="children.items.length && desktop" />
      <ChildCards v-else-if="children.items.length" />
      <StatusBlock v-else state="empty" card :text="canManage() ? t.children.emptyManager : t.children.emptyMember">
        <template v-if="canManage()" #action>
          <RouterLink class="btn" :to="{ name: 'enfant-nouveau' }">{{ t.children.add }}</RouterLink>
        </template>
      </StatusBlock>
    </template>
    <!-- Canvas « Encore plus loin », board A (NAR-311) : formes grises à la taille des cartes. Ordinateur : l'indicateur commun. -->
    <StatusBlock v-else-if="desktop" state="loading" fill />
    <HomeSkeleton v-else />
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
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  color: var(--k-gold-ink, #8a5a00);
  font-size: 14px;
  font-weight: 800;
}
.sky {
  color: inherit !important;
}
h1 {
  margin: 0;
  font-size: 28px;
  font-weight: 900;
}
.me {
  flex: none;
  border-radius: 50%;
}
.me:focus-visible {
  outline: var(--focus-ring);
  outline-offset: var(--focus-offset);
}
.todo {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 14px;
  padding: 12px 14px;
  border-radius: 18px;
  background: var(--k-peach, #fbe3d2);
  color: var(--k-ink, #1f2330);
  text-decoration: none;
}
.head-side {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: var(--space-3);
}
.todo-desk {
  margin: 0;
  padding: 10px 14px;
  border-radius: 14px;
}
.todo-desk .todo-text strong {
  font-size: 14px;
}
.todo-desk .todo-see {
  padding: 6px 10px;
  border-radius: 10px;
}
@media (min-width: 1024px) {
  .head {
    align-items: flex-end;
  }
  h1 {
    font-size: 32px;
  }
}
.todo:focus-visible {
  outline: var(--focus-ring);
  outline-offset: var(--focus-offset);
}
.todo-icon {
  display: grid;
  flex: none;
  place-items: center;
  width: 36px;
  height: 36px;
  border-radius: 50%;
  background: var(--k-red, #c2412c);
}
.todo-icon :deep(svg) {
  color: #fff !important;
}
.todo-text {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}
.todo-text strong {
  font-size: 15px;
  font-weight: 900;
}
.todo-sub {
  color: var(--k-peach-ink, #6b4a3a);
  font-size: 13px;
  font-weight: 700;
}
.todo-see {
  flex: none;
  padding: 8px 12px;
  border-radius: 12px;
  background: var(--k-card, #fff);
  color: var(--k-red-deep-ink, #a3261b);
  font-size: 13px;
  font-weight: 900;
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
  color: var(--accent-ink);
  font-size: 1rem;
}
</style>
