<script setup lang="ts">
import { App } from '@capacitor/app'
import type { PluginListenerHandle } from '@capacitor/core'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useT } from '../../composables/useT'
import { pushSheet } from '../../composables/useSheetStack'
import { pinPhone } from '../../composables/useKiosk'
import { canRequestRedirection, canRequestScreening } from '../../lib/callScreening'
import {
  androidRelease, canPin, guardPair, guardPhases, nextStep, permRows, protectionSteps, restrictedSdk,
  type PermRowId, type StepId
} from '../../lib/lockGuard'
import { AkaikyCall, type ScreeningState } from '../../native/akaikyCall'
import { AkaikyKiosk, type ProtectionState } from '../../native/kiosk'
import AppButton from '../ui/AppButton.vue'
import AppIcon from '../ui/AppIcon.vue'

// Assistant « Protéger ce téléphone » du mode simple (NAR-317, refait par NAR-330 d'après la maquette du
// 17/12/2026) : une seule étape mise en avant (la prochaine, ou celle touchée), avec son aide et son
// bouton ; « Ensuite » liste les autres à faire, « Déjà actives » celles qui sont faites. Chaque étape
// se coche d'après l'état relu sur le téléphone. Android 13+ : protection des réglages et paramètres
// restreints sont une seule manip en 3 temps (essayer, autoriser, activer) ; Android 12 et avant : un
// passage. L'épinglage est la dernière étape ; il n'attend que le code parent. Affiché téléphone ouvert
// seulement (avant la protection ou pendant la sortie du parent).
const props = defineProps<{ parentCodeKnown: boolean }>()
const emit = defineEmits<{ close: [] }>()
const t = useT()

const state = ref<ProtectionState | null>(null)
const screening = ref<ScreeningState | null>(null)
const busy = ref(false)
const pinning = ref(false)
const failed = ref(false)
// Garde ouverte au moins une fois sans s'activer (Android 13+ : « Paramètre restreint » vu) : temps 1 fait.
const guardTried = ref(false)
// Étape touchée dans une liste (sinon la prochaine) ; aide masquée ; « Déjà actives » replié.
const selected = ref<StepId | null>(null)
const helpHidden = ref(false)
const doneOpen = ref(true)

async function read() {
  const [p, s] = await Promise.all([AkaikyKiosk.protection().catch(() => null), AkaikyCall.screeningRole().catch(() => null)])
  state.value = p
  screening.value = s
}

const sdk = computed(() => state.value?.sdk ?? 0)
const is13 = computed(() => restrictedSdk(sdk.value))
const steps = computed(() => protectionSteps(state.value, screening.value))
const done = computed(() => steps.value.filter((s) => s.done).length)
const next = computed(() => nextStep(steps.value))
const focusId = computed<StepId | null>(() => selected.value ?? next.value)
const focus = computed(() => steps.value.find((s) => s.id === focusId.value) ?? null)
// Android 13+ : la garde et les paramètres restreints partagent la carte ; l'autre n'est pas listé à côté.
const paired = (id: StepId) => is13.value && guardPair(focusId.value) && guardPair(id)
const later = computed(() => steps.value.filter((s) => !s.done && s.id !== focusId.value && !paired(s.id)))
const doneSteps = computed(() => steps.value.filter((s) => s.done && s.id !== focusId.value))
const phases = computed(() => guardPhases(state.value, guardTried.value))
const showPhases = computed(() => is13.value && guardPair(focusId.value))
// Temps mis en avant : celui en cours ; garde active, le dernier ; carte « Paramètres restreints », le 2e.
const litPhase = computed(() => (focusId.value === 'restricted' ? 2 : phases.value.current ?? 3))
const rows = computed(() => permRows(state.value, screening.value))
const pinAllowed = computed(() => canPin(props.parentCodeKnown))
const pinOff = computed(() => state.value?.pinningEnabled === false)
const parentMode = computed(() => state.value?.unlockedUntil !== undefined)
const release = computed(() => androidRelease(sdk.value || undefined))

const tag = computed(() => {
  const f = focus.value
  if (!f) return ''
  if (f.done) return t.value.child.protect.tagDone
  if (showPhases.value && f.id === 'guard' && (phases.value.current ?? 1) > 1) return t.value.child.protect.tagPhase(phases.value.current ?? 1)
  if (selected.value) return t.value.child.protect.tagStep(f.n, steps.value.length)
  return t.value.child.protect.tagNext
})

// Aide numérotée de l'étape, selon la version d'Android (position et batterie surtout).
const help = computed<string[]>(() => {
  const p = t.value.child.protect
  switch (focusId.value) {
    case 'home': return p.howTo.home
    case 'guard': return p.howTo.guard
    case 'admin': return p.howTo.admin
    case 'pin': return p.howTo.pin
    case 'battery': return sdk.value >= 31 ? p.battery12 : p.battery11
    case 'permissions': {
      const h = p.permHow
      const loc = sdk.value >= 30 ? [h.loc30a, h.loc30b] : sdk.value === 29 ? [h.loc29] : [h.loc28]
      return [h.base, ...loc, ...(rows.value?.some((r) => r.id === 'filter' && !r.done) || (!rows.value && sdk.value >= 29) ? [h.filter] : [])]
    }
    default: return []
  }
})

function select(id: StepId) {
  selected.value = id === next.value ? null : id
}

async function requestRoles() {
  if (canRequestScreening(screening.value)) await AkaikyCall.requestScreeningRole().catch(() => null)
  if (canRequestRedirection(screening.value)) await AkaikyCall.requestRedirectionRole().catch(() => null)
}

async function open(id: StepId) {
  if (busy.value) return
  if (id === 'pin') { await pin(); return }
  busy.value = true
  try {
    const res = await AkaikyKiosk.openProtectionStep({ step: id }).catch(() => null)
    if (id === 'permissions') await requestRoles()
    if (res && id !== 'permissions') state.value = res
    else await read()
    if (id === 'guard' && !state.value?.guard) guardTried.value = true
    // Étape touchée désormais faite (Android 13+ : l'autre de la paire comprise) : la suivante reprend la carte.
    if (selected.value && steps.value.find((s) => s.id === selected.value)?.done) selected.value = null
  } finally {
    busy.value = false
  }
}

async function openPhase(n: 1 | 2 | 3) {
  await open(n === 2 ? 'restricted' : 'guard')
}

async function allow(id: PermRowId) {
  if (busy.value) return
  busy.value = true
  try {
    if (id === 'filter') await requestRoles()
    else await AkaikyKiosk.openProtectionStep({ step: 'permissions', group: id }).catch(() => null)
    await read()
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

// Anneau du résumé : part faite du cercle (rayon 26).
const RING = 2 * Math.PI * 26
const ringDash = computed(() => `${(done.value / Math.max(1, steps.value.length)) * RING} ${RING}`)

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
        <div>
          <h2 id="protect-title">{{ t.child.protect.title }}</h2>
          <p v-if="release" class="sub">{{ t.child.protect.androidVersion(release, parentMode) }}</p>
        </div>
      </header>

      <section class="summary">
        <span class="ring" role="img" :aria-label="`${done}/${steps.length}`">
          <svg viewBox="0 0 60 60" aria-hidden="true">
            <circle cx="30" cy="30" r="26" class="ring-bg" />
            <circle cx="30" cy="30" r="26" class="ring-fg" :stroke-dasharray="ringDash" />
          </svg>
          <span class="ring-text" aria-hidden="true">{{ done }}/{{ steps.length }}</span>
        </span>
        <span class="summary-text">
          <strong>{{ t.child.protect.ringActive(done) }}</strong>
          <span>{{ t.child.protect.ringLeft(steps.length - done) }}</span>
        </span>
      </section>

      <template v-if="pinOff || failed">
        <section class="card warn" role="alert">
          <p class="card-title"><AppIcon name="alert-circle" :size="22" />{{ pinOff ? t.child.protect.pinOff : t.child.protect.failed }}</p>
          <p>{{ t.child.protect.pinOffText }}</p>
          <AppButton block @click="openPinning">{{ t.child.protect.openSetting }}</AppButton>
        </section>
        <section class="card">
          <p class="card-title">{{ t.child.protect.guideTitle }}</p>
          <ol class="guide">
            <li v-for="(line, i) in t.child.protect.guide" :key="i">{{ line }}</li>
          </ol>
        </section>
      </template>

      <!-- Étape mise en avant (maquette : jaune à faire, verte déjà active). -->
      <section v-if="focus" class="focus" :class="{ ok: focus.done }" :data-step="focus.id">
        <p class="tag">{{ tag }}</p>
        <div class="focus-head">
          <span class="num" aria-hidden="true"><AppIcon v-if="focus.done" name="check" :size="20" /><template v-else>{{ focus.n }}</template></span>
          <span>
            <strong class="focus-title">{{ t.child.protect.steps[focus.id].title }}</strong>
            <span class="focus-text">{{ focus.id === 'guard' && is13 ? t.child.protect.guardText13 : t.child.protect.steps[focus.id].text }}</span>
          </span>
        </div>

        <!-- Android 13+ : les 3 temps, chacun coché d'après l'état relu. -->
        <template v-if="showPhases">
          <p class="phases-intro">
            {{ focusId === 'restricted' ? t.child.protect.phasesPart : focus.done ? t.child.protect.phasesRedo : t.child.protect.phasesIntro }}
          </p>
          <ol class="phases">
            <li
              v-for="(ph, i) in t.child.protect.phases" :key="i" class="phase"
              :class="{ lit: litPhase === i + 1, ok: [phases.tried, phases.allowed, phases.active][i] }"
            >
              <span class="phase-num" aria-hidden="true">
                <AppIcon v-if="[phases.tried, phases.allowed, phases.active][i]" name="check" :size="16" /><template v-else>{{ i + 1 }}</template>
              </span>
              <span class="phase-body">
                <span class="phase-tag">
                  {{ [phases.tried, phases.allowed, phases.active][i] ? `${t.child.protect.phaseDone} · ` : phases.current === i + 1 ? `${t.child.protect.phaseNow} · ` : '' }}{{ ph.tag }}
                </span>
                <strong>{{ ph.title }}</strong>
                <span>{{ ph.text }}</span>
                <AppButton
                  v-if="phases.current === i + 1" block class="phase-btn" :disabled="busy"
                  @click="openPhase(phases.current)"
                >{{ i === 1 ? t.child.protect.actions.restricted : t.child.protect.actions.guard }}</AppButton>
              </span>
            </li>
          </ol>
        </template>

        <template v-else-if="!focus.done">
          <!-- Permissions : une ligne par groupe (coque antérieure : « Tout autoriser » seul). -->
          <ul v-if="focus.id === 'permissions' && rows" class="perms">
            <li v-for="r in rows" :key="r.id" class="perm">
              <span class="perm-text">
                <strong>{{ t.child.protect.perms[r.id].title }}</strong>
                <span>{{ t.child.protect.perms[r.id].hint }}</span>
              </span>
              <span v-if="r.done" class="perm-ok"><AppIcon name="check" :size="18" />{{ t.child.protect.allowed }}</span>
              <button v-else type="button" class="perm-btn" :disabled="busy" @click="allow(r.id)">{{ t.child.protect.allow }}</button>
            </li>
          </ul>
          <ol v-if="!helpHidden && help.length" class="help">
            <li v-for="(line, i) in help" :key="i">{{ line }}</li>
          </ol>
          <p v-if="focus.id === 'pin' && !parentCodeKnown" class="no-code">{{ t.child.protect.noCode }}</p>
          <AppButton
            block :disabled="busy || pinning || (focus.id === 'pin' && !pinAllowed)"
            @click="open(focus.id)"
          >
            <AppIcon v-if="focus.id === 'pin'" name="lock" :size="20" />
            {{ focus.id === 'pin' && pinning ? t.child.protect.pinning : t.child.protect.actions[focus.id] }}
          </AppButton>
          <button v-if="help.length" type="button" class="help-toggle" :aria-expanded="!helpHidden" @click="helpHidden = !helpHidden">
            {{ helpHidden ? t.child.protect.showHelp : t.child.protect.hideHelp }}
          </button>
        </template>
      </section>

      <section v-if="later.length" class="list">
        <p class="list-title">{{ t.child.protect.later }}</p>
        <ul class="steps">
          <li v-for="s in later" :key="s.id">
            <button type="button" class="step" :data-step="s.id" @click="select(s.id)">
              <span class="mark" aria-hidden="true">{{ s.n }}</span>
              <span class="step-text">
                <strong>{{ t.child.protect.steps[s.id].title }}</strong>
                <span>{{ t.child.protect.steps[s.id].hint }}</span>
              </span>
              <AppIcon name="chevron-right" :size="20" class="chev" />
            </button>
          </li>
        </ul>
      </section>

      <section v-if="doneSteps.length" class="list">
        <div class="list-head">
          <p class="list-title ok-title"><AppIcon name="check" :size="18" />{{ t.child.protect.doneList(doneSteps.length) }}</p>
          <button type="button" class="fold" :aria-expanded="doneOpen" @click="doneOpen = !doneOpen">{{ doneOpen ? t.child.protect.fold : t.child.protect.unfold }}</button>
        </div>
        <ul v-if="doneOpen" class="steps">
          <li v-for="s in doneSteps" :key="s.id">
            <button type="button" class="step" :data-step="s.id" @click="select(s.id)">
              <span class="mark ok" aria-hidden="true"><AppIcon name="check" :size="18" /></span>
              <span class="step-text">
                <strong>{{ t.child.protect.steps[s.id].title }}</strong>
                <span>{{ s.id === 'restricted' ? t.child.protect.restrictedDone : t.child.protect.steps[s.id].hint }}</span>
              </span>
              <AppIcon name="chevron-right" :size="20" class="chev" />
            </button>
          </li>
        </ul>
      </section>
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
  gap: 14px;
  padding: calc(var(--safe-top) + 12px) calc(var(--gutter) + var(--safe-right)) calc(var(--safe-bottom) + 20px) calc(var(--gutter) + var(--safe-left));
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
  font-size: 1.4rem;
  font-weight: 900;
}
.sub {
  margin: 2px 0 0;
  color: var(--text-soft);
  font-weight: 700;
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
/* Résumé : anneau « 3/7 » puis le nombre de protections actives. */
.summary {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 14px 16px;
  border-radius: var(--radius-sm);
  background: var(--surface);
}
.ring {
  position: relative;
  display: grid;
  flex: none;
  place-items: center;
  width: 60px;
  height: 60px;
}
.ring svg {
  position: absolute;
  inset: 0;
  transform: rotate(-90deg);
}
.ring circle {
  fill: none;
  stroke-width: 6;
}
.ring-bg {
  stroke: var(--surface-muted);
}
.ring-fg {
  stroke: var(--call);
  stroke-linecap: round;
}
.ring-text {
  font-weight: 900;
}
.summary-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.summary-text span {
  color: var(--text-soft);
  font-size: 0.92rem;
}
/* Étape mise en avant : jaune à faire, verte déjà active. */
.focus {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px;
  border: 2px solid var(--accent-yellow);
  border-radius: var(--radius-sm);
  background: var(--warning-bg);
}
.focus.ok {
  border-color: var(--call);
  background: var(--tint-mint);
}
.tag {
  margin: 0;
  color: var(--warning-ink, #5c3d00);
  font-size: 0.8rem;
  font-weight: 900;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}
.focus.ok .tag {
  color: var(--call);
}
.focus-head {
  display: flex;
  align-items: flex-start;
  gap: 12px;
}
.focus-head > span:last-child {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.num {
  display: grid;
  flex: none;
  place-items: center;
  width: 36px;
  height: 36px;
  border-radius: 50%;
  background: var(--accent-yellow);
  color: var(--text);
  font-weight: 900;
}
.focus.ok .num {
  background: var(--call);
  color: var(--on-color);
}
.focus-title {
  font-size: 1.1rem;
}
.focus-text {
  color: var(--text-soft);
  line-height: 1.4;
}
.help {
  display: grid;
  gap: 6px;
  margin: 0;
  padding: 12px 14px 12px 34px;
  border-radius: 14px;
  background: var(--surface);
  line-height: 1.4;
}
.help-toggle,
.fold {
  align-self: center;
  min-height: 48px;
  padding: 0 8px;
  border: 0;
  background: none;
  color: var(--accent-deep);
  font: inherit;
  font-weight: 800;
  cursor: pointer;
}
.focus :deep(button.btn),
.focus > :deep(button) {
  gap: 8px;
  min-height: var(--tap-child);
}
.no-code {
  margin: 0;
  color: var(--sos);
  font-weight: 700;
}
/* Android 13+ : les 3 temps. */
.phases-intro {
  margin: 0;
  font-weight: 800;
}
.phases {
  display: grid;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.phase {
  display: flex;
  gap: 10px;
  padding: 12px;
  border: 1.5px solid transparent;
  border-radius: 14px;
  background: var(--surface);
}
.phase.lit {
  border-color: var(--accent-yellow);
}
.phase-num {
  display: grid;
  flex: none;
  place-items: center;
  width: 28px;
  height: 28px;
  border: 2px dashed var(--accent-yellow);
  border-radius: 50%;
  font-weight: 900;
}
.phase.ok .phase-num {
  border: 0;
  background: var(--call);
  color: var(--on-color);
}
.phase-body {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.phase-body > span:not(.phase-tag) {
  color: var(--text-soft);
  font-size: 0.92rem;
  line-height: 1.4;
}
.phase-tag {
  color: var(--text-soft);
  font-size: 0.78rem;
  font-weight: 900;
  letter-spacing: 0.05em;
  text-transform: uppercase;
}
.phase.ok .phase-tag {
  color: var(--call);
}
.phase-btn {
  margin-top: 6px;
}
/* Permissions : une ligne par groupe. */
.perms {
  display: grid;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.perm {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: var(--tap-child);
  padding: 8px 12px;
  border-radius: 14px;
  background: var(--surface);
}
.perm-text {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}
.perm-text span {
  color: var(--text-soft);
  font-size: 0.88rem;
}
.perm-btn {
  flex: none;
  min-height: 48px;
  padding: 0 16px;
  border: 0;
  border-radius: var(--radius-pill);
  background: var(--accent);
  color: var(--accent-ink, #fff);
  font: inherit;
  font-weight: 800;
}
.perm-ok {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 4px;
  color: var(--call);
  font-weight: 800;
}
/* Listes « Ensuite » et « Déjà actives ». */
.list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.list-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.list-title {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  color: var(--text-soft);
  font-size: 0.8rem;
  font-weight: 900;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}
.ok-title {
  color: var(--call);
}
.steps {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.step {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 12px;
  min-height: var(--tap-child);
  padding: 10px 14px;
  border: 0;
  border-radius: var(--radius-sm);
  background: var(--surface);
  color: var(--text);
  font: inherit;
  text-align: left;
}
.mark {
  display: grid;
  flex: none;
  place-items: center;
  width: 32px;
  height: 32px;
  border: 2px dashed var(--accent-yellow);
  border-radius: 50%;
  font-weight: 900;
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
.chev {
  flex: none;
  color: var(--text-soft);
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
.card :deep(button) {
  min-height: var(--tap-child);
}
.back:focus-visible,
.step:focus-visible,
.perm-btn:focus-visible,
.help-toggle:focus-visible,
.fold:focus-visible {
  outline: var(--focus-ring);
  outline-offset: var(--focus-offset);
}
</style>
