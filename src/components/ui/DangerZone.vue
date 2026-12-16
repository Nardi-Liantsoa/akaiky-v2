<script setup lang="ts">
import { useId } from 'vue'

// Zone des actions destructives en bas de page (maquette « Famille et Mon compte réorganisés »,
// NAR-320) : cadre bordé, titre rouge en capitales, contenu libre. Ses blocs se séparent par un
// filet ; `.dz-btn` est le bouton bordé rouge (« Supprimer la famille… »), grisé quand l'action
// n'est pas possible.
defineProps<{ title: string }>()
const titleId = useId()
</script>

<template>
  <section class="danger-zone" :aria-labelledby="titleId">
    <h2 :id="titleId" class="dz-title">{{ title }}</h2>
    <slot />
  </section>
</template>

<style scoped>
.danger-zone {
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin-top: 28px;
  padding: 18px;
  border: 1.5px solid color-mix(in srgb, var(--danger) 22%, var(--border));
  border-radius: 22px;
}
.dz-title {
  margin: 0;
  color: var(--danger);
  font-size: 13px;
  font-weight: 900;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}
.danger-zone > :slotted(.dz-block + .dz-block) {
  padding-top: 14px;
  border-top: 1px solid var(--border);
}
.danger-zone :slotted(.dz-block) {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
}
.danger-zone :slotted(.dz-text) {
  margin: 0;
  color: var(--text-soft);
  font-size: 14px;
  line-height: 1.45;
}
.danger-zone :slotted(.dz-warn) {
  margin: 4px 0;
  padding: 10px 14px;
  border-radius: 12px;
  background: var(--warning-bg);
  color: var(--warning-ink);
  font-size: 14px;
  line-height: 1.45;
}
.danger-zone :slotted(.dz-btn) {
  min-height: var(--tap);
  margin-top: 6px;
  padding: 10px 22px;
  border: 1.5px solid color-mix(in srgb, var(--danger) 35%, var(--border));
  border-radius: 14px;
  background: var(--surface);
  color: var(--danger);
  font: inherit;
  font-weight: 900;
  cursor: pointer;
}
.danger-zone :slotted(.dz-btn:disabled) {
  border-color: var(--border);
  color: var(--text-soft);
  opacity: .7;
  cursor: default;
}
.danger-zone :slotted(.dz-btn:focus-visible) {
  outline: var(--focus-ring);
}
</style>
