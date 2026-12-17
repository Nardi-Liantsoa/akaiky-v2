<script setup lang="ts">
import { onBeforeUnmount, onMounted } from 'vue'
import AppIcon from '../ui/AppIcon.vue'
import AppButton from '../ui/AppButton.vue'
import { useT } from '../../composables/useT'
import { pushSheet } from '../../composables/useSheetStack'

// Téléphone relié par le code du parent (NAR-326, maquette 2026-12-relier-qr écran 4) : « Salut Fy ! »
// puis l'étape qui reste avec le parent, l'assistant « Protéger ce téléphone » (NAR-317).
defineProps<{ name: string, canProtect: boolean }>()
const emit = defineEmits<{ close: [], protect: [] }>()
const t = useT()
let pop: (() => void) | undefined
onMounted(() => { pop = pushSheet(() => emit('close')) })
onBeforeUnmount(() => pop?.())
</script>

<template>
  <Teleport to="body">
    <div class="linked" role="dialog" aria-modal="true" aria-labelledby="pair-linked-title">
      <span class="ok" aria-hidden="true"><AppIcon name="check" :size="48" /></span>
      <h1 id="pair-linked-title">{{ t.child.scan.linked(name) }}</h1>
      <p class="sub">{{ t.child.scan.linkedSub }}</p>
      <p v-if="canProtect" class="next"><AppIcon name="shield" :size="22" class="next-ic" /><span><strong>{{ t.child.scan.nextStep }}</strong> {{ t.child.scan.nextStepSub }}</span></p>
      <AppButton v-if="canProtect" block class="go" @click="emit('protect')">{{ t.child.scan.protect }}</AppButton>
      <AppButton v-else block class="go" @click="emit('close')">{{ t.child.scan.close }}</AppButton>
    </div>
  </Teleport>
</template>

<style scoped>
.linked {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  box-sizing: border-box;
  padding: calc(var(--safe-top, 0px) + 40px) 24px calc(var(--safe-bottom, 0px) + 28px);
  background: var(--bg-child, #fff8ee);
  color: var(--ink);
  text-align: center;
}
.ok {
  display: grid;
  place-items: center;
  width: 112px;
  height: 112px;
  border-radius: 50%;
  background: var(--tint-mint);
  color: var(--k-green-ink, #206b4a);
}
h1 {
  margin: 8px 0 0;
  font-size: 30px;
  font-weight: 900;
}
.sub {
  margin: 0;
  color: var(--text-soft);
  font-size: 17px;
}
.next {
  display: flex;
  gap: 12px;
  align-items: center;
  margin: 8px 0 0;
  padding: 14px 16px;
  border-radius: 20px;
  background: var(--k-card, #fff);
  text-align: left;
}
.next-ic {
  flex: none;
  color: var(--k-blue-ink, #1d4e89);
}
.go {
  min-height: 64px;
  margin-top: auto;
  font-size: 18px;
}
</style>
