<script setup lang="ts">
import AppIcon from './AppIcon.vue'
import type { IconName } from './icons'
import { nextTick, onMounted, ref, watch } from 'vue'
import PasswordInput from '../PasswordInput.vue'
import ChildSheet from '../parent/ChildSheet.vue'
import { useT } from '../../composables/useT'
import AppButton from './AppButton.vue'

// Confirmation unique de toute action destructive (NAR-184) : feuille du bas de
// ChildSheet (Teleport, pile des feuilles : Échap, retour Android, fond ; focus gardé,
// rendu au bouton d'origine à la fermeture). Titre, conséquences en liste, bouton
// danger et « Annuler » ; mot de passe facultatif (requirePassword), erreur dans la
// feuille. Le parent fait l'appel seulement à l'événement confirm, et ferme la feuille.
// Pendant l'appel (busy), rien ne la ferme : l'action ne s'annulerait pas.
const props = withDefaults(defineProps<{
  title: string
  confirm: string
  // Libellé du bouton d'abandon (maquette : « Garder », « Laisser ouvert jusqu'à 16:52 ») ; sinon « Annuler ».
  cancel?: string
  items?: string[]
  lead?: string
  busy?: boolean
  error?: string
  requirePassword?: boolean
  opener?: HTMLElement | null
  id?: string
  // Icône du bouton de confirmation (NAR-229, « Retirer ce téléphone ») ; aussi celle de la
  // pastille en tête de la boîte (NAR-263). Sans elle : pas d'icône sur le bouton, pastille
  // d'avertissement.
  confirmIcon?: IconName
  // Ton de l'action (NAR-263, maquette) : `danger` (retirer, supprimer) en rouge, `primary`
  // (reverrouiller) en vert, pastille de la même couleur.
  tone?: 'danger' | 'primary'
  // Maquette « Famille et Mon compte réorganisés » (NAR-320) : « Action définitive. Seront effacés : » en
  // rouge au-dessus de la liste (puces rouges), libellé du mot de passe sans phrase d'introduction.
  itemsTitle?: string
  passwordLabel?: string
}>(), { items: () => [], lead: '', busy: false, error: '', requirePassword: false, opener: null, id: 'confirm-sheet', confirmIcon: undefined, tone: 'danger' })
const emit = defineEmits<{ confirm: [password: string], close: [] }>()
const t = useT()
const password = ref('')
const field = ref<HTMLElement | null>(null)

function close() { if (!props.busy) emit('close') }
function submit() {
  if (props.busy || (props.requirePassword && !password.value)) return
  emit('confirm', props.requirePassword ? password.value : '')
}
// Mot de passe demandé : le champ prend le focus (après celui de la feuille).
const focusField = () => { if (props.requirePassword) void nextTick(() => field.value?.querySelector('input')?.focus()) }
onMounted(focusField)
// Fin d'un envoi, feuille encore ouverte (échec) : le mot de passe saisi est effacé,
// jamais gardé pour un nouvel essai ; le champ reprend le focus.
watch(() => props.busy, (now, before) => {
  if (before && !now && password.value) { password.value = ''; focusField() }
})
</script>

<template>
  <!-- Boîte centrée (maquette, pages 36 à 50) ; avec mot de passe, feuille du bas (le clavier
       pousse le contenu vers le haut, page 39). -->
  <ChildSheet :title="title" :opener="opener" alert :centered="!requirePassword" :close-disabled="busy" @close="close">
    <template v-if="!requirePassword" #icon>
      <span class="badge" :class="tone" aria-hidden="true"><AppIcon :name="confirmIcon ?? 'warning'" :size="24" /></span>
    </template>
    <form :id="`${id}-form`" class="confirm" :aria-busy="busy" @submit.prevent="submit">
      <p v-if="lead" class="lead">{{ lead }}</p>
      <p v-if="itemsTitle" class="items-title">{{ itemsTitle }}</p>
      <ul v-if="items.length" class="items" :class="{ dots: itemsTitle }">
        <li v-for="item in items" :key="item">{{ item }}</li>
      </ul>
      <slot />
      <template v-if="requirePassword">
        <p v-if="!passwordLabel" class="lead">{{ t.deletion.passwordLead }}</p>
        <div ref="field" class="field">
          <label :for="`${id}-password`">{{ passwordLabel ?? t.deletion.passwordLabel }}</label>
          <PasswordInput :id="`${id}-password`" v-model="password" autocomplete="current-password" />
        </div>
      </template>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
    </form>
    <template #actions>
      <div class="actions">
        <AppButton :variant="tone === 'primary' ? 'primary' : 'danger'" type="submit" :form="`${id}-form`" block :disabled="busy || (requirePassword && !password)">
          <AppIcon v-if="confirmIcon && !busy" :name="confirmIcon" :size="20" />{{ busy ? t.confirmSheet.busy : confirm }}
        </AppButton>
        <AppButton variant="ghost" block :disabled="busy" @click="close">{{ cancel ?? t.confirmSheet.cancel }}</AppButton>
      </div>
    </template>
  </ChildSheet>
</template>

<style scoped>
/* Pastille d'en-tête (maquette) : icône de l'action sur fond teinté de son ton. */
.badge {
  display: inline-grid;
  place-items: center;
  width: 52px;
  height: 52px;
  border-radius: 50%;
  background: color-mix(in srgb, var(--danger) 12%, var(--surface));
  color: var(--danger);
}
.badge.primary {
  background: var(--accent-soft);
  color: var(--accent);
}
/* L'icône prend la couleur du ton, jamais celle propre à son nom (style.css : cadenas orange…). */
.badge :deep(svg) {
  color: inherit;
}
.lead {
  margin: 0 0 12px;
  color: var(--text-soft);
}
.items {
  margin: 0 0 16px;
  padding-left: 20px;
}
.items li {
  margin-bottom: 4px;
}
.error {
  margin: 0 0 12px;
}
.items-title {
  margin: 0 0 10px;
  color: var(--danger);
  font-weight: 900;
}
.items.dots {
  padding-left: 22px;
  line-height: 1.45;
}
.items.dots li {
  margin-bottom: 8px;
}
.items.dots li::marker {
  color: var(--danger);
  font-size: 1.1em;
}
.actions {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 12px;
}
</style>
