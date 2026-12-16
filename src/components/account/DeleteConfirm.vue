<script setup lang="ts">
import AppIcon from '../ui/AppIcon.vue'
import { useConfirm } from '../../composables/useConfirm'
import AppButton from '../ui/AppButton.vue'
import ConfirmSheet from '../ui/ConfirmSheet.vue'
import SectionCard from '../ui/SectionCard.vue'

// Carte de suppression définitive : titre, explication et bouton sur la page ; la
// confirmation passe par la feuille commune (NAR-184) avec le mot de passe du compte.
// Le parent fait l'appel et renvoie l'erreur à afficher dans la feuille ; il ferme la
// feuille en quittant l'écran (succès).
// quiet : carte grise et lien rouge « Supprimer … » (ordinateur, maquette web pages 3 et 5) au lieu du bouton rouge.
// sheetOnly : pas de carte, seulement la feuille, ouverte par le parent (`ask`) depuis sa propre ligne (canvas, board 10).
defineProps<{ id: string, title: string, lead: string, items?: string[], action: string, confirm: string, busy: boolean, error: string, quiet?: boolean, sheetOnly?: boolean, itemsTitle?: string, passwordLabel?: string }>()
const emit = defineEmits<{ confirm: [password: string], cancel: [] }>()
const { target, opener, ask, close } = useConfirm<true>()

defineExpose({ ask, close })
function cancel() {
  close()
  emit('cancel')
}
</script>

<template>
  <ConfirmSheet
    v-if="sheetOnly && target" :id="id" :title="title" :items="items" :confirm="confirm" :busy="busy" :error="error"
    :items-title="itemsTitle" :password-label="passwordLabel" :opener="opener" require-password @close="cancel" @confirm="emit('confirm', $event)"
  >
    <slot />
  </ConfirmSheet>
  <SectionCard v-else-if="!sheetOnly" class="danger-zone" :class="{ quiet }" :title="title" :help="lead">
    <button v-if="quiet" type="button" class="btn-danger-link quiet-link" @click="ask(true, $event)">{{ action }}…</button>
    <AppButton v-else variant="danger" @click="ask(true, $event)"><AppIcon name="trash" :size="20" />{{ action }}</AppButton>
    <ConfirmSheet
      v-if="target" :id="id" :title="title" :items="items" :confirm="confirm" :busy="busy" :error="error"
      :items-title="itemsTitle" :password-label="passwordLabel" :opener="opener" require-password @close="cancel" @confirm="emit('confirm', $event)"
    >
      <slot />
    </ConfirmSheet>
  </SectionCard>
</template>

<style scoped>
.danger-zone {
  border: 1px solid color-mix(in srgb, var(--danger) 45%, transparent);
}
.danger-zone :deep(.section-title) {
  color: var(--danger);
}
.danger-zone.quiet {
  border: 1px solid var(--border);
  background: var(--surface-muted);
  box-shadow: none;
}
.danger-zone.quiet :deep(.section-title) {
  color: var(--text);
}
.quiet-link {
  display: inline-flex;
  align-items: center;
  justify-self: start;
  min-height: var(--tap);
  padding: 0;
  text-decoration: underline;
}
</style>
