<script setup lang="ts">
import { ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import type { Child } from '../../api/children'
import { listDevices } from '../../api/devices'
import { useT } from '../../composables/useT'
import AppIcon from '../ui/AppIcon.vue'

// Lien vers « Téléphone de … » sous l'aperçu de la carte (retour utilisateur du 11/12/2026) : le menu « ⋯ » est
// retiré du téléphone, la page du téléphone relié reste à un toucher. Modèle du dernier téléphone vu, sinon l'aide.
const props = defineProps<{ child: Child }>()
const t = useT()
const model = ref<string | null>(null)
watch(() => props.child.id, (id) => {
  model.value = null
  void listDevices(id).then((list) => {
    if (id !== props.child.id) return
    const last = [...list].sort((a, b) => Date.parse(b.lastSeenAt) - Date.parse(a.lastSeenAt))[0]
    model.value = last?.model ?? null
  }).catch(() => {})
}, { immediate: true })
</script>

<template>
  <RouterLink class="phone-link" :to="{ name: 'telephone', params: { id: child.id } }">
    <span class="icon icon-chip" aria-hidden="true"><AppIcon name="smartphone" :size="20" /></span>
    <span class="text">
      <strong>{{ t.children.menu.phone(child.firstName) }}</strong>
      <span>{{ model ? t.children.menu.phoneLinked(model) : t.children.menu.phoneHint }}</span>
    </span>
    <AppIcon name="chevron-right" :size="20" />
  </RouterLink>
</template>

<style scoped>
.phone-link {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  min-height: var(--tap);
  padding: var(--space-3) var(--space-4);
  border-radius: var(--radius-sm);
  background: var(--surface-muted);
  color: var(--text);
  text-decoration: none;
}
.phone-link:focus-visible {
  outline: var(--focus-ring);
  outline-offset: var(--focus-offset);
}
.icon {
  display: grid;
  flex: none;
  place-items: center;
  width: 40px;
  height: 40px;
  border-radius: 12px;
}
.text {
  display: grid;
  flex: 1;
  min-width: 0;
}
.text span {
  overflow: hidden;
  color: var(--text-soft);
  font-size: var(--fs-small);
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
