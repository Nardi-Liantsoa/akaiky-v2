<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useT } from '../../composables/useT'
import { removeProtection } from '../../composables/useKiosk'
import { pushSheet } from '../../composables/useSheetStack'
import { canRemove, canRemoveAll, canUninstall, removableItems, removalView } from '../../lib/lockGuard'
import { AkaikyKiosk, type PermGroup, type ProtectionState } from '../../native/kiosk'
import AppButton from '../ui/AppButton.vue'
import AppIcon from '../ui/AppIcon.vue'
import type { IconName } from '../ui/icons'

// Retrait de la protection (NAR-347, écrans refaits par NAR-348, maquettes S1 à S3). Mode simple,
// téléphone ouvert (sortie du parent ou pas encore protégé). Depuis la carte « Retirer la protection » au
// bas de « Protéger ce téléphone » : un écran en étapes (1. épinglage ; 2. administrateur et protection des
// réglages, seulement après l'épinglage) ; « À tout moment, dans Android » : permissions, écran d'accueil et
// batterie ouvrent leur réglage, relus au retour. « Tout retirer pour désinstaller » : feuille du bas qui dit ce
// qui change et ce qui continue, puis « Protection retirée » et ses deux gestes. Le téléphone reste relié.
const props = defineProps<{ state: ProtectionState | null, childName?: string }>()
const emit = defineEmits<{ changed: [ProtectionState] }>()
const t = useT()

type AutoItem = 'pin' | 'admin' | 'guard'
type Confirming = AutoItem | 'all'
const screen = ref(false)
const confirming = ref<Confirming | null>(null)
const busy = ref(false)
const failed = ref(false)
const done = ref(false)
const sheet = ref<HTMLElement | null>(null)

const name = computed(() => props.childName?.trim() ?? '')
// Dernier état lu : une relecture en échec (retour d'un réglage d'Android) ne vide pas l'écran.
let lastRead: ProtectionState | null = null
const st = computed(() => (props.state ? (lastRead = props.state) : lastRead))
const r = computed(() => t.value.child.protect.remove)
const view = computed(() => removalView(st.value))
const allOk = computed(() => canRemoveAll(st.value))
const uninstallOk = computed(() => canUninstall(st.value))
const visible = computed(() => removableItems(st.value).length > 0 || uninstallOk.value || done.value)
const permsActive = computed(() => view.value?.perms?.filter((g) => g.on).length ?? 0)
// Mise en garde tant qu'appels, SMS ou position sont accordés (les notifications seules n'en privent pas).
const permsWarn = computed(() => {
  const v = view.value
  if (!v?.permsOn) return false
  return v.perms ? v.perms.some((g) => g.on && g.id !== 'notifications') : true
})
// Retirés parmi les réglages d'Android sans ligne à eux (écran d'accueil, batterie) : « Déjà retiré : … ».
const already = computed(() => {
  const v = view.value
  if (!v) return ''
  return [!v.home && r.value.titles.home, !v.battery && r.value.titles.battery].filter(Boolean).join(', ').toLowerCase()
})
const step1Done = computed(() => !view.value?.pin)
const step2Done = computed(() => !view.value?.admin && !view.value?.guard)
const PERM_ICON: Record<PermGroup, IconName> = { calls: 'call', sms: 'chat', notifications: 'bell', location: 'pin' }

const changes = computed(() => {
  const v = view.value
  const list: Array<{ id: AutoItem, icon: IconName, text: string }> = []
  if (v?.pin) list.push({ id: 'pin', icon: 'thumbtack', text: r.value.changes.pin(name.value) })
  if (v?.admin) list.push({ id: 'admin', icon: 'trash', text: r.value.changes.admin })
  if (v?.guard) list.push({ id: 'guard', icon: 'gear', text: r.value.changes.guard })
  return list
})
const confirmTitle = computed(() => {
  const id = confirming.value
  if (!id) return ''
  return id === 'all' ? r.value.confirmAllTitle : r.value.confirmTitle(r.value.titles[id])
})
const confirmText = computed(() => {
  const id = confirming.value
  if (!id || id === 'all') return r.value.confirmAllSub(name.value)
  return id === 'pin' ? r.value.effects.pin(name.value) : r.value.effects[id]
})

// Pile des feuilles : retour d'Android et Échap ferment la couche du dessus.
let popScreen: (() => void) | null = null
let popSheet: (() => void) | null = null
let popDone: (() => void) | null = null
let screenOpener: HTMLElement | null = null
function openScreen() {
  screenOpener = document.activeElement instanceof HTMLElement ? document.activeElement : null
  failed.value = false
  screen.value = true
  popScreen = pushSheet(closeScreen)
  // Focus dans l'écran ouvert (clavier, TalkBack) : le bouton retour.
  void nextTick(() => document.querySelector<HTMLElement>('.rp-screen .rp-back')?.focus())
}
function closeScreen() {
  if (!screen.value) return
  screen.value = false
  popScreen?.()
  popScreen = null
  void nextTick(() => screenOpener?.isConnected && screenOpener.focus())
}

// Bouton qui a ouvert la confirmation : il reprend le focus à sa fermeture.
let opener: HTMLElement | null = null
function closeConfirm() {
  confirming.value = null
  popSheet?.()
  popSheet = null
  // Bouton retiré avec sa protection : le focus revient en tête de l'écran.
  void nextTick(() => (opener?.isConnected ? opener : document.querySelector<HTMLElement>('.rp-screen .rp-back'))?.focus())
}
function ask(id: Confirming) {
  failed.value = false
  opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
  confirming.value = id
  popSheet = pushSheet(closeConfirm)
  // Focus sur « Annuler », l'action sans effet (jamais un retrait par un Entrée réflexe).
  void nextTick(() => sheet.value?.querySelector<HTMLElement>('.rp-cancel-btn')?.focus())
}

async function run() {
  const id = confirming.value
  if (!id || busy.value) return
  busy.value = true
  failed.value = false
  try {
    const res = await removeProtection(id)
    if (!res) throw new Error('no plugin')
    emit('changed', res)
    // Retrait relu : encore actif, la feuille reste ouverte et le dit. « Protection retirée » seulement si rien
    // n'empêche plus la désinstallation (épinglage, administrateur).
    const still = id === 'all' ? res.armed || res.admin : id === 'pin' ? res.armed : res[id]
    if (still) { failed.value = true; return }
    closeConfirm()
    if (id === 'all') showDone()
  } catch {
    failed.value = true
  } finally {
    busy.value = false
  }
}

// Réglage d'Android (écran d'accueil, permissions, batterie) : ouvert directement, l'état est relu au retour.
async function openAndroid(id: 'home' | 'permissions' | 'battery') {
  if (busy.value) return
  busy.value = true
  failed.value = false
  try {
    const res = await removeProtection(id)
    if (res) emit('changed', res)
  } catch {
    failed.value = true
  } finally {
    busy.value = false
  }
}

function showDone() {
  done.value = true
  popDone = pushSheet(keep)
  void nextTick(() => document.querySelector<HTMLElement>('.rp-done .rp-uninstall')?.focus())
}
// « Garder Akaiky sans protection » (et retour d'Android) : referme la fin et l'écran.
function keep() {
  done.value = false
  popDone?.()
  popDone = null
  closeScreen()
}

async function uninstall() {
  if (busy.value) return
  busy.value = true
  failed.value = false
  await AkaikyKiosk.uninstallSelf().catch(() => { failed.value = true })
  busy.value = false
}

// Verrou reposé (sortie du parent finie) : plus rien n'est retirable, tout se referme, fin comprise. Un état
// illisible (relecture en échec au retour d'Android) ne ferme rien.
watch(() => !!props.state && !canRemove(props.state), (closed) => {
  if (!closed) return
  if (confirming.value) closeConfirm()
  if (done.value) keep()
  else closeScreen()
})
onBeforeUnmount(() => { popSheet?.(); popDone?.(); popScreen?.() })
</script>

<template>
  <section v-if="visible" class="rp">
    <button type="button" class="rp-open" aria-haspopup="dialog" @click="openScreen">
      <AppIcon name="shield-alert" :size="22" />
      <span class="rp-open-text">
        <strong>{{ r.open }}</strong>
        <span>{{ r.openHint }}</span>
      </span>
      <AppIcon name="chevron-right" :size="20" />
    </button>

    <Teleport to="body">
      <!-- S1 : l'écran en étapes. -->
      <div v-if="screen && !done" class="rp-screen" role="dialog" aria-modal="true" aria-labelledby="rp-title">
        <header class="rp-head">
          <button type="button" class="rp-back" :aria-label="r.back" @click="closeScreen"><AppIcon name="chevron-left" :size="24" /></button>
          <div>
            <h2 id="rp-title">{{ r.title }}</h2>
            <p>{{ r.on(name) }}</p>
          </div>
        </header>
        <div v-if="view" class="rp-body">
          <div class="rp-progress">
            <span class="rp-bar" aria-hidden="true"><span :style="{ width: `${(view.done / view.total) * 100}%` }" /></span>
            <strong>{{ r.progress(view.done, view.total) }}</strong>
          </div>

          <ol class="rp-steps">
            <li class="rp-step" :class="{ current: !step1Done, done: step1Done }" data-remove="pin">
              <span class="rp-num" aria-hidden="true"><AppIcon v-if="step1Done" name="check" :size="18" /><template v-else>1</template></span>
              <div class="rp-card" :class="{ now: !step1Done }">
                <!-- Pastille d'état en haut à droite, sur la ligne « À faire maintenant » (retour sur la PR #254). -->
                <div class="rp-card-top">
                  <span v-if="!step1Done" class="rp-kicker now">{{ r.now }}</span>
                  <strong v-else class="rp-name">{{ r.titles.pin }}</strong>
                  <span class="rp-chip" :class="view.pin ? 'on' : 'off'"><AppIcon v-if="!view.pin" name="check" :size="14" />{{ view.pin ? r.active : r.removed }}</span>
                </div>
                <strong v-if="!step1Done" class="rp-name">{{ r.titles.pin }}</strong>
                <span class="rp-effect">{{ r.effects.pin(name) }}</span>
                <div v-if="view.pin" class="rp-row-end">
                  <button type="button" class="rp-remove" :disabled="busy" @click="ask('pin')">{{ r.action }}</button>
                </div>
              </div>
            </li>
            <li class="rp-step" :class="{ current: step1Done && !step2Done, done: step2Done }">
              <span class="rp-num" aria-hidden="true"><AppIcon v-if="step2Done" name="check" :size="18" /><template v-else>2</template></span>
              <div class="rp-card" :class="{ now: step1Done && !step2Done }">
                <span v-if="!step1Done" class="rp-kicker"><AppIcon name="lock" :size="14" />{{ r.afterStep1 }}</span>
                <span v-else-if="!step2Done" class="rp-kicker now">{{ r.now }}</span>
                <div v-for="id in (['admin', 'guard'] as const)" :key="id" class="rp-sub" :data-remove="id">
                  <span class="rp-sub-text">
                    <strong class="rp-name">{{ r.titles[id] }}</strong>
                    <span class="rp-effect">{{ r.effects[id] }}</span>
                  </span>
                  <button v-if="view[id]" type="button" class="rp-remove" :disabled="busy || view.pin" @click="ask(id)">{{ r.action }}</button>
                  <span v-else class="rp-chip off"><AppIcon name="check" :size="14" />{{ r.removed }}</span>
                </div>
              </div>
            </li>
          </ol>

          <h3 class="rp-section">{{ r.android }}</h3>
          <div class="rp-android" data-remove="permissions">
            <div class="rp-android-head">
              <span class="rp-sub-text">
                <strong class="rp-name">{{ r.titles.permissions }}</strong>
                <span class="rp-effect">{{ view.perms ? r.permsCount(permsActive, view.perms.length) : view.permsOn ? r.permsOn : r.permsOff }}</span>
                <span v-if="permsWarn" class="rp-effect rp-warn">{{ r.permsWarn }}</span>
              </span>
              <button v-if="view.permsOn" type="button" class="rp-open-android" :aria-label="r.openIn(r.titles.permissions)" :disabled="busy" @click="openAndroid('permissions')">
                {{ r.actionOpen }}<AppIcon name="external" :size="16" />
              </button>
            </div>
            <ul v-if="view.perms" class="rp-perms">
              <li v-for="g in view.perms" :key="g.id" :class="{ off: !g.on }" :data-perm="g.id">
                <AppIcon :name="PERM_ICON[g.id]" :size="22" />
                <span>{{ r.perms[g.id] }}</span>
                <span class="rp-chip" :class="g.on ? 'on' : 'off'"><AppIcon v-if="!g.on" name="check" :size="14" />{{ g.on ? r.active : r.removed }}</span>
              </li>
            </ul>
          </div>
          <div v-for="id in (['home', 'battery'] as const).filter((k) => view![k])" :key="id" class="rp-android rp-android-head" :data-remove="id">
            <span class="rp-sub-text">
              <strong class="rp-name">{{ r.titles[id] }}</strong>
              <span class="rp-effect">{{ r.effects[id] }}</span>
            </span>
            <button type="button" class="rp-open-android" :aria-label="r.openIn(r.titles[id])" :disabled="busy" @click="openAndroid(id)">
              {{ r.actionOpen }}<AppIcon name="external" :size="16" />
            </button>
          </div>
          <p v-if="already" class="rp-already"><AppIcon name="check" :size="20" /><span><strong>{{ r.already }}</strong> {{ already }}</span></p>

          <p v-if="failed && !confirming" class="rp-error" role="alert">{{ r.failed }}</p>
          <AppButton v-if="allOk" block variant="danger" class="rp-all" :disabled="busy" @click="ask('all')">{{ r.all }}</AppButton>
          <AppButton v-else-if="uninstallOk" block variant="danger" class="rp-all" :disabled="busy" @click="uninstall">{{ r.uninstall }}</AppButton>
        </div>
      </div>

      <!-- S2 : confirmation en feuille du bas (« Tout retirer » ou un retrait seul). -->
      <div v-if="confirming" class="rp-scrim" @click.self="closeConfirm">
        <div ref="sheet" class="rp-sheet" role="alertdialog" aria-modal="true" aria-labelledby="rp-confirm-title">
          <span class="rp-grip" aria-hidden="true" />
          <h3 id="rp-confirm-title">{{ confirmTitle }}</h3>
          <p class="rp-sheet-sub">{{ confirmText }}</p>
          <template v-if="confirming === 'all'">
            <h4 class="rp-group warn">{{ r.changesNow }}</h4>
            <ul class="rp-effects">
              <li v-for="c in changes" :key="c.id"><span class="rp-dot warn" aria-hidden="true"><AppIcon :name="c.icon" :size="20" /></span><strong>{{ c.text }}</strong></li>
            </ul>
            <hr>
            <h4 class="rp-group ok">{{ r.keeps }}</h4>
            <ul class="rp-effects">
              <li><span class="rp-dot ok" aria-hidden="true"><AppIcon name="call" :size="20" /></span><span><strong>{{ r.keepCalls }}</strong><small>{{ r.keepCallsSub }}</small></span></li>
              <li><span class="rp-dot ok" aria-hidden="true"><AppIcon name="bell-off" :size="20" /></span><strong>{{ r.keepNoAlert }}</strong></li>
            </ul>
            <p class="rp-info"><AppIcon name="info" :size="20" />{{ r.givenBack }}</p>
          </template>
          <p v-if="failed" class="rp-error" role="alert">{{ r.failed }}</p>
          <AppButton block variant="danger" class="rp-confirm-btn" :disabled="busy" @click="run">{{ confirming === 'all' ? r.confirmAll : r.confirm }}</AppButton>
          <button type="button" class="rp-cancel-btn" :disabled="busy" @click="closeConfirm">{{ r.cancel }}</button>
        </div>
      </div>

      <!-- S3 : protection retirée, deux gestes. -->
      <div v-if="done" class="rp-screen rp-done" role="dialog" aria-modal="true" aria-labelledby="rp-done-title">
        <span class="rp-badge" aria-hidden="true"><AppIcon name="check" :size="36" /></span>
        <h2 id="rp-done-title">{{ r.doneTitle }}</h2>
        <p class="rp-done-sub">{{ r.doneSub }}</p>
        <div class="rp-gesture">
          <span class="rp-num dark" aria-hidden="true">1</span>
          <span class="rp-sub-text"><strong class="rp-name">{{ r.step1Title }}</strong><span class="rp-effect">{{ r.step1Text }}</span></span>
          <AppButton block variant="danger" class="rp-uninstall" :disabled="busy" @click="uninstall">{{ r.uninstall }}</AppButton>
        </div>
        <div class="rp-gesture">
          <span class="rp-num" aria-hidden="true">2</span>
          <span class="rp-sub-text"><strong class="rp-name">{{ r.step2Title(name) }}</strong><span class="rp-effect">{{ r.step2Text }}</span></span>
        </div>
        <AppButton v-if="st?.home" block variant="ghost" :disabled="busy" @click="openAndroid('home')">{{ r.otherHome }}</AppButton>
        <p v-if="failed" class="rp-error" role="alert">{{ r.failed }}</p>
        <button type="button" class="rp-keep" @click="keep">{{ r.keep }}</button>
      </div>
    </Teleport>
  </section>
</template>

<style scoped>
.rp {
  display: flex;
  flex-direction: column;
  margin-top: 8px;
}
.rp-open {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: var(--tap-child);
  padding: 12px 16px;
  border: 1.5px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--surface);
  color: var(--text);
  font: inherit;
  text-align: left;
}
.rp-open-text {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 2px;
}
.rp-open-text span {
  color: var(--text-soft);
  font-size: 0.9rem;
}

/* Écrans plein cadre (S1, S3), au-dessus de « Protéger ce téléphone ». */
.rp-screen {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: flex;
  flex-direction: column;
  overflow-y: auto;
  padding: calc(var(--safe-top) + 16px) calc(var(--gutter) + var(--safe-right)) calc(var(--safe-bottom) + 20px) calc(var(--gutter) + var(--safe-left));
  background: var(--bg-child);
  color: var(--text);
}
.rp-head {
  display: flex;
  align-items: center;
  gap: 14px;
}
.rp-head h2 {
  margin: 0;
  font-size: 1.45rem;
  font-weight: 900;
}
.rp-head p {
  margin: 2px 0 0;
  color: var(--text-soft);
}
.rp-back {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  border: 0;
  border-radius: 50%;
  background: var(--surface-muted);
  color: var(--text);
}
.rp-body {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 12px;
  margin-top: 16px;
}
.rp-progress {
  display: flex;
  align-items: center;
  gap: 12px;
}
.rp-bar {
  flex: 1;
  height: 8px;
  overflow: hidden;
  border-radius: 4px;
  background: var(--surface-muted);
}
.rp-bar span {
  display: block;
  height: 100%;
  border-radius: 4px;
  background: var(--call);
}
.rp-progress strong {
  font-size: 0.95rem;
}

/* Étapes numérotées, reliées par un trait. */
.rp-steps {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin: 4px 0 0;
  padding: 0;
  list-style: none;
}
.rp-step {
  position: relative;
  display: flex;
  gap: 12px;
}
.rp-step:first-child::after {
  content: '';
  position: absolute;
  top: 40px;
  bottom: -10px;
  left: 15px;
  width: 2px;
  background: var(--surface-muted);
}
.rp-num {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  margin-top: 12px;
  border-radius: 50%;
  background: var(--surface-muted);
  color: var(--text-soft);
  font-weight: 900;
}
.rp-step.current .rp-num {
  background: var(--call);
  color: var(--on-color);
}
.rp-step.done .rp-num {
  background: var(--tint-mint);
  color: var(--call);
}
.rp-num.dark {
  background: var(--ink);
  color: var(--on-color);
}
.rp-card {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  padding: 14px 16px;
  border: 2px solid transparent;
  border-radius: var(--radius);
  background: var(--surface);
}
.rp-card.now {
  border-color: var(--call);
}
.rp-kicker {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--text-soft);
  font-size: 0.8rem;
  font-weight: 900;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}
.rp-kicker.now {
  color: var(--call);
}
.rp-name {
  color: var(--text);
  font-size: 1.05rem;
  font-weight: 800;
}
.rp-effect {
  color: var(--text-soft);
  font-size: 0.92rem;
}
.rp-card-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.rp-row-end {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 12px;
  margin-top: 4px;
}
.rp-sub {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 8px 0;
}
.rp-sub + .rp-sub {
  border-top: 1px solid var(--border);
}
.rp-sub-text {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.rp-remove {
  flex: none;
  min-height: 44px;
  padding: 0 22px;
  border: 0;
  border-radius: 999px;
  background: var(--ink);
  color: var(--on-color);
  font: inherit;
  font-weight: 800;
}
.rp-remove:disabled {
  border: 1.5px solid var(--border);
  background: var(--surface-muted);
  color: var(--text-soft);
}
.rp-chip {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 4px;
  padding: 3px 12px;
  border-radius: 999px;
  font-size: 0.85rem;
  font-weight: 800;
}
.rp-chip.on {
  background: var(--tint-mint);
  color: var(--call);
}
.rp-chip.on::before {
  content: '';
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: currentColor;
}
.rp-chip.off {
  background: var(--surface-muted);
  color: var(--text-soft);
}
.rp-section {
  margin: 10px 0 0;
  color: var(--text-soft);
  font-size: 0.82rem;
  font-weight: 900;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}
.rp-android {
  display: flex;
  flex-direction: column;
  padding: 12px 16px;
  border-radius: var(--radius);
  background: var(--surface);
}
.rp-android-head {
  flex-direction: row;
  align-items: center;
  gap: 12px;
}
.rp-android > .rp-android-head {
  display: flex;
  padding-bottom: 8px;
}
.rp-open-android {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 6px;
  min-height: 44px;
  padding: 0 16px;
  border: 0;
  border-radius: 999px;
  background: var(--surface-muted);
  color: var(--text);
  font: inherit;
  font-weight: 800;
}
.rp-perms {
  margin: 0;
  padding: 0;
  list-style: none;
}
.rp-perms li {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 48px;
  border-top: 1px solid var(--border);
  font-weight: 700;
}
.rp-perms li > span:first-of-type {
  flex: 1;
}
.rp-perms li.off {
  color: var(--text-soft);
}
.rp-already {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin: 0;
  color: var(--text-soft);
}
.rp-already svg {
  flex: none;
  color: var(--call);
}
.rp-already strong {
  color: var(--text);
}
.rp-all {
  min-height: var(--tap-child);
  margin-top: auto;
}
.rp-warn {
  color: var(--sos-deep);
}
.rp-error {
  margin: 0;
  color: var(--sos);
  font-weight: 700;
}

/* Feuille du bas (S2). */
.rp-scrim {
  position: fixed;
  inset: 0;
  z-index: 61;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  background: color-mix(in srgb, var(--ink) 55%, transparent);
}
.rp-sheet {
  display: flex;
  flex-direction: column;
  gap: 10px;
  max-height: calc(100% - var(--safe-top) - 24px);
  overflow-y: auto;
  padding: 12px calc(var(--gutter) + var(--safe-right)) calc(var(--safe-bottom) + 20px) calc(var(--gutter) + var(--safe-left));
  border-radius: 28px 28px 0 0;
  background: var(--surface);
}
.rp-grip {
  align-self: center;
  width: 44px;
  height: 5px;
  margin-bottom: 6px;
  border-radius: 3px;
  background: var(--border);
}
.rp-sheet h3 {
  margin: 0;
  font-size: 1.5rem;
  font-weight: 900;
}
.rp-sheet-sub {
  margin: 0;
  color: var(--text-soft);
}
.rp-group {
  margin: 8px 0 0;
  font-size: 0.82rem;
  font-weight: 900;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}
.rp-group.warn {
  color: var(--sos-deep);
}
.rp-group.ok {
  color: var(--call);
}
.rp-effects {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.rp-effects li {
  display: flex;
  align-items: center;
  gap: 14px;
}
.rp-effects li > span:last-child {
  display: flex;
  flex-direction: column;
}
.rp-effects small {
  color: var(--text-soft);
  font-size: 0.85rem;
}
.rp-dot {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  border-radius: 50%;
}
.rp-dot.warn {
  background: color-mix(in srgb, var(--sos) 14%, transparent);
  color: var(--sos);
}
.rp-dot.ok {
  background: var(--tint-mint);
  color: var(--call);
}
.rp-sheet hr {
  width: 100%;
  margin: 6px 0 0;
  border: 0;
  border-top: 1px solid var(--border);
}
.rp-info {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  margin: 6px 0 4px;
  padding: 12px 14px;
  border-radius: var(--radius-sm);
  background: var(--bg-parent);
  color: var(--text-soft);
  font-size: 0.92rem;
}
.rp-info svg {
  flex: none;
}
.rp-confirm-btn,
.rp-cancel-btn {
  min-height: 52px;
}
.rp-cancel-btn {
  border: 0;
  border-radius: 999px;
  background: var(--surface-muted);
  color: var(--text);
  font: inherit;
  font-weight: 800;
}

/* Fin (S3). */
.rp-done {
  z-index: 62;
  align-items: stretch;
  gap: 14px;
  padding-top: calc(var(--safe-top) + 48px);
  text-align: center;
}
.rp-badge {
  display: inline-flex;
  align-self: center;
  align-items: center;
  justify-content: center;
  width: 72px;
  height: 72px;
  border-radius: 50%;
  background: var(--tint-mint);
  color: var(--call);
}
.rp-done h2 {
  margin: 0;
  font-size: 1.6rem;
  font-weight: 900;
}
.rp-done-sub {
  margin: 0;
  color: var(--text-soft);
}
.rp-gesture {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  gap: 12px 14px;
  padding: 16px;
  border-radius: var(--radius);
  background: var(--surface);
  text-align: left;
}
.rp-gesture .rp-num {
  margin-top: 0;
}
.rp-gesture .rp-uninstall {
  grid-column: 1 / -1;
}
.rp-keep {
  min-height: 44px;
  margin-top: auto;
  border: 0;
  background: none;
  color: var(--text-soft);
  font: inherit;
  font-weight: 800;
  text-decoration: underline;
}
.rp-open:focus-visible,
.rp-back:focus-visible,
.rp-remove:focus-visible,
.rp-cancel-btn:focus-visible,
.rp-open-android:focus-visible,
.rp-keep:focus-visible {
  outline: var(--focus-ring);
  outline-offset: var(--focus-offset);
}
</style>
