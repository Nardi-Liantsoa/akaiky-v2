<script setup lang="ts">
import { computed } from 'vue'
import AppIcon from '../ui/AppIcon.vue'
import { dismissSync, useConfigSync } from '../../composables/useConfigSync'
import { cancelPending, dismissFailed, sendPending, usePendingWrite } from '../../composables/usePendingWrite'
import { useT } from '../../composables/useT'
import { children } from '../../store/children'

// Pastille « Enregistré · Envoyé · Appliqué » (NAR-311, canvas « Encore plus loin », board B), posée par la
// coquille parent : elle suit un enregistrement d'écran en écran (fiche contact → Contacts) jusqu'au
// téléphone de l'enfant, d'après les versions relues par le serveur (useConfigSync), jamais une estimation.
const t = useT()
const { sync } = useConfigSync()
const name = computed(() => children.items.find((c) => c.id === sync.childId)?.firstName ?? '')
const shown = computed(() => !!sync.childId && sync.step > 0 && !!name.value)
const title = computed(() => (sync.step === 3 ? t.value.sync.pillDone(name.value) : sync.late ? t.value.sync.pillLate(name.value) : t.value.sync.pillTitle(name.value)))
const line = computed(() => (sync.resent ? t.value.sync.resent(sync.resent) : sync.step === 3 ? t.value.sync.stepDone : sync.late ? t.value.sync.stepLate : sync.step === 2 ? t.value.sync.stepSent : t.value.sync.stepSaved))
// Enregistrement gardé sans Internet, ou refusé à son renvoi (NAR-354, canvas « Akaiky · Pas d'Internet », pages 4-5) :
// il passe avant le suivi d'un autre réglage.
const { pendingWrite } = usePendingWrite()
</script>

<template>
  <Transition name="sync">
    <div v-if="pendingWrite.pending" class="sync-pill waiting" data-testid="sync-pending">
      <div class="head">
        <span class="badge" aria-hidden="true"><AppIcon name="wifi-off" :size="18" /></span>
        <span class="texts" role="status">
          <strong>{{ t.sync.notSavedTitle }}</strong>
          <span>{{ pendingWrite.pending.label }} · {{ t.sync.notSavedLine }}</span>
        </span>
      </div>
      <span class="bars" aria-hidden="true">
        <span class="bar wait" />
        <span class="bar" />
        <span class="bar" />
      </span>
      <span class="labels" aria-hidden="true"><span class="wait">{{ t.sync.waiting }}</span><span>{{ t.sync.steps[1] }}</span><span>{{ t.sync.steps[2] }}</span></span>
      <div class="actions">
        <button type="button" class="solid" :disabled="pendingWrite.sending" @click="sendPending">{{ pendingWrite.sending ? t.sync.resending : t.sync.retry }}</button>
        <button type="button" class="outline" :disabled="pendingWrite.sending" @click="cancelPending">{{ t.sync.cancelChange }}</button>
      </div>
    </div>
    <div v-else-if="pendingWrite.failed" class="sync-pill waiting" data-testid="sync-failed">
      <div class="head">
        <span class="badge" aria-hidden="true"><AppIcon name="warning" :size="18" /></span>
        <span class="texts" role="alert">
          <strong>{{ t.sync.failedTitle(pendingWrite.failed.label) }}</strong>
          <span>{{ pendingWrite.failed.message }}</span>
        </span>
        <button type="button" class="close" :aria-label="t.sync.close" @click="dismissFailed"><AppIcon name="cross" :size="20" /></button>
      </div>
    </div>
    <div v-else-if="shown" class="sync-pill" :class="{ done: sync.step === 3, late: sync.late }" data-testid="sync-steps">
      <div class="head">
        <span class="badge" aria-hidden="true">
          <AppIcon v-if="sync.step === 3" name="check" :size="18" />
          <span v-else-if="sync.late" class="dot" />
          <span v-else class="spin" />
        </span>
        <span class="texts" role="status">
          <strong>{{ title }}</strong>
          <span>{{ line }}</span>
        </span>
        <button type="button" class="close" :aria-label="t.sync.close" @click="dismissSync"><AppIcon name="cross" :size="20" /></button>
      </div>
      <span class="bars" aria-hidden="true">
        <span v-for="n in 3" :key="n" class="bar" :class="{ on: sync.step >= n }" />
      </span>
      <span class="labels" aria-hidden="true"><span v-for="(s, i) in t.sync.steps" :key="i" :class="{ on: sync.step > i }">{{ s }}</span></span>
    </div>
  </Transition>
</template>

<style scoped>
/* Canvas « Encore plus loin », board B : pastille sombre en bas de l'écran, au-dessus des onglets. */
.sync-pill {
  position: fixed;
  z-index: 40;
  left: calc(14px + var(--safe-left));
  right: calc(14px + var(--safe-right));
  bottom: calc(var(--tab-height) + var(--safe-bottom) + 12px);
  display: flex;
  flex-direction: column;
  gap: 10px;
  max-width: 420px;
  margin: 0 auto;
  padding: 16px;
  border-radius: 22px;
  background: #1f2330;
  color: #fff;
  box-shadow: 0 12px 28px rgb(31 35 48 / 0.25);
}
@media (min-width: 1024px) {
  .sync-pill {
    left: auto;
    right: calc(24px + var(--safe-right));
    bottom: calc(24px + var(--safe-bottom));
    width: 390px;
  }
}
.head {
  display: flex;
  align-items: center;
  gap: 12px;
}
.badge {
  display: grid;
  flex: none;
  place-items: center;
  width: 40px;
  height: 40px;
  border-radius: 50%;
  background: #2b3040;
}
.done .badge {
  background: #206b4a;
  color: #fff;
}
.badge :deep(svg),
.close :deep(svg) {
  color: inherit !important;
}
.spin {
  width: 18px;
  height: 18px;
  border: 3px solid #8fd3ad;
  border-right-color: transparent;
  border-radius: 50%;
  box-sizing: border-box;
  animation: sync-spin 0.9s linear infinite;
}
@keyframes sync-spin {
  to { transform: rotate(360deg); }
}
.dot {
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: #f2c46d;
}
.texts {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-width: 0;
}
.texts strong {
  font-size: 16px;
  font-weight: 900;
}
.texts span {
  color: #b9bfcc;
  font-size: 13px;
  font-weight: 700;
}
.close {
  flex: none;
  width: 44px;
  height: 44px;
  margin: -8px -8px -8px 0;
  border: 0;
  border-radius: 50%;
  background: none;
  color: #b9bfcc;
  cursor: pointer;
}
.bars {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
}
.bar {
  position: relative;
  overflow: hidden;
  height: 6px;
  border-radius: 3px;
  background: #3a3f4d;
}
/* Canvas « Animations », 5 : chaque segment se remplit en 200 ms (scaleX), la coche rebondit. */
.bar::after {
  content: '';
  position: absolute;
  inset: 0;
  background: #8fd3ad;
  transform: scaleX(0);
  transform-origin: left;
  transition: transform var(--duree-petit, 200ms) var(--courbe-entree, ease-out);
}
.bar.on::after {
  transform: scaleX(1);
}
.done .badge :deep(svg) {
  animation: sync-check 400ms var(--courbe-entree, ease-out);
}
@keyframes sync-check {
  0% { transform: scale(0.4); }
  60% { transform: scale(1.2); }
}
.labels {
  display: flex;
  justify-content: space-between;
  color: #7d8392;
  font-size: 11px;
  font-weight: 800;
}
.labels .on {
  color: #b9bfcc;
}
/* Pas enregistré (NAR-354) : première étape en jaune « En attente », deux boutons. */
.waiting .badge {
  color: #f2c46d;
}
.bar.wait {
  background: #f2c46d;
}
.labels .wait {
  color: #f2c46d;
}
.actions {
  display: flex;
  gap: 8px;
}
.actions button {
  flex: 1;
  min-height: 44px;
  border-radius: 999px;
  font: inherit;
  font-size: 14px;
  font-weight: 800;
  cursor: pointer;
}
.actions .solid {
  border: 0;
  background: #fff;
  color: #1f2330;
}
.actions .outline {
  border: 1px solid #5b6070;
  background: transparent;
  color: #fff;
}
.actions button:disabled {
  opacity: 0.6;
  cursor: default;
}
.actions button:focus-visible {
  outline: 3px solid #8fd3ad;
  outline-offset: 2px;
}
.sync-enter-active,
.sync-leave-active {
  transition: opacity var(--duree-petit, 200ms) ease, transform var(--duree-petit, 200ms) ease;
}
.sync-enter-from,
.sync-leave-to {
  opacity: 0;
  transform: translateY(12px);
}
</style>
