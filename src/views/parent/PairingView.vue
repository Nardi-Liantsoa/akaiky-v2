<script setup lang="ts">
import ChildAvatar from '../../components/parent/ChildAvatar.vue'
import LinkedPhone from '../../components/parent/LinkedPhone.vue'
import PairedSuccess from '../../components/parent/PairedSuccess.vue'
import PairingChoice, { type PairingMethod } from '../../components/parent/PairingChoice.vue'
import PairingHelp from '../../components/parent/PairingHelp.vue'
import PairingSimple from '../../components/parent/PairingSimple.vue'
import PairingPrep from '../../components/parent/PairingPrep.vue'
import ResetGuide, { type Brand } from '../../components/parent/ResetGuide.vue'
import AppIcon from '../../components/ui/AppIcon.vue'
import DrawnCheck from '../../components/ui/DrawnCheck.vue'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import QRCode from 'qrcode'
import { createPairing, getChildStatus, pairingApkUrl, pairingToken, type Pairing, isPartial, listDevices, revokeDevice, type ChildDevice, type DeviceStatusInfo } from '../../api/devices'
import { ApiError } from '../../api/http'
import LoadError from '../../components/family/LoadError.vue'
import { useConfirm } from '../../composables/useConfirm'
import { locale, useT } from '../../composables/useT'
import { remaining } from '../../lib/countdown'
import { encodePairCode, validPairCode } from '../../lib/pairCode'
import { errorText } from '../../lib/errors'
import { formatDay } from '../../lib/format'
import { children, dropChild, loadChildren } from '../../store/children'
import { canManage, family, loadFamily } from '../../store/family'
import AppButton from '../../components/ui/AppButton.vue'
import PageHeader from '../../components/ui/PageHeader.vue'
import ConfirmSheet from '../../components/ui/ConfirmSheet.vue'
import StatusBlock from '../../components/ui/StatusBlock.vue'

// Écran 10 de la maquette : appairage du téléphone de l'enfant par QR de
// provisionnement Android. Réservé aux gestionnaires (le serveur le vérifie aussi).
const t = useT()
const route = useRoute()
const router = useRouter()
const childId = computed(() => (typeof route.params.id === 'string' ? route.params.id : ''))
const child = computed(() => children.items.find((c) => c.id === childId.value) ?? null)

const qr = ref('')
// Mode simple : code à taper sur le téléphone de l'enfant (vide : serveur antérieur, seul le QR est montré).
const pairCode = ref('')
const expiresAt = ref('')
const now = ref(Date.now())
const busy = ref(false)
const error = ref('')
const devices = ref<ChildDevice[]>([])
const devicesStatus = ref<'loading' | 'ready' | 'error'>('loading')
const justPaired = ref(false)
// Retrait confirmé par la feuille commune (NAR-184) : rien ne part avant « Confirmer ».
const confirming = useConfirm<ChildDevice>()

const left = computed(() => (expiresAt.value ? remaining(expiresAt.value, now.value) : null))
const expired = computed(() => Boolean(expiresAt.value) && left.value === null)

// Compte à rebours et suivi des appareils pendant que le QR est affiché : le
// téléphone appairé apparaît sans recharger la page, et le QR utilisé disparaît.
let tick: ReturnType<typeof setInterval> | undefined
let poll: ReturnType<typeof setInterval> | undefined
function stopTimers() { clearInterval(tick); clearInterval(poll); tick = poll = undefined }
onBeforeUnmount(stopTimers)

function forgetIfGone(e: unknown) {
  if (e instanceof ApiError && e.code === 'child_not_found') dropChild(childId.value)
  if (e instanceof ApiError && e.code === 'family_role') void loadFamily(true)
}

async function refreshDevices(quiet = false) {
  const target = childId.value
  try {
    const list = await listDevices(target)
    if (target !== childId.value) return
    // Nouveau téléphone seulement par rapport à une liste déjà chargée : après un
    // premier chargement en échec, la liste vide ne dit rien.
    if (quiet && devicesStatus.value === 'ready' && list.some((d) => !devices.value.some((o) => o.id === d.id))) {
      // Le QR vient de servir : il n'est plus valable, on le retire.
      justPaired.value = true
      pairingMode.value = false
      helpOpen.value = false
      // Relevés de l'ancien téléphone (retiré par l'appairage) : jamais le mode du nouveau (NAR-318).
      status.value = []
      void loadStatus()
      qr.value = ''; pairCode.value = ''
      expiresAt.value = ''
      stopTimers()
    }
    devices.value = list
    devicesStatus.value = 'ready'
  } catch (e) {
    if (!quiet) devicesStatus.value = 'error'
    forgetIfGone(e)
  }
}

// Téléphone relié (refonte NAR-267, maquette page 44) : sa carte (modèle, « En ligne », vu, batterie,
// réseau, « Retirer ce téléphone »), puis « Nouveau téléphone ? » qui ouvre l'appairage. Sans téléphone,
// ou après « Relier un autre téléphone », l'écran d'appairage (étapes et QR).
const pairingMode = ref(false)
const linkedView = computed(() => devicesStatus.value === 'ready' && devices.value.length > 0 && !pairingMode.value && !qr.value)
const status = ref<DeviceStatusInfo[]>([])
async function loadStatus() {
  const target = childId.value
  const res = await getChildStatus(target).catch(() => null)
  if (res && target === childId.value) status.value = res.devices
}
const statusOf = (id: string) => status.value.find((d) => d.id === id) ?? null
// Protection du téléphone relié : celle qu'il rapporte dès qu'elle est connue, sinon le chemin choisi.
const linkedPartial = computed(() => {
  const known = devices.value.map((d) => statusOf(d.id)).filter((s) => s?.protection)
  return known.length ? known.some(isPartial) : method.value === 'partial'
})
// « Passer en protection complète » (NAR-318) : le parcours existant, réinitialisation puis QR, depuis l'étape 1.
// Aussi « Relier un autre téléphone » : chaque nouveau parcours repart de l'étape 1, rien de coché.
function restartPairing(to: PairingMethod | 'choose' = 'choose') {
  justPaired.value = false
  method.value = to
  simpleStep.value = 'install'
  apkUrl.value = ''
  apkQr.value = ''
  spare = null
  error.value = ''
  setupStep.value = 1
  prepDone.value = []
  brand.value = 'samsung'
  helpOpen.value = false
  pairingMode.value = true
}
// Dernier signe du téléphone : le plus récent du signal et de la requête. « En ligne » sous 20 minutes (le signal
// part toutes les 15 min) ; « Vu » : l'heure aujourd'hui, sinon la date et l'heure. Relus chaque minute.
const statusTimer = setInterval(() => { now.value = Date.now(); if (linkedView.value) void loadStatus() }, 60_000)
onBeforeUnmount(() => clearInterval(statusTimer))

// Choix du chemin (NAR-326) : sans réinitialisation (protection partielle, proposée d'emblée) ou avec.
const method = ref<PairingMethod | 'choose'>('choose')
const picked = ref<PairingMethod>('partial')
// Sans réinitialisation : « installer » (QR de l'APK), puis « code » (QR d'appairage scanné par l'app enfant).
const simpleStep = ref<'install' | 'code'>('install')
const apkUrl = ref('')
const apkQr = ref('')
// Jeton obtenu pour lire l'adresse de l'APK : resservi au code s'il vaut encore 10 minutes (pas de
// second jeton pour rien), oublié dès qu'il est montré ou dépassé.
let spare: { childId: string, pairing: Pairing } | null = null
function choose() {
  method.value = picked.value
  if (picked.value === 'partial') void loadApk()
}
async function loadApk() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  const target = childId.value
  try {
    const pairing = await createPairing(target, true)
    const url = pairingApkUrl(pairing)
    if (target !== childId.value) return
    spare = { childId: target, pairing }
    apkUrl.value = url
    apkQr.value = await QRCode.toDataURL(url, { margin: 1, width: 180, errorCorrectionLevel: 'M' })
  } catch (e) {
    if (target !== childId.value) return
    error.value = pairingError(e)
    forgetIfGone(e)
  } finally {
    busy.value = false
  }
}
function installed() {
  simpleStep.value = 'code'
  void show()
}

// Quatre étapes (maquette NAR-327) : préparer, remettre à zéro, six touches, scanner.
// Étape en cours : la première à l'ouverture, la dernière (scanner) dès qu'un QR est affiché.
const STEPS = 4
const setupStep = ref(1)
watch(qr, (q) => { if (q) setupStep.value = STEPS })
// Étape 1 : points cochés (gardés au retour à l'étape 1) ; étape 2 : marque choisie.
const prepDone = ref<number[]>([])
const brand = ref<Brand>('samsung')
const nextLabel = computed(() => setupStep.value === 1 ? t.value.pairing.prep.next(prepDone.value.length, t.value.pairing.prep.items.length)
  : setupStep.value === 2 ? t.value.pairing.reset.next : t.value.pairing.taps.next)
// Aide « Ça ne marche pas ? » (maquette NAR-327) : feuille du bas, le focus revient au lien qui l'a ouverte.
const helpOpen = ref(false)
const helpOpener = ref<HTMLElement | null>(null)
function openHelp(e: MouseEvent) {
  helpOpener.value = e.currentTarget instanceof HTMLElement ? e.currentTarget : null
  helpOpen.value = true
}
async function show() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  justPaired.value = false
  const target = childId.value
  try {
    // Liste de référence chargée avant le QR : le téléphone qui s'appaire s'y détecte.
    if (devicesStatus.value !== 'ready') await refreshDevices()
    if (target !== childId.value) return
    const simple = method.value === 'partial'
    const reuse = simple && spare?.childId === target && Date.parse(spare.pairing.expiresAt) - Date.now() > 10 * 60_000 ? spare.pairing : null
    spare = null
    const pairing = reuse ?? await createPairing(target, simple)
    // QR généré dans l'app : le jeton ne passe par aucun service d'image externe. Sans réinitialisation,
    // le jeton seul (« akaiky-pair:1:… ») ; sinon la charge utile du provisionnement Android.
    const content = simple ? encodePairCode(pairingToken(pairing)) : JSON.stringify(pairing.provisioning)
    const image = await QRCode.toDataURL(content, { margin: 1, width: simple ? 240 : 280, errorCorrectionLevel: 'M' })
    // Écran passé à un autre enfant pendant la requête : ce QR n'est pas le sien.
    if (target !== childId.value) return
    qr.value = image
    pairCode.value = simple ? validPairCode(pairing.code) : ''
    expiresAt.value = pairing.expiresAt
    now.value = Date.now()
    stopTimers()
    tick = setInterval(() => {
      now.value = Date.now()
      if (expired.value) { qr.value = ''; pairCode.value = ''; stopTimers() }
    }, 1000)
    poll = setInterval(() => { void refreshDevices(true) }, 5000)
  } catch (e) {
    if (target !== childId.value) return
    error.value = pairingError(e)
    // Un téléphone ajouté ailleurs explique le refus : la liste est relue.
    if (e instanceof ApiError && e.code === 'too_many_devices') void refreshDevices()
    forgetIfGone(e)
  } finally {
    busy.value = false
  }
}

function pairingError(e: unknown) {
  return e instanceof ApiError && e.code === 'pairing_unavailable' ? t.value.pairing.unavailable
    : e instanceof ApiError && e.code === 'too_many_devices' ? t.value.pairing.tooMany
    : errorText(e, t.value)
}

async function revoke() {
  const id = confirming.target.value?.id
  if (!id || busy.value) return
  busy.value = true
  error.value = ''
  try {
    await revokeDevice(id)
    devices.value = devices.value.filter((d) => d.id !== id)
  } catch (e) {
    error.value = errorText(e, t.value)
    if (e instanceof ApiError && e.code === 'device_not_found') void refreshDevices()
    forgetIfGone(e)
  } finally {
    busy.value = false
    // Erreur montrée sur la page, feuille refermée.
    confirming.close()
  }
}

void loadFamily()
// Famille puis enfants ; un non-gestionnaire retourne à l'accueil, y compris si
// son rôle change en route.
watch(() => [family.status, family.data?.role] as const, ([s]) => {
  if (s !== 'ready') return
  if (!canManage()) { void router.replace({ name: 'espace' }); return }
  void loadChildren()
}, { immediate: true })
// Autre enfant (même composant réutilisé) : on repart de zéro.
watch(childId, () => {
  stopTimers()
  qr.value = ''
  pairCode.value = ''
  expiresAt.value = ''
  error.value = ''
  justPaired.value = false
  confirming.close()
  devices.value = []
  devicesStatus.value = 'loading'
  pairingMode.value = false
  status.value = []
  method.value = 'choose'
  picked.value = 'partial'
  simpleStep.value = 'install'
  apkUrl.value = ''
  apkQr.value = ''
  spare = null
  setupStep.value = 1
  prepDone.value = []
  helpOpen.value = false
  if (childId.value) { void refreshDevices(); void loadStatus() }
}, { immediate: true })
</script>

<template>
  <section>
    <!-- Retour en tête (NAR-195) : on arrive ici depuis la carte de l'accueil. -->
    <PageHeader class="round-back" :back="{ name: 'espace' }" :back-label="t.parent.home.backLabel" :title="child && family.status === 'ready' && children.status === 'ready' ? (linkedView ? t.pairing.linkedTitle(child.firstName) : t.pairing.linkTitle) : undefined"
      :subtitle="linkedView && devices[0] ? [devices[0].model, t.pairing.linkedOn(formatDay(devices[0].createdAt, locale))].filter(Boolean).join(' · ') : linkedView ? undefined : method === 'choose' ? t.pairing.method.ask : method === 'partial' ? t.pairing.simple.sub : t.pairing.about5"
      :class="{ 'phone-head': linkedView }"
    >
      <!-- Canvas, board 12 : l'avatar de l'enfant à droite de « Son téléphone ». -->
      <template v-if="linkedView && child" #aside><ChildAvatar :name="child.firstName" :color="child.avatarColor" :size="44" /></template>
    </PageHeader>
    <LoadError v-if="family.status === 'error'" />
    <StatusBlock v-else-if="children.status === 'error'" state="error" :text="t.children.loadError" @retry="loadChildren(true)" />
    <StatusBlock v-else-if="family.status !== 'ready' || children.status !== 'ready'" state="loading" fill />
    <p v-else-if="!child" class="error" role="alert">{{ t.children.notFound }}</p>
    <!-- Canvas « Encore plus loin », board G (NAR-311) : le téléphone vient d'être relié, un écran à part. -->
    <template v-else-if="linkedView && justPaired">
      <p class="visually-hidden" role="status">{{ t.pairing.paired }}</p>
      <PairedSuccess :child="child" :partial="linkedPartial" :simple-now="linkedPartial" @dismiss="justPaired = false" @full-protection="restartPairing('full')" />
    </template>
    <template v-else-if="linkedView">
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <!-- Maquette « Téléphone de Rasoa – refonte vivante » et sa spécification (11/12/2026). -->
      <LinkedPhone
        v-for="d in devices" :key="d.id" :child-id="childId" :device="d" :status="statusOf(d.id)" :busy="busy"
        :confirm-open="confirming.target.value?.id === d.id" @ask="confirming.ask(d, $event)" @cancel="confirming.close()"
        @confirm="revoke" @pair-other="restartPairing()" @full-protection="restartPairing('full')" @reload="loadStatus"
      />
    </template>
    <template v-else>
      <!-- Maquettes NAR-326 (2026-12-relier-qr) : d'abord le choix du chemin ; sans réinitialisation, installer
           puis montrer le code que l'app enfant scanne ; avec, le parcours en quatre étapes (NAR-327). -->
      <PairingChoice v-if="method === 'choose'" v-model="picked" @next="choose" />
      <PairingSimple
        v-else-if="method === 'partial'" :step="simpleStep" :name="child.firstName" :apk-qr="apkQr" :apk-url="apkUrl" :qr="qr" :code="pairCode"
        :left="left" :expired="expired" :busy="busy" :error="error" @installed="installed" @renew="show" @retry="loadApk"
      />
      <template v-else>
      <!-- Étapes en pastilles numérotées avec icône, QR à côté sur ordinateur (NAR-229, design
           créé sans maquette d'après les cartes de l'accueil). Le QR s'affiche au clic partout :
           un nouveau jeton annule celui d'un QR déjà affiché ailleurs (autre onglet, téléphone). -->
      <!-- Maquette « Configurer le téléphone — mobile » (NAR-289) : « Étape N sur 3 · ≈ 5 min » et sa barre, les étapes
           (titre et précision, l'étape en cours surlignée), le QR, la note en jaune, puis l'attente du téléphone. -->
      <!-- Canvas, board 28 (NAR-305) : un écran par étape, la barre en trois segments nommés, un dessin du téléphone,
           une consigne ; le QR code n'apparaît qu'à l'étape 3. -->
      <!-- Maquette NAR-327 : quatre étapes (préparer, remettre à zéro selon la marque, six touches, scanner), l'aide
           « Ça ne marche pas ? » sous chacune, et après le scan ce qui va se passer sur le téléphone. -->
      <ol class="segs" :aria-label="t.pairing.progress(setupStep, STEPS)">
        <li v-for="(l, i) in t.pairing.stepShort" :key="i" :class="{ done: i + 1 <= setupStep }" :aria-current="i + 1 === setupStep ? 'step' : undefined"><span class="seg-bar" aria-hidden="true" />{{ `${i + 1} · ${l}` }}</li>
      </ol>
      <template v-if="setupStep === 1">
        <PairingPrep v-model="prepDone" :name="child.firstName" />
        <p class="lock-box same"><AppIcon name="lock" :size="18" class="lock-ic" /><span>{{ t.pairing.afterLocked }}</span></p>
      </template>
      <ResetGuide v-else-if="setupStep === 2" v-model="brand" :name="child.firstName" />
      <template v-else-if="setupStep === 3">
        <section class="card step-card">
          <h2 class="step-title">{{ t.pairing.stepTitles[2] }}</h2>
          <p class="step-sub">{{ t.pairing.taps.lead }}</p>
          <div class="welcome" aria-hidden="true">
            <span class="welcome-word">{{ t.pairing.taps.welcome }}</span>
            <span class="welcome-line" />
            <span class="target"><span class="target-dot">×6</span></span>
            <span class="welcome-start" />
          </div>
          <p class="step-sub small">{{ t.pairing.taps.dontStart }}</p>
        </section>
        <p class="expect"><strong>{{ t.pairing.taps.expectTitle }}</strong>{{ t.pairing.taps.expect }}</p>
      </template>
      <AppButton v-if="setupStep < STEPS" block class="next" @click="setupStep++">{{ nextLabel }}</AppButton>
      <div v-else class="card qr-card">
        <h2 class="step-title">{{ t.pairing.stepTitles[3] }}</h2>
        <p v-if="error" class="error" role="alert">{{ error }}</p>
        <p v-if="justPaired" class="ok" role="status"><DrawnCheck />{{ t.pairing.paired }}</p>
        <template v-if="qr">
          <p class="step-sub">{{ t.pairing.scanLead(child.firstName) }}</p>
          <img :src="qr" width="280" height="280" :alt="t.pairing.qrLabel" />
          <p class="validity">{{ t.pairing.validity }}</p>
          <p class="countdown" aria-live="off">{{ left ? t.pairing.remaining(left) : '' }}</p>
          <p class="help">{{ t.pairing.openApp }}</p>
        </template>
        <p v-else-if="expired" class="help" role="status">{{ t.pairing.expired }}</p>
        <AppButton v-if="!qr" :disabled="busy" @click="show">
          <AppIcon :name="expiresAt || justPaired ? 'refresh' : 'qr'" :size="20" />{{ expiresAt || justPaired ? t.pairing.renew : t.pairing.show }}
        </AppButton>
      </div>
      <!-- Choix utilisateur (NAR-327) : app seule. Le serveur ne voit ni le scan ni le téléchargement : les étapes sont
           décrites, jamais cochées ; seul « Relié » est constaté (le téléphone apparaît, écran de réussite). -->
      <section v-if="qr && devicesStatus === 'ready'" class="card track">
        <h2 class="track-title">{{ t.pairing.track.title(child.firstName) }}</h2>
        <p class="track-wait" role="status"><span class="spinner" aria-hidden="true" />{{ t.pairing.waiting }}</p>
        <ol class="track-list">
          <li v-for="(s, i) in t.pairing.track.stages" :key="i">
            <span class="track-n" aria-hidden="true">{{ i + 1 }}</span>
            <span class="track-text"><strong>{{ s }}</strong><span class="sub">{{ t.pairing.track.subs[i] }}</span></span>
          </li>
        </ol>
        <p class="help">{{ t.pairing.track.hint }}</p>
      </section>
      <button v-if="setupStep > 1 && !qr" type="button" class="prev" @click="setupStep--">{{ t.pairing.prevStep }}</button>
      <button type="button" class="help-link" @click="openHelp">{{ t.pairing.help.open }}</button>
      <PairingHelp v-if="helpOpen" :opener="helpOpener" @close="helpOpen = false" />

      <template v-if="setupStep === STEPS">
      <h2 v-if="devices.length || !qr" class="devices-title">{{ t.pairing.devices }}</h2>
      <StatusBlock v-if="devicesStatus === 'error'" state="error" :text="t.pairing.loadError" @retry="refreshDevices()" />
      <div v-else-if="devicesStatus === 'ready' && !devices.length && !qr" class="waiting">
        <span class="waiting-icon" aria-hidden="true"><AppIcon name="smartphone" :size="22" /></span>
        <span><strong>{{ t.pairing.waiting }}</strong><span class="sub">{{ t.pairing.none }}</span></span>
      </div>
      <ul v-else-if="devicesStatus === 'ready'" class="devices">
        <li v-for="d in devices" :key="d.id" class="card device">
          <div class="device-text">
            <strong>{{ d.model || t.pairing.unknownModel }}</strong>
            <span class="meta">{{ t.pairing.since(formatDay(d.createdAt, locale)) }}</span>
          </div>
          <button type="button" class="remove-sm" :disabled="busy" @click="confirming.ask(d, $event)"><AppIcon name="trash" :size="18" />{{ t.pairing.revoke }}</button>
        </li>
      </ul>
      <ConfirmSheet
        v-if="confirming.target.value" id="device-revoke" confirm-icon="trash" :title="t.pairing.revokeTitle(confirming.target.value.model || t.pairing.unknownModel)"
        :items="t.pairing.revokeItems" :confirm="t.pairing.confirmRevoke" :busy="busy" :opener="confirming.opener.value"
        @close="confirming.close()" @confirm="revoke"
      />
      <p v-if="devices.length" class="help">{{ t.pairing.revokeHint }}</p>
      </template>
      </template>
    </template>
  </section>
</template>

<style scoped>
/* Canvas, board 28 (NAR-305). */
.segs {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
  margin: 0 0 14px;
  padding: 0;
  list-style: none;
}
.segs li {
  display: flex;
  flex-direction: column;
  gap: 6px;
  color: var(--k-faint, #8a8478);
  font-size: 12px;
  font-weight: 800;
}
.segs li.done {
  color: #2e6fd1;
  font-weight: 900;
}
.seg-bar {
  height: 6px;
  border-radius: 999px;
  background: var(--k-blue-soft, #dde6f6);
}
.done .seg-bar {
  background: #2e6fd1;
}
.step-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
  padding: 22px 18px;
  border-radius: 24px;
  text-align: center;
}
.step-title {
  margin: 0;
  font-size: 20px;
  font-weight: 900;
}
.step-sub {
  margin: 0;
  color: var(--k-soft, #464a55);
  font-size: 15px;
  font-weight: 700;
  line-height: 1.45;
}
.step-sub.small {
  font-size: 13px;
}
/* Six touches (maquette NAR-327) : l'écran de bienvenue dessiné, la cible au milieu. */
.welcome {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  box-sizing: border-box;
  width: 150px;
  height: 236px;
  padding-top: 44px;
  border: 6px solid var(--ink);
  border-radius: 26px;
  background: var(--bg-child, #fff8ee);
}
.welcome-word {
  font-size: 20px;
  font-weight: 900;
}
.welcome-line,
.welcome-start {
  width: 90px;
  height: 10px;
  border-radius: 999px;
  background: var(--border, #e0dbd1);
}
.welcome-start {
  position: absolute;
  bottom: 16px;
  height: 24px;
}
.target {
  position: absolute;
  top: 62%;
  left: 50%;
  display: grid;
  place-items: center;
  width: 70px;
  height: 70px;
  margin: -35px 0 0 -35px;
  border: 3px dashed var(--call);
  border-radius: 50%;
}
.target-dot {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border-radius: 50%;
  background: var(--call);
  color: var(--on-color, #fff);
  font-size: 14px;
  font-weight: 900;
}
.expect {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 14px 0 0;
  padding: 14px 16px;
  border-radius: 20px;
  background: var(--tint-sky);
  font-size: 14px;
  line-height: 1.4;
}
/* Après le scan : ce qui va se passer sur le téléphone, décrit (jamais coché : le serveur ne le voit pas). */
.track {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 14px;
}
.track-title {
  margin: 0;
  font-size: 16px;
  font-weight: 900;
}
.track-wait {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  font-weight: 800;
}
.spinner {
  width: 16px;
  height: 16px;
  border: 2px solid var(--border, #e0dbd1);
  border-top-color: var(--call);
  border-radius: 50%;
  animation: spin 1s linear infinite;
}
@keyframes spin {
  to { transform: rotate(360deg); }
}
@media (prefers-reduced-motion: reduce) {
  .spinner { animation: none; }
}
.track-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.track-list li {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 40px;
}
.track-n {
  display: grid;
  flex: none;
  place-items: center;
  width: 26px;
  height: 26px;
  border: 2px solid var(--border-strong, #c9c3b8);
  border-radius: 50%;
  color: var(--text-soft);
  font-size: 13px;
  font-weight: 900;
}
.track-text {
  display: flex;
  flex-direction: column;
}
.track-text .sub {
  color: var(--text-soft);
  font-size: 12px;
}
.help-link {
  display: block;
  margin: 6px auto 0;
  min-height: 44px;
  border: 0;
  background: none;
  color: var(--k-green-ink, #206b4a);
  font: inherit;
  font-weight: 900;
  text-decoration: underline;
  cursor: pointer;
}
.next {
  min-height: 54px;
  margin-top: 14px;
}
.prev {
  display: block;
  margin: 10px auto 0;
  min-height: 44px;
  border: 0;
  background: none;
  color: var(--k-green-ink, #206b4a);
  font: inherit;
  font-weight: 900;
  cursor: pointer;
}
h2 {
  font-size: 1.2rem;
  margin: 28px 0 12px;
}
.steps {
  list-style: none;
  padding: 16px 20px;
  margin: 0 0 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.steps li {
  display: flex;
  align-items: center;
  gap: var(--space-3);
}
.num {
  display: grid;
  flex: none;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  background: var(--accent);
  color: var(--accent-ink);
  font-weight: 900;
}
.step-icon {
  display: grid;
  flex: none;
  place-items: center;
  width: 44px;
  height: 44px;
  border-radius: var(--radius-sm);
  background: var(--surface-muted);
  color: var(--ink);
}
.step-text {
  font-weight: 700;
}
/* Ordinateur (même seuil que DESKTOP, src/composables/useMediaQuery.ts) : étapes à gauche, QR à droite. */
@media (min-width: 1024px) {
  .setup {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(320px, 400px);
    align-items: start;
    gap: var(--space-5);
  }
  .setup .steps {
    margin: 0;
  }
}
.qr-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  text-align: center;
}
.qr-card img {
  max-width: 100%;
  height: auto;
  background: var(--on-color);
  border-radius: 12px;
}
.validity {
  margin: 0;
  font-weight: 800;
}
.countdown {
  margin: 0;
  color: var(--text-soft);
  font-variant-numeric: tabular-nums;
}
.warning {
  margin: 16px 0 0;
  padding: 12px 16px;
  border-radius: 16px;
  background: var(--tint-butter);
}
.devices {
  list-style: none;
  padding: 0;
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.device {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.devices-title {
  display: flex;
  align-items: center;
  gap: var(--space-3);
}
/* Même pastille que le titre d'une SectionCard (NAR-228). */
.title-icon {
  display: inline-grid;
  place-items: center;
  width: 36px;
  height: 36px;
  border-radius: var(--radius-pill);
  background: var(--surface-muted);
  color: var(--ink);
}
.device-text {
  flex: 1;
}
.device div {
  display: flex;
  flex-direction: column;
}
.meta {
  color: var(--text-soft);
}
.ok {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin: 0;
  font-weight: 800;
  color: var(--call);
}
.linked,
.new-phone {
  display: grid;
  gap: var(--space-3);
  margin-bottom: var(--space-3);
  padding: var(--space-4);
}
.linked-head {
  display: flex;
  align-items: center;
  gap: var(--space-3);
}
.phone-icon {
  display: grid;
  flex: none;
  place-items: center;
  width: 48px;
  height: 48px;
  border-radius: 14px;
  background: var(--tint-mint);
  color: var(--call);
}
.linked-text {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}
.linked-text .meta {
  color: var(--text-soft);
  font-size: var(--fs-small);
}
.online {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 2px 10px;
  border-radius: var(--radius-pill);
  background: var(--tint-mint);
  color: var(--call);
  font-size: var(--fs-small);
  font-weight: 800;
  white-space: nowrap;
}
.online .dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: currentColor;
}
.tiles {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--space-2);
  margin: 0;
}
.tiles div {
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius-sm);
  background: var(--surface-muted);
}
.tiles dt {
  color: var(--text-soft);
  font-size: 0.75rem;
  font-weight: 700;
}
.tiles dd {
  margin: 0;
  font-weight: 900;
}
.linked .danger {
  border-color: color-mix(in srgb, var(--danger) 40%, transparent);
  color: var(--danger);
}
.new-phone h2 {
  margin: 0;
  font-size: 1.1rem;
}
.new-phone .help {
  margin: 0;
}
.lock-note {
  padding: var(--space-3);
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--tint-peach) 60%, var(--surface-card));
  color: var(--accent-orange-deep);
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
}
.lock-note :deep(svg) {
  flex: none;
  margin-top: 2px;
}
.progress p {
  display: flex;
  justify-content: space-between;
  margin: 0 0 var(--space-2);
  font-size: var(--fs-small);
}
.progress strong {
  color: var(--accent-deep);
}
.progress span {
  font-weight: 800;
}
.bar {
  height: 8px;
  margin-bottom: var(--space-4);
  border-radius: 999px;
  background: var(--border);
  overflow: hidden;
}
.bar span {
  display: block;
  height: 100%;
  min-width: 20px;
  border-radius: inherit;
  background: var(--accent);
}
.steps li {
  position: relative;
  padding: var(--space-2);
  border-radius: var(--radius-sm);
}
.steps li.current {
  background: color-mix(in srgb, var(--accent) 10%, var(--surface));
}
.step-icon {
  position: relative;
}
/* Les trois étapes de la même couleur (retour utilisateur du 11/12/2026) : celle des icônes téléphone et QR. */
.steps li .step-icon.step-icon.icon-chip.icon-chip:not(.soft) {
  background: var(--icon-device) !important;
}
.step-icon .num {
  position: absolute;
  top: -8px;
  right: -8px;
  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
  border: 2px solid var(--surface);
  border-radius: 50%;
  background: var(--text-mute);
  color: var(--surface);
  font-size: 0.7rem;
  font-weight: 900;
}
.steps li.current .num {
  background: var(--accent-orange-deep);
}
.step-text strong,
.step-text .sub {
  display: block;
}
.step-text .sub,
.waiting .sub {
  color: var(--text-soft);
  font-size: var(--fs-small);
  font-weight: 600;
}
.lock-box {
  display: flex;
  align-items: flex-start;
  gap: var(--space-3);
  margin: var(--space-4) 0;
  padding: var(--space-3) var(--space-4);
  border-radius: var(--radius-sm);
  background: var(--warning-bg);
  color: var(--warning-ink);
}
.lock-chip {
  display: grid;
  flex: none;
  place-items: center;
  width: 36px;
  height: 36px;
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--accent-yellow, #e0a526) 35%, var(--surface));
}
.waiting {
  display: flex;
  align-items: center;
  /* Place pour l'écho autour de l'icône (retour utilisateur du 11/12/2026). */
  gap: var(--space-5);
  padding: var(--space-5) var(--space-6, 32px);
  border: 1.5px dashed var(--border-strong);
  border-radius: var(--radius);
  overflow: hidden;
}
.waiting strong {
  display: block;
}
.waiting-icon {
  position: relative;
  display: grid;
  flex: none;
  place-items: center;
  width: 48px;
  height: 48px;
  border-radius: 50%;
  isolation: isolate;
  /* Maquette : bleu nuit des icônes téléphone, icône blanche ; un écho s'élargit tant qu'on attend. */
  background: var(--icon-device);
}
.waiting-icon :deep(svg) {
  color: var(--on-color, #fff) !important;
}
.waiting-icon::before,
.waiting-icon::after {
  position: absolute;
  inset: 0;
  border-radius: 50%;
  background: color-mix(in srgb, var(--icon-device) 35%, transparent);
  z-index: -1;
  animation: echo 2.4s ease-out infinite;
  content: '';
}
.waiting-icon::after {
  animation-delay: 1.2s;
}
@keyframes echo {
  from { transform: scale(1); opacity: 0.7; }
  to { transform: scale(1.8); opacity: 0; }
}
@media (prefers-reduced-motion: reduce) {
  .waiting-icon::before,
  .waiting-icon::after {
    animation: none;
    opacity: 0;
  }
}
.linked {
  display: grid;
  gap: var(--space-3);
  padding: 18px;
  border-radius: 26px;
}
.linked-head {
  display: flex;
  align-items: center;
  gap: 14px;
}
.dev-icon {
  position: relative;
  flex: none;
  width: 56px;
  height: 56px;
}
.ping,
.dev-tile {
  position: absolute;
  inset: 0;
  border-radius: 18px;
}
.ping {
  background: color-mix(in srgb, var(--call) 30%, var(--surface));
  animation: ping 2.2s ease-out infinite;
}
.dev-tile {
  display: grid;
  place-items: center;
  background: color-mix(in srgb, var(--call) 16%, var(--surface));
  color: var(--icon-device);
}
.dev-ok {
  position: absolute;
  right: -4px;
  bottom: -4px;
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  border: 2px solid var(--surface);
  border-radius: 50%;
  background: var(--accent);
  color: var(--on-color, #fff);
}
.linked-text {
  display: grid;
  gap: 4px;
  min-width: 0;
}
.linked-text strong {
  font-size: 1.05rem;
  overflow-wrap: anywhere;
}
.linked-pill {
  justify-self: start;
  padding: 2px 10px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--call) 14%, var(--surface));
  color: var(--accent-deep);
  font-size: 0.8rem;
  font-weight: 800;
}
.dev-tiles {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  margin: 0;
}
.dev-tiles .tile {
  display: grid;
  gap: 8px;
  padding: 12px 14px;
  border-radius: 18px;
}
.dev-tiles dt {
  font-size: 0.8rem;
  font-weight: 700;
}
.dev-tiles dd {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  font-size: 1.15rem;
  font-weight: 900;
}
.tile.seen {
  grid-column: span 2;
  display: flex;
  align-items: center;
  gap: 12px;
  background: color-mix(in srgb, var(--icon-call, #4f7fd1) 10%, var(--surface));
}
.tile.seen dt {
  color: color-mix(in srgb, var(--icon-device) 80%, var(--text));
}
.tile-icon :deep(svg) {
  color: var(--on-color, #fff) !important;
}
.tile-icon {
  display: grid;
  flex: none;
  place-items: center;
  width: 38px;
  height: 38px;
  border-radius: 12px;
  background: var(--icon-call, #4f7fd1);
  color: var(--on-color, #fff);
}
.tile.battery {
  background: color-mix(in srgb, var(--call) 12%, var(--surface));
}
.tile.battery dt {
  color: var(--accent-deep);
}
.batt {
  position: relative;
  box-sizing: border-box;
  width: 30px;
  height: 15px;
  padding: 2px;
  border: 2px solid var(--accent-deep);
  border-radius: 4px;
}
.batt::after {
  position: absolute;
  top: 3px;
  right: -5px;
  width: 3px;
  height: 5px;
  border-radius: 0 2px 2px 0;
  background: var(--accent-deep);
  content: '';
}
.batt-fill {
  display: block;
  height: 100%;
  border-radius: 1.5px;
  background: var(--accent);
  animation: fill 1.4s cubic-bezier(0.3, 1, 0.4, 1) both;
}
.tile.network {
  /* Même vert que la batterie (retour utilisateur du 11/12/2026). */
  background: color-mix(in srgb, var(--call) 12%, var(--surface));
}
.tile.network dt {
  color: var(--accent-deep);
}
.waves path {
  fill: none;
  stroke: var(--accent);
  stroke-width: 2.6;
  stroke-linecap: round;
}
.waves circle,
.waves.cell rect {
  fill: var(--accent);
}
.waves .w1 { animation: wave 1.6s ease-in-out infinite; }
.waves .w2 { animation: wave 1.6s ease-in-out 0.25s infinite; }
.waves .w3 { animation: wave 1.6s ease-in-out 0.5s infinite; }
.net-icon {
  color: var(--text-mute);
}
.remove {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  height: 52px;
  border: 1.5px solid color-mix(in srgb, var(--danger) 40%, transparent);
  border-radius: 999px;
  background: var(--surface);
  color: var(--danger);
  font: inherit;
  font-weight: 800;
  cursor: pointer;
}
.confirm-inline {
  display: grid;
  gap: 12px;
  padding: 14px;
  border-radius: 20px;
  background: color-mix(in srgb, var(--danger) 10%, var(--surface));
  animation: pop 0.3s cubic-bezier(0.3, 1.4, 0.5, 1) both;
}
.confirm-inline p {
  margin: 0;
  color: color-mix(in srgb, var(--danger) 70%, var(--text));
  font-weight: 700;
}
.confirm-actions {
  display: flex;
  gap: 8px;
}
.confirm-actions button {
  flex: 1;
  height: 46px;
  border: 0;
  border-radius: 999px;
  font: inherit;
  font-weight: 800;
  cursor: pointer;
}
.c-cancel {
  background: var(--surface);
  color: var(--text);
}
.c-ok {
  background: var(--danger);
  color: var(--on-color, #fff);
}
.remove:focus-visible,
.confirm-actions button:focus-visible {
  outline: var(--focus-ring);
}
.new-phone {
  display: grid;
  gap: var(--space-3);
  padding: 18px;
  border-radius: 26px;
}
.new-head {
  display: flex;
  align-items: center;
  gap: 14px;
}
.new-head h2 {
  margin: 0;
}
.swap-art {
  display: flex;
  flex: none;
  align-items: center;
  gap: 4px;
  padding: 8px 10px;
  border-radius: 16px;
  background: var(--surface-muted);
}
.swap-art .old rect {
  fill: none;
  stroke: var(--text-mute);
  stroke-width: 2.2;
}
.swap-art .new rect {
  fill: color-mix(in srgb, var(--call) 16%, var(--surface));
  stroke: var(--accent-deep);
  stroke-width: 2.4;
}
.swap-art .new path {
  stroke: var(--accent-deep);
  stroke-width: 2.4;
  stroke-linecap: round;
}
.swap-art .swap path {
  fill: none;
  stroke: var(--accent);
  stroke-width: 2.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.swap {
  animation: swap 1.8s ease-in-out infinite;
}
.lock-note {
  display: flex;
  align-items: flex-start;
  gap: 14px;
  margin: 0;
  padding: 16px;
  border-radius: 22px;
  background: color-mix(in srgb, var(--accent-orange-deep) 14%, var(--surface));
  color: color-mix(in srgb, var(--accent-orange-deep) 55%, var(--text));
}
.lock-chip {
  display: grid;
  flex: none;
  place-items: center;
  width: 40px;
  height: 40px;
  border-radius: 12px;
  background: color-mix(in srgb, var(--accent-orange-deep) 30%, var(--surface));
}
.wiggle {
  animation: wiggle 2.8s ease-in-out infinite;
  transform-origin: 50% 30%;
}
@keyframes ping { 0% { transform: scale(1); opacity: 0.55; } 100% { transform: scale(1.45); opacity: 0; } }
@keyframes fill { 0% { width: 0; } }
@keyframes wave { 0%, 100% { opacity: 0.25; } 50% { opacity: 1; } }
@keyframes swap { 0%, 100% { transform: translateX(0); } 50% { transform: translateX(5px); } }
@keyframes pop { 0% { transform: scale(0.85); opacity: 0; } 100% { transform: scale(1); opacity: 1; } }
@keyframes wiggle { 0%, 100% { transform: rotate(0); } 25% { transform: rotate(-8deg); } 75% { transform: rotate(8deg); } }
@media (prefers-reduced-motion: reduce) {
  .ping, .batt-fill, .waves path, .waves rect, .swap, .confirm-inline, .wiggle {
    animation: none;
  }
  .ping {
    opacity: 0;
  }
}
.phone-head :deep(.title) {
  font-size: 28px;
  font-weight: 900;
}
.phone-head :deep(.subtitle) {
  font-size: 15px;
  font-weight: 800;
}
.round-back :deep(.back) {
  width: var(--tap);
  height: var(--tap);
  background: var(--surface);
}
.lock-box.same {
  align-items: flex-start;
  gap: 10px;
  padding: 14px 16px;
  border-radius: 18px;
  background: color-mix(in srgb, var(--accent-orange-deep) 12%, var(--surface));
  color: color-mix(in srgb, var(--accent-orange-deep) 55%, var(--text));
  font-size: 0.875rem;
}
.lock-box.same .lock-ic {
  flex: none;
  margin-top: 2px;
}
/* Retirer : bouton rouge en contour, comme « Retirer ce téléphone ». */
.remove-sm {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 8px;
  min-height: var(--tap);
  padding: 0 16px;
  border: 1.5px solid color-mix(in srgb, var(--danger) 40%, transparent);
  border-radius: 999px;
  background: var(--surface);
  color: var(--danger);
  font: inherit;
  font-weight: 800;
  cursor: pointer;
}
.remove-sm :deep(svg) {
  color: var(--danger) !important;
}
.remove-sm:focus-visible {
  outline: var(--focus-ring);
}
</style>
