<script setup lang="ts">
// Barre d'actions collée en bas des formulaires (refonte NAR-268, PDF pages 4, 15, 16, 21, 24, 26, 31) :
// « Annuler » à gauche (emplacement `cancel`), l'action à droite (emplacement par défaut), au-dessus
// de la barre d'onglets sur téléphone, en bas de la page sur ordinateur.
import { onBeforeUnmount, onMounted } from 'vue'
import { formBars } from '../../store/formBar'
defineSlots<{ default(): unknown, cancel?(): unknown }>()
// Sur téléphone, les onglets se retirent tant que la barre est là (ParentShell).
onMounted(() => { formBars.value++ })
onBeforeUnmount(() => { formBars.value-- })
</script>

<template>
  <div class="form-bar" :class="{ single: !$slots.cancel }">
    <slot name="cancel" />
    <slot />
  </div>
</template>

<style scoped>
.form-bar {
  position: sticky;
  bottom: 0;
  padding-bottom: calc(var(--space-3) + var(--safe-bottom));
  z-index: 5;
  display: grid;
  grid-template-columns: 1fr 2fr;
  gap: var(--space-2);
  margin-top: var(--space-4);
  padding-top: var(--space-2);
  background: var(--bg);
}
.form-bar.single {
  grid-template-columns: 1fr;
}
/* Téléphone et tablette (PDF) : toujours au bas de l'écran, même sur une page courte ; la page garde la
   place en dessous (ParentShell, .form-mode). */
@media (max-width: 1023px) {
  .form-bar {
    position: fixed;
    left: 50%;
    width: min(100%, 720px);
    margin: 0;
    padding-right: calc(var(--gutter) + var(--safe-right));
    padding-left: calc(var(--gutter) + var(--safe-left));
    transform: translateX(-50%);
    box-shadow: 0 -1px 0 var(--border);
  }
}
@media (min-width: 1024px) {
  .form-bar {
    bottom: var(--space-3);
  }
}
</style>
