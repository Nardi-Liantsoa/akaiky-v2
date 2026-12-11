<script setup lang="ts">
import { RouterLink, useRouter, type RouteLocationRaw } from 'vue-router'
import { backTo } from '../../lib/navigation'
import AppIcon from './AppIcon.vue'

// En-tête unique des sous-écrans (audit UI du 25/11/2026, NAR-222, maquette 07) : flèche de
// retour à gauche, titre de la page au centre (le h1), emplacement à droite (sélecteur
// d'enfant). Le retour est un vrai lien (adresse visible), nommé par backLabel
// (« Retour à l'accueil ») ; le clic passe par backTo comme BackLink. Sans title, pas de
// h1 (écran encore en chargement) : la flèche reste, la sortie est toujours possible.
// subtitle (refonte NAR-268, PDF pages 4, 21, 24, 26, 31) : ligne sous le titre, « Contact autorisé de Fy ».
const props = defineProps<{ back: RouteLocationRaw, backLabel: string, title?: string, subtitle?: string, before?: () => void }>()
defineSlots<{ aside?(): unknown }>()
const router = useRouter()
const goBack = () => { props.before?.(); return backTo(router, props.back) }
</script>

<template>
  <header class="page-header">
    <RouterLink v-slot="{ href }" :to="back" custom>
      <a :href="href" class="back" :aria-label="backLabel" @click.prevent="goBack">
        <AppIcon name="chevron-left" :size="24" />
      </a>
    </RouterLink>
    <div v-if="title" class="titles">
      <h1 class="title">{{ title }}</h1>
      <p v-if="subtitle" class="subtitle">{{ subtitle }}</p>
    </div>
    <span v-else />
    <div class="aside"><slot name="aside" /></div>
  </header>
</template>

<style scoped>
.page-header {
  display: grid;
  /* Refonte (NAR-268) : titre à gauche, à côté du retour (« ‹ Modifier Maman »), comme les sections. */
  grid-template-columns: var(--tap) minmax(0, 1fr) auto;
  align-items: center;
  gap: var(--space-2);
  margin: calc(-1 * var(--space-2)) 0 var(--space-5) calc(-1 * var(--space-2));
}
.back {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: var(--tap);
  height: var(--tap);
  border-radius: 50%;
  color: var(--text);
}
.back:hover {
  background: var(--surface-muted);
  text-decoration: none;
}
.back:focus-visible {
  outline: var(--focus-ring);
  outline-offset: var(--focus-offset);
}
.titles {
  min-width: 0;
}
.title {
  margin: 0;
  font-size: var(--fs-page-title);
  line-height: 1.2;
  /* Titre long (malgache, board C, NAR-311) : deux lignes à 20 px au plus petit (--fs-page-title), un mot
     n'est coupé que s'il ne tient pas seul sur la ligne. */
  overflow-wrap: break-word;
  text-wrap: balance;
}
.subtitle {
  margin: 2px 0 0;
  color: var(--text-soft);
  font-size: var(--fs-small);
}
.aside {
  display: flex;
  justify-content: flex-end;
}
</style>
