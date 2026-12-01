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
// Mise en page : une pastille d'état à côté du titre, puis une ligne par sorte de notification
// (icône, nom, état en une ligne, action courte à droite) ; la consigne longue seulement si utile.
const t = useT()
const busy = ref(false)
const message = ref('')
const error = ref('')
onMounted(() => { void refreshSosChannel() })

type Tone = 'ok' | 'warn' | 'alert'
// Alertes SOS (Android) : coupées et « Ne pas déranger » actif sans contournement = un SOS ne
// sonnerait pas (alerte) ; contournement non autorisé = muettes plus tard (avertissement).
const sos = computed<{ tone: Tone, text: string, fix: boolean } | null>(() => {
  const ch = sosChannel.value
  if (!ch?.exists) return null
  const p = t.value.push
  if (!ch.enabled) return { tone: 'alert', text: p.sosOff, fix: true }
  if (ch.bypassDnd) return { tone: 'ok', text: p.sosDndOn, fix: false }
  return ch.dndOn ? { tone: 'alert', text: p.sosDndNow, fix: true } : { tone: 'warn', text: p.sosDndAsk, fix: true }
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
  <SectionCard :title="t.push.title" :help="pushState === 'granted' ? undefined : t.push.lead" icon="bell">
    <template #aside>
      <span v-if="pushState === 'granted'" class="pill ok"><AppIcon name="check" :size="16" />{{ t.push.stateOn }}</span>
      <!-- Indisponibles (coque sans Firebase) : pas « désactivées », rien à réactiver. -->
      <span v-else-if="pushState === 'denied'" class="pill none">{{ t.push.stateOff }}</span>
    </template>

    <template v-if="pushState === 'granted'">
      <ul class="rows">
        <li class="row">
          <span class="row-icon ok" aria-hidden="true"><AppIcon name="mail" :size="20" /></span>
          <span class="row-text"><strong>{{ t.push.generalTitle }}</strong><span>{{ t.push.on }}</span></span>
          <AppButton variant="ghost" small :disabled="busy" :aria-label="t.push.testLabel" @click="test">{{ t.push.test }}</AppButton>
        </li>
        <li v-if="sos" class="row">
          <span class="row-icon" :class="sos.tone" aria-hidden="true"><AppIcon :name="sos.tone === 'ok' ? 'shield' : 'warning'" :size="20" /></span>
          <span class="row-text">
            <strong>{{ t.push.sosChannel }}</strong>
            <!-- Clé = ton : un état devenu alarmant est un nouvel élément role=alert, donc annoncé. -->
            <span :key="sos.tone" :class="sos.tone" :role="sos.tone === 'alert' ? 'alert' : undefined">{{ sos.text }}</span>
          </span>
          <AppButton v-if="sos.fix" variant="ghost" small :aria-label="t.push.sosSettingsLabel" @click="openSosSettings">{{ t.push.sosSettings }}</AppButton>
        </li>
      </ul>
      <p v-if="sos?.fix && sosChannel?.enabled" class="help hint">{{ t.push.sosHint }}</p>
      <p v-if="message" class="help" role="status">{{ message }}</p>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
    </template>
    <p v-else-if="pushState === 'denied'" class="help">{{ t.push.denied }}</p>
    <p v-else-if="pushState === 'unavailable'" class="help">{{ t.push.unavailable }}</p>
    <AppButton v-else block :disabled="busy" @click="enable"><AppIcon name="bell" :size="20" />{{ t.push.enable }}</AppButton>
  </SectionCard>
</template>

<style scoped>
.pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 10px;
  border-radius: var(--radius-pill);
  font-size: var(--fs-small);
  font-weight: 800;
  white-space: nowrap;
}
.pill.ok {
  padding-left: 6px;
  background: var(--tint-mint);
  color: var(--call);
}
.pill.none {
  background: var(--surface-muted);
  color: var(--ink-soft);
}
.rows {
  display: grid;
  margin: 0;
  padding: 0;
  list-style: none;
}
.row {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-3) 0;
}
.row + .row {
  border-top: 1px solid var(--border);
}
.row:first-child {
  padding-top: 0;
}
.row-icon {
  display: inline-grid;
  flex: none;
  place-items: center;
  width: 40px;
  height: 40px;
  border-radius: 12px;
}
.row-icon.ok {
  background: var(--tint-mint);
  color: var(--call);
}
.row-icon.warn {
  background: var(--warning-bg);
  color: var(--warning-ink);
}
.row-icon.alert {
  background: color-mix(in srgb, var(--sos) 14%, var(--surface-card));
  color: var(--sos-deep);
}
.row-text {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}
.row-text > span {
  color: var(--text-soft);
  font-size: var(--fs-small);
  font-weight: 600;
}
.row-text > span.warn {
  color: var(--warning-ink);
}
.row-text > span.alert {
  color: var(--sos-deep);
  font-weight: 700;
}
.row :deep(.btn) {
  flex: none;
}
.hint {
  margin: var(--space-1) 0 0;
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius-sm);
  background: var(--surface-muted);
  color: var(--text-soft);
}
</style>
