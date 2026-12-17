<script setup lang="ts">
import AppIcon from '../ui/AppIcon.vue'
import { useT } from '../../composables/useT'

// Maquette NAR-327, étape 1 « Avant de commencer » : ce qu'il faut faire avant que tout soit effacé.
// Chaque point se coche ; rien n'empêche de continuer, le bouton dit seulement combien sont cochés.
// done : indices cochés, tenus par la vue (le retour à l'étape 1 les retrouve).
defineProps<{ name: string }>()
const done = defineModel<number[]>({ required: true })
const t = useT()
function toggle(i: number) {
  done.value = done.value.includes(i) ? done.value.filter((n) => n !== i) : [...done.value, i]
}
</script>

<template>
  <section class="card prep">
    <h2 class="step-title">{{ t.pairing.stepTitles[0] }}</h2>
    <p class="lead">{{ t.pairing.prep.lead(name) }}</p>
    <ul class="items">
      <li v-for="(it, i) in t.pairing.prep.items" :key="i">
        <button type="button" role="checkbox" class="item" :aria-checked="done.includes(i)" @click="toggle(i)">
          <span class="box" :class="{ on: done.includes(i) }" aria-hidden="true"><AppIcon v-if="done.includes(i)" name="check" :size="16" /></span>
          <span class="text"><strong>{{ it.title }}</strong><span class="sub">{{ it.sub }}</span></span>
        </button>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.prep {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 18px;
  border-radius: 24px;
}
.step-title {
  margin: 0 0 4px;
  font-size: 20px;
  font-weight: 900;
}
.lead {
  margin: 0 0 6px;
  color: var(--k-soft, #464a55);
  font-size: 15px;
  font-weight: 700;
  line-height: 1.4;
}
.items {
  margin: 0;
  padding: 0;
  list-style: none;
}
.item {
  display: flex;
  gap: 12px;
  align-items: flex-start;
  width: 100%;
  min-height: 56px;
  padding: 10px 0;
  border: 0;
  border-top: 1px solid var(--k-line, #efebe4);
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.box {
  display: grid;
  flex: none;
  place-items: center;
  width: 26px;
  height: 26px;
  margin-top: 2px;
  border: 2px solid var(--border-strong, #c9c3b8);
  border-radius: 8px;
  background: var(--k-card, #fff);
}
.box.on {
  border-color: var(--call);
  background: var(--call);
  color: var(--on-color, #fff);
}
.box.on :deep(svg) {
  color: var(--on-color, #fff) !important;
}
.text {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.text strong {
  font-size: 15px;
  font-weight: 800;
}
.sub {
  color: var(--text-soft);
  font-size: 13px;
  line-height: 1.35;
}
</style>
