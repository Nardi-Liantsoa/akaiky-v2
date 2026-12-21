<script setup lang="ts">
import { hasSchoolPlage } from '../../lib/schoolPlage'
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { markAdded } from '../../lib/contactPop'
import { addContact, removeContact, reorderContacts, updateContact, type ContactInput } from '../../api/contacts'
import { afterSave, type RowChange } from '../../composables/useConfigSync'
import { isNetworkFailure, keepForLater, sendPending, usePendingWrite } from '../../composables/usePendingWrite'
import { loadToHandle } from '../../store/toHandle'
import { ApiError } from '../../api/http'
import LoadError from '../../components/family/LoadError.vue'
import { useConfirm } from '../../composables/useConfirm'
import { useT } from '../../composables/useT'
import { AVATAR_COLORS, colorToken, leastUsedColor, type AvatarColor } from '../../lib/avatar'
import { getJournal, getUsage } from '../../api/journal'
import ChildSheet from '../../components/parent/ChildSheet.vue'
import { formatClock } from '../../lib/format'
import { contactErrorText } from '../../lib/contactErrors'
import { focusFirstInvalid, length } from '../../lib/formErrors'
import { backTo } from '../../lib/navigation'
import { DIAL, formatPhone, isE164, samePhone, typedDigits } from '../../lib/phone'
import { children, loadChildren, selectChild } from '../../store/children'
import { contacts, loadContacts } from '../../store/contacts'
import { canManage, family, loadFamily } from '../../store/family'
import AppButton from '../../components/ui/AppButton.vue'
import AppIcon from '../../components/ui/AppIcon.vue'
import PageHeader from '../../components/ui/PageHeader.vue'
import ChildAvatar from '../../components/parent/ChildAvatar.vue'
import ConfirmSheet from '../../components/ui/ConfirmSheet.vue'
import FormField from '../../components/ui/FormField.vue'
import PhoneField from '../../components/ui/PhoneField.vue'
import StatusBlock from '../../components/ui/StatusBlock.vue'

const t = useT()
const route = useRoute()
const router = useRouter()
const school = ref(false)
const childId = computed(() => String(route.params.childId))
watch(childId, async (id) => { school.value = false; const yes = await hasSchoolPlage(id, t.value); if (id === childId.value) school.value = yes }, { immediate: true })
const id = computed(() => (typeof route.params.id === 'string' ? route.params.id : null))
const child = computed(() => children.items.find((c) => c.id === childId.value) ?? null)
const existing = computed(() => (id.value && contacts.childId === childId.value ? contacts.items.find((c) => c.id === id.value) ?? null : null))
// Contact qui prendra sa place s'il est retiré (maquette page 37 : « Mamie passera en 2e position »).
const nextAfter = computed(() => (existing.value ? contacts.items.find((c) => c.position === existing.value!.position + 1) ?? null : null))
const name = ref('')
const phone = ref('')
const color = ref<AvatarColor | null>(null)
// Couleur proposée à l'ajout (NAR-222) : envoyée seulement si la personne en choisit une autre,
// sinon le serveur choisit sous son verrou, sur les contacts réels.
const suggested = ref<AvatarColor | null>(null)
const memberUserId = ref<string | null>(null)
// Contact relié à un parent (owner, manager) : il peut appeler pendant une plage horaire (NAR-176).
const linkedParent = computed(() => { const m = family.data?.members.find((x) => x.userId === memberUserId.value); return m?.role === 'owner' || m?.role === 'manager' })
const busy = ref(false)
const error = ref('')
// Retrait confirmé par la feuille commune (NAR-184) : rien ne part avant « Confirmer ».
const confirming = useConfirm<string>()

const allowed = computed(() => family.status === 'ready' && canManage())
const ready = computed(() => children.status === 'ready' && contacts.status === 'ready' && contacts.childId === childId.value)
const nameValid = computed(() => { const n = length(name.value); return n >= 1 && n <= 40 })
// Chiffres tapés, sans l'indicatif que le champ ajoute (NAR-268).
const phoneValid = computed(() => typedDigits(phone.value, DIAL[contacts.country]) >= 6)
// Erreurs des champs, montrées à l'envoi (NAR-222) ; chacune s'efface dès que son champ redevient valable.
const nameError = ref('')
const phoneError = ref('')
const form = ref<HTMLFormElement | null>(null)
watch(name, () => { if (nameError.value && nameValid.value) nameError.value = '' })
watch(phone, () => { if (phoneError.value && phoneValid.value) phoneError.value = '' })

onMounted(() => { void loadFamily() })
// Rejoué aussi quand l'adresse change d'enfant (même composant réutilisé).
watch(() => [family.status, family.data?.role, childId.value] as const, ([s]) => {
  if (s !== 'ready') return
  if (!canManage()) { void router.replace({ name: 'reglages-contacts' }); return }
  void loadChildren()
  void loadContacts(childId.value)
}, { immediate: true })
const childGone = computed(() => contacts.error instanceof ApiError && contacts.error.code === 'child_not_found')

// Rempli une fois par adresse ; changer d'adresse repart de zéro.
let filledFor: string | null = null
// Ajout depuis un appel bloqué du journal (« Autoriser », NAR-152) : numéro pré-rempli,
// lu dans l'adresse et vérifié (E.164 seulement) ; le serveur le valide de toute façon.
const prefilled = () => {
  const q = route.query.phone
  return !id.value && isE164(q) ? formatPhone(q) : ''
}
// Ajout depuis « Commencez par la famille » (NAR-311) : nom et membre lié lus dans l'adresse et vérifiés
// (uuid, 40 caractères au plus) ; le numéro reste à saisir. Le serveur valide le lien de toute façon.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const prefilledMember = () => { const q = route.query.member; return !id.value && typeof q === 'string' && UUID.test(q) ? q.toLowerCase() : null }
const prefilledName = () => { const q = route.query.name; return !id.value && typeof q === 'string' && length(q.trim()) <= 40 ? q.trim() : '' }
watch([childId, id], () => { filledFor = null; name.value = prefilledName(); phone.value = prefilled(); color.value = null; suggested.value = null; memberUserId.value = prefilledMember(); confirming.close(); error.value = ''; nameError.value = ''; phoneError.value = '' }, { immediate: true })
watch(existing, (c) => {
  if (c && c.id !== filledFor) {
    filledFor = c.id
    name.value = c.name
    // Forme lisible (+261 34 12 345 67), comme dans la liste (NAR-207).
    phone.value = formatPhone(c.phone)
    color.value = c.avatarColor
    memberUserId.value = c.memberUserId
  }
}, { immediate: true })

// Ajout : couleur proposée d'office, la moins portée par les contacts de l'enfant (NAR-222).
watch(() => [id.value, ready.value, color.value] as const, ([contactId, isReady, c]) => {
  if (!contactId && isReady && c === null) color.value = suggested.value = leastUsedColor(contacts.items.map((x) => x.avatarColor))
}, { immediate: true })

// Retour sur la section Contacts de l'enfant de l'adresse, même s'il n'était pas celui
// affiché (NAR-185) : retour dans l'historique si l'on en vient, sinon elle remplace la fiche.
const pickChild = () => selectChild(childId.value)
const back = () => { pickChild(); return backTo(router, { name: 'reglages-contacts' }) }

// Fiche du contact (canvas, board 20) : chaque réglage s'ouvre à part dans une feuille.
type Field = 'name' | 'phone' | 'color' | 'member'
const editingField = ref<Field | null>(null)
const fieldOpener = ref<HTMLElement | null>(null)
function openField(f: Field, e: Event) { fieldOpener.value = e.currentTarget as HTMLElement; error.value = ''; editingField.value = f }
function closeField() {
  editingField.value = null
  const c = existing.value
  if (c) { name.value = c.name; phone.value = formatPhone(c.phone); color.value = c.avatarColor; memberUserId.value = c.memberUserId }
  nameError.value = ''; phoneError.value = ''
}
const memberOf = (userId: string | null) => family.data?.members.find((m) => m.userId === userId) ?? null
// Appels de la semaine et dernier appel, depuis le journal (déjà en base).
const week = ref<{ count: number, last: string | null }>({ count: 0, last: null })
watch(() => [childId.value, id.value] as const, async ([cid, contactId]) => {
  week.value = { count: 0, last: null }
  if (!contactId) return
  // Appels sur 7 jours : comptés par le serveur (NAR-299) ; dernier appel : le plus récent du journal.
  const [usage, page] = await Promise.all([getUsage(cid).catch(() => null), getJournal(cid, { kind: 'calls', limit: 100 }).catch(() => null)])
  if (id.value !== contactId) return
  const last = page?.items.find((i) => (i.kind === 'call_in' || i.kind === 'call_out') && i.contactId === contactId)?.at ?? null
  week.value = { count: usage?.calls.find((c) => c.contactId === contactId)?.count ?? 0, last }
}, { immediate: true })
const position = computed(() => (existing.value ? contacts.items.findIndex((c) => c.id === existing.value!.id) + 1 : contacts.items.length + 1))
const before = computed(() => (position.value > 1 ? contacts.items[position.value - 2]?.name ?? '' : ''))
// Ordre d'appel depuis la fiche (retour du 12/12/2026 : la liste est masquée) : Monter / Descendre, dans le groupe du
// contact (les parents restent devant les autres, même règle que le serveur).
const isParentC = (c: { memberRole: string | null }) => c.memberRole === 'owner' || c.memberRole === 'manager'
function canStep(delta: number): boolean {
  const e = existing.value
  if (!e) return false
  const i = contacts.items.findIndex((c) => c.id === e.id), j = i + delta
  return j >= 0 && j < contacts.items.length && isParentC(contacts.items[j]) === isParentC(e)
}
async function step(delta: number) {
  const e = existing.value
  if (!e || busy.value || !canStep(delta)) return
  const ids = contacts.items.map((c) => c.id)
  const i = ids.indexOf(e.id)
  ;[ids[i], ids[i + delta]] = [ids[i + delta], ids[i]]
  busy.value = true
  error.value = ''
  try {
    await reorderContacts(childId.value, ids)
    afterSave(childId.value)
    await loadContacts(childId.value, true)
  } catch (err) {
    error.value = contactErrorText(err, t.value)
  } finally {
    busy.value = false
  }
}
const { pendingWrite } = usePendingWrite()
async function save() {
  if (busy.value) return
  // Un enregistrement de cet enfant attend le réseau : il part d'abord, dans l'ordre où il a été fait (plafond
  // de 6, numéro déjà pris : le serveur juge dans le bon ordre).
  if (pendingWrite.pending?.childId === childId.value) await sendPending()
  nameError.value = nameValid.value ? '' : length(name.value) ? t.value.forms.tooLong(40) : t.value.forms.contactName
  phoneError.value = phoneValid.value ? '' : phone.value.trim() ? t.value.contacts.invalidPhone : t.value.forms.phone
  if (nameError.value || phoneError.value) { await focusFirstInvalid(form.value); return }
  busy.value = true
  error.value = ''
  // Membre lié envoyé seulement s'il a changé : un lien devenu caduc (membre parti)
  // ne fait pas échouer la modification d'un autre champ.
  // En modification, seuls les champs changés partent : un enregistrement sans
  // changement n'écrit rien, et ne défait pas la modification d'un autre gestionnaire.
  const before = existing.value
  const changed = <T,>(now: T, was: T | undefined) => !before || now !== was
  const nameNow = name.value.trim(), phoneNow = phone.value.trim()
  const input: Partial<ContactInput> = {
    ...(changed(nameNow, before?.name) ? { name: nameNow } : {}),
    ...(!before || !samePhone(phoneNow, before.phone) ? { phone: phoneNow } : {}),
    ...(before ? (memberUserId.value !== before.memberUserId ? { memberUserId: memberUserId.value } : {}) : (memberUserId.value !== null ? { memberUserId: memberUserId.value } : {})),
    ...(color.value && changed(color.value, before?.avatarColor) && (before || color.value !== suggested.value) ? { avatarColor: color.value } : {})
  }
  try {
    if (id.value) {
      if (Object.keys(input).length) {
        await updateContact(id.value, input)
        // Ligne modifiée dans Contacts : liseré vert et « Nom modifié à l'instant » (NAR-311).
        const keys = Object.keys(input)
        afterSave(childId.value, { id: id.value, change: keys.length === 1 && keys[0] === 'name' ? 'name' : keys.length === 1 && keys[0] === 'phone' ? 'phone' : 'other' })
      }
      void loadToHandle()
      // Fiche : on y reste, la feuille se referme sur la valeur enregistrée.
      await loadContacts(childId.value, true)
      editingField.value = null
      return
    }
    const created = await addContact(childId.value, input as ContactInput)
    markAdded(created.id)
    afterSave(childId.value, { id: created.id, change: 'added' })
    // Numéro peut-être « à traiter » sur l'accueil et l'onglet Journal : relu.
    void loadToHandle()
    // Réglages relit la liste à son arrivée : pas de relecture ici.
    await back()
  } catch (e) {
    // Sans Internet (NAR-354) : gardé en mémoire, envoyé seul au retour du réseau ; la pastille du bas le dit.
    if (isNetworkFailure(e) && keepOffline(id.value, input, nameNow || before?.name || '')) {
      // Fiche : les champs reprennent la valeur enregistrée (rien ne l'est encore), jamais renvoyée plus tard.
      if (id.value) { closeField(); return }
      await back()
      return
    }
    error.value = contactErrorText(e, t.value)
    if (e instanceof ApiError && (e.code === 'contact_not_found' || e.code === 'family_role')) {
      void loadContacts(childId.value, true)
      if (e.code === 'family_role') void loadFamily(true)
    }
  } finally {
    busy.value = false
  }
}

// Enregistrement de la fiche gardé pour le retour du réseau. Enfant et contact figés ici : l'écran a pu changer
// d'ici là. Liste relue seulement si c'est encore celle de cet enfant.
function keepOffline(contactId: string | null, input: Partial<ContactInput>, contactName: string): boolean {
  const child = childId.value
  const label = t.value.sync.contact(contactName)
  const keys = Object.keys(input)
  const change: RowChange = keys.length === 1 && keys[0] === 'name' ? 'name' : keys.length === 1 && keys[0] === 'phone' ? 'phone' : 'other'
  const reload = () => { if (contacts.childId === child) void loadContacts(child, true) }
  return keepForLater({
    childId: child,
    label,
    errorText: (err) => contactErrorText(err, t.value),
    send: contactId
      ? async () => {
        await updateContact(contactId, input)
        afterSave(child, { id: contactId, change }, label)
        reload()
      }
      : async () => {
        let created
        try {
          created = await addContact(child, input as ContactInput)
        } catch (err) {
          // Ajout arrivé au serveur mais réponse perdue (réseau coupé au retour) : le numéro est « déjà pris » par ce
          // même ajout. Compté comme parti si la liste relue a bien ce contact (même nom), sinon le refus est montré.
          if (err instanceof ApiError && err.code === 'duplicate_phone' && contacts.childId === child) {
            await loadContacts(child, true)
            if (contacts.items.some((c) => c.name === input.name)) { afterSave(child, undefined, label); return }
          }
          throw err
        }
        markAdded(created.id)
        afterSave(child, { id: created.id, change: 'added' }, label)
        reload()
      }
  })
}

async function remove() {
  const target = confirming.target.value
  if (!target || busy.value) return
  busy.value = true
  error.value = ''
  try {
    await removeContact(target)
    afterSave(childId.value)
    await back()
  } catch (e) {
    error.value = contactErrorText(e, t.value)
    void loadContacts(childId.value, true)
  } finally {
    busy.value = false
    // Erreur montrée sur la page (comme pour l'enregistrement), feuille refermée.
    confirming.close()
  }
}
</script>

<template>
  <section>
    <PageHeader
      :back="{ name: 'reglages-contacts' }" :back-label="t.contacts.backLabel" :before="pickChild"
      :title="!id ? t.contacts.newTitle : existing ? existing.name : t.contacts.title"
      :subtitle="child && !id && ready && contacts.items.length < contacts.max ? t.contacts.newSubtitle(child.firstName, contacts.items.length + 1, contacts.max) : undefined"
    />
    <LoadError v-if="family.status === 'error'" />
    <p v-else-if="allowed && childGone" class="error" role="alert">{{ t.children.notFound }}</p>
    <StatusBlock
      v-else-if="allowed && (children.status === 'error' || contacts.status === 'error')" state="error"
      :text="`${t.contacts.loadError} ${contacts.status === 'error' ? contactErrorText(contacts.error, t) : ''}`"
      @retry="loadChildren(true); loadContacts(childId, true)"
    />
    <StatusBlock v-else-if="!allowed || !ready" state="loading" fill />
    <p v-else-if="!child" class="error" role="alert">{{ t.children.notFound }}</p>
    <p v-else-if="id && !existing" class="error" role="alert">{{ t.contacts.notFound }}</p>
    <!-- Canvas, board 19 (NAR-297) : nouveau contact, l'appel tel que l'enfant le verra. -->
    <template v-else-if="!id">
      <section class="call-preview" aria-hidden="true">
        <span class="cp-av"><ChildAvatar :name="name.trim() || '?'" :color="color ?? 'orange'" :size="56" /></span>
        <span class="cp-text"><span class="cp-kicker">{{ t.contacts.onPhoneOf(child.firstName) }}</span><strong>{{ t.contacts.calling(name.trim() || t.contacts.namePlaceholder) }}</strong></span>
        <span class="cp-call"><AppIcon name="phone" :size="20" /></span>
      </section>
      <form id="contact-form" ref="form" class="card fields" novalidate @submit.prevent="save">
        <p v-if="error" class="error" role="alert">{{ error }}</p>
        <FormField id="contact-name" :label="t.contacts.nameFor(child.firstName)" :error="nameError" v-slot="{ control }">
          <input v-bind="control" v-model="name" class="input" autocomplete="off" required :placeholder="t.contacts.namePlaceholder" data-selectable />
        </FormField>
        <FormField id="contact-phone" :label="t.contacts.number" :error="phoneError" v-slot="{ control }">
          <PhoneField v-bind="control" v-model="phone" :country="contacts.country" required />
        </FormField>
        <fieldset class="pills">
          <legend>{{ t.contacts.alsoIs }}</legend>
          <label class="pill" :class="{ on: memberUserId === null }"><input v-model="memberUserId" type="radio" name="contact-member" :value="null" />{{ t.contacts.nobody }}</label>
          <label v-for="m in family.data?.members ?? []" :key="m.userId" class="pill" :class="{ on: memberUserId === m.userId }"><input v-model="memberUserId" type="radio" name="contact-member" :value="m.userId" />{{ m.name }}</label>
        </fieldset>
        <fieldset class="swatches">
          <legend>{{ t.contacts.itsColor }}</legend>
          <label v-for="c in AVATAR_COLORS" :key="c" class="swatch" :class="{ on: color === c }" :style="{ background: colorToken(c) }"><input v-model="color" type="radio" name="contact-color" :value="c" :aria-label="t.children.colors[c]" /></label>
        </fieldset>
      </form>
      <p class="consequence">{{ t.contacts.consequence(contacts.items.length + 1, linkedParent, school) }}</p>
      <AppButton type="submit" form="contact-form" class="submit" :disabled="busy">{{ t.contacts.addNamed(name.trim() || t.contacts.namePlaceholder) }}</AppButton>
    </template>
    <!-- Canvas, board 20 (NAR-297) : une fiche, avec son histoire ; chaque réglage modifié à part. -->
    <template v-else-if="existing">
      <section class="card profile">
        <span class="big-av"><ChildAvatar :name="existing.name" :color="existing.avatarColor" :size="76" /></span>
        <strong class="p-name">{{ existing.name }}</strong>
        <span class="p-sub" data-selectable>{{ formatPhone(existing.phone) }}<template v-if="existing.memberRole"> · {{ t.family.roles[existing.memberRole] }}</template></span>
        <div class="stats">
          <span class="stat blue"><strong>{{ t.contacts.rankShort(position) }}</strong><span>{{ t.contacts.inSos }}</span></span>
          <span class="stat green"><strong>{{ week.count }}</strong><span>{{ t.contacts.callsWeek(week.count) }}</span></span>
          <span class="stat"><strong>{{ week.last ? formatClock(new Date(week.last)) : '—' }}</strong><span>{{ t.contacts.lastCall }}</span></span>
        </div>
      </section>
      <p v-if="error && !editingField" class="error" role="alert">{{ error }}</p>
      <section class="card rows">
        <button type="button" class="row" @click="openField('name', $event)"><span class="r-label">{{ t.contacts.nameFor(child.firstName) }}</span><span class="r-value">{{ existing.name }}</span><span class="chev" aria-hidden="true">›</span></button>
        <button type="button" class="row" @click="openField('phone', $event)"><span class="r-label">{{ t.contacts.number }}</span><span class="r-value">{{ formatPhone(existing.phone) }}</span><span class="chev" aria-hidden="true">›</span></button>
        <button type="button" class="row" @click="openField('color', $event)"><span class="r-label">{{ t.contacts.color }}</span><span class="dot" :style="{ background: colorToken(existing.avatarColor as AvatarColor) }" /><span class="chev" aria-hidden="true">›</span></button>
        <button type="button" class="row" @click="openField('member', $event)"><span class="r-label">{{ t.contacts.alsoIs }}</span><span class="r-value">{{ memberOf(existing.memberUserId)?.name ?? t.contacts.nobody }}</span><span class="chev" aria-hidden="true">›</span></button>
        <div class="row order-row">
          <span class="r-label">{{ t.contacts.sosOrder }}</span>
          <span class="r-value">{{ t.contacts.rankOf(position, contacts.items.length) }}<small>{{ before ? t.contacts.afterName(before) : t.contacts.firstCalled }}</small></span>
          <button type="button" class="step" :disabled="busy || !canStep(-1)" :aria-label="t.contacts.moveUp(existing.name)" @click="step(-1)"><AppIcon name="chevron-up" :size="22" /></button>
          <button type="button" class="step" :disabled="busy || !canStep(1)" :aria-label="t.contacts.moveDown(existing.name)" @click="step(1)"><AppIcon name="chevron-down" :size="22" /></button>
        </div>
      </section>
      <button type="button" class="remove-link" :disabled="busy" @click="confirming.ask(existing.id, $event)">{{ t.contacts.removeFrom(existing.name, child.firstName) }}</button>
      <ChildSheet v-if="editingField" :title="editingField === 'name' ? t.contacts.nameFor(child.firstName) : editingField === 'phone' ? t.contacts.number : editingField === 'color' ? t.contacts.color : t.contacts.alsoIs" :opener="fieldOpener" :close-disabled="busy" @close="closeField">
        <form id="contact-form" ref="form" class="fields" novalidate @submit.prevent="save">
          <p v-if="error" class="error" role="alert">{{ error }}</p>
          <FormField v-if="editingField === 'name'" id="contact-name" :label="t.contacts.nameFor(child.firstName)" :error="nameError" v-slot="{ control }">
            <input v-bind="control" v-model="name" class="input" autocomplete="off" required data-selectable />
          </FormField>
          <FormField v-else-if="editingField === 'phone'" id="contact-phone" :label="t.contacts.number" :error="phoneError" v-slot="{ control }">
            <PhoneField v-bind="control" v-model="phone" :country="contacts.country" required />
          </FormField>
          <fieldset v-else-if="editingField === 'color'" class="swatches">
            <legend class="visually-hidden">{{ t.contacts.color }}</legend>
            <label v-for="c in AVATAR_COLORS" :key="c" class="swatch" :class="{ on: color === c }" :style="{ background: colorToken(c) }"><input v-model="color" type="radio" name="contact-color" :value="c" :aria-label="t.children.colors[c]" /></label>
          </fieldset>
          <fieldset v-else class="pills">
            <legend class="visually-hidden">{{ t.contacts.alsoIs }}</legend>
            <label class="pill" :class="{ on: memberUserId === null }"><input v-model="memberUserId" type="radio" name="contact-member" :value="null" />{{ t.contacts.nobody }}</label>
            <label v-for="m in family.data?.members ?? []" :key="m.userId" class="pill" :class="{ on: memberUserId === m.userId }"><input v-model="memberUserId" type="radio" name="contact-member" :value="m.userId" />{{ m.name }}</label>
          </fieldset>
          <AppButton type="submit" class="submit" :disabled="busy">{{ t.contacts.save }}</AppButton>
        </form>
      </ChildSheet>
      <ConfirmSheet
        v-if="confirming.target.value === existing.id" id="contact-remove" confirm-icon="trash" :title="t.contacts.removeTitle(existing.name, child?.firstName ?? '')"
        :items="t.contacts.removeItems(child?.firstName ?? '', nextAfter?.name ?? null, existing.position)" :confirm="t.contacts.confirmRemove(existing.name)" :cancel="t.contacts.keep" :busy="busy" :opener="confirming.opener.value"
        @close="confirming.close()" @confirm="remove"
      />
    </template>
  </section>
</template>

<style scoped>
/* Canvas, boards 19 et 20 (NAR-297). */
.call-preview {
  display: flex;
  align-items: center;
  gap: 14px;
  margin-bottom: 12px;
  padding: 16px;
  border-radius: 22px;
  background: #1f2330;
  color: #fff;
}
.cp-av {
  flex: none;
  border-radius: 50%;
  box-shadow: 0 0 0 6px #3a2f3a;
}
.cp-text {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-width: 0;
}
.cp-kicker {
  color: #b9bfcc;
  font-size: 12px;
  font-weight: 800;
}
.cp-text strong {
  overflow: hidden;
  font-size: 20px;
  font-weight: 900;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cp-call {
  display: grid;
  flex: none;
  place-items: center;
  width: 44px;
  height: 44px;
  border-radius: 50%;
  background: #2f9e64;
}
.cp-call :deep(svg) {
  color: #fff !important;
}
.fields {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px;
  border-radius: 22px;
}
.fields :deep(label),
.fields legend {
  font-size: 14px;
  font-weight: 900;
}
fieldset {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin: 0;
  padding: 0;
  border: 0;
}
legend {
  width: 100%;
  margin-bottom: 8px;
  padding: 0;
}
.pill {
  position: relative;
  padding: 8px 12px;
  border-radius: 999px;
  background: var(--k-bg, #f6f3ee);
  font-size: 13px;
  font-weight: 800;
  cursor: pointer;
}
.pill.on {
  background: var(--k-green, #206b4a);
  color: #fff;
  font-weight: 900;
}
.pill input,
.swatch input {
  position: absolute;
  inset: 0;
  margin: 0;
  opacity: 0;
  cursor: pointer;
}
.pill:focus-within,
.swatch:focus-within {
  outline: 3px solid var(--focus, #2e6fd1);
  outline-offset: 2px;
}
.swatches {
  gap: 0;
}
.swatch {
  /* Pastille de 36 px dans une cible de 48 px. */
  position: relative;
  width: 48px;
  height: 48px;
  padding: 6px;
  border-radius: 50%;
  background-clip: content-box !important;
  box-sizing: border-box;
}
.swatch.on::after {
  content: '';
  position: absolute;
  inset: 2px;
  border: 2px solid #1f2330;
  border-radius: 50%;
}
.consequence {
  margin: 12px 0;
  color: var(--k-soft, #464a55);
  font-size: 13px;
  font-weight: 700;
  line-height: 1.4;
  text-align: center;
}
.submit {
  width: 100%;
  min-height: 54px;
}
.profile {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 20px 16px;
  border-radius: 24px;
}
.big-av {
  border-radius: 50%;
  box-shadow: 0 0 0 5px var(--surface), 0 0 0 9px var(--k-ring-blue, #c9d9f3);
}
.p-name {
  font-size: 22px;
  font-weight: 900;
}
.p-sub {
  color: var(--k-soft, #464a55);
  font-size: 14px;
  font-weight: 700;
}
.stats {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  align-self: stretch;
  margin-top: 6px;
}
.stat {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 10px 4px;
  border-radius: 14px;
  background: var(--k-bg, #f6f3ee);
  color: var(--k-soft, #464a55);
  font-size: 12px;
  font-weight: 800;
  text-align: center;
}
.stat strong {
  color: var(--k-ink, #1f2330);
  font-size: 20px;
  font-weight: 900;
}
.stat.blue {
  background: var(--k-blue-soft, #e7eefb);
}
.stat.blue,
.stat.blue strong {
  color: var(--k-blue-ink, #1f4fa3);
}
.stat.green {
  background: var(--k-green-soft, #e3f2e8);
}
.stat.green,
.stat.green strong {
  color: var(--k-green-ink, #206b4a);
}
.rows {
  display: flex;
  flex-direction: column;
  margin-top: 12px;
  padding: 4px 14px;
  border-radius: 22px;
}
.row {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  min-height: 48px;
  padding: 13px 0;
  border: 0;
  border-bottom: 1px solid var(--k-line, #efe9e1);
  background: none;
  color: var(--k-ink, #1f2330);
  font: inherit;
  text-align: left;
  text-decoration: none;
  cursor: pointer;
}
.order-row {
  cursor: default;
}
.order-row .r-value {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
}
.order-row small {
  color: var(--k-mute, #7a7468);
  font-size: 12px;
  font-weight: 700;
}
.step {
  display: grid;
  flex: none;
  place-items: center;
  width: 44px;
  height: 44px;
  border: 0;
  border-radius: 12px;
  background: var(--surface-muted, #f3efe8);
  color: var(--k-ink, #1f2330);
  cursor: pointer;
}
.step:disabled {
  opacity: 0.35;
  cursor: default;
}
.row:last-child {
  border-bottom: 0;
}
.r-label {
  flex: 1 1 auto;
  font-size: 15px;
  font-weight: 900;
}
.r-value {
  color: var(--k-mute, #5b5f6b);
  font-size: 14px;
  font-weight: 700;
}
.dot {
  width: 22px;
  height: 22px;
  border-radius: 50%;
}
.chev {
  color: var(--k-faint, #8a8478);
  font-size: 18px;
  font-weight: 900;
}
.remove-link {
  display: block;
  margin: 8px auto 0;
  padding: 8px;
  border: 0;
  background: none;
  color: var(--k-red-deep-ink, #a3261b);
  font: inherit;
  font-size: 14px;
  font-weight: 900;
  cursor: pointer;
}
</style>
