<script setup lang="ts">
import { computed, nextTick, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { useT } from '../../composables/useT'
import { auth } from '../../store/auth'
import { family } from '../../store/family'
import { toHandle } from '../../store/toHandle'
import AppIcon from '../ui/AppIcon.vue'
import type { IconName } from '../ui/icons'
import ChildAvatar from './ChildAvatar.vue'
import { memberColor } from '../../lib/avatar'

const t = useT()
// Nom de l'app, le même dans les trois langues.
const APP_NAME = 'Akaiky'
const route = useRoute()
const router = useRouter()

// Réglages redevient un onglet (retour utilisateur du 11/12/2026, après la maquette « Réglages – version vivante »).
// Ordre et icônes de la maquette (docs/DESIGN.md, app parent), tirées du jeu commun
// (AppIcon) ; décoratives, le libellé de l'onglet porte le nom.
const TABS = [
  { name: 'espace', key: 'home', icon: 'home' },
  { name: 'journal', key: 'log', icon: 'calendar-clock' },
  { name: 'reglages', key: 'settings', icon: 'cog' },
  { name: 'famille', key: 'family', icon: 'users' }
] as const satisfies readonly { name: string, key: string, icon: IconName }[]

// Écrans rangés sous un onglet hors de son chemin : « Mon compte » (/espace/compte/*,
// la sécurité) s'ouvre depuis Famille, qui reste signalé (NAR-156).
const EXTRA: Partial<Record<(typeof TABS)[number]['name'], string[]>> = { famille: ['/espace/compte'] }

// Onglet actif : celui dont le chemin est le plus long préfixe de l'URL, pour
// qu'un écran imbriqué (ex. /espace/famille/:id) garde son onglet signalé.
const BY_DEPTH = TABS.flatMap((tab) => [router.resolve({ name: tab.name }).path, ...(EXTRA[tab.name] ?? [])]
  .map((path) => ({ name: tab.name, path })))
  .sort((a, b) => b.path.length - a.path.length)
const active = computed(() =>
  BY_DEPTH.find((tab) => route.path === tab.path || route.path.startsWith(`${tab.path}/`))?.name)

// Pastille de l'onglet actif qui glisse d'un onglet à l'autre (canvas « Animations », 13) : la pastille
// est redessinée sous le nouvel onglet puis part de l'ancienne position (--duree-petit). Rien avec
// « animations réduites » ni sur ordinateur (pastille masquée, toute la ligne est teintée).
let pill: HTMLElement | null = null
const setPill = (el: unknown) => { pill = el instanceof HTMLElement ? el : null }
watch(active, async () => {
  const before = pill?.getBoundingClientRect()
  await nextTick()
  if (!before || !pill || typeof pill.animate !== 'function') return
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
  const dx = before.left - pill.getBoundingClientRect().left
  if (!dx || !before.width) return
  pill.animate([{ transform: `translateX(${dx}px)` }, { transform: 'none' }], { duration: 200, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' })
})
</script>

<template>
  <nav class="tabbar" :aria-label="t.parent.tabsLabel">
    <!-- Ordinateur seulement (NAR-223, maquettes 02 et 05) : nom de l'app en tête, compte en bas. -->
    <!-- Liens sans aria-current : seul l'onglet signale la page ouverte. -->
    <RouterLink v-slot="{ href, navigate }" :to="{ name: 'espace' }" custom>
      <a :href="href" class="brand" :aria-label="`${APP_NAME}, ${t.parent.home.title.toLocaleLowerCase()}`" @click="navigate">
        <span class="logo" aria-hidden="true">{{ APP_NAME[0] }}</span>
        <span aria-hidden="true">{{ APP_NAME }}</span>
      </a>
    </RouterLink>
    <RouterLink v-for="tab in TABS" :key="tab.name" v-slot="{ href, navigate }" :to="{ name: tab.name }" custom>
      <a :href="href" class="tab" :aria-current="active === tab.name ? 'page' : undefined" @click="navigate">
        <span class="tab-icon">
          <span v-if="active === tab.name" :ref="setPill" class="tab-pill" aria-hidden="true" />
          <AppIcon :name="tab.icon" />
          <!-- Pastille du Journal (maquette page 1) : nombre d'appels bloqués à traiter aujourd'hui. -->
          <span v-if="tab.key === 'log' && toHandle.items.length" class="tab-badge" aria-hidden="true">{{ toHandle.items.length }}</span>
        </span>
        <span class="tab-label">{{ t.parent[tab.key].title }}</span>
        <span v-if="tab.key === 'log' && toHandle.items.length" class="visually-hidden">{{ `, ${t.parent.log.homeTodo.badge(toHandle.items.length)}` }}</span>
      </a>
    </RouterLink>
    <RouterLink v-if="auth.user" v-slot="{ href, navigate }" :to="{ name: 'securite' }" custom>
      <a :href="href" class="account" @click="navigate">
        <ChildAvatar :name="auth.user.name" :color="memberColor(auth.user.id)" :size="40" />
        <span class="who">
          <span class="name">{{ auth.user.name }}</span>
          <span v-if="family.data" class="family">{{ family.data.name }}</span>
        </span>
      </a>
    </RouterLink>
  </nav>
</template>

<style scoped>
.tabbar {
  position: fixed;
  inset: auto 0 0;
  z-index: 10;
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  height: calc(var(--tab-height) + var(--safe-bottom));
  padding: 0 var(--safe-right) var(--safe-bottom) var(--safe-left);
  background: var(--surface);
  border-top: 1px solid var(--border);
}
.tab {
  min-width: 0;
  padding: 0 2px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  min-height: var(--tap);
  color: var(--text-soft);
  font-size: 0.85rem;
  font-weight: 700;
  line-height: 1.1;
  text-align: center;
  text-decoration: none;
}
/* Libellés malgaches longs (« Fianakaviana », « Fandrindrana ») : 12 px dans une colonne de 90 px (360 px),
   jamais coupés au milieu d'un mot (board C, NAR-311) ; 11 px sur un écran plus étroit. */
.tab span {
  max-width: 100%;
}
.tab-label {
  font-size: 12px;
  font-weight: 800;
  white-space: nowrap;
}
@media (max-width: 359px) {
  .tab-label {
    font-size: 11px;
  }
}
.tab[aria-current='page'] {
  color: var(--accent);
  font-weight: 800;
}
/* Onglet actif (maquette, NAR-263) : icône sur une pastille teintée, barre du bas seulement
   (la barre latérale de l'ordinateur teinte toute la ligne). */
@media (max-width: 1023px) {
  .tab :deep(svg) {
    box-sizing: content-box;
    padding: 4px 18px;
    border-radius: var(--radius-pill);
  }
  .tab :deep(svg) {
    position: relative;
  }
  .tab-pill {
    position: absolute;
    inset: 0;
    border-radius: var(--radius-pill);
    background: var(--accent-soft);
  }
}
.tab:focus-visible,
.brand:focus-visible,
.account:focus-visible {
  outline: var(--focus-ring);
  outline-offset: -3px;
}
/* Nom de l'app et compte : barre latérale de l'ordinateur seulement. */
.brand,
.account {
  display: none;
}
/* Grands écrans (NAR-208). Tablette : onglets regroupés au centre, sous la colonne de
   contenu (720 px), au lieu d'être étalés sur toute la largeur. */
@media (min-width: 768px) {
  .tabbar {
    grid-template-columns: repeat(4, minmax(0, 160px));
    justify-content: center;
  }
}
/* Ordinateur (NAR-223, maquettes 02 et 05) : barre latérale pleine hauteur, nom de l'app en
   tête, onglets en lignes (icône puis libellé), compte en bas. Mêmes liens, même ordre. */
@media (min-width: 1024px) {
  .tabbar {
    inset: 0 auto 0 0;
    /* Marges comprises : la barre fait exactement --rail-width, la page commence juste après. */
    box-sizing: border-box;
    width: calc(var(--rail-width) + var(--safe-left));
    /* inset 0 étire déjà la barre ; auto remplace la hauteur de la barre du bas (WebView sans dvh). */
    height: auto;
    /* Fenêtre basse ou zoom fort : la barre défile, le compte reste atteignable. */
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    padding: calc(var(--space-5) + var(--safe-top)) var(--space-3) calc(var(--space-4) + var(--safe-bottom)) calc(var(--space-3) + var(--safe-left));
    border-top: none;
    border-right: 1px solid var(--border);
  }
  .brand {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    min-height: var(--tap);
    margin: 0 0 var(--space-4);
    padding: 0 var(--space-2);
    border-radius: var(--radius-sm);
    color: var(--text);
    font-size: 1.4rem;
    font-weight: 900;
    text-decoration: none;
  }
  .logo {
    display: grid;
    place-items: center;
    width: var(--space-6);
    height: var(--space-6);
    border-radius: var(--radius-sm);
    background: var(--accent);
    color: var(--accent-ink);
    font-size: 1.2rem;
  }
  .tab {
    flex-direction: row;
    justify-content: flex-start;
    gap: var(--space-3);
    min-height: var(--tap);
    padding: 0 var(--space-4);
    border-radius: var(--radius-sm);
    font-size: 1.05rem;
    text-align: left;
  }
  .tab-label {
    font-size: inherit;
    font-weight: inherit;
  }
  .tab:hover {
    background: var(--bg);
    text-decoration: none;
  }
  .tab[aria-current='page'] {
    background: var(--accent-soft);
  }
  .account {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    margin-top: auto;
    padding: var(--space-4) var(--space-2) 0;
    border-top: 1px solid var(--border);
    color: var(--text);
    text-decoration: none;
  }
  .who {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .name {
    font-weight: 800;
  }
  .family {
    overflow: hidden;
    color: var(--text-soft);
    font-size: var(--fs-small);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
}
.tab-icon {
  position: relative;
  display: inline-flex;
}
/* Pastille : barre du bas seulement (voir plus haut) ; sur ordinateur, la ligne entière est teintée. */
@media (min-width: 1024px) {
  .tab-pill {
    display: none;
  }
}
.tab-badge {
  position: absolute;
  top: -6px;
  right: -10px;
  display: grid;
  place-items: center;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: var(--radius-pill);
  background: var(--accent-orange-deep);
  color: var(--k-on-ink, var(--on-color));
  font-size: 0.72rem;
  font-weight: 900;
  line-height: 1;
}
</style>
