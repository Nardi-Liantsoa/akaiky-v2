<script setup lang="ts">
import AppIcon from './AppIcon.vue'
import type { IconName } from './icons'
import { computed, inject, useId, useSlots, type Ref } from 'vue'

// Carte de section commune (NAR-186) : titre h2 qui nomme la section, texte d'aide
// facultatif sous le titre, contenu en emplacement par défaut. L'emplacement « aside »
// se place à droite du titre (compteur « 4 sur 6 »…). Attributs (id, tabindex, classe)
// posés sur la <section>. level 1 : titre de la page (carte seule sur sa page, sections
// de Réglages, NAR-185), même apparence qu'un h2.
// flat : sans fond de carte, son contenu pose ses propres cartes (contacts, maquette page 20).
const props = withDefaults(defineProps<{ title: string, help?: string, level?: 1 | 2, icon?: IconName, flat?: boolean }>(), { help: undefined, level: 2, flat: false })
const slots = useSlots()
const titleId = useId()
// Page de section sur téléphone (refonte NAR-267) : le cadre porte déjà « ‹ Titre » en h1, la carte
// ne répète pas son titre de page (elle reste nommée par lui).
const inHeader = inject<Ref<boolean> | null>('sectionTitleInHeader', null)
const hideTitle = computed(() => props.level === 1 && !!inHeader?.value)
</script>

<template>
  <section v-if="hideTitle" class="section-card" :class="flat ? 'flat' : 'card'" :aria-label="title">
    <div v-if="slots.aside" class="section-head only-aside"><slot name="aside" /></div>
    <p v-if="help" class="help section-help">{{ help }}</p>
    <slot />
  </section>
  <section v-else class="card section-card" :aria-labelledby="titleId">
    <div v-if="slots.aside" class="section-head">
      <component :is="`h${level}`" :id="titleId" class="section-title"><span v-if="icon" class="title-icon icon-chip" aria-hidden="true"><AppIcon :name="icon" :size="20" /></span>{{ title }}</component>
      <slot name="aside" />
    </div>
    <component :is="`h${level}`" v-else :id="titleId" class="section-title"><span v-if="icon" class="title-icon icon-chip" aria-hidden="true"><AppIcon :name="icon" :size="20" /></span>{{ title }}</component>
    <p v-if="help" class="help section-help">{{ help }}</p>
    <slot />
  </section>
</template>

<style scoped>
.section-head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-1) var(--space-3);
  margin: 0 0 var(--space-3);
}
.section-title {
  margin: 0 0 var(--space-3);
}
h1.section-title {
  font-size: var(--fs-h2);
  font-weight: 800;
  line-height: inherit;
  letter-spacing: normal;
}
.section-head .section-title {
  margin: 0;
}
/* Aide sous le titre : resserrée contre lui. */
.section-title + .section-help,
.section-head + .section-help {
  margin-top: calc(-1 * var(--space-2));
}
.title-icon {
  display: inline-grid;
  place-items: center;
  width: 36px;
  height: 36px;
  margin-right: var(--space-3);
  border-radius: var(--radius-pill);
  background: var(--surface-muted);
  color: var(--ink);
  vertical-align: middle;
}
.flat {
  padding: 0;
  background: none;
  box-shadow: none;
}
</style>
