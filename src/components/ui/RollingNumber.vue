<script setup lang="ts">
// Compteur qui change (canvas, animation 14, NAR-310) : l'ancien nombre monte et s'efface, le
// nouveau arrive du bas (280 ms). Les deux partagent la même cellule de grille le temps du
// passage. Sous prefers-reduced-motion : remplacé sur place. Le nombre reste du texte.
defineProps<{ value: number | string }>()
</script>

<template>
  <span class="rolling"><Transition name="roll"><span :key="value" class="n">{{ value }}</span></Transition></span>
</template>

<style scoped>
.rolling {
  display: inline-grid;
  overflow: hidden;
  vertical-align: bottom;
}
.n {
  grid-area: 1 / 1;
}
.roll-enter-active,
.roll-leave-active {
  transition: transform var(--duree-feuille) var(--courbe-entree), opacity var(--duree-feuille) var(--courbe-entree);
}
.roll-enter-from {
  transform: translateY(100%);
  opacity: 0;
}
.roll-leave-to {
  transform: translateY(-100%);
  opacity: 0;
}
</style>
