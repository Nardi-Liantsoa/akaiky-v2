<script setup lang="ts">
import { ref } from 'vue'

// Code à 6 chiffres en cases (refonte NAR-268, PDF page 24) : un seul vrai champ (libellé, clavier
// numérique, gestionnaire de mots de passe, lecteur d'écran), transparent au-dessus de 6 cases qui
// montrent un point par chiffre et la case en cours. Les attributs du FormField vont sur le champ.
defineOptions({ inheritAttrs: false })
// dots (NAR-302, coffre du code parent) : six points ronds sur fond sombre au lieu des cases.
const props = defineProps<{ modelValue: string, dots?: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [string] }>()
const focused = ref(false)
function input(e: Event) {
  const el = e.target as HTMLInputElement
  const digits = el.value.replace(/\D/g, '').slice(0, 6)
  el.value = digits
  emit('update:modelValue', digits)
}
</script>

<template>
  <div class="code-boxes" :class="{ focused, full: props.modelValue.length >= 6, dots }">
    <span v-for="i in 6" :key="i" class="box" :class="{ filled: props.modelValue.length >= i, current: props.modelValue.length === i - 1 }" aria-hidden="true">
      {{ !dots && props.modelValue.length >= i ? '•' : '' }}
    </span>
    <input
      v-bind="$attrs" class="real" type="password" inputmode="numeric" autocomplete="off"
      :value="props.modelValue" @input="input" @focus="focused = true" @blur="focused = false"
    >
  </div>
</template>

<style scoped>
.code-boxes {
  position: relative;
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: var(--space-2);
}
.box {
  display: grid;
  place-items: center;
  height: 52px;
  border: 1.5px solid var(--border-strong);
  border-radius: var(--radius-sm);
  background: var(--surface);
  font-size: 1.5rem;
  font-weight: 900;
}
.focused .box.current,
.focused.full .box:last-child {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 30%, transparent);
}
.box.current-unused {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 30%, transparent);
}
.real {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  border: 0;
  background: transparent;
  color: transparent;
  caret-color: transparent;
  letter-spacing: 3em;
  opacity: 0.01;
  cursor: text;
}
.code-boxes:has(.real[aria-invalid='true']) .box {
  border-color: var(--danger);
}
/* Points (coffre sombre) : un rond par chiffre, allumé une fois tapé. */
.dots {
  display: flex;
  justify-content: center;
  gap: 14px;
}
.dots .box {
  width: 18px;
  height: 18px;
  border: 2px solid #5c6375;
  border-radius: 50%;
  background: transparent;
  transition: background-color var(--duree-petit, 200ms) var(--courbe-entree, ease-out), border-color var(--duree-petit, 200ms);
}
.dots .box.filled {
  border-color: #8fd3ad;
  background: #8fd3ad;
}
.dots.focused .box.current {
  border-color: var(--k-card, #fff);
  box-shadow: none;
}
.dots:has(.real[aria-invalid='true']) .box.filled {
  border-color: #e8907f;
  background: #e8907f;
}
</style>
