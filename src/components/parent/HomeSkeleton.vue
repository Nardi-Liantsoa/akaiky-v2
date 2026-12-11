<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { useT } from '../../composables/useT'

// Chargement de l'accueil (NAR-311, canvas « Encore plus loin », board A) : des formes grises à la taille
// des cartes d'enfant, jamais un écran blanc. Zone role="status" présente dès l'insertion, texte
// « Chargement… » ajouté un instant après pour être annoncé une fois (même règle que StatusBlock).
// Formes en pulsation d'opacité, immobiles sous prefers-reduced-motion (règle globale de style.css).
const t = useT()
const announced = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined
onMounted(() => { timer = setTimeout(() => { announced.value = true }, 100) })
onBeforeUnmount(() => clearTimeout(timer))
</script>

<template>
  <div class="skeleton" role="status">
    <span class="visually-hidden">{{ announced ? t.status.loading : '' }}</span>
    <div class="cards" aria-hidden="true">
      <div v-for="n in 2" :key="n" class="card">
        <div class="head">
          <span class="dot" />
          <span class="lines"><span class="bar name" /><span class="bar line" /></span>
        </div>
        <span class="block" />
        <span class="actions"><span class="btn" /><span class="btn" /></span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.cards {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.card {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 16px;
  border-radius: 24px;
  background: var(--surface, #fff);
  /* Canvas « Animations », 3 : formes qui respirent, 1,6 s, décalées. */
  animation: pulse 1.6s ease-in-out infinite;
}
.card:nth-child(2) {
  animation-delay: 0.2s;
}
@keyframes pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.55; }
}
.head {
  display: flex;
  align-items: center;
  gap: 14px;
}
.dot {
  flex: none;
  width: 60px;
  height: 60px;
  border-radius: 50%;
  background: #efede6;
}
.lines {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 8px;
}
.bar {
  display: block;
  height: 14px;
  border-radius: 7px;
  background: #efede6;
}
.bar.name {
  width: 40%;
  height: 22px;
}
.bar.line {
  width: 65%;
}
.block {
  display: block;
  height: 64px;
  border-radius: 18px;
  background: #f4f1ea;
}
.actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.btn {
  display: block;
  height: 52px;
  border-radius: 16px;
  background: #efede6;
}
</style>
