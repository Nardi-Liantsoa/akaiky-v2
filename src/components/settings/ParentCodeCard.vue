<script setup lang="ts">
import { getJournal } from '../../api/journal'
import { dayKey } from '../../lib/format'
import AppIcon from '../ui/AppIcon.vue'
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { ApiError } from '../../api/http'
import { remoteRelock, remoteUnlock, setParentCode, type Child } from '../../api/children'
import { afterSave } from '../../composables/useConfigSync'
import { locale, useT } from '../../composables/useT'
import { errorText } from '../../lib/errors'
import { focusFirstInvalid } from '../../lib/formErrors'
import { formatClock, formatDay } from '../../lib/format'
import { parentCodeProblem } from '../../lib/parentCode'
import { children, loadChildren, upsertChild } from '../../store/children'
import { canManage } from '../../store/family'
import AppButton from '../ui/AppButton.vue'
import ConfirmSheet from '../ui/ConfirmSheet.vue'
import FormField from '../ui/FormField.vue'
import CodeBoxes from '../ui/CodeBoxes.vue'
import SectionCard from '../ui/SectionCard.vue'

// Code parent de l'enfant (NAR-139). Le code ne revient jamais du serveur : la carte
// dit seulement s'il est défini et depuis quand. Un contact (member) ne voit que l'état.
const props = defineProps<{ child: Child }>()
const t = useT()
const editing = ref(false)
const code = ref('')
const confirmation = ref('')
const busy = ref(false)
const error = ref('')
const saved = ref(false)
// Erreurs sous chaque champ à l'envoi (NAR-222) : code refusé sous le code, différence sous la confirmation.
const codeError = ref('')
const confirmError = ref('')
const form = ref<HTMLFormElement | null>(null)
watch(code, () => { codeError.value = '' })
// Champ vidé après un refus : l'erreur reste jusqu'au chiffre suivant.
watch(confirmation, (v) => { if (v) confirmError.value = '' })

// Autre enfant choisi : formulaire refermé, rien de saisi ne passe d'un enfant à l'autre.
watch(() => props.child.id, () => { close(); saved.value = false; busy.value = false; unlockBusy.value = false; unlockError.value = ''; relockOpen.value = false })

// Pavé numérique (canvas, board 18, NAR-302) : tape dans le code, puis dans la confirmation une fois
// les 6 chiffres saisis ; « Effacer » retire le dernier chiffre du champ en cours.
function press(d: string) {
  if (busy.value) return
  if (step.value === 1) code.value = (code.value + d).slice(0, 6)
  else confirmation.value = (confirmation.value + d).slice(0, 6)
}
function erase() {
  if (step.value === 2) confirmation.value = confirmation.value.slice(0, -1)
  else code.value = code.value.slice(0, -1)
}
const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9']
// Secousse des points sur un code refusé (canvas « Animations », 9) : rejouée à chaque refus.
const shake = ref(0)
watch([codeError, confirmError], ([a, b]) => { if (a || b) shake.value++ })

// Deux étapes (canvas, board 18) : taper le code, puis le retaper ; la confirmation remplace
// l'écran. Un code faible est refusé dès le 6e chiffre, avant la seconde étape.
const step = ref<1 | 2>(1)
watch(code, (v) => {
  if (step.value !== 1 || v.length < 6) return
  codeError.value = problemText(parentCodeProblem(v)) ?? ''
  if (!codeError.value) { step.value = 2; void focusField('parent-code-confirm') }
})
watch(confirmation, (v) => {
  if (step.value === 2 && v.length === 6) void save()
})
async function focusField(id: string) {
  await nextTick()
  document.getElementById(id)?.focus()
}
function back() {
  if (step.value === 2) { step.value = 1; confirmation.value = ''; confirmError.value = ''; code.value = ''; void focusField('parent-code'); return }
  close()
}

function open() {
  editing.value = true
  saved.value = false
  error.value = ''
  step.value = 1
  void focusField('parent-code')
}
function close() {
  editing.value = false
  step.value = 1
  code.value = ''
  confirmation.value = ''
  error.value = ''
  codeError.value = ''
  confirmError.value = ''
}


function problemText(problem: string | null | undefined): string | null {
  if (problem === 'invalid_parent_code') return t.value.parentCode.invalid
  if (problem === 'weak_parent_code') return t.value.parentCode.weak
  return null
}

async function save() {
  if (busy.value) return
  error.value = ''
  codeError.value = problemText(parentCodeProblem(code.value)) ?? ''
  if (codeError.value) { step.value = 1; await focusField('parent-code'); return }
  if (step.value === 1) { step.value = 2; await focusField('parent-code-confirm'); return }
  confirmError.value = code.value !== confirmation.value ? t.value.parentCode.mismatch : ''
  if (confirmError.value) { confirmation.value = ''; await focusFirstInvalid(form.value); return }
  const child = props.child
  busy.value = true
  error.value = ''
  try {
    const res = await setParentCode(child.id, code.value)
    // Appliqué à la liste des enfants (s'il y est encore) : « défini le … » suit sans relecture.
    const current = children.items.find((c) => c.id === child.id)
    if (current) upsertChild({ ...current, parentCodeSetAt: res.parentCodeSetAt, remoteUnlockUntil: null, parentCodeResetRequestedAt: null })
    afterSave(child.id)
    if (child.id === props.child.id) { close(); saved.value = true }
  } catch (e) {
    if (child.id === props.child.id) {
      const refused = e instanceof ApiError ? problemText(e.code) : null
      error.value = refused || errorText(e, t.value)
      // Code refusé par le serveur : retour à la première étape, à retaper.
      if (refused) { step.value = 1; code.value = ''; confirmation.value = '' }
    }
  } finally {
    // Autre enfant choisi entre-temps : son formulaire est déjà libre.
    if (child.id === props.child.id) busy.value = false
  }
}

// Déverrouillage à distance (NAR-168, maquette écran 8) : 15 minutes, appliqué par le
// téléphone à son relevé suivant (30 s s'il est connecté et à l'écran).
const unlockBusy = ref(false)
const unlockError = ref('')
// Heure relue toutes les 30 s : l'état « demandé jusqu'à … » s'efface seul à l'échéance.
// État du téléphone relu au même rythme (NAR-216) : une sortie ouverte avec le code sur le
// téléphone, ou refermée par l'enfant, apparaît en moins d'un relevé.
const now = ref(Date.now())
// Une relecture à la fois : une relecture forcée annule la réponse de la précédente (store), deux
// minuteurs qui se chevauchent sur un réseau lent n'aboutiraient jamais.
let reloading = false
async function reload() {
  // Hors ligne ou page cachée : rien (la liste connue reste, sans erreur à chaque tour).
  if (reloading || !props.child.parentCodeSetAt || document.visibilityState !== 'visible' || navigator.onLine === false) return
  reloading = true
  try { await loadChildren(true) } finally { reloading = false }
}
const clock = setInterval(() => { now.value = Date.now(); void reload() }, 30_000)
onBeforeUnmount(() => clearInterval(clock))
const future = (iso: string | null | undefined) => {
  const at = iso ? Date.parse(iso) : NaN
  return Number.isNaN(at) || at <= now.value ? null : new Date(at)
}
// Demande à distance pas encore appliquée par le téléphone.
const unlockedUntil = computed(() => future(props.child.remoteUnlockUntil))
// Boîte « Reverrouiller » (maquette page 46) : prénom de l'enfant, et « Laisser ouvert jusqu'à 16:52 ».
const childName = computed(() => props.child.firstName)
const relockUntil = computed(() => (phoneOpen.value ? formatClock(phoneOpen.value.until) : null))
// Sortie en cours rapportée par le téléphone (code ou à distance), tant que son échéance n'est pas passée.
const phoneOpen = computed(() => {
  const p = props.child.phoneUnlock
  const until = future(p?.until)
  return p && until ? { until, source: p.source, startedAt: p.startedAt } : null
})
// Reverrouillage déjà demandé pour la sortie en cours, que le téléphone n'a pas encore appliqué.
const relockSent = computed(() => {
  const asked = props.child.relockRequestedAt ? Date.parse(props.child.relockRequestedAt) : NaN
  return !!phoneOpen.value && !Number.isNaN(asked) && asked > Date.parse(phoneOpen.value.startedAt)
})
// Carte « Téléphone ouvert » (maquette page 45) : minutes restantes et part écoulée des 15 minutes.
const leftMin = computed(() => (phoneOpen.value ? Math.max(1, Math.ceil((phoneOpen.value.until.getTime() - now.value) / 60_000)) : 0))
const leftPct = computed(() => (phoneOpen.value ? Math.min(100, Math.max(0, ((phoneOpen.value.until.getTime() - now.value) / (15 * 60_000)) * 100)) : 0))
// Reverrouillage en attente : le téléphone n'applique l'ordre que quand Akaiky tourne (souvent au
// retour de l'enfant dans l'app, NAR-220) ; l'état est relu toutes les 5 s pendant 2 minutes
// (ensuite, le relevé de 30 s suffit) pour basculer dès sa confirmation, et le bouton dit qu'on
// attend le téléphone au lieu de reproposer l'action.
const FAST_MS = 5_000
const FAST_FOR_MS = 2 * 60_000
let pendingPoll: ReturnType<typeof setInterval> | undefined
watch(relockSent, (on) => {
  clearInterval(pendingPoll)
  pendingPoll = undefined
  if (!on) return
  const until = Date.now() + FAST_FOR_MS
  pendingPoll = setInterval(() => {
    now.value = Date.now()
    if (now.value > until) { clearInterval(pendingPoll); pendingPoll = undefined; return }
    void reload()
  }, FAST_MS)
}, { immediate: true })
onBeforeUnmount(() => clearInterval(pendingPoll))
// Déverrouillage à distance : confirmé d'abord (maquette page 36), heure de fin dite d'avance.
const unlockAsk = ref(false)
const unlockOpener = ref<HTMLElement | null>(null)
const unlockEnd = ref('')
function askUnlock(e: MouseEvent) {
  unlockOpener.value = e.currentTarget as HTMLElement
  unlockEnd.value = formatClock(new Date(Date.now() + 15 * 60_000))
  unlockAsk.value = true
}
async function unlockNow() {
  if (unlockBusy.value) return
  const child = props.child
  unlockBusy.value = true
  unlockError.value = ''
  try {
    const res = await remoteUnlock(child.id)
    const current = children.items.find((c) => c.id === child.id)
    if (current) upsertChild({ ...current, remoteUnlockUntil: res.remoteUnlockUntil })
  } catch (e) {
    if (child.id !== props.child.id) return
    unlockError.value = e instanceof ApiError && e.code === 'no_parent_code' ? t.value.parentCode.unlockNoCode : errorText(e, t.value)
  } finally {
    if (child.id === props.child.id) unlockBusy.value = false
    // Boîte fermée une fois la réponse reçue (occupée pendant la demande, comme « Reverrouiller »).
    unlockAsk.value = false
  }
}

// Reverrouillage à distance (NAR-216), après confirmation : la demande à distance encore
// ouverte est annulée, une sortie en cours se referme dès que le téléphone reçoit l'ordre.
const relockOpen = ref(false)
const relockOpener = ref<HTMLElement | null>(null)
function askRelock(e: Event) {
  relockOpener.value = e.currentTarget as HTMLElement
  unlockError.value = ''
  relockOpen.value = true
}
async function relockNow() {
  if (unlockBusy.value) return
  const child = props.child
  unlockBusy.value = true
  unlockError.value = ''
  try {
    const res = await remoteRelock(child.id)
    const current = children.items.find((c) => c.id === child.id)
    if (current) upsertChild({ ...current, remoteUnlockUntil: null, relockRequestedAt: res.relockRequestedAt })
    if (child.id === props.child.id) relockOpen.value = false
  } catch (e) {
    if (child.id !== props.child.id) return
    unlockError.value = errorText(e, t.value)
    relockOpen.value = false
  } finally {
    if (child.id === props.child.id) unlockBusy.value = false
  }
}
// Dernière sortie du verrou (canvas, board 09) : la plus récente du journal, avec son origine et sa durée.
const lastUnlock = ref<{ at: string, source: 'code' | 'remote', durationS: number | null } | null>(null)
watch(() => props.child.id, async (id) => {
  lastUnlock.value = null
  const page = await getJournal(id, { kind: 'unlocks', limit: 1 }).catch(() => null)
  const u = page?.items.find((x) => x.kind === 'unlock')
  if (u && u.kind === 'unlock' && id === props.child.id) lastUnlock.value = { at: u.at, source: u.source, durationS: u.durationS }
}, { immediate: true })
const lastExit = computed(() => {
  const u = lastUnlock.value
  if (!u) return null
  const d = new Date(u.at)
  const when = dayKey(d) === dayKey(new Date()) ? t.value.parentCode.todayAt(formatClock(d)) : `${formatDay(u.at, locale.value)} ${formatClock(d)}`
  const min = u.durationS ? Math.max(1, Math.round(u.durationS / 60)) : null
  return { when, how: t.value.parentCode.exitHow(u.source, min) }
})
</script>

<template>
  <!-- Refonte (NAR-267, maquette pages 23 et 45) : sortie en cours en tête (carte orange), puis le code,
       puis le déverrouillage à distance. -->
  <SectionCard id="code-parent" class="parent-code" flat tabindex="-1" :title="t.parentCode.title" :help="t.parentCode.forYouOnly(child.firstName)">
    <!-- Nouveau code demandé par l'équipe (NAR-200) : aux gestionnaires, qui seuls peuvent le choisir. -->
    <p v-if="canManage() && child.parentCodeResetRequestedAt" class="reset-requested" role="status">
      {{ t.parentCode.resetRequested(formatDay(child.parentCodeResetRequestedAt, locale)) }}
    </p>
    <!-- Sortie en cours : toujours visible, même pendant le changement de code. -->
    <section v-if="phoneOpen" class="card open-card">
      <div class="open-head">
        <span class="open-icon" aria-hidden="true"><AppIcon name="unlock" :size="22" /></span>
        <span class="open-text">
          <span class="open-kicker" aria-hidden="true">{{ t.parentCode.openKicker(leftMin) }}</span>
          <strong class="open-until" aria-hidden="true">{{ t.parentCode.openUntil(formatClock(phoneOpen.until)) }}</strong>
          <!-- Phrase complète lue (NAR-216). -->
          <span class="visually-hidden" role="status">{{ phoneOpen.source === 'remote' ? t.parentCode.openRemote(formatClock(phoneOpen.until)) : t.parentCode.openByCode(formatClock(phoneOpen.until)) }}</span>
        </span>
      </div>
      <span class="progress" aria-hidden="true"><span :style="{ width: `${leftPct}%` }" /></span>
      <p v-if="relockSent" class="relock-sent" role="status"><AppIcon name="lock" :size="20" />{{ t.parentCode.relockSent(formatClock(phoneOpen.until)) }}</p>
      <p v-if="unlockError" class="error" role="alert">{{ unlockError }}</p>
      <template v-if="canManage() && !editing">
        <AppButton v-if="relockSent" block disabled><AppIcon name="clock" :size="20" />{{ t.parentCode.relockPending }}</AppButton>
        <AppButton v-else block :disabled="unlockBusy" @click="askRelock"><AppIcon name="lock" :size="20" />{{ t.parentCode.relock }}</AppButton>
        <p v-if="!relockSent" class="open-help">{{ t.parentCode.relockHint }}</p>
      </template>
    </section>
    <!-- Nouveau code (PDF page 24) : deux rangées de 6 cases, conseil, barre Annuler / Enregistrer le code. -->
    <!-- Canvas, board 18 (NAR-302) : le coffre sombre, six points par champ, pavé à gros chiffres. -->
    <form v-if="editing" id="parent-code-form" ref="form" class="vault new-code" novalidate @submit.prevent="save">
      <div class="nc-head">
        <button type="button" class="nc-back" :aria-label="t.parentCode.back" :disabled="busy" @click="back"><AppIcon name="chevron-left" :size="22" /></button>
        <span class="nc-step">{{ t.parentCode.stepOf(step) }}</span>
      </div>
      <span class="vault-lock" aria-hidden="true"><AppIcon name="lock" :size="30" /></span>
      <strong class="vault-title" aria-live="polite">{{ step === 1 ? t.parentCode.newTitle(child.firstName) : t.parentCode.retypeTitle }}</strong>
      <p v-if="error" class="error on-dark" role="alert">{{ error }}</p>
      <div :key="`shake-${shake}`" class="fields" :class="{ shake: shake > 0 }">
        <FormField v-if="step === 1" id="parent-code" :label="t.parentCode.code" :error="codeError" v-slot="{ control }">
          <CodeBoxes v-bind="control" v-model="code" dots required />
        </FormField>
        <FormField v-else id="parent-code-confirm" :label="t.parentCode.confirm" :error="confirmError" v-slot="{ control }">
          <CodeBoxes v-bind="control" v-model="confirmation" dots required />
        </FormField>
      </div>
      <p class="tip">{{ step === 1 ? t.parentCode.weakHint : t.parentCode.retypeHint }}</p>
      <!-- Pavé : raccourci visuel, le vrai champ reste celui au-dessus (clavier, lecteur d'écran). -->
      <div class="keypad" aria-hidden="true">
        <button v-for="k in KEYS" :key="k" type="button" tabindex="-1" class="key" :disabled="busy" @click="press(k)">{{ k }}</button>
        <span />
        <button type="button" tabindex="-1" class="key" :disabled="busy" @click="press('0')">0</button>
        <button type="button" tabindex="-1" class="key erase" :disabled="busy" @click="erase">{{ t.parentCode.erase }}</button>
      </div>
      <p class="intro on-dark">{{ step === 1 ? t.parentCode.thenRetype : t.parentCode.appliesSoon }}</p>
      <!-- Entrée valide l'étape ; le 6e chiffre le fait seul. -->
      <button type="submit" class="visually-hidden" tabindex="-1" :disabled="busy">{{ t.parentCode.save }}</button>
    </form>
    <template v-else>
    <!-- Canvas, board 09 (NAR-302) : coffre sombre, cadenas, six points allumés, date. -->
    <section class="vault">
      <span class="vault-lock" aria-hidden="true"><AppIcon :name="child.parentCodeSetAt ? 'lock' : 'unlock'" :size="30" /></span>
      <strong class="vault-title">{{ child.parentCodeSetAt ? t.parentCode.vaultLocked : t.parentCode.sixDigits }}</strong>
      <div v-if="child.parentCodeSetAt" class="code-dots" aria-hidden="true"><span v-for="n in 6" :key="n" /></div>
      <span class="vault-sub" :class="{ missing: !child.parentCodeSetAt }">{{ child.parentCodeSetAt ? t.parentCode.setLong(formatDay(child.parentCodeSetAt, locale)) : t.parentCode.notSetShort }}</span>
      <p class="visually-hidden">{{ t.parentCode.codeUse(child.firstName) }}</p>
      <p v-if="!child.parentCodeSetAt" class="intro on-dark">{{ t.parentCode.notSet }}</p>
      <p v-if="saved" class="saved" role="status">{{ t.parentCode.savedFor(child.firstName) }}</p>
      <AppButton v-if="canManage()" variant="ghost" class="change-btn" @click="open">
        {{ child.parentCodeSetAt ? t.parentCode.change : t.parentCode.set }}
      </AppButton>
    </section>
    <section v-if="child.parentCodeSetAt && !phoneOpen" class="card block" :aria-labelledby="`remote-${child.id}`">
      <!-- Canvas, board 09 : « Lui ouvrir son téléphone », la durée en clair, une action, une phrase. -->
      <h2 :id="`remote-${child.id}`" class="b-title">{{ t.parentCode.openTitle }}</h2>
      <p class="visually-hidden">{{ t.parentCode.remoteText(child.firstName) }}</p>
      <p class="duration"><AppIcon name="clock" :size="20" />{{ t.parentCode.duration }}</p>
      <p v-if="unlockedUntil" class="state pending" role="status">{{ t.parentCode.unlockedUntil(formatClock(unlockedUntil)) }}</p>
      <p v-if="unlockError" class="error" role="alert">{{ unlockError }}</p>
      <template v-if="canManage() && !editing">
        <AppButton v-if="unlockedUntil" block :disabled="unlockBusy" @click="askRelock"><AppIcon name="lock" :size="20" />{{ t.parentCode.relock }}</AppButton>
        <AppButton v-else block class="unlock-btn" :disabled="unlockBusy" @click="askUnlock">{{ t.parentCode.unlock }}</AppButton>
        <p class="plain-help">{{ unlockedUntil ? t.parentCode.relockHint : t.parentCode.opensWhenOnline }}</p>
      </template>
    </section>
    <!-- Dernière sortie (canvas, board 09), d'après le journal. -->
    <section v-if="lastExit" class="last-exit">
      <span class="le-icon" aria-hidden="true"><AppIcon name="clock" :size="18" /></span>
      <span class="le-text"><strong>{{ t.parentCode.lastExit(lastExit.when) }}</strong><span>{{ lastExit.how }}</span></span>
    </section>
    </template>
    <ConfirmSheet
      v-if="unlockAsk" id="unlock-sheet" confirm-icon="unlock" tone="primary" :title="t.parentCode.unlockAskTitle(childName)" :lead="t.parentCode.unlockAskLead(childName, unlockEnd)"
      :confirm="t.parentCode.unlock" :busy="unlockBusy" :opener="unlockOpener" @close="unlockAsk = false" @confirm="unlockNow"
    />
    <ConfirmSheet
      v-if="relockOpen" id="relock-sheet" confirm-icon="lock" tone="primary" :title="t.parentCode.relockTitle(childName)" :items="t.parentCode.relockItems(childName)" :cancel="relockUntil ? t.parentCode.relockKeep(relockUntil) : undefined"
      :confirm="t.parentCode.relockConfirm" :busy="unlockBusy" :opener="relockOpener" @close="relockOpen = false" @confirm="relockNow"
    />
  </SectionCard>
</template>

<style scoped>
/* Canvas, board 09 (NAR-302). */
.b-title {
  margin: 0;
  font-size: 17px;
  font-weight: 900;
}
.plain-help {
  margin: 0;
  color: var(--k-soft, #464a55);
  font-size: 13px;
  font-weight: 700;
  line-height: 1.4;
}
.last-exit {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 12px;
  padding: 12px 14px;
  border-radius: 18px;
  background: var(--surface);
}
.le-icon {
  display: grid;
  flex: none;
  place-items: center;
  width: 36px;
  height: 36px;
  border-radius: 50%;
  background: var(--k-bg, #f6f3ee);
  color: var(--k-mute, #5b5f6b);
}
.le-icon :deep(svg) {
  color: inherit !important;
}
.le-text {
  display: flex;
  flex-direction: column;
}
.le-text strong {
  font-size: 14px;
  font-weight: 900;
}
.le-text span {
  color: var(--k-soft, #464a55);
  font-size: 13px;
  font-weight: 700;
}
/* Canvas, boards 09 et 18 (NAR-302) : le coffre sombre. */
.vault {
  display: grid;
  justify-items: center;
  gap: 12px;
  margin-top: var(--space-3);
  padding: 24px 18px;
  border-radius: 24px;
  background: #1f2330;
  color: #fff;
  text-align: center;
}
.vault:first-child {
  margin-top: 0;
}
.vault-lock {
  display: grid;
  place-items: center;
  width: 76px;
  height: 76px;
  border-radius: 50%;
  background: #2b3040;
  box-shadow: 0 0 0 8px #262b38;
}
.vault-lock :deep(svg) {
  color: #8fd3ad !important;
}
.vault-title {
  font-size: 1.2rem;
  font-weight: 900;
}
.vault-sub {
  color: #b9bfcc;
  font-size: var(--fs-small);
  font-weight: 700;
}
.vault .code-dots {
  display: flex;
  gap: 10px;
  padding: 0 !important;
  background: none !important;
}
.vault .code-dots span {
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: #8fd3ad;
}
.on-dark {
  color: #d7dbe4 !important;
}
.vault .change-btn {
  border-color: transparent;
  background: #2b3040;
  color: #fff;
}
.vault .change-btn :deep(svg) {
  color: #fff;
}
.vault .saved {
  color: #8fd3ad;
}
.new-code {
  justify-items: stretch;
}
.new-code .vault-lock {
  justify-self: center;
}
.new-code :deep(label),
.new-code :deep(.label) {
  color: #d7dbe4;
}
.new-code .tip {
  padding: 0 !important;
  background: none !important;
  text-align: center;
  margin: 0;
  color: #b9bfcc;
  font-size: var(--fs-small);
  font-weight: 700;
}
.fields {
  display: grid;
  gap: 12px;
}
/* Code refusé : secousse courte (canvas « Animations », 9). */
.fields.shake {
  animation: code-shake 300ms linear;
}
@keyframes code-shake {
  20% { transform: translateX(-10px); }
  40% { transform: translateX(10px); }
  60% { transform: translateX(-6px); }
  80% { transform: translateX(6px); }
}
.keypad {
  display: grid;
  grid-template-columns: repeat(3, 72px);
  justify-content: center;
  gap: 12px 24px;
}
.key {
  display: grid;
  place-items: center;
  height: 64px;
  border: 0;
  border-radius: 50%;
  background: #2b3040;
  color: #fff;
  font: inherit;
  font-size: 1.7rem;
  font-weight: 800;
  cursor: pointer;
}
.key.erase {
  background: transparent;
  color: #b9bfcc;
  font-size: 1rem;
}
/* En-tête des deux étapes (canvas, board 18). */
.nc-head {
  display: flex;
  align-items: center;
  gap: 8px;
  justify-self: stretch;
}
.nc-back {
  display: grid;
  place-items: center;
  width: var(--tap);
  height: var(--tap);
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: rgb(255 255 255 / 0.1);
  color: #fff;
  cursor: pointer;
}
.nc-back :deep(svg) {
  color: inherit !important;
}
.nc-step {
  color: #b9bfcc;
  font-size: 14px;
  font-weight: 800;
}
.key.erase :deep(svg) {
  color: #b9bfcc;
}
.duration {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 0;
  padding: 12px 14px;
  border-radius: 14px;
  background: var(--accent-soft);
  color: var(--accent);
  font-weight: 800;
}
.duration :deep(svg) {
  color: inherit;
}
/* Maquette pages 23 et 45 (NAR-267). */
.block,
.open-card {
  display: grid;
  gap: var(--space-3);
  margin-top: var(--space-3);
  padding: var(--space-4);
}
.block:first-child,
.open-card:first-child {
  margin-top: 0;
}
.block {
  border-radius: 20px;
}
.b-head {
  display: flex;
  align-items: center;
  gap: 14px;
}
.b-icon {
  display: grid;
  flex: none;
  place-items: center;
  width: 52px;
  height: 52px;
  border-radius: 14px;
}
.b-icon :deep(svg),
.unlock-help :deep(svg),
.change-btn :deep(svg),
.unlock-btn :deep(svg) {
  color: inherit;
}
.b-icon.lock {
  background: #a5501f;
  color: #fff;
  box-shadow: 0 0 0 4px #f6dcc8;
}
.b-icon.unlock {
  background: var(--tint-mint);
  color: var(--journal-green);
}
.b-titles {
  display: grid;
  min-width: 0;
}
.b-title {
  margin: 0;
  font-size: 1.15rem;
  font-weight: 900;
  line-height: 1.25;
}
.b-sub {
  color: var(--text-soft);
  font-size: 0.85rem;
  font-weight: 700;
}
.b-sub.missing {
  color: var(--danger);
}
.intro {
  margin: 0;
  color: var(--text);
  line-height: 1.45;
}
.code-dots {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 14px;
  min-height: 52px;
  border-radius: 14px;
  background: #fbe9dc;
}
.code-dots span {
  width: 13px;
  height: 13px;
  border-radius: 50%;
  background: var(--text);
}
.change-btn {
  border: 0;
  border-radius: 14px;
  background: #f1eff4;
  color: var(--text);
  font-weight: 900;
}
.unlock-btn {
  min-height: 56px;
  border-radius: 16px;
  background: var(--journal-green);
  box-shadow: 0 6px 14px rgb(32 107 74 / 25%);
  font-weight: 900;
}
.code-line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  min-height: var(--tap);
  padding: 0 var(--space-3);
  border-radius: var(--radius-sm);
  background: var(--surface-muted);
}
.dots {
  font-size: 1.4rem;
  letter-spacing: 0.3em;
}
.code-line .state {
  color: var(--text-soft);
  font-size: var(--fs-small);
  font-weight: 700;
  text-align: right;
}
.code-line.missing {
  background: color-mix(in srgb, var(--danger) 8%, var(--surface-card));
}
.code-line.missing .state {
  color: var(--danger);
  text-align: left;
}
/* Sortie en cours : carte orange, minutes restantes, barre de temps (maquette page 45). */
.open-card {
  border: 1px solid color-mix(in srgb, var(--accent-orange-deep) 30%, transparent);
  background: color-mix(in srgb, var(--tint-peach) 55%, var(--surface-card));
}
.open-head {
  display: flex;
  align-items: center;
  gap: var(--space-3);
}
.open-icon {
  display: grid;
  flex: none;
  place-items: center;
  width: 44px;
  height: 44px;
  border-radius: 50%;
  background: var(--accent-orange-deep);
  color: var(--on-color);
}
.open-icon :deep(svg) {
  color: var(--on-color) !important;
}
.open-text {
  display: flex;
  flex-direction: column;
}
.open-kicker {
  color: var(--accent-orange-deep);
  font-size: 0.72rem;
  font-weight: 900;
  letter-spacing: 0.03em;
  text-transform: uppercase;
}
.open-until {
  font-size: 1.3rem;
}
.progress {
  height: 6px;
  overflow: hidden;
  border-radius: var(--radius-pill);
  background: color-mix(in srgb, var(--accent-orange-deep) 15%, var(--surface-card));
}
.progress span {
  display: block;
  height: 100%;
  background: var(--accent-orange-deep);
}
.open-help {
  margin: 0;
  color: var(--accent-orange-deep);
  font-size: var(--fs-small);
}
.unlock-help {
  display: flex;
  gap: 8px;
  margin: 0;
  padding: 12px 14px;
  border-radius: 14px;
  background: var(--k-bg, #f4f0ea);
  color: var(--text);
  font-size: 0.82rem;
  font-weight: 800;
  line-height: 1.4;
}
.unlock-help :deep(svg) {
  flex: none;
  margin-top: 1px;
  color: var(--text-soft);
}
.state.pending {
  margin: 0;
  font-weight: 700;
}
.relock-sent {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  margin: 0;
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius-sm);
  background: var(--warning-bg);
  color: var(--warning-ink);
  font-weight: 700;
}
.relock-sent :deep(svg) {
  flex: none;
  margin-top: 2px;
}
.reset-requested {
  margin: 0 0 12px;
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius-sm);
  background: var(--warning-bg);
  color: var(--warning-ink);
  font-weight: 700;
}
.saved {
  margin: 0;
  font-weight: 700;
}
.error {
  margin: 0;
  color: var(--danger);
  font-weight: 700;
}
/* Champs du code sur toute la largeur de la carte (demande utilisateur, NAR-232). */
.code {
  width: 100%;
  letter-spacing: 0.4em;
  font-variant-numeric: tabular-nums;
}
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.new-code {
  display: grid;
  gap: var(--space-3);
}
.tip {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  margin: 0;
  padding: var(--space-3);
  border-radius: var(--radius-sm);
  background: var(--surface-muted);
  color: var(--text-soft);
  font-size: var(--fs-small);
}
.tip :deep(svg) {
  flex: none;
  margin-top: 2px;
}
</style>
