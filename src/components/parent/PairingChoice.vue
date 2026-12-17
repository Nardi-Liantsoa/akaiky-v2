<script setup lang="ts">
import AppButton from '../ui/AppButton.vue'
import { useT } from '../../composables/useT'

// Maquette NAR-326, écran 1 « Choisir la protection » : sans réinitialisation (protection partielle,
// choisie d'emblée) ou avec (protection complète). Ce que chacune bloque et coûte, puis « Continuer ».
export type PairingMethod = 'partial' | 'full'
const METHODS: PairingMethod[] = ['partial', 'full']
const picked = defineModel<PairingMethod>({ required: true })
const emit = defineEmits<{ next: [] }>()
const t = useT()
</script>

<template>
  <div class="choice" role="radiogroup" :aria-label="t.pairing.method.group">
    <button
      v-for="m in METHODS" :key="m" type="button" role="radio" class="card option" :class="{ on: picked === m }"
      :aria-checked="picked === m" @click="picked = m"
    >
      <span class="head"><strong>{{ t.pairing.method[m].title }}</strong><span class="pill" :class="m">{{ t.pairing.method[m].pill }}</span></span>
      <span class="lead">{{ t.pairing.method[m].lead }}</span>
      <span class="facts"><span v-for="f in t.pairing.method[m].facts" :key="f" class="fact">{{ f }}</span></span>
    </button>
  </div>
  <p class="warn"><strong>{{ t.pairing.method.warnStrong }}</strong>{{ t.pairing.method.warn }}</p>
  <AppButton block class="next" @click="emit('next')">{{ t.pairing.method.next }}</AppButton>
</template>

<style scoped>
.choice {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.option {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
  padding: 18px;
  border: 3px solid transparent;
  border-radius: 24px;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.option.on {
  border-color: var(--call);
}
.head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}
.head strong {
  font-size: 17px;
  font-weight: 900;
}
.pill {
  flex: none;
  padding: 3px 10px;
  border-radius: var(--radius-pill);
  font-size: 12px;
  font-weight: 800;
}
.pill.partial {
  background: var(--tint-butter);
  color: var(--warning-ink, #5c3d00);
}
.pill.full {
  background: var(--tint-mint);
  color: var(--k-green-ink, #0a5a44);
}
.lead {
  color: var(--k-soft, #464a55);
  font-size: 14px;
  line-height: 1.4;
}
.facts {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.fact {
  padding: 4px 10px;
  border-radius: var(--radius-pill);
  background: var(--surface-muted, #efebe4);
  font-size: 12px;
  font-weight: 800;
}
.warn {
  margin: 14px 0 0;
  padding: 12px 14px;
  border-radius: 18px;
  background: var(--tint-butter);
  color: var(--warning-ink, #5c3d00);
  font-size: 14px;
  line-height: 1.4;
}
.next {
  min-height: 54px;
  margin-top: 18px;
}
</style>
