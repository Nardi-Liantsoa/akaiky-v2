<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import AppIcon from '../ui/AppIcon.vue'
import AppButton from '../ui/AppButton.vue'
import { useT } from '../../composables/useT'
import { pushSheet } from '../../composables/useSheetStack'
import { PAIR_DEADLINE_MS, withDeadline } from '../../lib/pairDeadline'
import { PAIR_CODE_LENGTH, pairCodeFrom } from '../../lib/pairCode'
import type { PairResult } from './PairScan.vue'

// Code du parent tapé par l'enfant (mode simple) : 8 lettres et chiffres affichés sur le téléphone du
// parent, à la place du QR. Même échange que le scan (pair, fourni par la vue), mêmes écrans d'erreur,
// même délai de 30 s (NAR-333). Le code n'est gardé nulle part et n'est jamais écrit dans un journal.
type Problem = 'expired' | 'offline' | 'tooMany' | 'slow' | 'rateLimited'

const props = defineProps<{ pair: (credential: { code: string }) => Promise<PairResult> }>()
const emit = defineEmits<{ close: [], paired: [], failed: [] }>()
const t = useT()

const input = ref<HTMLInputElement | null>(null)
const value = ref('')
const phase = ref<'entry' | 'pairing' | Problem>('entry')
const code = computed(() => pairCodeFrom(value.value))
const ready = computed(() => code.value.length === PAIR_CODE_LENGTH)
let unmounted = false
let attempt = 0

// Le champ n'est jamais réécrit pendant la frappe : un clavier Android qui compose un mot (Gboard) verrait
// son texte remplacé en cours de route, et le curseur sauterait à la fin. Les majuscules viennent de la
// feuille de style ; seul le code envoyé est normalisé (pairCodeFrom).
function onInput(e: Event) { value.value = (e.target as HTMLInputElement).value }

async function submit() {
  if (!ready.value || phase.value === 'pairing') return
  phase.value = 'pairing'
  const mine = ++attempt
  const result = await withDeadline(props.pair({ code: code.value }).catch((): PairResult => 'failed'), PAIR_DEADLINE_MS,
    (late) => { if (!unmounted && late === 'paired') emit('paired') })
  if (unmounted || mine !== attempt) return
  if (result === 'paired') emit('paired')
  else if (result === 'failed') emit('failed')
  else phase.value = result
}

async function again() {
  attempt++
  phase.value = 'entry'
  await nextTick()
  input.value?.focus()
}

let pop: (() => void) | undefined
onMounted(() => {
  pop = pushSheet(() => { if (phase.value !== 'pairing') emit('close') })
  void nextTick(() => input.value?.focus())
})
onBeforeUnmount(() => { unmounted = true; pop?.() })
</script>

<template>
  <Teleport to="body">
    <form v-if="phase === 'entry' || phase === 'pairing'" class="entry" role="dialog" aria-modal="true" :aria-label="t.child.code.title" @submit.prevent="submit">
      <span class="ic" aria-hidden="true"><AppIcon name="smartphone" :size="40" /></span>
      <h1>{{ t.child.code.title }}</h1>
      <p class="sub">{{ t.child.code.sub }}</p>
      <label class="visually-hidden" for="pair-code">{{ t.child.code.label }}</label>
      <input
        id="pair-code" ref="input" class="code" :value="value" type="text" inputmode="text" autocomplete="off" autocorrect="off"
        autocapitalize="characters" spellcheck="false" maxlength="64" :placeholder="t.child.code.placeholder" :disabled="phase === 'pairing'"
        @input="onInput"
      />
      <p v-if="phase === 'pairing'" class="pairing" role="status">{{ t.child.scan.pairing }}</p>
      <div class="actions">
        <AppButton block type="submit" class="go" :disabled="!ready || phase === 'pairing'">{{ t.child.code.submit }}</AppButton>
        <button type="button" class="back" :disabled="phase === 'pairing'" @click="emit('close')">{{ t.child.scan.cancel }}</button>
      </div>
    </form>
    <div v-else class="problem" role="alertdialog" aria-modal="true" :aria-labelledby="`code-${phase}`">
      <span class="ic warn" aria-hidden="true"><AppIcon name="alert-circle" :size="44" /></span>
      <h1 :id="`code-${phase}`">{{ t.child.code[phase].title }}</h1>
      <p>{{ t.child.code[phase].body }}</p>
      <AppButton block class="again" @click="again">{{ t.child.code[phase].action }}</AppButton>
      <button type="button" class="back" @click="emit('close')">{{ t.child.scan.back }}</button>
    </div>
  </Teleport>
</template>

<style scoped>
.entry,
.problem {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  box-sizing: border-box;
  padding: calc(var(--safe-top, 0px) + 40px) 24px calc(var(--safe-bottom, 0px) + 28px);
  overflow-y: auto;
  background: var(--bg-child, #fff8ee);
  color: var(--ink);
  text-align: center;
}
.problem {
  justify-content: center;
}
.ic {
  display: grid;
  place-items: center;
  width: 88px;
  height: 88px;
  border-radius: 50%;
  background: var(--tint-mint);
  color: var(--call);
}
.ic.warn {
  width: 112px;
  height: 112px;
  background: var(--tint-butter);
  color: var(--warning-ink, #8a5a00);
}
h1 {
  margin: 8px 0 0;
  font-size: 26px;
  font-weight: 900;
}
.sub,
.problem p {
  max-width: 22em;
  margin: 0;
  color: var(--text-soft);
  font-size: 17px;
  line-height: 1.45;
}
.code {
  box-sizing: border-box;
  width: min(100%, 340px);
  min-height: 76px;
  margin-top: 12px;
  border: 3px solid var(--border, #e0dbd1);
  border-radius: 20px;
  background: var(--surface, #fff);
  color: var(--ink);
  font-family: ui-monospace, 'SFMono-Regular', Menlo, monospace;
  font-size: 34px;
  font-weight: 800;
  letter-spacing: 0.12em;
  text-align: center;
  text-transform: uppercase;
}
.code:focus-visible {
  border-color: var(--call);
  outline: var(--focus-ring);
  outline-offset: var(--focus-offset);
}
.code::placeholder {
  color: var(--border, #c9c2b5);
}
.pairing {
  margin: 0;
  font-weight: 800;
}
.actions {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  width: 100%;
  margin-top: auto;
}
.go,
.again {
  min-height: 64px;
  font-size: 18px;
}
.again {
  margin-top: auto;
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
