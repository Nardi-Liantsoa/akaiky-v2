<script setup lang="ts">
import { App } from '@capacitor/app'
import type { PluginListenerHandle } from '@capacitor/core'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useT } from '../../composables/useT'
import { pushSheet } from '../../composables/useSheetStack'
import { pinPhone } from '../../composables/useKiosk'
import { canRequestRedirection, canRequestScreening } from '../../lib/callScreening'
import { canPin, nextStep, protectionSteps, requiredLeft, type StepId } from '../../lib/lockGuard'
import { AkaikyCall, type ScreeningState } from '../../native/akaikyCall'
import { AkaikyKiosk, type ProtectionState } from '../../native/kiosk'
import AppButton from '../ui/AppButton.vue'
import AppIcon from '../ui/AppIcon.vue'

// Assistant « Protéger ce téléphone » du mode simple (NAR-317, maquette 02) : chaque ligne ouvre SON
// réglage Android et se coche au retour, d'après l'état relu sur le téléphone ; puis un seul appui
// pour épingler. Affiché téléphone ouvert seulement (avant la protection ou pendant la sortie du
// parent) : pendant le verrou, la garde referme les Réglages. Toute la liste est toujours montrée ;
// chaque étape à faire a son « Comment faire ? » (ouvert d'office pour la prochaine), et l'épinglage
// n'attend que le code parent (étapes manquantes signalées, jamais bloquantes).
const props = defineProps<{ parentCodeKnown: boolean }>()
const emit = defineEmits<{ close: [] }>()
const t = useT()

const state = ref<ProtectionState | null>(null)
const screening = ref<ScreeningState | null>(null)
const busy = ref(false)
const pinning = ref(false)
const failed = ref(false)
// Garde ouverte au moins une fois sans s'activer : Android 13+ demande alors « Paramètres restreints ».
const guardTried = ref(false)
// Guides ouverts à la main (la prochaine étape a le sien d'office).
const guides = ref(new Set<StepId>())
function toggleGuide(id: StepId) {
  const next = new Set(guides.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  guides.value = next
}
const guideShown = (id: StepId) => id === next.value || guides.value.has(id)

async function read() {
  const [p, s] = await Promise.all([AkaikyKiosk.protection().catch(() => null), AkaikyCall.screeningRole().catch(() => null)])
  state.value = p
  screening.value = s
}

const steps = computed(() => protectionSteps(state.value, screening.value))
const done = computed(() => steps.value.filter((s) => s.done).length)
const next = computed(() => nextStep(steps.value, guardTried.value))
const left = computed(() => requiredLeft(steps.value))
const pinAllowed = computed(() => canPin(props.parentCodeKnown))
// En-tête « Tout est prêt » dès les étapes conseillées faites ; la liste reste affichée.
const ready = computed(() => left.value === 0)
const pinOff = computed(() => state.value?.pinningEnabled === false)

async function open(id: StepId) {
  if (busy.value) return
  busy.value = true
  try {
    if (id === 'roles') {
      if (canRequestScreening(screening.value)) await AkaikyCall.requestScreeningRole().catch(() => null)
      if (canRequestRedirection(screening.value)) await AkaikyCall.requestRedirectionRole().catch(() => null)
      await read()
    } else {
      const res = await AkaikyKiosk.openProtectionStep({ step: id }).catch(() => null)
      if (res) state.value = res
      else await read()
      if (id === 'guard' && !state.value?.guard) guardTried.value = true
    }
  } finally {
    busy.value = false
  }
}

async function pin() {
  if (!pinAllowed.value || pinning.value) return
  pinning.value = true
  failed.value = false
  try {
    const pinned = await pinPhone().catch(() => false)
    if (pinned) emit('close')
    else { failed.value = true; await read() }
  } finally {
    pinning.value = false
  }
}

async function openPinning() {
  await AkaikyKiosk.openPinningSettings().catch(() => {})
}

// Retour d'un réglage Android : tout est relu (les rôles d'appel et l'accueil ne rendent pas toujours de résultat).
let resume: PluginListenerHandle | undefined
let pop: (() => void) | undefined
onMounted(async () => {
  pop = pushSheet(() => { if (!pinning.value) emit('close') })
  void read()
  resume = await App.addListener('resume', () => { void read() })
})
onBeforeUnmount(() => { pop?.(); void resume?.remove() })
</script>

<template>
  <Teleport to="body">
    <div class="protect" role="dialog" aria-modal="true" aria-labelledby="protect-title">
      <header class="head">
        <button type="button" class="back" :disabled="pinning" :aria-label="t.child.protect.back" @click="emit('close')">
          <span class="back-ring" aria-hidden="true"><AppIcon name="chevron-left" :size="22" /></span>
        </button>
        <template v-if="ready">
          <span class="ready-mark" aria-hidden="true"><AppIcon name="check" :size="26" /></span>
          <div>
            <h2 id="protect-title">{{ t.child.protect.ready }}</h2>
            <p class="see-list">{{ t.child.protect.readySub(steps.length) }}</p>
          </div>
        </template>
        <h2 v-else id="protect-title">{{ t.child.protect.title }}</h2>
      </header>

      <p v-if="!ready" class="progress-label">{{ t.child.protect.progress(done, steps.length) }}</p>
      <div v-if="!ready" class="progress" role="progressbar" :aria-valuenow="done" aria-valuemin="0" :aria-valuemax="steps.length">
        <span :style="{ width: `${(done / steps.length) * 100}%` }" />
      </div>
      <template v-if="pinOff || failed">
        <section v-if="pinOff || failed" class="card warn" role="alert">
          <p class="card-title"><AppIcon name="alert-circle" :size="22" />{{ pinOff ? t.child.protect.pinOff : t.child.protect.failed }}</p>
          <p>{{ t.child.protect.pinOffText }}</p>
          <AppButton block @click="openPinning">{{ t.child.protect.openSetting }}</AppButton>
        </section>
        <section v-if="pinOff || failed" class="card">
          <p class="card-title">{{ t.child.protect.guideTitle }}</p>
          <ol class="guide">
            <li v-for="(line, i) in t.child.protect.guide" :key="i">{{ line }}</li>
          </ol>
        </section>
      </template>
      <ul class="steps">
        <!-- Toute la ligne d'une étape à faire est la cible (≥ 64 px) ; « Ouvrir » n'en est que le signe. -->
        <li v-for="s in steps" :key="s.id">
          <component
            :is="s.done ? 'div' : 'button'" class="step" :class="{ next: !s.done && s.id === next }"
            v-bind="s.done ? {} : { type: 'button', disabled: busy }" @click="!s.done && open(s.id)"
          >
            <span class="mark" :class="{ ok: s.done }" aria-hidden="true"><AppIcon v-if="s.done" name="check" :size="18" /></span>
            <span class="step-text">
              <strong>{{ t.child.protect.steps[s.id].title }}</strong>
              <span>{{ t.child.protect.steps[s.id].hint }}</span>
            </span>
            <span v-if="!s.done" class="open" aria-hidden="true">{{ t.child.protect.open }}</span>
          </component>
          <template v-if="!s.done">
            <button
              type="button" class="how" :aria-expanded="guideShown(s.id)" :aria-controls="`how-${s.id}`"
              @click="toggleGuide(s.id)"
            >{{ t.child.protect.how }}</button>
            <ol v-if="guideShown(s.id)" :id="`how-${s.id}`" class="how-steps">
              <li v-for="(line, i) in t.child.protect.howTo[s.id]" :key="i">{{ line }}</li>
            </ol>
          </template>
        </li>
      </ul>


      <footer class="foot">
        <AppButton block :disabled="!pinAllowed || pinning" @click="pin">
          <AppIcon name="lock" :size="20" />{{ pinning ? t.child.protect.pinning : t.child.protect.pin }}
        </AppButton>
        <p class="foot-hint">
          {{ !parentCodeKnown ? t.child.protect.noCode : left > 0 ? t.child.protect.left(left) : t.child.protect.pinHint }}
        </p>
      </footer>
    </div>
  </Teleport>
</template>

<style scoped>
.protect {
  position: fixed;
  inset: 0;
  z-index: 50;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: calc(var(--safe-top) + 12px) calc(var(--gutter) + var(--safe-right)) calc(var(--safe-bottom) + 16px) calc(var(--gutter) + var(--safe-left));
  background: var(--bg-child);
  overflow-y: auto;
}
.protect > * {
  flex-shrink: 0;
}
.head {
  display: flex;
  align-items: center;
  gap: 10px;
}
h2 {
  margin: 0;
  font-size: 1.5rem;
  font-weight: 900;
}
.back {
  display: grid;
  place-items: center;
  width: var(--tap-child);
  height: var(--tap-child);
  margin-left: -10px;
  padding: 0;
  border: 0;
  background: none;
  color: var(--text);
}
.back-ring {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border: 1.5px solid var(--border);
  border-radius: 50%;
  background: var(--surface);
}
.ready-mark {
  display: grid;
  place-items: center;
  width: 52px;
  height: 52px;
  border-radius: 50%;
  background: var(--call);
  color: var(--on-color);
}
.see-list {
  margin: 4px 0 0;
  color: var(--text-soft);
  font-weight: 700;
}
/* « Comment faire ? » sous une étape à faire : lien de 48 px, puis le guide numéroté. */
.how {
  min-height: 48px;
  padding: 0 4px;
  border: 0;
  background: none;
  color: var(--accent-deep);
  font: inherit;
  font-weight: 800;
  text-decoration: underline;
  cursor: pointer;
}
.how:focus-visible {
  outline: var(--focus-ring);
  outline-offset: var(--focus-offset);
}
.how-steps {
  display: grid;
  gap: 6px;
  margin: 0 0 6px;
  padding: 12px 14px 12px 34px;
  border-radius: 16px;
  background: var(--tint-butter);
  color: var(--warning-ink, #5c3d00);
  line-height: 1.4;
}
.progress-label {
  margin: 0;
  color: var(--text-soft);
  font-weight: 700;
}
.progress {
  height: 8px;
  border-radius: var(--radius-pill);
  background: var(--surface-muted);
  overflow: hidden;
}
.progress span {
  display: block;
  height: 100%;
  background: var(--call);
}
.steps {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.step {
  display: flex;
  width: 100%;
  color: var(--text);
  font: inherit;
  text-align: left;
  align-items: center;
  gap: 12px;
  min-height: var(--tap-child);
  padding: 12px 14px;
  border: 1.5px solid transparent;
  border-radius: var(--radius-sm);
  background: var(--surface);
}
/* Étape à faire en premier : mise en avant (maquette : « Paramètres restreints »). */
.step.next {
  border-color: var(--accent-yellow);
  background: var(--warning-bg);
}
.mark {
  display: grid;
  flex: none;
  place-items: center;
  width: 32px;
  height: 32px;
  border: 2px dashed var(--accent-yellow);
  border-radius: 50%;
}
.mark.ok {
  border: 0;
  background: var(--call);
  color: var(--on-color);
}
.step-text {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}
.step-text span {
  color: var(--text-soft);
  font-size: 0.9rem;
}
.open {
  display: inline-flex;
  flex: none;
  align-items: center;
  min-height: 40px;
  padding: 0 14px;
  border: 0;
  border-radius: var(--radius-pill);
  background: var(--accent-soft);
  color: var(--accent-deep);
  font: inherit;
  font-weight: 800;
}
.card {
  padding: 16px;
  border-radius: var(--radius-sm);
  background: var(--surface);
}
.card.warn {
  border: 1.5px solid var(--sos);
}
.card p {
  margin: 0 0 12px;
}
.card-title {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  font-weight: 800;
}
.warn .card-title {
  color: var(--sos);
}
.guide {
  margin: 0;
  padding-left: 1.2em;
  color: var(--text-soft);
}
.foot {
  margin-top: auto;
  text-align: center;
}
.card :deep(button),
.foot :deep(button) {
  gap: 8px;
  min-height: var(--tap-child);
}
.foot-hint {
  margin: 8px 0 0;
  color: var(--text-soft);
  font-size: 0.9rem;
  font-weight: 700;
}
.back:focus-visible,
.step:focus-visible {
  outline: var(--focus-ring);
  outline-offset: var(--focus-offset);
}
</style>
