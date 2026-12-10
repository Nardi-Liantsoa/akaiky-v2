<script setup lang="ts">
import { summaryChanged } from '../../store/settingsSummary'
import { computed, ref, watch } from 'vue'
import { getTemplates, putTemplate, type MessageTemplate } from '../../api/messages'
import { useT } from '../../composables/useT'
import { errorText } from '../../lib/errors'
import { focusFirstInvalid } from '../../lib/formErrors'
import { QUICK_SLOTS, QUICK_TEXT_MAX, QUICK_TINT, textLength, type QuickSlot } from '../../lib/quickMessages'
import { canManage } from '../../store/family'
import { children } from '../../store/children'
import QuickIcon from '../messages/QuickIcon.vue'
import AppButton from '../ui/AppButton.vue'
import SectionCard from '../ui/SectionCard.vue'
import StatusBlock from '../ui/StatusBlock.vue'

// Textes des 4 messages rapides d'un enfant (NAR-173). Un gestionnaire les modifie ; un
// contact les voit. Un champ vide ou « Texte par défaut » remet le texte traduit.
const props = defineProps<{ childId: string }>()
const t = useT()

const saved = ref<Record<QuickSlot, string | null>>({ 1: null, 2: null, 3: null, 4: null })
const draft = ref<Record<QuickSlot, string>>({ 1: '', 2: '', 3: '', 4: '' })
const status = ref<'loading' | 'ready' | 'error'>('loading')
// Enfant dont les textes sont en cours d'enregistrement : un seul enregistrement à la fois,
// même si l'on change d'enfant puis revient.
const savingFor = ref<string | null>(null)
const busy = computed(() => savingFor.value !== null)
// Deux erreurs distinctes, jamais affichées ensemble (comme AllowedAppsCard) : celle du
// chargement (avec « Réessayer ») l'emporte sur celle du dernier enregistrement, qui
// survit à la relecture qui le suit (NAR-188).
const loadError = ref('')
const error = ref('')
const done = ref(false)

const defaultText = (slot: QuickSlot) => t.value.child.quick.texts[slot - 1]
const clean = (v: string) => v.trim()
// Ce qui serait enregistré : null (texte par défaut, traduit sur le téléphone) quand le champ est vide.
const target = (slot: QuickSlot): string | null => clean(draft.value[slot]) || null
const changed = computed(() => QUICK_SLOTS.filter((s) => target(s) !== saved.value[s]))
const tooLong = (slot: QuickSlot) => textLength(draft.value[slot]) > QUICK_TEXT_MAX
const invalid = computed(() => QUICK_SLOTS.some(tooLong))

function apply(list: MessageTemplate[]) {
  for (const { slot, text } of list) { saved.value[slot] = text; draft.value[slot] = text ?? '' }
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
  }
}
// Autre enfant : erreur d'enregistrement effacée, textes relus.
watch(() => props.childId, (id) => { error.value = ''; void load(id) }, { immediate: true })

// Envoi sans changement (NAR-222) : le bouton reste actif et dit qu'il n'y a rien à faire.
const nothing = ref(false)
const form = ref<HTMLFormElement | null>(null)
watch(changed, () => { nothing.value = false })
async function save() {
  if (busy.value) return
  if (invalid.value) { done.value = false; nothing.value = false; await focusFirstInvalid(form.value); return }
  if (!changed.value.length) { nothing.value = true; done.value = false; return }
  const childId = props.childId
  const todo = changed.value.map((slot) => ({ slot, text: target(slot) }))
  savingFor.value = childId
  error.value = ''
  done.value = false
  try {
    // Un emplacement à la fois, jusqu'au bout même si l'on change d'enfant : ce qui est
    // enregistré reste acquis si un envoi échoue.
    for (const { slot, text } of todo) await putTemplate(childId, slot, text)
    summaryChanged()
    // Relu après coup : un chargement lancé pendant l'enregistrement (aller-retour entre
    // enfants) a pu lire l'état d'avant ; celui-ci le remplace.
    if (childId === props.childId) { await load(childId); if (childId === props.childId) done.value = true }
  } catch (e) {
    if (childId === props.childId) { error.value = errorText(e, t.value); void load(childId) }
  } finally {
    savingFor.value = null
  }
}
// Refonte (NAR-267, maquette page 28) : aperçu des 4 tuiles telles que l'enfant les voit, « Personnalisé » /
// « Rétablir » par message, barre « Annuler / Enregistrer » collée en bas.
const childName = computed(() => children.items.find((c) => c.id === props.childId)?.firstName ?? '')
const shown = (slot: QuickSlot) => clean(draft.value[slot]) || defaultText(slot)
function cancel() {
  for (const slot of QUICK_SLOTS) draft.value[slot] = saved.value[slot] ?? ''
  done.value = false
  nothing.value = false
}
function reset(slot: QuickSlot) {
  draft.value[slot] = ''
  done.value = false
}
</script>

<template>
  <SectionCard id="messages-rapides" class="templates" flat tabindex="-1" :title="t.templates.title">
    <StatusBlock v-if="status === 'error'" state="error" :text="`${t.templates.loadError} ${loadError}`" @retry="load(childId)" />
    <template v-else>
      <!-- Aperçu (maquette page 28) : les 4 tuiles du téléphone, texte en cours de saisie compris. -->
      <section class="card preview" :aria-labelledby="`preview-${childId}`">
        <h2 :id="`preview-${childId}`" class="kicker">{{ t.templates.preview(childName) }}</h2>
        <ul class="tiles" aria-hidden="true">
          <li v-for="slot in QUICK_SLOTS" :key="slot" class="tile" :style="{ background: QUICK_TINT[slot] }">
            <QuickIcon :kind="slot" :size="18" />
            <span>{{ shown(slot) }}</span>
          </li>
        </ul>
      </section>
      <form ref="form" novalidate :aria-busy="status === 'loading'" :class="{ refreshing: status === 'loading' }" @submit.prevent="save">
        <p v-if="error" class="error" role="alert">{{ error }}</p>
        <ul class="card slots">
          <li v-for="slot in QUICK_SLOTS" :key="slot" class="slot">
            <span class="icon" :style="{ background: QUICK_TINT[slot] }"><QuickIcon :kind="slot" :size="24" /></span>
            <div class="field">
              <div class="field-head">
                <label :id="`template-${slot}-label`" :for="`template-${slot}`" class="label">{{ t.templates.label(slot) }}</label>
                <template v-if="canManage() && clean(draft[slot])">
                  <span class="custom">{{ t.templates.custom }}</span>
                  <button type="button" class="restore" :aria-label="t.templates.restoreLabel" :aria-describedby="`template-${slot}-label`" :disabled="busy" @click="reset(slot)">{{ t.templates.restore }}</button>
                </template>
              </div>
              <input
                v-if="canManage()" :id="`template-${slot}`" v-model="draft[slot]" class="input" type="text"
                :placeholder="defaultText(slot)" autocomplete="off" :disabled="busy || status === 'loading'"
                :aria-invalid="tooLong(slot) ? 'true' : undefined" :aria-describedby="tooLong(slot) ? `template-${slot}-error` : undefined"
              />
              <p v-else :id="`template-${slot}`" class="readonly">{{ saved[slot] ?? defaultText(slot) }}</p>
              <p v-if="canManage() && tooLong(slot)" :id="`template-${slot}-error`" class="field-error">{{ t.templates.invalid }}</p>
            </div>
          </li>
        </ul>
        <p v-if="done" class="saved" role="status">{{ t.templates.saved }}</p>
        <p v-else-if="nothing" class="help" role="status">{{ t.forms.nothingToSave }}</p>
        <div v-if="canManage()" class="bar">
          <AppButton variant="ghost" :disabled="busy || !changed.length" @click="cancel">{{ t.templates.cancel }}</AppButton>
          <AppButton type="submit" :disabled="busy" :aria-label="t.templates.save">{{ t.templates.saveShort }}</AppButton>
        </div>
      </form>
    </template>
  </SectionCard>
</template>

<style scoped>
/* Maquette page 28 (NAR-267). */
.preview {
  padding: var(--space-4);
}
.kicker {
  margin: 0 0 var(--space-3);
  color: var(--text-soft);
  font-size: var(--fs-small);
  font-weight: 900;
  letter-spacing: 0.05em;
  text-transform: uppercase;
}
.tiles {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}
.tile {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-height: 72px;
  padding: var(--space-2);
  border-radius: var(--radius-sm);
  font-size: 0.78rem;
  font-weight: 800;
  line-height: 1.2;
  overflow: hidden;
}
.tile span {
  display: -webkit-box;
  overflow: hidden;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}
.slots {
  margin: var(--space-3) 0 0;
  padding: var(--space-2) var(--space-4);
  list-style: none;
}
.slot {
  display: flex;
  align-items: flex-end;
  gap: var(--space-3);
  padding: var(--space-3) 0;
}
.slot + .slot {
  border-top: 1px solid var(--border);
}
.icon {
  display: grid;
  flex: none;
  place-items: center;
  width: 44px;
  height: 44px;
  margin-bottom: 4px;
  border-radius: 12px;
}
.field {
  display: grid;
  flex: 1;
  gap: 6px;
  min-width: 0;
}
.field-head {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}
.label {
  flex: 1;
  font-size: var(--fs-small);
  font-weight: 800;
}
.custom {
  padding: 1px 8px;
  border-radius: var(--radius-pill);
  background: var(--tint-sky);
  color: var(--navy);
  font-size: 0.75rem;
  font-weight: 800;
}
.restore {
  min-height: 32px;
  padding: 0 4px;
  border: 0;
  background: none;
  color: var(--accent-deep);
  font: inherit;
  font-size: var(--fs-small);
  font-weight: 800;
  cursor: pointer;
}
.restore:focus-visible {
  outline: var(--focus-ring);
}
.input {
  width: 100%;
}
/* Texte par défaut en encre normale (maquette page 28) : « Personnalisé » distingue un texte changé. */
.input::placeholder {
  color: var(--text);
  font-style: normal;
  opacity: 1;
}
.readonly {
  margin: 0;
  font-weight: 700;
}
.field-error {
  margin: 0;
  color: var(--danger);
  font-size: var(--fs-small);
  font-weight: 700;
}
.error {
  color: var(--danger);
  font-weight: 700;
}
.saved,
.help {
  margin: var(--space-3) 0 0;
  font-weight: 700;
}
/* Barre collée en bas, au-dessus des onglets (maquette page 28). */
.bar {
  position: sticky;
  bottom: calc(var(--tab-height) + var(--safe-bottom) + var(--space-2));
  z-index: 5;
  display: grid;
  grid-template-columns: 1fr 2fr;
  gap: var(--space-2);
  margin-top: var(--space-4);
  padding: var(--space-2) 0;
  background: var(--bg);
}
@media (min-width: 1024px) {
  .bar {
    bottom: var(--space-3);
  }
}
.refreshing {
  opacity: 0.45;
  pointer-events: none;
}
</style>
