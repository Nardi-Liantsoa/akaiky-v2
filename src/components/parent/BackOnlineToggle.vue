<script setup lang="ts">
import { ref, watch } from 'vue'
import { setBackOnlineWatch } from '../../api/devices'
import { useT } from '../../composables/useT'
import AppIcon from '../ui/AppIcon.vue'

// « Me prévenir quand il revient » (NAR-311, canvas « Encore plus loin », board A) : case à cocher sur la
// carte d'un téléphone muet. Demande à usage unique de CE membre, gardée par le serveur ; le prochain signal
// du téléphone envoie une notification à ce seul membre et efface la demande. `watching` : état lu avec
// l'état du téléphone (GET …/status), suivi ici dès le toucher, rendu en cas d'échec.
const props = defineProps<{ childId: string, watching: boolean }>()
const t = useT()
const on = ref(props.watching)
const busy = ref(false)
const failed = ref(false)
watch(() => [props.childId, props.watching] as const, ([, w]) => { if (!busy.value) on.value = w })
async function toggle() {
  if (busy.value) return
  const next = !on.value
  const childId = props.childId
  busy.value = true
  failed.value = false
  on.value = next
  try {
    await setBackOnlineWatch(childId, next)
  } catch {
    if (childId === props.childId) { on.value = !next; failed.value = true }
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="back">
    <button type="button" class="toggle" :aria-pressed="on" :disabled="busy" @click="toggle">
      <span class="box" :class="{ on }" aria-hidden="true"><AppIcon v-if="on" name="check" :size="16" /></span>
      {{ t.homeStates.notifyBack }}
    </button>
    <p v-if="failed" class="error" role="alert">{{ t.homeStates.notifyBackError }}</p>
  </div>
</template>

<style scoped>
.toggle {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  min-height: 48px;
  padding: 12px;
  border: 0;
  border-radius: 14px;
  background: #f6f3ee;
  color: #464a55;
  font: inherit;
  font-size: 14px;
  font-weight: 800;
  text-align: left;
  cursor: pointer;
}
.toggle:focus-visible {
  outline: var(--focus-ring);
  outline-offset: var(--focus-offset);
}
.box {
  display: grid;
  flex: none;
  place-items: center;
  width: 22px;
  height: 22px;
  border: 2px solid #206b4a;
  border-radius: 6px;
  box-sizing: border-box;
  color: #fff;
}
.box.on {
  background: #206b4a;
}
.box :deep(svg) {
  color: #fff !important;
}
.error {
  margin: 6px 0 0;
  color: var(--sos-deep, #a3261b);
  font-size: 13px;
  font-weight: 700;
}
</style>
