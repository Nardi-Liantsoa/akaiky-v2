<script setup lang="ts">
import AppIcon from '../ui/AppIcon.vue'
import { onMounted, ref } from 'vue'
import { api, ApiError } from '../../api/http'
import { useT } from '../../composables/useT'
import { errorText } from '../../lib/errors'
import { enablePush, openSosSettings, pushState, refreshSosChannel, sosChannel } from '../../lib/parentPush'
import AppButton from '../ui/AppButton.vue'
import SectionCard from '../ui/SectionCard.vue'

// Notifications de l'app parent (NAR-179), dans Mon compte : l'explication d'abord, puis la
// permission demandée sur un geste ; refusée, l'app marche sans et le texte dit comment la
// réactiver dans les réglages du téléphone. Notification de test : 5 par heure (serveur).
// Android (NAR-250) : état du canal « Alertes SOS » et lien vers son réglage, où la personne
// autorise « Ne pas déranger » (une app ne peut pas se l'accorder).
const t = useT()
const busy = ref(false)
const message = ref('')
const error = ref('')
onMounted(() => { void refreshSosChannel() })

async function enable() {
  if (busy.value) return
  busy.value = true
  try { await enablePush() } finally { busy.value = false }
}
async function test() {
  if (busy.value) return
  busy.value = true
  message.value = ''
  error.value = ''
  try {
    const { queued } = await api.post<{ queued: number }>('/push/test', {})
    // Aucun jeton de ce téléphone encore connu du serveur (enregistrement en cours ou
    // retenté) : rien ne partira, on le dit.
    message.value = queued > 0 ? t.value.push.testSent : t.value.push.testNone
  } catch (e) {
    error.value = e instanceof ApiError && e.status === 429 ? t.value.push.testTooMany : errorText(e, t.value)
  } finally { busy.value = false }
}
</script>

<template>
  <SectionCard :title="t.push.title" :help="t.push.lead" icon="bell">
    <template v-if="pushState === 'granted'">
      <p>{{ t.push.on }}</p>
      <p v-if="message" class="help" role="status">{{ message }}</p>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <AppButton variant="ghost" :disabled="busy" @click="test"><AppIcon name="bell" :size="20" />{{ t.push.test }}</AppButton>
      <template v-if="sosChannel?.exists">
        <p v-if="!sosChannel.enabled" class="error" role="alert">{{ t.push.sosOff }}</p>
        <p v-else-if="sosChannel.dndOn && !sosChannel.bypassDnd" class="error" role="alert">{{ t.push.sosDndNow }} {{ t.push.sosDndAsk }}</p>
        <p v-else class="help">{{ sosChannel.bypassDnd ? t.push.sosDndOn : t.push.sosDndAsk }}</p>
        <AppButton v-if="!sosChannel.enabled || !sosChannel.bypassDnd" variant="ghost" @click="openSosSettings"><AppIcon name="gear" :size="20" />{{ t.push.sosSettings }}</AppButton>
      </template>
    </template>
    <p v-else-if="pushState === 'denied'" class="help">{{ t.push.denied }}</p>
    <p v-else-if="pushState === 'unavailable'" class="help">{{ t.push.unavailable }}</p>
    <AppButton v-else :disabled="busy" @click="enable"><AppIcon name="bell" :size="20" />{{ t.push.enable }}</AppButton>
  </SectionCard>
</template>
