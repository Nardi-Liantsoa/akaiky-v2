<script setup lang="ts">
import { summaryChanged } from '../../store/settingsSummary'
import { afterSave } from '../../composables/useConfigSync'
import { computed, ref, watch } from 'vue'
import { api } from '../../api/http'
import { getUsage } from '../../api/journal'
import { getTemplates, putTemplate, type MessageTemplate } from '../../api/messages'
import { useT } from '../../composables/useT'
import { errorText } from '../../lib/errors'
import { focusFirstInvalid } from '../../lib/formErrors'
import {
  COLOR_STYLE, MESSAGE_COLORS, MESSAGE_ICONS, QUICK_SLOTS, colorOf, iconOf, textLength,
  type MessageColor, type MessageIcon, type QuickSlot
} from '../../lib/quickMessages'
import { canManage } from '../../store/family'
import { children } from '../../store/children'
import QuickIcon from '../messages/QuickIcon.vue'
import AppButton from '../ui/AppButton.vue'
import AppIcon from '../ui/AppIcon.vue'
import ChildSheet from '../parent/ChildSheet.vue'
import SectionCard from '../ui/SectionCard.vue'
import StatusBlock from '../ui/StatusBlock.vue'

// Messages rapides (NAR-173, refonte NAR-291 d'après « Messages rapides — éditeur fusionné ») : l'aperçu des
// 4 boutons du téléphone de l'enfant ; un bouton touché s'ouvre dans l'éditeur dessous (texte, icône, couleur).
// Un gestionnaire modifie ; un contact voit. Texte vide = texte par défaut traduit ; icône et couleur par défaut
// = celles de l'emplacement (null envoyé).
const props = defineProps<{ childId: string }>()
// « Cette semaine » (canvas, board 18) : combien de fois chaque bouton a été envoyé, d'après les messages reçus.
const week = ref<Record<number, number>>({})
let weekGen = 0
watch(() => props.childId, async (id) => {
  const mine = ++weekGen
  week.value = {}
  // Comptes du serveur (NAR-299), sur 7 jours, toutes pages confondues.
  const usage = await getUsage(id).catch(() => null)
  if (mine !== weekGen || !usage) return
  week.value = Object.fromEntries(Object.entries(usage.messages).map(([slot, n]) => [Number(slot), n]))
}, { immediate: true })
const weekTotal = computed(() => Object.values(week.value).reduce((n, c) => n + c, 0))
const weekMax = computed(() => Math.max(1, ...Object.values(week.value)))
const t = useT()
const EDIT_MAX = 24

type Style = { text: string | null, icon: MessageIcon | null, color: MessageColor | null }
const empty = (): Record<QuickSlot, Style> => ({ 1: { text: null, icon: null, color: null }, 2: { text: null, icon: null, color: null }, 3: { text: null, icon: null, color: null }, 4: { text: null, icon: null, color: null } })
const saved = ref(empty())
const draft = ref<Record<QuickSlot, { text: string, icon: MessageIcon, color: MessageColor }>>({
  1: { text: '', icon: 'home', color: 'mint' }, 2: { text: '', icon: 'car', color: 'peach' }, 3: { text: '', icon: 'clock', color: 'butter' }, 4: { text: '', icon: 'smile', color: 'sky' }
})
const selected = ref<QuickSlot>(1)
// Canvas, boards 06 et 16 (NAR-298) : l'éditeur s'ouvre dans une feuille du bas au toucher d'un bouton de
// l'aperçu (gestionnaires) ; un contact voit le texte du bouton touché sous l'aperçu.
const editing = ref(false)
const opener = ref<HTMLElement | null>(null)
function pick(slot: QuickSlot, e: MouseEvent) {
  selected.value = slot
  if (!canManage()) return
  opener.value = e.currentTarget as HTMLElement
  done.value = false
  nothing.value = false
  error.value = ''
  editing.value = true
}
function closeSheet() {
  cancel()
  editing.value = false
}
const status = ref<'loading' | 'ready' | 'error'>('loading')
const savingFor = ref<string | null>(null)
const busy = computed(() => savingFor.value !== null)
const loadError = ref('')
const error = ref('')
const done = ref(false)

const defaultText = (slot: QuickSlot) => t.value.child.quick.texts[slot - 1]
const clean = (v: string) => v.trim()
// Ce qui serait enregistré pour un emplacement ; null = valeur par défaut.
const target = (slot: QuickSlot): Style => {
  const d = draft.value[slot]
  return { text: clean(d.text) || null, icon: d.icon === iconOf(slot) ? null : d.icon, color: d.color === colorOf(slot) ? null : d.color }
}
const diff = (slot: QuickSlot) => {
  const a = target(slot), b = saved.value[slot]
  const out: Partial<Style> = {}
  if (a.text !== b.text) out.text = a.text
  if (a.icon !== b.icon) out.icon = a.icon
  if (a.color !== b.color) out.color = a.color
  return out
}
const changed = computed(() => QUICK_SLOTS.filter((s) => Object.keys(diff(s)).length))
const tooLong = (slot: QuickSlot) => textLength(draft.value[slot].text) > EDIT_MAX
const invalid = computed(() => QUICK_SLOTS.some(tooLong))

function apply(list: MessageTemplate[]) {
  for (const m of list) {
    const icon = iconOf(m.slot, m.icon), color = colorOf(m.slot, m.color)
    saved.value[m.slot] = { text: m.text, icon: m.icon && icon === m.icon ? icon : null, color: m.color && color === m.color ? color : null }
    draft.value[m.slot] = { text: m.text ?? '', icon, color }
  }
}

let loadId = 0
async function load(childId: string) {
  const id = ++loadId
  status.value = 'loading'
  done.value = false
  try {
    const list = await getTemplates(childId)
    if (id !== loadId) return
    apply(list)
    status.value = 'ready'
  } catch (e) {
    if (id !== loadId) return
    loadError.value = errorText(e, t.value)
    status.value = 'error'
    editing.value = false
  }
}
watch(() => props.childId, (id) => { error.value = ''; selected.value = 1; editing.value = false; void load(id) }, { immediate: true })

const nothing = ref(false)
const form = ref<HTMLFormElement | null>(null)
watch(changed, () => { nothing.value = false })
async function save() {
  if (busy.value) return
  if (invalid.value) {
    done.value = false
    nothing.value = false
    selected.value = QUICK_SLOTS.find(tooLong) ?? selected.value
    await focusFirstInvalid(form.value)
    return
  }
  if (!changed.value.length) { nothing.value = true; done.value = false; return }
  const childId = props.childId
  const todo = changed.value.map((slot) => ({ slot, body: diff(slot) }))
  savingFor.value = childId
  error.value = ''
  done.value = false
  try {
    for (const { slot, body } of todo) await putTemplate(childId, slot, body)
    summaryChanged()
    afterSave(childId)
    if (childId === props.childId) { await load(childId); if (childId === props.childId) { done.value = true; editing.value = false } }
  } catch (e) {
    if (childId === props.childId) { error.value = errorText(e, t.value); void load(childId) }
  } finally {
    savingFor.value = null
  }
}
const childName = computed(() => children.items.find((c) => c.id === props.childId)?.firstName ?? '')
const shown = (slot: QuickSlot) => clean(draft.value[slot].text) || defaultText(slot)
function cancel() {
  for (const slot of QUICK_SLOTS) draft.value[slot] = { text: saved.value[slot].text ?? '', icon: iconOf(slot, saved.value[slot].icon), color: colorOf(slot, saved.value[slot].color) }
  done.value = false
  nothing.value = false
}
const cur = computed(() => draft.value[selected.value])
const count = computed(() => textLength(cur.value.text || defaultText(selected.value)))

// « M'envoyer un message test » : une notification de test sur ce téléphone (même route que Mon compte).
const testState = ref<'' | 'sending' | 'sent' | 'none' | 'error'>('')
async function sendTest() {
  testState.value = 'sending'
  try {
    const { queued } = await api.post<{ queued: number }>('/push/test', {})
    testState.value = queued ? 'sent' : 'none'
  } catch {
    testState.value = 'error'
  }
}
</script>

<template>
  <SectionCard id="messages-rapides" class="templates" flat tabindex="-1" :title="t.templates.title">
    <StatusBlock v-if="status === 'error'" state="error" :text="`${t.templates.loadError} ${loadError}`" @retry="load(childId)" />
    <template v-else>
      <!-- Canvas, board 06 (NAR-298) : les 4 boutons dans un téléphone noir, le SOS dessous. -->
      <!-- Canvas, board 18 (NAR-298) : les 4 boutons dans un téléphone noir, le SOS dessous ; toucher un bouton pour le changer. -->
      <p v-if="canManage()" class="intro">{{ t.templates.touchToChange }}</p>
      <section class="preview" :aria-label="t.templates.preview(childName)" :aria-busy="status === 'loading'">
        <div class="phone">
          <span class="speaker" aria-hidden="true" />
          <div class="tiles" role="group" :aria-label="t.templates.preview(childName)">
            <button
              v-for="slot in QUICK_SLOTS" :key="slot" type="button" class="tile" :class="{ on: !canManage() && selected === slot }"
              :style="{ background: COLOR_STYLE[draft[slot].color].bg, color: COLOR_STYLE[draft[slot].color].ink }"
              :aria-pressed="canManage() ? undefined : selected === slot" :aria-haspopup="canManage() ? 'dialog' : undefined"
              :aria-label="t.templates.editSlot(slot, shown(slot))" @click="pick(slot, $event)"
            >
              <span class="tile-icon" aria-hidden="true"><QuickIcon :kind="slot" :icon="draft[slot].icon" :size="24" /></span>
              <span class="tile-text" aria-hidden="true">{{ shown(slot) }}</span>
            </button>
          </div>
          <span class="sos-bar" aria-hidden="true">{{ t.templates.sosOnPhone }}</span>
        </div>
      </section>
      <section class="week" :aria-labelledby="`week-${childId}`">
        <div class="week-head"><h2 :id="`week-${childId}`" class="week-title">{{ t.templates.thisWeek }}</h2><span class="week-count">{{ t.templates.sends(weekTotal) }}</span></div>
        <div v-for="slot in QUICK_SLOTS" :key="slot" class="w-row">
          <span class="w-name">{{ shown(slot) }}</span>
          <span class="w-track" aria-hidden="true"><span class="w-fill" :style="{ width: `${((week[slot] ?? 0) / weekMax) * 100}%`, background: COLOR_STYLE[draft[slot].color].ink }" /></span>
          <span class="w-n">{{ week[slot] ?? 0 }}</span>
        </div>
      </section>
      <p v-if="!canManage()" :id="`template-${selected}`" class="readonly">{{ shown(selected) }}</p>
      <p v-if="error && !editing" class="error" role="alert">{{ error }}</p>
      <p v-if="done" class="saved" role="status">{{ t.templates.saved }}</p>
      <template v-if="canManage()">
        <button type="button" class="test" :disabled="testState === 'sending'" @click="sendTest">{{ t.templates.sendTest }}</button>
        <p v-if="testState && testState !== 'sending'" class="test-state" role="status">{{ t.templates.testResult[testState] }}</p>
      </template>
      <!-- Canvas, board 16 : feuille du bas avec le bouton en grand, qui change à chaque lettre. -->
      <ChildSheet v-if="editing" :title="t.templates.buttonN(selected)" :subtitle="week[selected] ? t.templates.sentWeek(week[selected]) : t.templates.notSentWeek" :opener="opener" :close-disabled="busy" @close="closeSheet">
        <form ref="form" class="editor" novalidate :aria-busy="status === 'loading'" :class="{ refreshing: status === 'loading' }" @submit.prevent="save">
          <div class="big-wrap" aria-hidden="true">
            <span class="big" :style="{ background: COLOR_STYLE[cur.color].bg, color: COLOR_STYLE[cur.color].ink }">
              <span class="big-icon"><QuickIcon :kind="selected" :icon="cur.icon" :size="30" /></span>
              <span class="big-text">{{ shown(selected) }}</span>
            </span>
          </div>
          <p v-if="error" class="error" role="alert">{{ error }}</p>
          <label :for="`template-${selected}`" class="field-label">{{ t.templates.textLabel }}</label>
          <span class="input-wrap">
            <input
              :id="`template-${selected}`" v-model="draft[selected].text" class="input" type="text" :placeholder="defaultText(selected)" autocomplete="off"
              :disabled="busy || status === 'loading'" :aria-invalid="tooLong(selected) ? 'true' : undefined" :aria-describedby="`template-${selected}-help`"
            />
            <span class="counter" :class="{ bad: tooLong(selected) }" aria-hidden="true">{{ `${count}/${EDIT_MAX}` }}</span>
          </span>
          <p :id="`template-${selected}-help`" class="help-line" :class="{ bad: tooLong(selected), 'visually-hidden': !tooLong(selected) }">{{ tooLong(selected) ? t.templates.tooLong(EDIT_MAX) : t.templates.shortHint }}</p>
          <p class="field-label">{{ t.templates.icon }}</p>
          <div class="icons" role="radiogroup" :aria-label="t.templates.icon">
            <button
              v-for="ic in MESSAGE_ICONS" :key="ic" type="button" role="radio" class="ic" :class="{ on: cur.icon === ic }"
              :aria-checked="cur.icon === ic" :aria-label="t.templates.icons[ic]" :disabled="busy" @click="draft[selected].icon = ic"
            ><QuickIcon :kind="selected" :icon="ic" :size="22" /></button>
          </div>
          <p class="field-label">{{ t.templates.color }}</p>
          <div class="colors" role="radiogroup" :aria-label="t.templates.color">
            <button
              v-for="c in MESSAGE_COLORS" :key="c" type="button" role="radio" class="co" :class="{ on: cur.color === c }"
              :style="{ background: COLOR_STYLE[c].bg, borderColor: COLOR_STYLE[c].ring, color: COLOR_STYLE[c].ink }"
              :aria-checked="cur.color === c" :aria-label="t.templates.colors[c]" :disabled="busy" @click="draft[selected].color = c"
            ><AppIcon v-if="cur.color === c" name="check" :size="20" /></button>
          </div>
          <p v-if="nothing" class="help" role="status">{{ t.forms.nothingToSave }}</p>
          <AppButton class="save-btn" type="submit" block :disabled="busy">{{ t.templates.putOnPhone(childName) }}</AppButton>
          <p class="soon">{{ t.templates.soon }}</p>
        </form>
      </ChildSheet>
    </template>
  </SectionCard>
</template>

<style scoped>
/* Canvas, boards 18 et 16 (NAR-298). */
.intro {
  margin: 0 0 12px;
  color: var(--k-mute, #5b5f6b);
  font-size: 13px;
  font-weight: 700;
}
.preview {
  display: flex;
  justify-content: center;
  padding: 18px 0;
  border-radius: 24px;
  background: #e8e2d8;
}
.preview .phone {
  width: 100%;
  max-width: none;
}
.week {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 12px;
  padding: 16px;
  border-radius: 22px;
  background: var(--surface);
}
.week-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
}
.week-title {
  margin: 0;
  font-size: 17px;
  font-weight: 900;
}
.week-count {
  color: var(--k-mute, #5b5f6b);
  font-size: 13px;
  font-weight: 800;
}
.w-row {
  display: grid;
  grid-template-columns: minmax(0, 128px) minmax(0, 1fr) 24px;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  font-weight: 800;
}
.w-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.w-track {
  height: 10px;
  border-radius: 999px;
  background: var(--k-empty, #efede6);
}
.w-fill {
  display: block;
  height: 100%;
  border-radius: 999px;
  transition: width var(--duree-progression, 600ms) var(--courbe-entree, ease-out);
}
.w-n {
  text-align: right;
}
/* Canvas, boards 06 et 16 (NAR-298). */
.phone {
  display: grid;
  gap: 10px;
  max-width: 280px;
  margin: 0 auto;
  padding: 14px 12px 18px;
  border-radius: 30px;
  background: #1f2330;
}
.speaker {
  justify-self: center;
  width: 54px;
  height: 6px;
  border-radius: var(--radius-pill);
  background: #3a3f4d;
}
.phone .tiles {
  padding: 0;
  background: none;
}
.phone .tile {
  min-height: 128px;
  padding: 14px;
  border-radius: 22px;
}
.phone .tile-text {
  font-size: 15px;
}
.sos-bar {
  display: grid;
  place-items: center;
  height: 44px;
  border-radius: 16px;
  box-shadow: 0 6px 14px rgb(0 0 0 / 0.25);
  background: var(--settings-sos, var(--k-sos, #c7342b));
  color: #fff;
  font-size: 1rem;
  font-weight: 900;
  letter-spacing: 0.08em;
}
.big-wrap {
  display: flex;
  justify-content: center;
  padding: 16px;
  border-radius: 22px;
  background: #1f2330;
}
.big {
  position: relative;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  width: 180px;
  min-height: 170px;
  box-sizing: border-box;
  padding: 16px;
  border-radius: 26px;
  box-shadow: 0 1px 0 rgb(255 255 255 / 0.5) inset, 0 10px 24px rgb(0 0 0 / 0.3);
  font-size: 1.2rem;
  font-weight: 900;
  line-height: 1.15;
}
.big-text {
  overflow-wrap: anywhere;
}
.input-wrap {
  position: relative;
  display: block;
}
.input-wrap .input {
  width: 100%;
  padding-right: 64px;
}
.input-wrap .counter {
  position: absolute;
  top: 50%;
  right: 14px;
  transform: translateY(-50%);
}
.counter.bad {
  color: var(--danger);
}
.soon {
  margin: 0;
  color: var(--text-soft);
  font-size: var(--fs-small);
  font-weight: 700;
  text-align: center;
}
.test {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  min-height: 52px;
  margin-top: 12px;
  border: 0;
  border-radius: 16px;
  background: var(--k-soft-fill, #ece6df);
  color: var(--k-ink, #1f2330);
  font: inherit;
  font-size: 16px;
  font-weight: 900;
  cursor: pointer;
}
/* Maquette « Messages rapides — éditeur fusionné » (NAR-291). */
.preview,
.editor {
  padding: 16px;
  border-radius: 22px;
}
.editor {
  display: grid;
  gap: 8px;
  margin-top: 14px;
}
.preview-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10px;
}
.kicker {
  margin: 0;
  color: var(--text-soft);
  font-size: 0.8rem;
  font-weight: 900;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}
.touch {
  color: var(--journal-green);
  font-size: 0.8rem;
  font-weight: 800;
}
.tiles {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.tile {
  position: relative;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 8px;
  min-height: 86px;
  padding: 10px;
  border: 0;
  border-radius: 16px;
  font: inherit;
  text-align: left;
  cursor: pointer;
  box-shadow: 0 1px 0 rgb(255 255 255 / 0.5) inset, 0 6px 14px rgb(0 0 0 / 0.25);
  transition: transform 0.12s ease;
}
/* Reflet doux en haut à gauche : la couleur vient du style en ligne, le reflet par-dessus. */
.tile::before,
.big::before {
  position: absolute;
  inset: 0;
  background: radial-gradient(120% 80% at 0% 0%, rgb(255 255 255 / 0.45), transparent 60%);
  content: '';
  pointer-events: none;
}
.tile:active {
  transform: scale(0.97);
}
.tile.on {
  outline: 3px solid #24232b;
  outline-offset: -5px;
  box-shadow: inset 0 0 0 2px var(--k-card, #fff);
}
.tile:focus-visible {
  outline: 3px solid #fff;
  outline-offset: 2px;
}
.tile-icon,
.big-icon {
  position: relative;
  display: grid;
  place-items: center;
  width: 42px;
  height: 42px;
  border-radius: 50%;
  background: rgb(255 255 255 / 0.65);
}
.big-icon {
  width: 52px;
  height: 52px;
}
.tile-text,
.big-text {
  position: relative;
}
.tile-icon :deep(svg),
.ic :deep(svg),
.co :deep(svg),
.test :deep(svg) {
  color: inherit;
}
.tile-text {
  display: -webkit-box;
  overflow: hidden;
  font-size: 13px;
  font-weight: 900;
  line-height: 1.2;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}
.ed-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
}
.ed-title {
  margin: 0;
  font-size: 1.2rem;
  font-weight: 900;
}
.ed-count {
  color: var(--text-soft);
  font-size: 0.85rem;
  font-weight: 800;
}
.field-label {
  margin: 8px 0 0;
  font-size: 0.92rem;
  font-weight: 900;
}
.input {
  width: 100%;
  min-height: 54px;
  border: 2px solid var(--k-line, #ddd6cb);
  border-radius: 14px;
  background: var(--k-bg, #faf8f3);
  font-size: 1.05rem;
  font-weight: 800;
}
.input::placeholder {
  color: var(--text);
  font-style: normal;
  opacity: 1;
}
.help-line {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  margin: 0;
  color: var(--text-soft);
  font-size: 0.8rem;
  font-weight: 600;
}
.help-line.bad {
  color: var(--danger);
}
.counter {
  flex: none;
  font-weight: 800;
}
.icons {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
}
.icons .ic {
  width: 100%;
  height: 52px;
}
.ic {
  display: grid;
  flex: none;
  place-items: center;
  width: 48px;
  height: 48px;
  border: 2px solid var(--k-line, #ddd6cb);
  border-radius: 14px;
  background: var(--k-bg, #faf8f3);
  color: var(--text);
  cursor: pointer;
}
.ic.on {
  border: 3px solid var(--journal-green);
  background: var(--k-card, #fff);
  color: var(--journal-green);
}
.colors {
  display: flex;
  justify-content: space-between;
  gap: 8px;
}
.co {
  display: grid;
  place-items: center;
  width: 48px;
  height: 48px;
  border: 2px solid;
  border-radius: 50%;
  cursor: pointer;
}
.co.on {
  box-shadow: 0 0 0 2px var(--surface), 0 0 0 4px currentColor;
}
.ic:focus-visible,
.co:focus-visible,
.test:focus-visible {
  outline: var(--focus-ring);
  outline-offset: var(--focus-offset);
}
.test-state {
  margin: 0;
  color: var(--text-soft);
  font-size: 0.85rem;
}
.readonly {
  margin: 0;
  font-weight: 800;
}
.saved {
  margin: 0;
  color: var(--journal-green);
  font-weight: 700;
}
.error {
  margin: 0;
  color: var(--danger);
  font-weight: 700;
}
.cancel-btn {
  border: none;
  background: var(--k-soft-fill, #ece6df);
  color: var(--text-soft);
  font-weight: 900;
}
.save-btn {
  margin-top: 20px;
  border-radius: 16px;
  background: var(--journal-green);
  font-weight: 900;
}
.save-btn.idle {
  background: #c6dccd;
  color: #5b7a66;
}
.refreshing {
  opacity: 0.6;
}
</style>
