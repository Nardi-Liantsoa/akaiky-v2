<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import AppIcon from '../ui/AppIcon.vue'
import AppButton from '../ui/AppButton.vue'
import { useT } from '../../composables/useT'
import { pushSheet } from '../../composables/useSheetStack'
import { readPairCode, ScanError, startScanner, type Scanner } from '../../lib/qrScan'
import { PAIR_DEADLINE_MS, withDeadline } from '../../lib/pairDeadline'

// Code du parent scanné par l'app enfant (NAR-326, maquettes 2026-12-relier-qr, écrans 2 et 3) :
// viseur plein écran, lampe si le téléphone la pilote, puis l'échange du jeton (pair, fourni par
// la vue). Un code refusé ouvre l'écran d'erreur ; « Scanner à nouveau » rouvre la caméra.
// Le jeton n'est gardé nulle part et n'est jamais écrit dans un journal.
export type PairResult = 'paired' | 'expired' | 'offline' | 'tooMany' | 'rateLimited' | 'failed'
type Problem = 'wrong' | 'expired' | 'offline' | 'tooMany' | 'slow' | 'camera' | 'unavailable'

const props = defineProps<{ pair: (token: string) => Promise<PairResult>, openSettings: () => Promise<boolean> }>()
const emit = defineEmits<{ close: [], paired: [], failed: [] }>()
const t = useT()

const video = ref<HTMLVideoElement | null>(null)
const phase = ref<'scan' | 'pairing' | Problem>('scan')
const torchOn = ref(false)
const canTorch = ref(false)
// Caméra qui filme : sans elle, la vidéo est cachée (la WebView Android montrerait son affiche « lecture »).
const live = ref(false)
// Réglages refusés (téléphone verrouillé) : le dire plutôt que ne rien faire.
const settingsLocked = ref(false)
let scanner: Scanner | null = null
let busy = false
let unmounted = false
// Essai en cours : le résultat d'un essai abandonné (trop long) n'écrase jamais l'écran d'un nouveau.
let attempt = 0

function stopCamera() { scanner?.stop(); scanner = null; live.value = false; canTorch.value = false; torchOn.value = false }

async function scan() {
  phase.value = 'scan'
  busy = false
  attempt++
  await nextTick()
  if (!video.value || unmounted) return
  try {
    const s = await startScanner(video.value, onText)
    if (unmounted || phase.value !== 'scan') { s.stop(); return }
    scanner = s
    live.value = true
    canTorch.value = !!s.torch
  } catch (e) {
    if (!unmounted) phase.value = e instanceof ScanError ? e.reason : 'unavailable'
  }
}

async function onText(text: string) {
  if (busy || phase.value !== 'scan') return
  busy = true
  stopCamera()
  const read = readPairCode(text)
  if (!('token' in read)) { phase.value = 'wrong'; return }
  phase.value = 'pairing'
  const mine = ++attempt
  // 30 s au plus (NAR-333) ; relié plus tard quand même : l'accueil s'ouvre (« Salut Fy ! »).
  const result = await withDeadline(props.pair(read.token).catch((): PairResult => 'failed'), PAIR_DEADLINE_MS,
    (late) => { if (!unmounted && late === 'paired') emit('paired') })
  if (unmounted || mine !== attempt) return
  if (result === 'paired') emit('paired')
  else if (result === 'failed') emit('failed')
  // « Trop d'essais » ne vise que le code tapé, jamais le jeton du QR.
  else phase.value = result === 'rateLimited' ? 'expired' : result
}

async function toggleTorch() {
  if (!scanner?.torch) return
  const on = !torchOn.value
  try { await scanner.torch(on); torchOn.value = on } catch { canTorch.value = false }
}

function act(p: Problem) {
  if (p === 'camera') void props.openSettings().catch(() => false).then((ok) => { settingsLocked.value = !ok })
  else void scan()
}

let pop: (() => void) | undefined
onMounted(() => {
  pop = pushSheet(() => { if (phase.value !== 'pairing') emit('close') })
  void scan()
})
onBeforeUnmount(() => { unmounted = true; stopCamera(); pop?.() })
</script>

<template>
  <Teleport to="body">
    <div v-if="phase === 'scan' || phase === 'pairing'" class="scan" role="dialog" aria-modal="true" :aria-label="t.child.scan.open">
      <h1>{{ t.child.scan.title }}</h1>
      <p class="sub">{{ t.child.scan.sub }}</p>
      <div class="finder">
        <video ref="video" class="video" :class="{ off: !live }" muted playsinline aria-hidden="true" />
        <span class="corner tl" aria-hidden="true" /><span class="corner tr" aria-hidden="true" />
        <span class="corner bl" aria-hidden="true" /><span class="corner br" aria-hidden="true" />
        <span v-if="phase === 'scan'" class="line" aria-hidden="true" />
      </div>
      <p v-if="phase === 'pairing'" class="pairing" role="status">{{ t.child.scan.pairing }}</p>
      <div class="actions">
        <button v-if="canTorch" type="button" class="torch" :aria-pressed="torchOn" @click="toggleTorch">
          <AppIcon name="bolt" :size="20" />{{ t.child.scan.torch }}
        </button>
        <button type="button" class="cancel" :disabled="phase === 'pairing'" @click="emit('close')">{{ t.child.scan.cancel }}</button>
      </div>
    </div>
    <div v-else class="problem" role="alertdialog" aria-modal="true" :aria-labelledby="`scan-${phase}`">
      <span class="ic" aria-hidden="true"><AppIcon name="alert-circle" :size="44" /></span>
      <h1 :id="`scan-${phase}`">{{ t.child.scan[phase].title }}</h1>
      <p>{{ t.child.scan[phase].body }}</p>
      <p v-if="phase === 'camera' && settingsLocked" class="locked" role="status">{{ t.child.scan.cameraLocked }}</p>
      <AppButton block class="again" @click="act(phase)">{{ t.child.scan[phase].action }}</AppButton>
      <button type="button" class="back" @click="emit('close')">{{ t.child.scan.back }}</button>
    </div>
  </Teleport>
</template>

<style scoped>
.locked {
  font-weight: 800;
}
.scan,
.problem {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: flex;
  flex-direction: column;
  align-items: center;
  box-sizing: border-box;
  padding: calc(var(--safe-top, 0px) + 40px) 24px calc(var(--safe-bottom, 0px) + 28px);
  text-align: center;
}
.scan {
  background: #1c2431;
  color: #fff;
}
.scan h1 {
  margin: 0;
  font-size: 24px;
  font-weight: 900;
}
.sub {
  margin: 8px 0 0;
  color: rgb(255 255 255 / 80%);
}
.finder {
  position: relative;
  width: min(78vw, 300px);
  aspect-ratio: 1;
  margin: auto 0;
  border-radius: 18px;
  overflow: hidden;
  background: #2b3442;
}
.video {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.video.off {
  visibility: hidden;
}
.corner {
  position: absolute;
  width: 44px;
  height: 44px;
  border: 0 solid #fff;
}
.tl { top: 0; left: 0; border-width: 5px 0 0 5px; border-top-left-radius: 18px; }
.tr { top: 0; right: 0; border-width: 5px 5px 0 0; border-top-right-radius: 18px; }
.bl { bottom: 0; left: 0; border-width: 0 0 5px 5px; border-bottom-left-radius: 18px; }
.br { bottom: 0; right: 0; border-width: 0 5px 5px 0; border-bottom-right-radius: 18px; }
.line {
  position: absolute;
  top: 50%;
  left: 10%;
  width: 80%;
  height: 3px;
  border-radius: 2px;
  background: #4fd1a5;
}
.pairing {
  margin: 0 0 12px;
  font-weight: 800;
}
.actions {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  width: 100%;
}
.torch {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 52px;
  padding: 0 22px;
  border: 2px solid #fff;
  border-radius: 999px;
  background: none;
  color: #fff;
  font: inherit;
  font-weight: 800;
}
.torch[aria-pressed='true'] {
  background: #fff;
  color: #1c2431;
}
.cancel {
  width: 100%;
  min-height: 64px;
  border: 0;
  border-radius: 999px;
  background: #fff;
  color: #1c2431;
  font: inherit;
  font-size: 18px;
  font-weight: 900;
}
.problem {
  justify-content: center;
  gap: 12px;
  background: var(--bg-child, #fff8ee);
  color: var(--ink);
}
.problem .ic {
  display: grid;
  place-items: center;
  width: 112px;
  height: 112px;
  border-radius: 50%;
  background: var(--tint-butter);
  color: var(--warning-ink, #8a5a00);
}
.problem h1 {
  margin: 8px 0 0;
  font-size: 26px;
  font-weight: 900;
}
.problem p {
  max-width: 22em;
  margin: 0;
  color: var(--text-soft);
  font-size: 17px;
  line-height: 1.45;
}
.again {
  min-height: 64px;
  margin-top: auto;
  font-size: 18px;
}
.back {
  min-height: 48px;
  border: 0;
  background: none;
  color: var(--k-green-ink, #206b4a);
  font: inherit;
  font-weight: 900;
  text-decoration: underline;
}
</style>
