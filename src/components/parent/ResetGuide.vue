<script setup lang="ts">
import { computed } from 'vue'
import AppIcon from '../ui/AppIcon.vue'
import { useT } from '../../composables/useT'

// Maquette NAR-327, étape 2 « Remettre à zéro » : le parent choisit la marque, le chemin du menu
// s'affiche pas à pas. Chemins écrits d'après les menus connus, à vérifier sur de vrais téléphones.
export type Brand = 'samsung' | 'xiaomi' | 'tecno' | 'other'
const BRANDS: Brand[] = ['samsung', 'xiaomi', 'tecno', 'other']
defineProps<{ name: string }>()
const brand = defineModel<Brand>({ required: true })
const t = useT()
const path = computed(() => t.value.pairing.reset.brands[brand.value].path)
</script>

<template>
  <section class="card reset">
    <h2 class="step-title">{{ t.pairing.stepTitles[1] }}</h2>
    <span class="ask">{{ t.pairing.reset.brandQuestion }}</span>
    <div class="brands" role="group" :aria-label="t.pairing.reset.brandGroup">
      <button v-for="b in BRANDS" :key="b" type="button" class="brand" :class="{ on: b === brand }" :aria-pressed="b === brand" @click="brand = b">
        {{ t.pairing.reset.brands[b].label }}
      </button>
    </div>
    <div class="path">
      <span class="on-phone">{{ t.pairing.reset.onPhone(name) }}</span>
      <ol>
        <li v-for="(label, i) in path" :key="i"><span class="n" aria-hidden="true">{{ i + 1 }}</span>{{ label }}</li>
      </ol>
    </div>
    <span class="search">{{ t.pairing.reset.search }}</span>
  </section>
  <p class="note"><AppIcon name="info" :size="18" class="note-ic" /><span>{{ t.pairing.reset.note }}</span></p>
</template>

<style scoped>
.reset {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 18px;
  border-radius: 24px;
}
.step-title {
  margin: 0;
  font-size: 20px;
  font-weight: 900;
}
.ask {
  color: var(--k-soft, #464a55);
  font-weight: 700;
}
.brands {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.brand {
  min-height: 48px;
  border: 2px solid var(--border, #e0dbd1);
  border-radius: var(--radius-pill);
  background: var(--k-card, #fff);
  color: var(--ink);
  font: inherit;
  font-size: 14px;
  font-weight: 800;
  cursor: pointer;
}
.brand.on {
  border-color: var(--call);
  background: var(--tint-mint);
}
.path {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px;
  border-radius: 16px;
  background: var(--bg-parent, #f6f3ee);
}
.on-phone {
  color: var(--text-soft);
  font-size: 12px;
  font-weight: 800;
}
.path ol {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.path li {
  display: flex;
  align-items: center;
  gap: 10px;
  font-weight: 700;
}
.n {
  display: grid;
  flex: none;
  place-items: center;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: var(--ink);
  color: var(--surface, #fff);
  font-size: 12px;
  font-weight: 900;
}
.search {
  color: var(--text-soft);
  font-size: 13px;
  line-height: 1.4;
}
.note {
  display: flex;
  gap: 10px;
  align-items: flex-start;
  margin: 14px 0 0;
  padding: 12px 14px;
  border-radius: 18px;
  background: var(--tint-butter);
  color: var(--warning-ink, #5c3d00);
  font-size: 14px;
  line-height: 1.4;
}
.note-ic {
  flex: none;
  margin-top: 1px;
}
</style>
