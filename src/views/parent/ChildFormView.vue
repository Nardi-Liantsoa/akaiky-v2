<script setup lang="ts">
import { computed, nextTick, onMounted, ref, shallowRef, watch } from 'vue'
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute, useRouter, type RouteLocationNormalized } from 'vue-router'
import { addChild, removeChild, updateChild } from '../../api/children'
import { ApiError } from '../../api/http'
import LoadError from '../../components/family/LoadError.vue'
import ConsentCheckbox from '../../components/account/ConsentCheckbox.vue'
import { useConfirm } from '../../composables/useConfirm'
import { useT } from '../../composables/useT'
import { AVATAR_COLORS, colorToken, leastUsedColor, tintToken, type AvatarColor } from '../../lib/avatar'
import { errorText } from '../../lib/errors'
import { focusFirstInvalid, length } from '../../lib/formErrors'
import { formatPhone, samePhone } from '../../lib/phone'
import { children, dropChild, loadChildren, selectChild, upsertChild } from '../../store/children'
import { contacts } from '../../store/contacts'
import { canManage, family, loadFamily } from '../../store/family'
import AppButton from '../../components/ui/AppButton.vue'
import PageHeader from '../../components/ui/PageHeader.vue'
import ConfirmSheet from '../../components/ui/ConfirmSheet.vue'
import FormField from '../../components/ui/FormField.vue'
import PhoneField from '../../components/ui/PhoneField.vue'
import ChildAvatar from '../../components/parent/ChildAvatar.vue'
import ChildSheet from '../../components/parent/ChildSheet.vue'
import AppIcon from '../../components/ui/AppIcon.vue'
import StatusBlock from '../../components/ui/StatusBlock.vue'

const t = useT()
const route = useRoute()
// Numéro replié à l'ajout (board 25) : un lien l'ouvre ; venu de « Appeler » (?focus=phone), il est ouvert.
const showPhone = ref(route.query.focus === 'phone')
function openPhone() { showPhone.value = true; void nextTick(() => document.getElementById('child-phone')?.focus()) }
const router = useRouter()
const id = computed(() => (typeof route.params.id === 'string' ? route.params.id : null))
const existing = computed(() => (id.value ? children.items.find((c) => c.id === id.value) ?? null : null))
const name = ref('')
// Numéro de l'enfant (NAR-194), facultatif : vide = aucun numéro (null envoyé).
const phone = ref('')
// Ajout : couleur proposée d'office, la moins portée par les enfants de la famille (NAR-222,
// même règle que le serveur) ; null seulement tant que la liste n'est pas connue. Envoyée
// seulement si la personne en a choisi une autre : sinon le serveur choisit sous son verrou,
// sur les enfants réels (deux ajouts simultanés ne prennent pas la même).
const color = ref<AvatarColor | null>(null)
const suggested = ref<AvatarColor | null>(null)
const busy = ref(false)
const error = ref('')
// Retrait confirmé par la feuille commune (NAR-184) : rien ne part avant « Confirmer ».
const confirming = useConfirm<string>()
// Ajout seulement (NAR-178) : autorité parentale et journalisation acceptées.
const consent = ref(false)
const consentError = ref('')
// Erreur du prénom, montrée à l'envoi (NAR-222) ; effacée dès que la saisie redevient valable.
const nameError = ref('')
const form = ref<HTMLFormElement | null>(null)
watch(name, () => { if (nameError.value && valid.value) nameError.value = '' })

const valid = computed(() => { const n = [...name.value.trim()].length; return n >= 1 && n <= 40 })
// Formulaire montré seulement à un gestionnaire, une fois la famille connue.
const allowed = computed(() => family.status === 'ready' && canManage())

// Modifications non enregistrées (NAR-195, modification seulement) : valeurs lues au
// remplissage du formulaire, comparées à la saisie. Quitter l'écran (« ‹ Accueil », barre
// d'onglets, retour Android ou du navigateur) les fait confirmer par la feuille commune ;
// rien de changé, ou enregistrement réussi : on part sans question.
const initial = shallowRef<{ name: string, phone: string | null, color: AvatarColor | null } | null>(null)
const dirty = computed(() => {
  const base = initial.value
  if (!id.value || !base || !allowed.value || !existing.value) return false
  return name.value.trim() !== base.name || !samePhone(phone.value, base.phone) || color.value !== base.color
})
// Départ voulu (enregistré, retiré) : la garde laisse passer.
let leaving = false
// Sorties en attente de la réponse (true quitte, false reste). Une autre sortie demandée
// pendant la question (retour du navigateur) attend la même réponse : aucune n'est
// abandonnée en route, ce qui refermerait la feuille sous les yeux du parent.
const leaveWaiters: Array<(leave: boolean) => void> = []
const asking = ref(false)
function answerLeave(leave: boolean) {
  asking.value = false
  for (const answer of leaveWaiters.splice(0)) answer(leave)
}
function confirmLeave(): true | Promise<boolean> {
  if (leaving || !dirty.value) return true
  asking.value = true
  return new Promise<boolean>((resolve) => { leaveWaiters.push(resolve) })
}
onBeforeRouteLeave(() => confirmLeave())
// Même écran, autre enfant ou ajout (composant réutilisé) : même question.
onBeforeRouteUpdate((to: RouteLocationNormalized, from: RouteLocationNormalized) => (to.params.id === from.params.id ? true : confirmLeave()))

// Enfant retiré ailleurs entre-temps : il quitte aussi la liste affichée.
// Rôle retiré ailleurs (403) : la famille est relue, les actions disparaissent.
function forgetIfGone(e: unknown, childId: string | null) {
  if (childId && e instanceof ApiError && e.code === 'child_not_found') dropChild(childId)
  if (e instanceof ApiError && e.code === 'family_role') void loadFamily(true)
}

function message(e: unknown): string {
  if (e instanceof ApiError && e.code === 'too_many_children') return t.value.children.tooMany
  if (e instanceof ApiError && e.code === 'child_not_found') return t.value.children.notFound
  if (e instanceof ApiError && e.code === 'consent_required') return t.value.consent.required
  if (e instanceof ApiError && e.code === 'invalid_phone') return t.value.contacts.invalidPhone
  return errorText(e, t.value)
}

onMounted(() => { void loadFamily() })
// Enfants chargés une fois la famille connue (jamais en parallèle avec elle) ;
// un non-gestionnaire est renvoyé à l'accueil, y compris si son rôle change en route.
watch(() => [family.status, family.data?.role] as const, ([s]) => {
  if (s !== 'ready') return
  if (!canManage()) { void router.replace({ name: 'espace' }); return }
  void loadChildren()
}, { immediate: true })

// Formulaire rempli une seule fois par adresse : un rechargement de la liste
// n'écrase pas une saisie ; changer d'adresse (même composant réutilisé) repart
// de zéro et désarme la confirmation de retrait.
let filledFor: string | null = null
function reset() {
  leaving = false
  filledFor = null
  initial.value = null
  answerLeave(false)
  name.value = ''
  phone.value = ''
  color.value = null
  suggested.value = null
  confirming.close()
  error.value = ''
  consent.value = false
  consentError.value = ''
  nameError.value = ''
}
watch(id, reset)
watch(() => [id.value, children.status, color.value] as const, ([childId, status, c]) => {
  if (!childId && status === 'ready' && c === null) color.value = suggested.value = leastUsedColor(children.items.map((x) => x.avatarColor))
}, { immediate: true })
watch(existing, (c) => {
  if (c && c.id !== filledFor) {
    filledFor = c.id
    name.value = c.firstName
    // Forme lisible (+261 34 12 345 67), comme sur l'accueil (NAR-207).
    phone.value = c.phone ? formatPhone(c.phone) : ''
    color.value = c.avatarColor
    initial.value = { name: c.firstName.trim(), phone: c.phone, color: c.avatarColor }
  }
}, { immediate: true })
// Venu de « Appeler » sur une carte sans numéro (NAR-227, ?focus=phone) : le champ du numéro
// reçoit le focus une fois le formulaire affiché.
watch(() => [existing.value?.id, allowed.value] as const, async ([childId, ok]) => {
  if (!childId || !ok || route.query.focus !== 'phone') return
  await nextTick()
  document.getElementById('child-phone')?.focus()
}, { immediate: true })

// Enregistre la fiche ; true si c'est fait. stay : rester sur place (« Enregistrer et quitter » poursuit
// la sortie demandée au lieu d'aller à l'accueil).
async function save(stay = false): Promise<boolean> {
  if (busy.value) return false
  nameError.value = valid.value ? '' : length(name.value) ? t.value.forms.tooLong(40) : t.value.forms.firstName
  consentError.value = !id.value && !consent.value ? t.value.consent.required : ''
  // Consentement dans sa propre carte, hors du <form> (board 25) : la recherche part de la page.
  if (nameError.value || consentError.value) { await focusFirstInvalid(form.value?.parentElement); return false }
  busy.value = true
  error.value = ''
  try {
    // L'adresse décide : /enfant/:id modifie, /enfant/nouveau ajoute.
    // Numéro envoyé seulement s'il change : un numéro inchangé n'est pas réécrit.
    const phoneNow = phone.value.trim() || null
    const phoneChanged = !samePhone(phone.value, existing.value?.phone ?? null)
    const saved = id.value
      ? await updateChild(id.value, { firstName: name.value.trim(), ...(color.value ? { avatarColor: color.value } : {}), ...(phoneChanged ? { phone: phoneNow } : {}) })
      : await addChild(name.value.trim(), color.value && color.value !== suggested.value ? color.value : undefined, phoneNow)
    upsertChild(saved)
    selectChild(saved.id)
    if (!stay) {
      leaving = true
      await router.push({ name: 'espace' })
    }
    return true
  } catch (e) {
    error.value = message(e)
    forgetIfGone(e, id.value)
    return false
  } finally {
    busy.value = false
  }
}
// « Enregistrer avant de quitter ? » (PDF page 50) : enregistrer puis poursuivre, quitter sans, ou rester.
const leaveLead = computed(() => {
  const c = existing.value
  if (!c) return ''
  return initial.value && name.value.trim() !== initial.value.name ? t.value.children.saveFirstName(c.firstName, name.value.trim()) : t.value.children.saveFirstOther(c.firstName)
})
async function saveThenLeave() {
  // Prénom refusé : la boîte se ferme d'abord, l'erreur et le focus vont ensuite sur le champ.
  if (!valid.value) {
    answerLeave(false)
    await nextTick()
    await save(true)
    return
  }
  const ok = await save(true)
  answerLeave(ok)
}

async function remove() {
  const target = confirming.target.value
  if (!target || busy.value) return
  busy.value = true
  error.value = ''
  try {
    await removeChild(target)
    dropChild(target)
    leaving = true
    await router.push({ name: 'espace' })
  } catch (e) {
    error.value = message(e)
    forgetIfGone(e, target)
  } finally {
    busy.value = false
    // Erreur montrée sur la page (comme pour l'enregistrement), feuille refermée.
    confirming.close()
  }
}
</script>

<template>
  <section>
    <PageHeader :back="{ name: 'espace' }" :back-label="t.parent.home.backLabel" :title="!id ? t.children.newTitle : existing ? t.children.editTitle(existing.firstName) : t.children.edit" :subtitle="!id ? t.children.newSteps : undefined" />
    <LoadError v-if="family.status === 'error'" />
    <StatusBlock v-else-if="allowed && id && children.status === 'error'" state="error" :text="t.children.loadError" @retry="loadChildren(true)" />
    <!-- Un seul bloc pour la famille puis la liste des enfants : annoncé une fois. -->
    <StatusBlock v-else-if="!allowed || (id && children.status !== 'ready')" state="loading" fill />
    <p v-else-if="id && !existing" class="error" role="alert">{{ t.children.notFound }}</p>
    <template v-else>
    <!-- Canvas, boards 25 et 21 (NAR-305) : l'avatar et le fond prennent la couleur choisie, le prénom suit la saisie. -->
    <div class="preview" :style="{ background: tintToken(color ?? 'blue') }" aria-hidden="true">
      <span class="pv-av" :style="{ boxShadow: `0 0 0 5px #fff, 0 0 0 9px color-mix(in srgb, ${colorToken(color ?? 'blue')} 45%, #fff)` }"><ChildAvatar :name="name.trim() || '?'" :color="color ?? 'blue'" :size="84" /></span>
      <strong class="pv-name">{{ name.trim() || '\u00a0' }}</strong>
      <span class="pv-cap">{{ id ? t.children.cardPreview : t.children.homeCard }}</span>
    </div>
    <form id="child-form" ref="form" class="card" novalidate @submit.prevent="save()">
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <FormField id="child-name" :label="t.children.firstName" :error="nameError" v-slot="{ control }">
        <input v-bind="control" v-model="name" class="input" autocomplete="off" required data-selectable />
      </FormField>
      <!-- Même saisie que le numéro d'un contact ; formulaire réservé aux gestionnaires (allowed). -->
      <FormField v-if="id || showPhone || phone" id="child-phone" :label="t.children.phoneOptional" :help="t.children.phoneToCall" v-slot="{ control }">
        <PhoneField v-bind="control" v-model="phone" :country="contacts.country" />
      </FormField>
      <fieldset class="swatches">
        <legend>{{ t.children.itsColor }}</legend>
        <label v-for="c in AVATAR_COLORS" :key="c" class="swatch" :class="{ on: color === c }" :style="{ background: colorToken(c) }"><input v-model="color" type="radio" name="child-color" :value="c" :aria-label="t.children.colors[c]" /></label>
      </fieldset>
      <button v-if="!id && !showPhone && !phone" type="button" class="add-phone" @click="openPhone">{{ t.children.addPhoneLink }}</button>
    </form>
    <div v-if="!id" class="card consent-card"><ConsentCheckbox id="child-consent" v-model="consent" :label="t.consent.childNamed(name.trim() || t.children.thisChild)" v-model:error="consentError" /></div>

    <!-- Une seule action pleine ; « Annuler » est le retour ; retirer en lien rouge, confirmation à part. -->
    <AppButton type="submit" form="child-form" block class="submit" :disabled="busy">{{ id ? t.children.save : t.children.addNamed(name.trim() || t.children.thisChild) }}</AppButton>
    <button v-if="existing && allowed" type="button" class="remove-link" :disabled="busy" @click="confirming.ask(existing.id, $event)">{{ t.children.removeFromFamily(existing.firstName) }}</button>
    </template>
    <ConfirmSheet
      v-if="existing && confirming.target.value === existing.id" id="child-remove" :title="t.children.removeTitle(existing.firstName)"
      :items="t.children.removeItems" :confirm="t.children.confirmRemove" :busy="busy" :opener="confirming.opener.value"
      @close="confirming.close()" @confirm="remove"
    />
    <ChildSheet v-if="asking" centered alert :title="t.children.saveFirstTitle" :close-disabled="busy" @close="answerLeave(false)">
      <template #icon><span class="leave-badge" aria-hidden="true"><AppIcon name="edit" :size="24" /></span></template>
      <p class="leave-lead">{{ leaveLead }}</p>
      <div class="leave-actions">
        <AppButton block :disabled="busy" @click="saveThenLeave"><AppIcon name="check" :size="20" />{{ t.children.saveAndLeave }}</AppButton>
        <AppButton variant="ghost" block class="danger" :disabled="busy" @click="answerLeave(true)">{{ t.children.unsavedConfirm }}</AppButton>
        <button type="button" class="keep" :disabled="busy" @click="answerLeave(false)">{{ t.children.keepEditing }}</button>
      </div>
    </ChildSheet>
  </section>
</template>

<style scoped>
/* Canvas, boards 25 et 21 (NAR-305). */
.preview {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
  padding: 22px 16px;
  border-radius: 24px;
}
.pv-av {
  border-radius: 50%;
}
.pv-name {
  min-height: 1.2em;
  font-size: 24px;
  font-weight: 900;
}
.pv-cap {
  color: var(--k-mute, #5b5f6b);
  font-size: 13px;
  font-weight: 800;
}
.swatches {
  display: flex;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 4px;
  margin: 0;
  padding: 0;
  border: 0;
}
.swatches legend {
  width: 100%;
  margin-bottom: 8px;
  padding: 0;
  font-size: 14px;
  font-weight: 900;
}
.swatch {
  position: relative;
  width: 48px;
  height: 48px;
  border-radius: 50%;
  cursor: pointer;
}
.swatch input {
  position: absolute;
  inset: 0;
  margin: 0;
  opacity: 0;
  cursor: pointer;
}
.swatch.on {
  box-shadow: 0 0 0 3px var(--k-card, #fff), 0 0 0 6px #1f2330;
}
.swatch:focus-within {
  outline: 3px solid var(--focus, #2e6fd1);
  outline-offset: 6px;
}
.add-phone {
  align-self: flex-start;
  min-height: 44px;
  padding: 0;
  border: 0;
  background: none;
  color: var(--k-green-ink, #206b4a);
  font: inherit;
  font-size: 14px;
  font-weight: 900;
  cursor: pointer;
}
.consent-card {
  margin-top: 12px;
  padding: 14px;
  border-radius: 18px;
}
.submit {
  min-height: 54px;
  margin-top: 12px;
}
.remove-link {
  display: block;
  margin: 8px auto 0;
  padding: 6px;
  border: 0;
  background: none;
  color: var(--k-red-deep-ink, #a3261b);
  font: inherit;
  font-size: 14px;
  font-weight: 900;
  cursor: pointer;
}
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.preview {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-2);
  margin-bottom: var(--space-4);
  color: var(--text-soft);
  font-size: var(--fs-small);
}
.danger-card {
  display: grid;
  gap: var(--space-2);
  margin-top: var(--space-4);
  padding: var(--space-4);
  border: 1px solid color-mix(in srgb, var(--danger) 30%, transparent);
}
.danger-card h2 {
  margin: 0;
  color: var(--danger);
  font-size: var(--fs-body, 1rem);
}
.danger-card .help {
  margin: 0;
}
.danger-card .danger {
  color: var(--danger);
}
.leave-badge {
  display: grid;
  place-items: center;
  width: 52px;
  height: 52px;
  border-radius: 50%;
  background: var(--tint-peach);
  color: var(--accent-orange-deep);
}
.leave-badge :deep(svg) {
  color: inherit !important;
}
.leave-lead {
  margin: 0 0 var(--space-4);
  color: var(--text-soft);
}
.leave-actions {
  display: grid;
  gap: var(--space-2);
}
.leave-actions .danger {
  color: var(--danger);
}
.keep {
  min-height: var(--tap);
  border: 0;
  background: none;
  color: var(--accent-deep);
  font: inherit;
  font-weight: 800;
  cursor: pointer;
}
.keep:focus-visible {
  outline: var(--focus-ring);
}
</style>
