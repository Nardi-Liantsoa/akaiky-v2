<script setup lang="ts">
// Coche « réussi » (canvas, animation 10, NAR-310) : l'anneau se dessine en 600 ms
// (stroke-dashoffset), puis la coche rebondit. Une seule fois, à l'insertion. Décorative :
// le texte qui l'accompagne dit le résultat. Sous prefers-reduced-motion, montrée d'emblée
// (les styles de repos sont l'état final ; les animations ne partent que de l'état initial).
withDefaults(defineProps<{ size?: number }>(), { size: 28 })
</script>

<template>
  <svg class="drawn-check" :width="size" :height="size" viewBox="0 0 28 28" aria-hidden="true" focusable="false">
    <circle class="ring" cx="14" cy="14" r="12" pathLength="100" />
    <path class="tick" d="M8.5 14.5l3.8 3.8L19.5 10" />
  </svg>
</template>

<style scoped>
.drawn-check {
  flex: none;
  overflow: visible;
}
.ring {
  fill: none;
  stroke: currentColor;
  stroke-width: 2.5;
  stroke-dasharray: 100;
  stroke-dashoffset: 0;
  transform: rotate(-90deg);
  transform-origin: center;
  animation: drawn-ring var(--duree-progression) var(--courbe-entree) backwards;
}
.tick {
  fill: none;
  stroke: currentColor;
  stroke-width: 2.8;
  stroke-linecap: round;
  stroke-linejoin: round;
  transform-origin: center;
  animation: akaiky-check-pop var(--duree-feuille) var(--courbe-entree) var(--duree-progression) backwards;
}
@keyframes drawn-ring {
  from { stroke-dashoffset: 100; }
}
</style>
