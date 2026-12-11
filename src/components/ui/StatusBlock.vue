<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useSlots } from 'vue'
import { useT } from '../../composables/useT'
import AppButton from './AppButton.vue'

// Bloc d'état commun (NAR-183) : chargement, erreur de chargement, liste vide.
// - loading : texte dans une zone role="status" présente dès l'insertion ; le texte n'y
//   devient visible (donc lu) qu'un instant après, car une zone insérée déjà remplie n'est
//   pas annoncée. Lu une seule fois : le texte ne change plus tant que le bloc reste monté.
//   Canvas (NAR-310, animation 3) : après 300 ms sans réponse, des formes d'attente
//   (décoratives) respirent l'une après l'autre ; immobiles sous prefers-reduced-motion.
//   Leur place est réservée dès l'insertion : rien ne saute quand elles apparaissent.
// - error : message et « Réessayer » (événement retry), role="alert".
// - empty : texte, et une action facultative (emplacement « action »).
// fill : hauteur réservée d'une zone de page ; card : présenté dans une carte.
export type StatusBlockState = 'loading' | 'error' | 'empty'

const props = withDefaults(defineProps<{
  state: StatusBlockState
  text?: string
  fill?: boolean
  card?: boolean
}>(), { text: '', fill: false, card: false })
const emit = defineEmits<{ retry: [] }>()
const slots = useSlots()
const t = useT()

// Délai avant de montrer le texte de chargement : la zone vide doit d'abord exister
// dans l'arbre d'accessibilité pour que son contenu soit annoncé.
const ANNOUNCE_DELAY_MS = 100
// Formes d'attente : seulement si la réponse tarde (une réponse rapide ne fait rien clignoter).
const SKELETON_DELAY_MS = 300
const announced = ref(false)
const slow = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined
let slowTimer: ReturnType<typeof setTimeout> | undefined
onMounted(() => {
  timer = setTimeout(() => { announced.value = true }, ANNOUNCE_DELAY_MS)
  slowTimer = setTimeout(() => { slow.value = true }, SKELETON_DELAY_MS)
})
onBeforeUnmount(() => { clearTimeout(timer); clearTimeout(slowTimer) })

const message = computed(() => props.text || (props.state === 'loading' ? t.value.status.loading : ''))
const classes = computed(() => ['status-block', `is-${props.state}`, { fill: props.fill, card: props.card, error: props.state === 'error' }])
</script>

<template>
  <div v-if="state === 'loading'" :class="classes" role="status">
    <span class="label" :class="{ pending: !announced }">{{ message }}</span>
    <span class="skeleton" :class="{ shown: slow }" aria-hidden="true"><span class="bone" /><span class="bone" /><span class="bone" /></span>
  </div>
  <div v-else-if="state === 'error'" :class="classes" role="alert">
    <p class="label">{{ message }}</p>
    <AppButton variant="ghost" @click="emit('retry')">{{ t.errors.retry }}</AppButton>
  </div>
  <div v-else :class="classes">
    <p class="label">{{ message }}</p>
    <div v-if="slots.action" class="action"><slot name="action" /></div>
  </div>
</template>

<style scoped>
.status-block {
  margin: var(--space-1) 0 var(--space-3);
}
.status-block.card,
.status-block.fill {
  margin: 0;
}
/* Même écart sous un bandeau d'erreur que la règle globale .error. */
.status-block.is-error {
  margin: 0 0 var(--space-4);
}
.is-loading {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: var(--space-3);
  min-height: var(--tap);
  color: var(--text-soft);
  font-weight: 700;
}
.is-loading.fill {
  align-items: center;
  min-height: 30vh;
}
.pending {
  visibility: hidden;
}
/* Formes d'attente (canvas, animation 3) : barres grises qui respirent, décalées de 0,2 s. */
.skeleton {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  width: 100%;
  max-width: 420px;
  opacity: 0;
}
.skeleton.shown {
  opacity: 1;
}
.bone {
  display: block;
  height: 12px;
  border-radius: var(--radius-pill);
  background: var(--surface-muted);
  animation: akaiky-breathe 1.6s ease-in-out infinite;
}
.bone:nth-child(2) {
  width: 80%;
  animation-delay: 0.2s;
}
.bone:nth-child(3) {
  width: 60%;
  animation-delay: 0.4s;
}
@media (prefers-reduced-motion: reduce) {
  .bone {
    animation: none;
  }
}
.label {
  margin: 0;
}
.is-error .label {
  margin: 0 0 var(--space-3);
}
.is-empty .label {
  color: var(--text-soft);
}
.action {
  margin-top: var(--space-4);
}
</style>
