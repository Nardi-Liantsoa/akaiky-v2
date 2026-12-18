<script setup lang="ts">
import { App } from '@capacitor/app'
import type { PluginListenerHandle } from '@capacitor/core'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useT } from '../../composables/useT'
import { pushSheet } from '../../composables/useSheetStack'
import { pinPhone } from '../../composables/useKiosk'
import { canRequestRedirection, canRequestScreening } from '../../lib/callScreening'
import {
  androidRelease, canConfigure, canPin, configItems, guardPair, guardPhases, guardReady, nextStep, permRows, pinOffer, protectionSteps, quickSetup,
  restrictedSdk, setupMinutes, touchButtons, unlocked, unlockFlow, type PermRowId, type StepId
} from '../../lib/lockGuard'
import { AkaikyCall, type ScreeningState } from '../../native/akaikyCall'
import {
  AkaikyKiosk, type ConfigItemId, type ConfigProgress, type ConfigResult, type ProtectionState
} from '../../native/kiosk'
import AppButton from '../ui/AppButton.vue'
import AppIcon from '../ui/AppIcon.vue'
import RemoveProtection from './RemoveProtection.vue'

// Assistant « Protéger ce téléphone » du mode simple (NAR-317, refait par NAR-330 d'après la maquette du
// 17/12/2026) : une seule étape mise en avant (la prochaine, ou celle touchée), avec son aide et son
// bouton ; « Ensuite » liste les autres à faire, « Déjà actives » celles qui sont faites. Chaque étape
// se coche d'après l'état relu sur le téléphone. Android 13+ : protection des réglages et paramètres
// restreints sont une seule manip en 3 temps (essayer, autoriser, activer) ; Android 12 et avant : un
// passage. L'épinglage est la dernière étape ; il n'attend que le code parent. Affiché téléphone ouvert
// seulement (avant la protection ou pendant la sortie du parent).
//
// « Tout configurer » (NAR-335, maquettes du 17/12/2026) : vue par défaut d'une coque qui le sait. La
// protection des réglages se fait d'abord à la main (vue étape par étape) ; un bouton enchaîne ensuite
// toutes les autres fenêtres d'Android depuis le natif, puis épingle si tout est fait et le code parent
// connu (« Téléphone protégé »). Un refus mène au bilan (« Refaire », « Épingler quand même »). Le bouton, cet
// épinglage et « Téléphone protégé » attendent la protection des réglages (`guardReady`, revue du 17/12/2026).
// « Épingler maintenant » est proposé dès que le code parent est connu, quelles que soient les étapes.
//
// « Débloquer Android » (NAR-344, coque `queueGuard`) : Android 13+, un bouton montre la boîte « Paramètre
// restreint » puis ouvre seul Infos de l'appli (⋮ › « Autoriser les paramètres restreints ») ; la protection
// des réglages devient le premier réglage de « Tout configurer », possible une fois Android débloqué. Plus
// de manip en 3 temps. Android 12 et avant : la garde passe aussi dans la file. Coque antérieure : inchangé.
const props = defineProps<{ parentCodeKnown: boolean, childName?: string }>()
// `hold` : garder l'écran ouvert après l'épinglage (l'accueil le fermerait, téléphone verrouillé).
const emit = defineEmits<{ close: [], hold: [boolean] }>()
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
// Coque NAR-344 : « Débloquer Android » (13+) et garde dans « Tout configurer ».
const unlockMode = computed(() => unlockFlow(state.value))
const queueGuard = computed(() => !!state.value?.queueGuard)
const isUnlocked = computed(() => unlocked(state.value))
// Levés pour sûr (garde active) ; sinon la page de l'app a seulement été ouverte (`visited`).
const unlockSure = computed(() => !!state.value?.guard || state.value?.restrictedState === 'allowed')
const steps = computed(() => protectionSteps(state.value, screening.value))
const done = computed(() => steps.value.filter((s) => s.done).length)
const next = computed(() => nextStep(steps.value))
const focusId = computed<StepId | null>(() => selected.value ?? next.value)
const focus = computed(() => steps.value.find((s) => s.id === focusId.value) ?? null)
// Android 13+ : la garde et les paramètres restreints partagent la carte ; l'autre n'est pas listé à côté.
const paired = (id: StepId) => is13.value && !unlockMode.value && guardPair(focusId.value) && guardPair(id)
const later = computed(() => steps.value.filter((s) => !s.done && s.id !== focusId.value && !paired(s.id)))
const doneSteps = computed(() => steps.value.filter((s) => s.done && s.id !== focusId.value))
const phases = computed(() => guardPhases(state.value, guardTried.value))
const showPhases = computed(() => is13.value && !unlockMode.value && guardPair(focusId.value))
// Temps mis en avant : celui en cours ; garde active, le dernier ; carte « Paramètres restreints », le 2e.
const litPhase = computed(() => (focusId.value === 'restricted' ? 2 : phases.value.current ?? 3))
const rows = computed(() => permRows(state.value, screening.value))
const pinAllowed = computed(() => canPin(props.parentCodeKnown))
const pinOff = computed(() => state.value?.pinningEnabled === false)
const parentMode = computed(() => state.value?.unlockedUntil !== undefined)
const release = computed(() => androidRelease(sdk.value || undefined))
const offerPin = computed(() => pinOffer(steps.value, props.parentCodeKnown))

// « Tout configurer » (NAR-335).
type Phase = 'start' | 'running' | 'summary' | 'success'
const forceSteps = ref(false)
const quick = computed(() => !forceSteps.value && quickSetup(state.value))
const phase = ref<Phase>('start')
const progress = ref<ConfigProgress | null>(null)
const result = ref<ConfigResult | null>(null)
const setupFailed = ref(false)
const touches = ref(0)
const elapsed = ref('')
let setupStart = 0
const guardOk = computed(() => guardReady(state.value))
// « Tout configurer » possible : Android débloqué (coque NAR-344), sinon garde faite à la main.
const configOk = computed(() => canConfigure(state.value))
const items = computed(() => configItems(state.value, screening.value))
const left = computed(() => items.value.filter((i) => !i.done))
const summaryItems = computed(() => result.value?.items ?? items.value)
const refused = computed(() => summaryItems.value.filter((i) => !i.done))
const itemLabel = (id: ConfigItemId) => (id === 'perms' && !restrictedSdk(sdk.value) ? t.value.child.protect.quick.permsOld : t.value.child.protect.quick.items[id])
// Bouton(s) à toucher dans la fenêtre ouverte, selon sa forme sur cette version d'Android (`touchButtons`).
function touchText(p: ConfigProgress): string {
  const q = t.value.child.protect.quick
  const [a, b] = touchButtons(p.action, sdk.value, p.variant).map((k) => q.buttons[k])
  return b ? q.touch2(a, b) : q.touch(a)
}
const segments = computed(() => Array.from({ length: progress.value?.total ?? 0 }, (_, i) => i + 1))

// L'écran d'accueil accordé a relancé l'app pendant « Tout configurer » : le passage continue ici. Le natif
// ne rend `configureRun` que pour cette relance (marqueur posé avant la fenêtre), jamais après un processus tué.
let resumeTried = false
function resumeIfPending() {
  if (resumeTried || !quickSetup(state.value) || !configOk.value || !state.value?.configureRun) return
  resumeTried = true
  void configure(undefined, true)
}

function stepByStep(id: StepId | null = null) {
  forceSteps.value = true
  selected.value = id
}

// `resume` : passage interrompu par le relancement de l'app (écran d'accueil accordé), repris tel quel.
// « Refaire » (`only`) : heure de départ et touchers du passage d'origine gardés, ici et dans le natif.
async function configure(only?: ConfigItemId[], resume = false) {
  if (phase.value === 'running' || busy.value || !configOk.value) return
  setupFailed.value = false
  failed.value = false
  progress.value = null
  phase.value = 'running'
  // Coque NAR-344 : la garde est dans la file (`guard`), et dans son bilan.
  const withGuard = queueGuard.value ? { guard: true } : {}
  const opts = resume
    ? { resume: true }
    : only ? { ...withGuard, items: only, startedAt: setupStart || undefined, touches: touches.value } : queueGuard.value ? withGuard : undefined
  const res = await AkaikyKiosk.configureAll(opts).catch(() => null)
  await read()
  // Reprise plus proposée par le natif (`no_resume`) : rien à dire, l'écran de départ suffit.
  if (!res) { phase.value = 'start'; setupFailed.value = !resume; return }
  result.value = res
  // Le natif rend le cumul du passage (reprise et « Refaire » compris) et son heure de départ ; plus un toucher,
  // le bouton (une coque antérieure à « Refaire » cumulé repart de zéro : son nombre s'ajoute).
  const kept = !!only && res.startedAt === setupStart && res.touches >= touches.value
  if (!only) setupStart = res.startedAt || Date.now()
  touches.value = (kept ? res.touches : (only ? touches.value : 0) + res.touches) + 1
  if (res.items.every((i) => i.done) && pinAllowed.value && guardOk.value && !state.value?.armed) {
    emit('hold', true)
    pinning.value = true
    const pinned = await pinPhone().catch(() => false)
    pinning.value = false
    if (pinned) {
      const sec = Math.round((Date.now() - setupStart) / 1000)
      elapsed.value = t.value.child.protect.quick.seconds(Math.floor(sec / 60), sec % 60)
      await read()
      phase.value = 'success'
      return
    }
    emit('hold', false)
    failed.value = true
    await read()
  }
  phase.value = 'summary'
}

// « Refaire » la garde refusée (13+, coque NAR-344) : le menu n'a sans doute pas été touché ; la page de
// l'app d'abord, puis l'accessibilité.
async function redo(id: ConfigItemId) {
  if (id === 'guard' && unlockMode.value && !unlockSure.value) await open('unlock')
  await configure([id])
}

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
    case 'unlock': return p.howTo.unlock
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
let progressHandle: PluginListenerHandle | undefined
let pop: (() => void) | undefined
onMounted(async () => {
  // Retour Android : pas pendant l'épinglage ni pendant l'enchaînement des fenêtres.
  pop = pushSheet(() => { if (!pinning.value && phase.value !== 'running') emit('close') })
  // Écoute du déroulé posée avant toute reprise : la première fenêtre annoncée n'est jamais perdue.
  progressHandle = await AkaikyKiosk.addListener('protectionProgress', (p) => { progress.value = p }).catch(() => undefined)
  resume = await App.addListener('resume', () => { if (phase.value !== 'running') void read() })
  await read()
  resumeIfPending()
})
onBeforeUnmount(() => {
  pop?.()
  void resume?.remove()
  void progressHandle?.remove()
  if (phase.value === 'running') void AkaikyKiosk.cancelConfigureAll().catch(() => {})
})
</script>

<template>
  <Teleport to="body">
    <div class="protect" :class="{ running: quick && phase === 'running' }" role="dialog" aria-modal="true" aria-labelledby="protect-title">
      <!-- « Tout configurer » en cours (NAR-335) : les fenêtres d'Android passent devant ; le bandeau dit quoi toucher. -->
      <template v-if="quick && phase === 'running'">
        <h2 id="protect-title" class="q-running-title">{{ t.child.protect.quick.running }}</h2>
        <div class="q-ghost" aria-hidden="true" />
        <div class="q-ghost short" aria-hidden="true" />
        <div class="q-bar" role="status" aria-live="polite">
          <template v-if="progress">
            <strong>{{ t.child.protect.quick.progress(progress.index, progress.total, itemLabel(progress.item)) }}</strong>
            <span>{{ touchText(progress) }}</span>
            <span class="q-segs" aria-hidden="true">
              <span v-for="n in segments" :key="n" class="q-seg" :class="{ done: n < progress.index, now: n === progress.index }" />
            </span>
          </template>
        </div>
      </template>

      <!-- Tout est fait et le téléphone épinglé. -->
      <section v-else-if="quick && phase === 'success'" class="q-success">
        <span class="q-big-ring" :aria-label="`${done}/${steps.length}`" role="img"><span aria-hidden="true">{{ done }}/{{ steps.length }}</span></span>
        <h2 id="protect-title">{{ t.child.protect.quick.successTitle }}</h2>
        <p class="q-success-text">{{ t.child.protect.quick.successText(childName ?? '') }}</p>
        <p class="q-stat"><AppIcon name="clock" :size="22" />{{ t.child.protect.quick.stats(elapsed, touches) }}</p>
        <AppButton block class="q-main q-finish" @click="emit('close')">{{ t.child.protect.quick.finish }}</AppButton>
      </section>

      <!-- Bilan : un réglage au moins refusé, ou épinglage pas encore fait. -->
      <template v-else-if="quick && phase === 'summary'">
        <div class="q-summary-head">
          <h2 id="protect-title">{{ t.child.protect.quick.summaryTitle(summaryItems.length - refused.length, summaryItems.length) }}</h2>
          <p>{{ refused.length ? t.child.protect.quick.summaryRefused(refused.length) : t.child.protect.quick.summaryAll }}</p>
        </div>
        <section v-if="failed" class="card warn" role="alert">
          <p class="card-title"><AppIcon name="alert-circle" :size="22" />{{ t.child.protect.failed }}</p>
          <p>{{ t.child.protect.pinOffText }}</p>
          <AppButton block @click="openPinning">{{ t.child.protect.openSetting }}</AppButton>
        </section>
        <ul class="q-results">
          <li v-for="i in summaryItems" :key="i.id" class="q-result" :class="{ no: !i.done }" :data-item="i.id">
            <span class="q-mark" aria-hidden="true"><AppIcon :name="i.done ? 'check' : 'cross'" :size="20" /></span>
            <span class="q-result-text">
              <strong>{{ itemLabel(i.id) }}</strong>
              <span>{{ i.done ? t.child.protect.quick.ok[i.id] : i.id === 'guard' && unlockMode && !unlockSure ? t.child.protect.quick.guardLocked : t.child.protect.quick.refused[i.id] }}</span>
            </span>
          </li>
        </ul>
        <div class="q-actions">
          <AppButton v-if="refused.length" block variant="ghost" class="q-redo" :disabled="pinning" @click="redo(refused[0].id)">
            {{ t.child.protect.quick.redo(itemLabel(refused[0].id)) }}
          </AppButton>
          <template v-if="offerPin">
            <AppButton block class="q-main" :disabled="pinning" @click="pin">
              <AppIcon name="thumbtack" :size="22" />{{ pinning ? t.child.protect.pinning : refused.length ? t.child.protect.quick.pinAnyway : t.child.protect.quick.pin }}
            </AppButton>
            <p class="q-note">{{ t.child.protect.quick.pinMinimum }}</p>
          </template>
          <template v-else>
            <p v-if="!parentCodeKnown && !state?.armed" class="no-code">{{ t.child.protect.noCode }}</p>
            <AppButton block :variant="refused.length ? 'ghost' : 'primary'" @click="emit('close')">{{ t.child.protect.quick.finish }}</AppButton>
          </template>
        </div>
      </template>

      <template v-else>
      <header class="head">
        <button type="button" class="back" :disabled="pinning" :aria-label="t.child.protect.back" @click="emit('close')">
          <span class="back-ring" aria-hidden="true"><AppIcon name="chevron-left" :size="22" /></span>
        </button>
        <div>
          <h2 id="protect-title">{{ t.child.protect.title }}</h2>
          <p v-if="release" class="sub">{{ t.child.protect.androidVersion(release, parentMode) }}</p>
        </div>
      </header>

      <!-- Départ (maquette page 1) : protection des réglages à la main, puis tout le reste d'un coup. -->
      <template v-if="quick">
        <section class="q-card">
          <!-- NAR-344 : Android 13+, débloquer d'un bouton ; la garde est ensuite dans la file. -->
          <template v-if="unlockMode">
            <div class="q-row" data-step="unlock">
              <span class="q-num" :class="isUnlocked ? 'ok' : 'todo'" aria-hidden="true"><AppIcon v-if="isUnlocked" name="check" :size="22" /><template v-else>1</template></span>
              <span class="q-text">
                <strong>{{ t.child.protect.quick.unlockTitle }}</strong>
                <span :class="isUnlocked ? 'q-ok' : 'q-todo'">{{ unlockSure ? t.child.protect.quick.unlockDone : isUnlocked ? t.child.protect.quick.unlockVisited : t.child.protect.quick.unlockTodo }}</span>
              </span>
            </div>
            <template v-if="!unlockSure">
              <p class="q-unlock-hint">{{ t.child.protect.quick.unlockHint }}</p>
              <AppButton
                block class="q-guard q-unlock" :variant="isUnlocked ? 'ghost' : 'primary'" :disabled="busy"
                @click="open('unlock')"
              >{{ isUnlocked ? t.child.protect.quick.unlockAgain : t.child.protect.actions.unlock }}</AppButton>
            </template>
            <hr class="q-sep">
          </template>
          <template v-else-if="!queueGuard">
            <div class="q-row">
              <span class="q-num" :class="state?.guard ? 'ok' : 'todo'" aria-hidden="true"><AppIcon v-if="state?.guard" name="check" :size="22" /><template v-else>1</template></span>
              <span class="q-text">
                <strong>{{ t.child.protect.quick.guardTitle }}</strong>
                <span :class="state?.guard ? 'q-ok' : 'q-todo'">{{ state?.guard ? t.child.protect.quick.guardDone : t.child.protect.quick.guardTodo }}</span>
              </span>
            </div>
            <AppButton v-if="!state?.guard" block class="q-guard" @click="stepByStep('guard')">{{ t.child.protect.quick.guardOpen }}</AppButton>
            <hr class="q-sep">
          </template>
          <div class="q-row">
            <span class="q-num blue" aria-hidden="true">{{ queueGuard && !unlockMode ? 1 : 2 }}</span>
            <span class="q-text">
              <strong>{{ t.child.protect.quick.restTitle }}</strong>
              <span>{{ t.child.protect.quick.restSub(left.length, setupMinutes(left.length)) }}</span>
            </span>
          </div>
        </section>
        <section v-if="left.length" class="q-card">
          <div>
            <p class="q-list-title">{{ t.child.protect.quick.listTitle(left.length) }}</p>
            <p class="q-list-hint">{{ t.child.protect.quick.listHint }}</p>
          </div>
          <ol class="q-list">
            <li v-for="(i, n) in left" :key="i.id" :data-item="i.id">
              <span class="q-idx" aria-hidden="true">{{ n + 1 }}</span>
              <span class="q-name">{{ itemLabel(i.id) }}</span>
              <span class="q-chip">{{ t.child.protect.quick.chips[i.id] }}</span>
            </li>
          </ol>
        </section>
        <p v-if="setupFailed" class="q-error" role="alert">{{ t.child.protect.quick.failed }}</p>
        <section v-if="pinOff || failed" class="card warn" role="alert">
          <p class="card-title"><AppIcon name="alert-circle" :size="22" />{{ pinOff ? t.child.protect.pinOff : t.child.protect.failed }}</p>
          <p>{{ t.child.protect.pinOffText }}</p>
          <AppButton block @click="openPinning">{{ t.child.protect.openSetting }}</AppButton>
        </section>
        <div class="q-actions q-bottom">
          <AppButton v-if="left.length" block class="q-main" :disabled="busy || pinning || !configOk" @click="configure()">
            <AppIcon name="shield-check" :size="24" />{{ t.child.protect.quick.start }}
          </AppButton>
          <template v-if="offerPin">
            <AppButton block variant="ghost" class="q-pin" :disabled="pinning" @click="pin">
              <AppIcon name="thumbtack" :size="22" />{{ pinning ? t.child.protect.pinning : t.child.protect.quick.pinNow }}
            </AppButton>
            <p class="q-note">{{ t.child.protect.quick.pinNote }}</p>
          </template>
          <p v-else-if="!parentCodeKnown && !state?.armed" class="no-code">{{ t.child.protect.noCode }}</p>
          <button type="button" class="q-link" @click="stepByStep()">{{ t.child.protect.quick.stepByStep }}<AppIcon name="chevron-right" :size="20" /></button>
        </div>
      </template>

      <template v-else>
      <button v-if="quickSetup(state)" type="button" class="q-link q-back-quick" @click="forceSteps = false; phase = 'start'">
        <AppIcon name="chevron-left" :size="20" />{{ t.child.protect.quick.backToQuick }}
      </button>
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
            <span class="focus-text">{{ focus.id === 'guard' && is13 && !unlockMode ? t.child.protect.guardText13 : t.child.protect.steps[focus.id].text }}</span>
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

      <!-- Épinglage proposé dès le code parent connu, quelle que soit l'étape en cours (NAR-335). -->
      <div v-if="offerPin && focusId !== 'pin'" class="q-actions">
        <AppButton block variant="ghost" class="q-pin" :disabled="pinning" @click="pin">
          <AppIcon name="thumbtack" :size="22" />{{ pinning ? t.child.protect.pinning : t.child.protect.quick.pinNow }}
        </AppButton>
        <p class="q-note">{{ t.child.protect.quick.pinNote }}</p>
      </div>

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
                <span>{{ s.id === 'restricted' ? t.child.protect.restrictedDone : s.id === 'unlock' ? t.child.protect.unlockDone : t.child.protect.steps[s.id].hint }}</span>
              </span>
              <AppIcon name="chevron-right" :size="20" class="chev" />
            </button>
          </li>
        </ul>
      </section>
      </template>
      <!-- Retrait de la protection (NAR-347) : au bas des deux vues, replié. -->
      <RemoveProtection :state="state" :child-name="childName" @changed="state = $event" />
      </template>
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
.q-unlock-hint {
  margin: 0;
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  background: var(--surface-muted);
  font-weight: 600;
  line-height: 1.4;
}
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
/* « Tout configurer » (NAR-335). */
.q-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px;
  border-radius: var(--radius-sm);
  background: var(--surface);
}
.q-row {
  display: flex;
  align-items: center;
  gap: 12px;
}
.q-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.q-text strong {
  font-size: 1.05rem;
}
.q-text > span {
  color: var(--text-soft);
  font-weight: 700;
}
.q-text > .q-ok {
  color: var(--accent-deep);
}
.q-text > .q-todo {
  color: var(--warning-ink, #5c3d00);
}
.q-num {
  display: grid;
  flex-shrink: 0;
  place-items: center;
  width: 40px;
  height: 40px;
  border-radius: 50%;
  font-weight: 900;
}
.q-num.ok {
  background: var(--call);
  color: var(--accent-ink);
}
.q-num.todo {
  background: var(--accent-yellow);
  color: var(--text);
}
.q-num.blue {
  background: var(--accent-blue);
  color: var(--on-color);
}
.q-sep {
  width: 100%;
  margin: 0;
  border: 0;
  border-top: 1px solid var(--border);
}
.q-list-title {
  margin: 0;
  font-size: 1.1rem;
  font-weight: 900;
}
.q-list-hint {
  margin: 2px 0 0;
  color: var(--text-soft);
  font-weight: 700;
}
.q-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.q-list li {
  display: flex;
  align-items: center;
  gap: 10px;
}
.q-idx {
  display: grid;
  flex-shrink: 0;
  place-items: center;
  width: 28px;
  height: 28px;
  border-radius: 50%;
  background: var(--surface-muted);
  font-weight: 800;
}
.q-name {
  flex: 1;
  font-weight: 700;
}
.q-chip {
  padding: 6px 12px;
  border-radius: 999px;
  background: var(--tint-lilac);
  color: var(--text);
  font-weight: 800;
  white-space: nowrap;
}
.q-actions {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.q-bottom {
  margin-top: auto;
}
.q-actions :deep(button.btn),
.q-card :deep(button.btn.q-unlock) {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  min-height: var(--tap-child);
}
.q-main {
  font-size: 1.1rem;
}
.q-note {
  margin: 0;
  color: var(--text-soft);
  font-size: 0.92rem;
  font-weight: 600;
  text-align: center;
}
.q-error {
  margin: 0;
  color: var(--sos);
  font-weight: 700;
}
.q-link {
  display: inline-flex;
  align-items: center;
  align-self: center;
  justify-content: center;
  gap: 4px;
  min-height: var(--tap-child);
  padding: 0 12px;
  border: 0;
  background: none;
  color: var(--accent-deep);
  font: inherit;
  font-weight: 800;
}
.q-back-quick {
  align-self: flex-start;
  padding-left: 0;
}
.q-link:focus-visible {
  outline: var(--focus-ring);
}
/* En cours : les fenêtres d'Android passent devant ; un bandeau sombre en bas dit quoi toucher. */
.protect.running {
  background: color-mix(in srgb, var(--bg-child) 55%, #000);
}
.q-running-title {
  opacity: 0.7;
}
.q-ghost {
  height: 140px;
  border-radius: var(--radius-sm);
  background: var(--surface);
  opacity: 0.35;
}
.q-ghost.short {
  height: 90px;
}
.q-bar {
  position: fixed;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 1;
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-height: 96px;
  padding: 16px calc(var(--gutter) + var(--safe-right)) calc(var(--safe-bottom) + 18px) calc(var(--gutter) + var(--safe-left));
  background: #1c1b22;
  color: #fff;
}
.q-bar strong {
  font-size: 1.05rem;
}
.q-bar span {
  opacity: 0.85;
  font-weight: 700;
}
.q-segs {
  display: flex;
  gap: 6px;
  margin-top: 6px;
}
.q-seg {
  flex: 1;
  height: 6px;
  border-radius: 3px;
  background: rgb(255 255 255 / 25%);
}
.q-seg.done {
  background: #4cc38a;
}
.q-seg.now {
  background: #fff;
}
/* Bilan. */
.q-summary-head p {
  margin: 4px 0 0;
  color: var(--text-soft);
  font-weight: 700;
}
.q-results {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.q-result {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px;
  border: 2px solid transparent;
  border-radius: var(--radius-sm);
  background: var(--surface);
}
.q-result.no {
  border-color: var(--accent-orange);
}
.q-mark {
  display: grid;
  flex-shrink: 0;
  place-items: center;
  width: 36px;
  height: 36px;
  border-radius: 50%;
  background: var(--tint-mint);
  color: var(--accent-deep);
}
.q-result.no .q-mark {
  background: var(--tint-peach);
  color: var(--accent-orange-deep);
}
.q-result-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.q-result-text span {
  color: var(--accent-deep);
  font-weight: 700;
}
.q-result.no .q-result-text span {
  color: var(--accent-orange-deep);
}
.q-actions :deep(.q-redo) {
  border-color: var(--accent-orange);
  color: var(--accent-orange-deep);
}
/* Réussite. */
.q-success {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 14px;
  text-align: center;
}
.q-big-ring {
  display: grid;
  place-items: center;
  width: 132px;
  height: 132px;
  border: 10px solid var(--call);
  border-radius: 50%;
  background: var(--tint-mint);
  font-size: 2rem;
  font-weight: 900;
}
.q-success h2 {
  font-size: 1.7rem;
}
.q-success-text {
  margin: 0;
  color: var(--text-soft);
  font-weight: 700;
}
.q-stat {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  padding: 8px 14px;
  border-radius: 999px;
  background: var(--surface);
  font-weight: 800;
}
.q-finish {
  align-self: stretch;
  margin-top: 12px;
  min-height: var(--tap-child);
}
</style>
