<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useT } from '../../composables/useT'
import { appliedSteps } from '../../store/appliedSteps'
import { children } from '../../store/children'
import AppIcon from '../ui/AppIcon.vue'

// Pastille « Réglage appliqué » (canvas, animation 5, NAR-310) : trois segments qui se
// remplissent (scaleX, 200 ms chacun, l'un après l'autre) et une coche qui rebondit à chaque
// étape franchie. Les étapes sont celles du store (réponses réelles), jamais une minuterie.
// Zone role="status" présente le temps des étapes : chaque nouvelle étape est annoncée. Sans mouvement sous
// prefers-reduced-motion (segments pleins, coche posée).
const t = useT()
const step = computed(() => appliedSteps.step)
const name = computed(() => children.items.find((c) => c.id === appliedSteps.childId)?.firstName ?? '')
const text = computed(() => [t.value.motion.saved, t.value.motion.sent, t.value.motion.applied][step.value - 1] ?? '')
// Segments remplis d'après `filled`, posé une image après l'étape : à l'apparition de la pastille,
// les segments partent vides et se remplissent. Franchis d'un coup (Enregistré puis Envoyé) : le
// second attend la fin du premier.
const filled = ref(0)
const from = ref(0)
watch(step, (now) => {
  from.value = now > filled.value ? filled.value : 0
  if (!now) { filled.value = 0; return }
  requestAnimationFrame(() => requestAnimationFrame(() => { filled.value = appliedSteps.step }))
})
const delay = (n: number) => `${Math.max(0, n - from.value - 1) * 200}ms`
</script>

<template>
  <Teleport to="body">
    <div class="applied-zone">
      <Transition name="applied">
        <div v-if="step" class="applied" :class="`step-${step}`" role="status">
          <span :key="step" class="check" aria-hidden="true"><AppIcon name="check" :size="16" /></span>
          <span class="text">
            <span class="visually-hidden">{{ t.motion.steps }} · </span><strong>{{ text }}</strong><span v-if="name" class="who"> · {{ name }}</span>
          </span>
          <span class="segs" aria-hidden="true">
            <span v-for="n in 3" :key="n" class="seg"><span class="fill" :class="{ on: filled >= n }" :style="{ transitionDelay: delay(n) }" /></span>
          </span>
        </div>
      </Transition>
    </div>
  </Teleport>
</template>

<style scoped>
.applied-zone {
  position: fixed;
  z-index: 49;
  left: calc(var(--safe-left) + var(--space-3));
  right: calc(var(--safe-right) + var(--space-3));
  bottom: calc(var(--tab-height) + var(--safe-bottom) + var(--space-3));
  display: flex;
  justify-content: center;
  pointer-events: none;
}
@media (min-width: 1024px) {
  .applied-zone {
    bottom: calc(var(--safe-bottom) + var(--space-5));
  }
}
.applied {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  max-width: 420px;
  padding: var(--space-2) var(--space-4) var(--space-2) var(--space-2);
  border-radius: var(--radius-pill);
  background: #1f2430;
  color: #fff;
  font-size: 14px;
}
.check {
  display: grid;
  flex: none;
  place-items: center;
  width: 28px;
  height: 28px;
  border-radius: 50%;
  background: #2f9e62;
  animation: akaiky-check-pop var(--duree-feuille) var(--courbe-entree);
}
.text {
  min-width: 0;
}
.who {
  opacity: 0.75;
}
.segs {
  display: flex;
  flex: none;
  gap: 4px;
}
.seg {
  position: relative;
  width: 18px;
  height: 6px;
  overflow: hidden;
  border-radius: var(--radius-pill);
  background: rgba(255, 255, 255, 0.22);
}
.fill {
  position: absolute;
  inset: 0;
  background: #4ad08a;
  transform: scaleX(0);
  transform-origin: left center;
  transition: transform var(--duree-petit) var(--courbe-entree);
}
.fill.on {
  transform: scaleX(1);
}
.applied-enter-active {
  transition: transform var(--duree-feuille) var(--courbe-entree), opacity var(--duree-feuille) var(--courbe-entree);
}
.applied-leave-active {
  transition: transform var(--duree-petit) var(--courbe-sortie), opacity var(--duree-petit) var(--courbe-sortie);
}
.applied-enter-from,
.applied-leave-to {
  transform: translateY(16px);
  opacity: 0;
}
</style>
