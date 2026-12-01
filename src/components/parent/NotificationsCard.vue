<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { api, ApiError } from '../../api/http'
import { useT } from '../../composables/useT'
import { errorText } from '../../lib/errors'
import { enablePush, openSosSettings, pushState, refreshSosChannel, sosChannel } from '../../lib/parentPush'
import AppButton from '../ui/AppButton.vue'
import AppIcon from '../ui/AppIcon.vue'
import SectionCard from '../ui/SectionCard.vue'

// Notifications de l'app parent (NAR-179), dans Mon compte : l'explication d'abord, puis la
// permission demandée sur un geste ; refusée, l'app marche sans et le texte dit comment la
// réactiver dans les réglages du téléphone. Notification de test : 5 par heure (serveur).
// Android (NAR-250) : état du canal « Alertes SOS » et lien vers son réglage, où la personne
// autorise « Ne pas déranger » (une app ne peut pas se l'accorder).
// Agencement : l'état « activées » et son test dans un premier bloc, les alertes SOS dans un
// second, teinté selon leur état (vert : rien à faire ; beurre : à régler ; rouge : un SOS ne
// sonnerait pas), le bouton de réglage dans le bloc qu'il corrige.
const t = useT()
const busy = ref(false)
const message = ref('')
const error = ref('')
onMounted(() => { void refreshSosChannel() })

type Tone = 'ok' | 'warn' | 'alert'
const sos = computed<{ tone: Tone, text: string, fix: boolean } | null>(() => {
  const ch = sosChannel.value
  if (!ch?.exists) return null
  const p = t.value.push
  if (!ch.enabled) return { tone: 'alert', text: p.sosOff, fix: true }
  if (ch.bypassDnd) return { tone: 'ok', text: p.sosDndOn, fix: false }
  return ch.dndOn ? { tone: 'alert', text: `${p.sosDndNow} ${p.sosDndAsk}`, fix: true } : { tone: 'warn', text: p.sosDndAsk, fix: true }
})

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
      <div class="block">
        <p class="state"><span class="dot" aria-hidden="true"><AppIcon name="check" :size="16" /></span>{{ t.push.on }}</p>
        <AppButton variant="ghost" small block :disabled="busy" @click="test">{{ t.push.test }}</AppButton>
        <p v-if="message" class="help" role="status">{{ message }}</p>
        <p v-if="error" class="error" role="alert">{{ error }}</p>
      </div>
      <div v-if="sos" class="block sos" :class="sos.tone">
        <!-- Clé = ton : un état devenu alarmant est un nouvel élément role=alert, donc annoncé. -->
        <p :key="sos.tone" class="sos-text" :role="sos.tone === 'alert' ? 'alert' : undefined">
          <AppIcon :name="sos.tone === 'ok' ? 'shield' : 'warning'" :size="20" />
          <span>{{ sos.text }}</span>
        </p>
        <AppButton v-if="sos.fix" variant="ghost" small block @click="openSosSettings"><AppIcon name="gear" :size="18" />{{ t.push.sosSettings }}</AppButton>
      </div>
    </template>
    <p v-else-if="pushState === 'denied'" class="help">{{ t.push.denied }}</p>
    <p v-else-if="pushState === 'unavailable'" class="help">{{ t.push.unavailable }}</p>
    <AppButton v-else block :disabled="busy" @click="enable"><AppIcon name="bell" :size="20" />{{ t.push.enable }}</AppButton>
  </SectionCard>
</template>

<style scoped>
.block {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: var(--space-3);
  padding: var(--space-3);
  border-radius: var(--radius-sm);
  background: var(--bg);
}
.block + .block {
  margin-top: var(--space-2);
}
.block p {
  margin: 0;
}
.state {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  font-weight: 700;
}
.dot {
  display: inline-grid;
  flex: none;
  place-items: center;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: var(--tint-mint);
  color: var(--call);
}
.sos-text {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  font-size: var(--fs-small);
  font-weight: 600;
}
.sos-text :deep(svg) {
  flex: none;
  margin-top: 1px;
}
.sos.ok {
  background: var(--tint-mint);
  color: var(--accent-deep);
}
.sos.warn {
  background: var(--warning-bg);
  color: var(--warning-ink);
}
.sos.alert {
  background: color-mix(in srgb, var(--sos) 12%, var(--surface-card));
  color: var(--sos-deep);
}
.sos.alert .sos-text {
  font-weight: 700;
}
.block :deep(.btn) {
  padding-inline: var(--space-2);
  background: var(--surface-card);
}
</style>
