<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useT } from '../../composables/useT'
import { AkaikySos, type SirenSoundState } from '../../native/akaikySos'
import AppIcon from '../ui/AppIcon.vue'

// Carte compacte « Son de la sirène : Argon » de l'accueil en mode parent (NAR-336, maquette page 5) :
// toute la carte ouvre l'écran « Son de la sirène SOS ». Téléphone ouvert seulement (la vue parente le
// garde). Coque antérieure à NAR-331 (sirenSound absent) : pas de carte.
// sirenOn null : configuration pas encore lue, rien n'est dit de la sirène.
const props = defineProps<{ sirenOn: boolean | null }>()
const emit = defineEmits<{ open: [] }>()
const t = useT()
const state = ref<SirenSoundState | null>(null)

onMounted(async () => {
  state.value = await AkaikySos.sirenSound().catch(() => null)
})

const name = computed(() => state.value?.custom
  ? state.value.title || t.value.child.sirenSound.chosen
  : t.value.child.sirenSound.akaikyShort)
const off = computed(() => props.sirenOn === false)
</script>

<template>
  <button v-if="state" type="button" class="siren-card" :class="{ off }" data-testid="siren-sound" @click="emit('open')">
    <span class="mark" aria-hidden="true"><AppIcon :name="off ? 'volume-off' : 'siren'" :size="22" /></span>
    <span class="text">
      <strong class="current">{{ t.child.sirenSound.cardTitle(name) }}</strong>
      <span v-if="off" class="sub warn">{{ t.child.sirenSound.cardOff }}</span>
      <span v-else-if="sirenOn" class="sub">{{ t.child.sirenSound.cardOn }}</span>
    </span>
    <AppIcon class="chev" name="chevron-right" :size="22" />
  </button>
</template>

<style scoped>
.siren-card {
  display: flex;
  align-items: center;
  gap: 14px;
  width: 100%;
  flex: none;
  min-height: var(--tap-child);
  padding: 14px 8px 14px 14px;
  border: 0;
  border-radius: var(--radius-sm);
  background: var(--surface);
  color: var(--text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.siren-card:focus-visible {
  outline: var(--focus-ring);
  outline-offset: var(--focus-offset);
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
.off .mark {
  background: var(--surface-muted);
  color: var(--text-soft);
}
.text {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}
.current {
  font-size: 1.05rem;
  font-weight: 900;
  overflow-wrap: anywhere;
}
.sub {
  color: var(--text-soft);
  font-size: 0.92rem;
  font-weight: 700;
}
.sub.warn {
  color: var(--accent-orange-deep);
}
.chev {
  flex: none;
  color: var(--text-soft);
}
</style>
