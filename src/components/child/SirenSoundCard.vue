<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useT } from '../../composables/useT'
import { AkaikySos, type SirenSoundState } from '../../native/akaikySos'
import AppButton from '../ui/AppButton.vue'
import AppIcon from '../ui/AppIcon.vue'

// Son de la sirène SOS (NAR-331), choisi par un parent sur le téléphone, téléphone ouvert (mode
// parent ou pas encore verrouillé) : sélecteur de sons d'Android, écoute, retour à la sirène Akaiky.
// Coque antérieure (méthodes absentes) : la carte ne s'affiche pas.
// sirenOn null : configuration pas encore lue, rien n'est dit de la sirène.
defineProps<{ sirenOn: boolean | null }>()
const t = useT()
const state = ref<SirenSoundState | null>(null)
const busy = ref(false)
const error = ref('')

onMounted(async () => {
  state.value = await AkaikySos.sirenSound().catch(() => null)
})

async function run(action: () => Promise<SirenSoundState & { rejected?: boolean }>) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    const res = await action()
    state.value = res
    if (res.rejected) error.value = t.value.child.sirenSound.rejected
  } catch {
    error.value = t.value.child.sirenSound.failed
  } finally {
    busy.value = false
  }
}

async function listen() {
  if (busy.value) return
  error.value = ''
  await AkaikySos.previewSiren().catch(() => { error.value = t.value.child.sirenSound.failed })
}
</script>

<template>
  <section v-if="state" class="siren-card" data-testid="siren-sound">
    <p class="head">
      <span class="mark" aria-hidden="true"><AppIcon name="siren" :size="22" /></span>
      <span>
        <strong>{{ t.child.sirenSound.title }}</strong>
        <span class="current">{{ state.custom ? state.title || t.child.sirenSound.chosen : t.child.sirenSound.akaiky }}</span>
      </span>
    </p>
    <p v-if="sirenOn === false" class="note">{{ t.child.sirenSound.off }}</p>
    <p v-else-if="state.custom" class="note">{{ t.child.sirenSound.hint }}</p>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <div class="actions">
      <AppButton variant="ghost" :disabled="busy" @click="listen">{{ t.child.sirenSound.listen }}</AppButton>
      <AppButton :disabled="busy" @click="run(() => AkaikySos.pickSirenSound())">{{ t.child.sirenSound.change }}</AppButton>
    </div>
    <button v-if="state.custom" type="button" class="reset" :disabled="busy" @click="run(() => AkaikySos.resetSirenSound())">{{ t.child.sirenSound.reset }}</button>
  </section>
</template>

<style scoped>
.siren-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 16px;
  border-radius: var(--radius-sm);
  background: var(--surface);
}
.siren-card p {
  margin: 0;
}
.head {
  display: flex;
  align-items: center;
  gap: 12px;
}
.head > span:last-child {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.head strong {
  font-size: 1.1rem;
  font-weight: 900;
}
.current {
  color: var(--text-soft);
  font-weight: 700;
  overflow-wrap: anywhere;
}
.mark {
  display: grid;
  flex: none;
  place-items: center;
  width: 40px;
  height: 40px;
  border-radius: 50%;
  background: var(--tint-peach);
  color: var(--sos);
}
.note {
  color: var(--text-soft);
  font-size: 0.9rem;
}
.error {
  color: var(--sos);
  font-weight: 700;
}
.actions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}
.actions :deep(button) {
  min-height: var(--tap-child);
}
.reset {
  min-height: 48px;
  border: 0;
  background: none;
  color: var(--accent-deep);
  font: inherit;
  font-weight: 800;
  cursor: pointer;
}
.reset:focus-visible {
  outline: var(--focus-ring);
  outline-offset: var(--focus-offset);
}
</style>
