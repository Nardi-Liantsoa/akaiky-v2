<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { DIAL, phoneFull, phoneLocal } from '../../lib/phone'

// Numéro avec l'indicatif devant (refonte NAR-268, PDF pages 4, 15, 16, 21) : « +261 | 34 12 345 67 ».
// La valeur reste la saisie complète attendue par les formulaires : « +261 34 12 345 67 » ; une saisie
// qui commence par « 0 » ou « + » est gardée telle quelle (le serveur la normalise) et l'indicatif gris
// disparaît alors. La saisie tapée est gardée telle quelle pendant la frappe (jamais réécrite). Les
// attributs (id, aria-describedby, aria-invalid du FormField) vont sur le champ.
defineOptions({ inheritAttrs: false })
const props = withDefaults(defineProps<{ modelValue: string, country?: 'MG' | 'FR' }>(), { country: 'MG' })
const emit = defineEmits<{ 'update:modelValue': [string] }>()
const prefix = computed(() => DIAL[props.country])
const placeholder = computed(() => (props.country === 'FR' ? '6 12 34 56 78' : '34 12 345 67'))
const local = ref(phoneLocal(props.modelValue, prefix.value))
// Valeur changée de l'extérieur (fiche chargée, préremplissage) : l'affichage suit.
watch(() => props.modelValue, (v) => { if (phoneFull(local.value, prefix.value) !== v.trim()) local.value = phoneLocal(v, prefix.value) })
const showPrefix = computed(() => !/^[+0]/.test(local.value.trim()))
function input(e: Event) {
  local.value = (e.target as HTMLInputElement).value
  emit('update:modelValue', phoneFull(local.value, prefix.value))
}
</script>

<template>
  <div class="phone-field">
    <span v-if="showPrefix" class="prefix" aria-hidden="true">{{ prefix }}</span>
    <input v-bind="$attrs" class="input" type="tel" inputmode="tel" autocomplete="off" :value="local" :placeholder="placeholder" data-selectable @input="input">
  </div>
</template>

<style scoped>
.phone-field {
  display: flex;
  align-items: stretch;
  border: 1.5px solid var(--border-strong);
  border-radius: var(--radius-sm);
  background: var(--surface);
  overflow: hidden;
}
.phone-field:focus-within {
  outline: var(--focus-ring);
  outline-offset: 1px;
}
.prefix {
  display: grid;
  flex: none;
  place-items: center;
  padding: 0 var(--space-3);
  border-right: 1.5px solid var(--border);
  background: var(--surface-muted);
  font-weight: 700;
}
.input {
  flex: 1;
  min-width: 0;
  border: 0;
  border-radius: 0;
  outline: none;
}
.input:focus,
.input:focus-visible {
  outline: none;
  box-shadow: none;
}
</style>
