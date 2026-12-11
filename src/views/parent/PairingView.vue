<script setup lang="ts">
import { shortDuration } from '../../lib/sosTime'
import AppIcon from '../../components/ui/AppIcon.vue'
import type { IconName } from '../../components/ui/icons'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import QRCode from 'qrcode'
import { createPairing, getChildStatus, listDevices, revokeDevice, type ChildDevice, type DeviceStatusInfo } from '../../api/devices'
import { ApiError } from '../../api/http'
import LoadError from '../../components/family/LoadError.vue'
import { useConfirm } from '../../composables/useConfirm'
import { locale, useT } from '../../composables/useT'
import { remaining } from '../../lib/countdown'
import { errorText } from '../../lib/errors'
import { dayKey, formatClock, formatDay } from '../../lib/format'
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
      void loadStatus()
      qr.value = ''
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
// Dernier signe du téléphone : le plus récent du signal et de la requête. « En ligne » sous 20 minutes (le signal
// part toutes les 15 min) ; « Vu » : l'heure aujourd'hui, sinon la date et l'heure. Relus chaque minute.
const statusTimer = setInterval(() => { now.value = Date.now(); if (linkedView.value) void loadStatus() }, 60_000)
onBeforeUnmount(() => clearInterval(statusTimer))
const lastSign = (d: ChildDevice) => Math.max(Date.parse(statusOf(d.id)?.statusAt ?? '') || 0, Date.parse(d.lastSeenAt) || 0)
// État réel du téléphone (retour utilisateur du 11/12/2026), comme la carte de l'accueil : en ligne = un signe il y a
// moins de 20 min (anneau qui respire, coche, valeurs animées) ; sinon hors ligne (anneau orange qui tourne, réseau
// barré, valeurs du dernier relevé en gris, sans animation).
const online = (d: ChildDevice) => now.value - lastSign(d) < 20 * 60_000
const offlineFor = (d: ChildDevice) => {
  const ms = now.value - lastSign(d)
  return ms >= 86_400_000 ? t.value.children.desktop.days(Math.floor(ms / 86_400_000)) : shortDuration(ms, t.value)
}
const seenAt = (d: ChildDevice) => {
  const at = new Date(lastSign(d))
  return dayKey(at) === dayKey(new Date(now.value)) ? formatClock(at) : `${formatDay(at.toISOString(), locale.value)} ${formatClock(at)}`
}
const battery = (d: ChildDevice) => { const b = statusOf(d.id)?.batteryPct; return b === null || b === undefined ? t.value.phoneState.unknown : t.value.phoneState.percent(b) }
const network = (d: ChildDevice) => { const n = statusOf(d.id)?.network; return n && n !== 'unknown' ? t.value.phoneState.networks[n] : t.value.phoneState.unknown }

// Icônes des trois étapes : réinitialiser, toucher l'écran de bienvenue, scanner le QR.
const STEP_ICONS: readonly IconName[] = ['refresh', 'smartphone', 'qr']
// Étape en cours (maquette) : la première tant que le QR n'est pas affiché, la troisième ensuite (scanner).
const currentStep = computed(() => (qr.value ? 3 : 1))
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
    const pairing = await createPairing(target)
    // QR généré dans l'app : le jeton ne passe par aucun service d'image externe.
    const image = await QRCode.toDataURL(JSON.stringify(pairing.provisioning), { margin: 1, width: 280, errorCorrectionLevel: 'M' })
    // Écran passé à un autre enfant pendant la requête : ce QR n'est pas le sien.
    if (target !== childId.value) return
    qr.value = image
    expiresAt.value = pairing.expiresAt
    now.value = Date.now()
    stopTimers()
    tick = setInterval(() => {
      now.value = Date.now()
      if (expired.value) { qr.value = ''; stopTimers() }
    }, 1000)
    poll = setInterval(() => { void refreshDevices(true) }, 5000)
  } catch (e) {
    if (target !== childId.value) return
    error.value = e instanceof ApiError && e.code === 'pairing_unavailable' ? t.value.pairing.unavailable
      : e instanceof ApiError && e.code === 'too_many_devices' ? t.value.pairing.tooMany
      : errorText(e, t.value)
    // Un téléphone ajouté ailleurs explique le refus : la liste est relue.
    if (e instanceof ApiError && e.code === 'too_many_devices') void refreshDevices()
    forgetIfGone(e)
  } finally {
    busy.value = false
  }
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
  expiresAt.value = ''
  error.value = ''
  justPaired.value = false
  confirming.close()
  devices.value = []
  devicesStatus.value = 'loading'
  pairingMode.value = false
  status.value = []
  if (childId.value) { void refreshDevices(); void loadStatus() }
}, { immediate: true })
</script>

<template>
  <section>
    <!-- Retour en tête (NAR-195) : on arrive ici depuis la carte de l'accueil. -->
    <PageHeader :back="{ name: 'espace' }" :back-label="t.parent.home.backLabel" :title="child && family.status === 'ready' && children.status === 'ready' ? (linkedView ? t.pairing.linkedTitle(child.firstName) : t.pairing.title(child.firstName)) : undefined" />
    <LoadError v-if="family.status === 'error'" />
    <StatusBlock v-else-if="children.status === 'error'" state="error" :text="t.children.loadError" @retry="loadChildren(true)" />
    <StatusBlock v-else-if="family.status !== 'ready' || children.status !== 'ready'" state="loading" fill />
    <p v-else-if="!child" class="error" role="alert">{{ t.children.notFound }}</p>
    <template v-else-if="linkedView">
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <p v-if="justPaired" class="ok" role="status">{{ t.pairing.paired }}</p>
      <!-- Maquette « Téléphone de Rasoa — mobile » (11/12/2026) : icône qui « respire » et coche, « Relié le … »,
           tuiles Vu / Batterie (jauge qui se remplit) / Réseau (ondes), retrait confirmé sur place ; « Nouveau
           téléphone ? » (échange animé) ; note du verrou (cadenas qui oscille). Animations coupées si mouvement réduit. -->
      <section v-for="d in devices" :key="d.id" class="card linked" :class="{ stale: !online(d) }">
        <div class="linked-head">
          <span class="dev-icon" aria-hidden="true">
            <span v-if="online(d)" class="ping" />
            <span v-else class="spin" />
            <span class="dev-tile"><AppIcon name="smartphone" :size="26" /></span>
            <span v-if="online(d)" class="dev-ok"><AppIcon name="check" :size="12" /></span>
            <span v-else class="dev-off"><AppIcon name="signal-off" :size="12" /></span>
          </span>
          <span class="linked-text">
            <strong>{{ d.model || t.pairing.unknownModel }}</strong>
            <span class="state" :class="online(d) ? 'on' : 'off'" :role="online(d) ? undefined : 'alert'">{{ online(d) ? t.children.card.online : t.children.card.offlineFor(offlineFor(d)) }}</span>
            <span class="linked-pill">{{ t.pairing.linkedOn(formatDay(d.createdAt, locale)) }}</span>
          </span>
        </div>
        <dl class="dev-tiles">
          <div class="tile seen">
            <span class="tile-icon" aria-hidden="true"><AppIcon name="clock" :size="20" /></span>
            <span><dt>{{ t.pairing.lastSeenLong }}</dt><dd>{{ seenAt(d) }}</dd></span>
          </div>
          <div class="tile battery">
            <dt>{{ t.phoneState.battery }}</dt>
            <dd>
              <span class="batt" aria-hidden="true"><span class="batt-fill" :style="{ width: `${Math.max(0, Math.min(100, statusOf(d.id)?.batteryPct ?? 0))}%` }" /></span>
              {{ battery(d) }}
            </dd>
          </div>
          <div class="tile network">
            <dt>{{ t.phoneState.network }}</dt>
            <dd>
              <svg v-if="statusOf(d.id)?.network === 'wifi'" class="waves" width="22" height="18" viewBox="0 0 24 20" aria-hidden="true"><path class="w3" d="M2 7a15 15 0 0 1 20 0" /><path class="w2" d="M5.5 11a10 10 0 0 1 13 0" /><path class="w1" d="M9 15a5 5 0 0 1 6 0" /><circle cx="12" cy="18" r="1.4" /></svg>
              <!-- Réseau mobile sans Wi-Fi : barres de signal qui s'allument l'une après l'autre (même animation que les ondes). -->
              <svg v-else-if="statusOf(d.id)?.network === 'mobile'" class="waves cell" width="22" height="18" viewBox="0 0 22 18" aria-hidden="true"><rect class="w1" x="1" y="12" width="4" height="6" rx="1" /><rect class="w2" x="7" y="8" width="4" height="10" rx="1" /><rect class="w3" x="13" y="4" width="4" height="14" rx="1" /></svg>
              <AppIcon v-else :name="statusOf(d.id)?.network === 'none' ? 'signal-off' : 'signal'" :size="20" class="net-icon" />
              {{ network(d) }}
            </dd>
          </div>
        </dl>
        <button v-if="confirming.target.value?.id !== d.id" type="button" class="remove" :disabled="busy" @click="confirming.ask(d, $event)">
          <AppIcon name="trash" :size="19" />{{ t.pairing.revokeThis }}
        </button>
        <div v-else class="confirm-inline" role="group" :aria-label="t.pairing.revokeAsk">
          <p>{{ t.pairing.revokeAsk }}</p>
          <div class="confirm-actions">
            <button type="button" class="c-cancel" :disabled="busy" @click="confirming.close()">{{ t.pairing.cancel }}</button>
            <button type="button" class="c-ok" :disabled="busy" @click="revoke">{{ t.pairing.revokeYes }}</button>
          </div>
        </div>
      </section>
      <section class="card new-phone" :aria-labelledby="`new-phone-${childId}`">
        <div class="new-head">
          <span class="swap-art" aria-hidden="true">
            <svg width="20" height="30" viewBox="0 0 20 30" class="old"><rect x="2" y="2" width="16" height="26" rx="3.5" /></svg>
            <svg class="swap" width="18" height="14" viewBox="0 0 24 18"><path d="M3 9h17M14 3l6 6-6 6" /></svg>
            <svg width="20" height="30" viewBox="0 0 20 30" class="new"><rect x="2" y="2" width="16" height="26" rx="3.5" /><path d="M8 23h4" /></svg>
          </span>
          <h2 :id="`new-phone-${childId}`">{{ t.pairing.newTitle }}</h2>
        </div>
        <p class="help">{{ t.pairing.newText }}</p>
        <AppButton block class="new-btn" @click="pairingMode = true"><AppIcon name="qr" :size="20" />{{ t.pairing.linkOther }}</AppButton>
      </section>
      <p class="lock-note"><span class="lock-chip" aria-hidden="true"><AppIcon name="lock" :size="20" class="wiggle" /></span><span>{{ t.pairing.warnA }}<strong>{{ t.pairing.warnLocked }}</strong>{{ t.pairing.warnB }}<strong>{{ t.pairing.warnCode }}</strong>{{ t.pairing.warnC }}</span></p>
    </template>
    <template v-else>
      <!-- Étapes en pastilles numérotées avec icône, QR à côté sur ordinateur (NAR-229, design
           créé sans maquette d'après les cartes de l'accueil). Le QR s'affiche au clic partout :
           un nouveau jeton annule celui d'un QR déjà affiché ailleurs (autre onglet, téléphone). -->
      <!-- Maquette « Configurer le téléphone — mobile » (NAR-289) : « Étape N sur 3 · ≈ 5 min » et sa barre, les étapes
           (titre et précision, l'étape en cours surlignée), le QR, la note en jaune, puis l'attente du téléphone. -->
      <div class="progress">
        <p><strong>{{ t.pairing.progress(currentStep, 3) }}</strong><span>{{ t.pairing.duration }}</span></p>
        <div class="bar" role="progressbar" :aria-valuenow="currentStep" aria-valuemin="0" aria-valuemax="3" :aria-label="t.pairing.progress(currentStep, 3)"><span :style="{ width: currentStep === 1 ? '8%' : '100%' }" /></div>
      </div>
      <div class="setup">
      <ol class="steps card">
        <li v-for="(s, i) in t.pairing.stepTitles" :key="i" :class="{ current: i + 1 === currentStep }" :aria-current="i + 1 === currentStep ? 'step' : undefined">
          <span class="step-icon icon-chip" aria-hidden="true"><AppIcon :name="STEP_ICONS[i] ?? 'qr'" :size="22" /><span class="num">{{ i + 1 }}</span></span>
          <span class="step-text">
            <span class="visually-hidden">{{ t.pairing.step(i + 1, 3) }}</span><strong>{{ s }}</strong><span class="sub">{{ t.pairing.stepSubs[i] }}</span>
          </span>
        </li>
      </ol>

      <div class="card qr-card">
        <p v-if="error" class="error" role="alert">{{ error }}</p>
        <p v-if="justPaired" class="ok" role="status">{{ t.pairing.paired }}</p>
        <template v-if="qr">
          <img :src="qr" width="280" height="280" :alt="t.pairing.qrLabel" />
          <p class="validity">{{ t.pairing.validity }}</p>
          <p class="countdown" aria-live="off">{{ left ? t.pairing.remaining(left) : '' }}</p>
          <p class="help">{{ t.pairing.openApp }}</p>
        </template>
        <p v-else-if="expired" class="help" role="status">{{ t.pairing.expired }}</p>
        <!-- « Annuler » retiré (retour utilisateur du 11/12/2026) : on quitte par la flèche de retour. -->
        <AppButton v-if="!qr" :disabled="busy" @click="show">
          <AppIcon :name="expiresAt || justPaired ? 'refresh' : 'qr'" :size="20" />{{ expiresAt || justPaired ? t.pairing.renew : t.pairing.show }}
        </AppButton>
      </div>
      </div>

      <p class="lock-box"><span class="lock-chip" aria-hidden="true"><AppIcon name="lock" :size="20" /></span><span>{{ t.pairing.warnA }}<strong>{{ t.pairing.warnLocked }}</strong>{{ t.pairing.warnB }}<strong>{{ t.pairing.warnCode }}</strong>{{ t.pairing.warnC }}</span></p>

      <h2 class="devices-title">{{ t.pairing.devices }}</h2>
      <StatusBlock v-if="devicesStatus === 'error'" state="error" :text="t.pairing.loadError" @retry="refreshDevices()" />
      <div v-else-if="devicesStatus === 'ready' && !devices.length" class="waiting">
        <span class="waiting-icon" aria-hidden="true"><AppIcon name="smartphone" :size="22" /></span>
        <span><strong>{{ t.pairing.waiting }}</strong><span class="sub">{{ t.pairing.none }}</span></span>
      </div>
      <ul v-else-if="devicesStatus === 'ready'" class="devices">
        <li v-for="d in devices" :key="d.id" class="card device">
          <div class="device-text">
            <strong>{{ d.model || t.pairing.unknownModel }}</strong>
            <span class="meta">{{ t.pairing.since(formatDay(d.createdAt, locale)) }}</span>
          </div>
          <AppButton variant="ghost" :disabled="busy" @click="confirming.ask(d, $event)"><AppIcon name="cross" :size="18" />{{ t.pairing.revoke }}</AppButton>
        </li>
      </ul>
      <ConfirmSheet
        v-if="confirming.target.value" id="device-revoke" confirm-icon="trash" :title="t.pairing.revokeTitle(confirming.target.value.model || t.pairing.unknownModel)"
        :items="t.pairing.revokeItems" :confirm="t.pairing.confirmRevoke" :busy="busy" :opener="confirming.opener.value"
        @close="confirming.close()" @confirm="revoke"
      />
      <p v-if="devices.length" class="help">{{ t.pairing.revokeHint }}</p>
    </template>
  </section>
</template>

<style scoped>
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
.state {
  font-size: 0.85rem;
  font-weight: 800;
}
.state.on {
  color: var(--call);
}
.state.off {
  color: var(--accent-orange-deep);
}
.spin {
  position: absolute;
  inset: -7px;
  border: 3px solid color-mix(in srgb, var(--accent-orange-deep) 25%, transparent);
  border-top-color: var(--accent-orange-deep);
  border-radius: 50%;
  animation: reaching 1.6s linear infinite;
}
@keyframes reaching { to { transform: rotate(360deg); } }
.dev-off {
  position: absolute;
  right: -4px;
  bottom: -4px;
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  border: 2px solid var(--surface);
  border-radius: 50%;
  background: var(--surface);
  color: var(--accent-orange-deep);
}
/* Hors ligne : dernier relevé connu, en gris et immobile. */
.stale .dev-tile {
  background: var(--surface-muted);
  color: var(--text-mute);
}
.stale .tile.battery,
.stale .tile.network {
  background: var(--surface-muted);
}
.stale .tile.battery dt,
.stale .tile.network dt {
  color: var(--text-soft);
}
.stale .batt {
  border-color: var(--text-mute);
}
.stale .batt::after,
.stale .batt-fill,
.stale .waves circle,
.stale .waves.cell rect {
  background: var(--text-mute);
  fill: var(--text-mute);
}
.stale .waves path {
  stroke: var(--text-mute);
}
.stale .batt-fill,
.stale .waves path,
.stale .waves rect {
  animation: none;
}
@media (prefers-reduced-motion: reduce) {
  .spin {
    animation: none;
  }
}
</style>
