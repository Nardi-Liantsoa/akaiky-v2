<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import AppIcon from '../ui/AppIcon.vue'
import { useT } from '../../composables/useT'
import { netOnline } from '../../lib/netOnline'
import { offlineKind, retryDelayS } from '../../lib/offlineKind'
import { canOpenNetworkSettings, openNetworkSettings } from '../../lib/networkSettings'

// Connexion sans session vérifiable (NAR-352, canvas « Akaiky · Pas d'Internet », pages 1 et 2).
// Sans réseau : carte sombre, « Réglages Wi-Fi » (coque qui le sait) et « Réessayer » ; nouvel essai dès
// le retour du réseau. Réseau présent mais service muet : carte jaune, nouvel essai seul après 12 s, 30 s,
// puis toutes les 60 s, en pause pendant un essai. Le parent garde la carte affichée pendant l'essai.
const props = defineProps<{ offline: 'network' | 'server', busy: boolean }>()
const emit = defineEmits<{ retry: [] }>()
const t = useT()

const kind = computed(() => offlineKind(props.offline, netOnline.value))
const settings = canOpenNetworkSettings()
const attempt = ref(0)
const remaining = ref(retryDelayS(0))
// Essai voulu pendant qu'un autre est en cours (réseau revenu pendant une requête partie hors ligne) :
// lancé dès la fin de celui-ci, sans attendre le compte à rebours.
const pending = ref(false)
// Un essai fait depuis cette carte a échoué : le dire (sinon la carte reste identique).
const failed = ref(false)

function restart() {
  attempt.value = 0
  remaining.value = retryDelayS(0)
}

function tryNow() {
  if (props.busy) { pending.value = true; return }
  failed.value = false
  emit('retry')
}

// « Réessayer » touché : le compte repart de son début, jamais un second essai automatique juste après.
function manual() {
  restart()
  tryNow()
}

const timer = setInterval(() => {
  if (kind.value !== 'serverDown' || props.busy) return
  remaining.value -= 1
  if (remaining.value > 0) return
  attempt.value += 1
  remaining.value = retryDelayS(attempt.value)
  tryNow()
}, 1000)
onBeforeUnmount(() => clearInterval(timer))

watch(() => props.busy, (busy, was) => {
  if (busy || !was) return
  if (pending.value) { pending.value = false; tryNow(); return }
  failed.value = kind.value !== 'none'
})

// Le réseau revient : un essai tout de suite, puis le compte repart de 12 s s'il échoue.
watch(kind, (now, before) => {
  if (before !== 'noNetwork' || now === 'noNetwork') return
  restart()
  tryNow()
})
</script>

<template>
  <div v-if="kind === 'noNetwork'" class="offline-card dark" data-testid="offline-card" data-kind="noNetwork">
    <div class="text" role="status">
      <strong class="title"><AppIcon name="wifi-off" :size="22" />{{ t.offlineCard.noNetworkTitle }}</strong>
      <span>{{ t.offlineCard.noNetworkText }}</span>
      <span v-if="failed && !busy" class="still">{{ t.offlineCard.stillNoNetwork }}</span>
    </div>
    <div class="actions">
      <button v-if="settings" type="button" class="solid" @click="openNetworkSettings()">{{ t.offlineCard.wifiSettings }}</button>
      <button type="button" class="outline" :disabled="busy" @click="manual">{{ t.offlineCard.retry }}</button>
    </div>
  </div>
  <div v-else-if="kind === 'serverDown'" class="offline-card warn" data-testid="offline-card" data-kind="serverDown">
    <div class="text">
      <strong class="title" role="status"><AppIcon name="clock" :size="22" />{{ t.offlineCard.serverTitle }}</strong>
      <span>{{ t.offlineCard.serverText }} <span aria-hidden="true">{{ busy ? t.offlineCard.trying : t.offlineCard.nextTry(remaining) }}</span></span>
    </div>
    <div class="actions end">
      <button type="button" class="link" :disabled="busy" @click="manual">{{ t.offlineCard.retryNow }}</button>
    </div>
  </div>
</template>

<style scoped>
.offline-card {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  margin-bottom: var(--space-4);
  padding: 14px;
  border-radius: 18px;
}
.dark {
  background: var(--dark-card);
  color: var(--on-color);
}
.warn {
  background: var(--warning-bg);
  color: var(--warning-ink);
}
.text {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 0.9rem;
  line-height: 1.45;
}
.dark .text > span {
  color: var(--dark-card-soft);
}
.dark .text > .still {
  color: var(--on-color);
  font-weight: 700;
}
.title {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 1.05rem;
  font-weight: 900;
}
.actions {
  display: flex;
  gap: var(--space-2);
}
.actions.end {
  justify-content: flex-end;
}
.actions button {
  min-height: 44px;
  font: inherit;
  font-weight: 800;
  cursor: pointer;
}
.solid,
.outline {
  flex: 1;
  border-radius: var(--radius-pill);
  padding: 0 var(--space-4);
}
.solid {
  border: 0;
  background: var(--on-color);
  color: var(--dark-card);
}
.outline {
  border: 1px solid var(--dark-card-line);
  background: transparent;
  color: var(--on-color);
}
.link {
  border: 0;
  background: none;
  padding: 0 4px;
  color: inherit;
  text-decoration: underline;
}
.actions button:disabled {
  opacity: 0.6;
  cursor: default;
}
.actions button:focus-visible {
  outline: 3px solid currentColor;
  outline-offset: 2px;
}
</style>
