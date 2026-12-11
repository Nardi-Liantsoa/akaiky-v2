<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { addContact, removeContact, updateContact, type ContactInput } from '../../api/contacts'
import { loadToHandle } from '../../store/toHandle'
import { ApiError } from '../../api/http'
import LoadError from '../../components/family/LoadError.vue'
import ColorPicker from '../../components/parent/ColorPicker.vue'
import { useConfirm } from '../../composables/useConfirm'
import { useT } from '../../composables/useT'
import { leastUsedColor, type AvatarColor } from '../../lib/avatar'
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
import FormBar from '../../components/ui/FormBar.vue'
import PhoneField from '../../components/ui/PhoneField.vue'
import StatusBlock from '../../components/ui/StatusBlock.vue'

const t = useT()
const route = useRoute()
const router = useRouter()
const childId = computed(() => String(route.params.childId))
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
watch([childId, id], () => { filledFor = null; name.value = ''; phone.value = prefilled(); color.value = null; suggested.value = null; memberUserId.value = null; confirming.close(); error.value = ''; nameError.value = ''; phoneError.value = '' }, { immediate: true })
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
// Ordre d'appel du contact (PDF page 4) : comme la cascade du SOS, parents d'abord puis les autres, dans l'ordre.
const isParent = (c: { memberRole: string | null }) => c.memberRole === 'owner' || c.memberRole === 'manager'
const cascade = computed(() => [...contacts.items.filter(isParent), ...contacts.items.filter((c) => !isParent(c))])
const rank = computed(() => (existing.value ? cascade.value.findIndex((c) => c.id === existing.value!.id) + 1 : 0))
const orderText = computed(() => {
  if (!existing.value) return ''
  const others = cascade.value.filter((c) => c.id !== existing.value!.id).map((c) => c.name)
  const and = (list: string[]) => (list.length > 1 ? `${list.slice(0, -1).join(', ')} ${t.value.contacts.and} ${list.at(-1)}` : list[0] ?? '')
  return rank.value === 1 ? t.value.contacts.orderFirst(and(others)) : t.value.contacts.orderAfter(and(cascade.value.slice(0, rank.value - 1).map((c) => c.name)))
})

async function save() {
  if (busy.value) return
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
    if (id.value) { if (Object.keys(input).length) await updateContact(id.value, input) }
    else await addContact(childId.value, input as ContactInput)
    // Numéro peut-être « à traiter » sur l'accueil et l'onglet Journal : relu.
    void loadToHandle()
    // Réglages relit la liste à son arrivée : pas de relecture ici.
    await back()
  } catch (e) {
    error.value = contactErrorText(e, t.value)
    if (e instanceof ApiError && (e.code === 'contact_not_found' || e.code === 'family_role')) {
      void loadContacts(childId.value, true)
      if (e.code === 'family_role') void loadFamily(true)
    }
  } finally {
    busy.value = false
  }
}

async function remove() {
  const target = confirming.target.value
  if (!target || busy.value) return
  busy.value = true
  error.value = ''
  try {
    await removeContact(target)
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
      :title="!id ? t.contacts.addTitle : existing ? t.contacts.editTitle(existing.name) : t.contacts.title"
      :subtitle="child ? (id ? t.contacts.editSubtitle(child.firstName) : ready && contacts.items.length < contacts.max ? t.contacts.addSubtitle(contacts.items.length + 1, child.firstName, contacts.max) : undefined) : undefined"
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
    <template v-else>
      <!-- Canvas, board 19 (NAR-297) : l'appel tel que l'enfant le verra, mis à jour pendant la saisie. -->
      <section class="call-preview" aria-hidden="true">
        <ChildAvatar :name="name.trim() || '?'" :color="color ?? 'orange'" :size="52" />
        <span class="cp-text"><span class="cp-kicker">{{ t.contacts.onPhoneOf(child.firstName) }}</span><strong>{{ t.contacts.calling(name.trim() || t.contacts.namePlaceholder) }}</strong></span>
        <span class="cp-call"><AppIcon name="phone" :size="20" /></span>
      </section>
      <form id="contact-form" ref="form" class="card" novalidate @submit.prevent="save">
        <p v-if="error" class="error" role="alert">{{ error }}</p>
        <FormField id="contact-name" :label="t.contacts.nameOnPhone" :help="!id && child ? t.contacts.nameHelp(child.firstName) : ''" :error="nameError" v-slot="{ control }">
          <input v-bind="control" v-model="name" class="input" autocomplete="off" required :placeholder="t.contacts.namePlaceholder" data-selectable />
        </FormField>
        <div v-if="!id" class="name-chips">
          <button v-for="n in t.contacts.namePresets" :key="n" type="button" class="name-chip" :class="{ on: name.trim() === n }" @click="name = n">{{ n }}</button>
        </div>
        <FormField id="contact-phone" :label="t.contacts.phone" :error="phoneError" v-slot="{ control }">
          <PhoneField v-bind="control" v-model="phone" :country="contacts.country" required />
        </FormField>
        <FormField id="contact-member" :label="t.contacts.memberLink" v-slot="{ control }">
          <select v-bind="control" v-model="memberUserId" class="input">
            <option :value="null">{{ t.contacts.noMember }}</option>
            <option v-for="m in family.data?.members ?? []" :key="m.userId" :value="m.userId">{{ m.name }} · {{ t.family.roles[m.role] }}</option>
          </select>
        </FormField>
        <ColorPicker v-model="color" name="contact-color" :legend="t.contacts.color" :avatar="name" />
      </form>
      <p v-if="!id" class="consequence">{{ t.contacts.consequence(contacts.items.length + 1, linkedParent) }}</p>
      <!-- Ordre d'appel en cas de SOS (PDF page 4). -->
      <section v-if="existing" class="card order">
        <span class="order-text"><strong>{{ t.contacts.orderTitle }}</strong><span>{{ orderText }}</span></span>
        <span class="rank-badge">{{ t.contacts.rank(rank) }}</span>
      </section>
      <button v-if="existing" type="button" class="remove-link" :disabled="busy" @click="confirming.ask(existing.id, $event)"><AppIcon name="trash" :size="18" />{{ t.contacts.remove }}</button>
      <FormBar>
        <template #cancel><AppButton variant="ghost" :disabled="busy" @click="back">{{ t.contacts.cancel }}</AppButton></template>
        <AppButton type="submit" form="contact-form" :disabled="busy">{{ id ? t.contacts.save : t.contacts.addShort }}</AppButton>
      </FormBar>
      <ConfirmSheet
        v-if="existing && confirming.target.value === existing.id" id="contact-remove" confirm-icon="trash" :title="t.contacts.removeTitle(existing.name, child?.firstName ?? '')"
        :items="t.contacts.removeItems(child?.firstName ?? '', nextAfter?.name ?? null, existing.position)" :confirm="t.contacts.confirmRemove(existing.name)" :cancel="t.contacts.keep" :busy="busy" :opener="confirming.opener.value"
        @close="confirming.close()" @confirm="remove"
      />
    </template>
  </section>
</template>

<style scoped>
/* Canvas, board 19 (NAR-297). */
.call-preview {
  display: flex;
  align-items: center;
  gap: 14px;
  margin-bottom: var(--space-3);
  padding: 16px;
  border-radius: 22px;
  background: #1f2330;
  color: #fff;
}
.cp-text {
  display: grid;
  flex: 1 1 auto;
  min-width: 0;
}
.cp-kicker {
  color: #b9bfcc;
  font-size: 0.75rem;
  font-weight: 800;
}
.cp-text strong {
  overflow: hidden;
  font-size: 1.15rem;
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
.name-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin: -4px 0 var(--space-3);
}
.name-chip {
  min-height: 40px;
  padding: 0 14px;
  border: 0;
  border-radius: var(--radius-pill);
  background: var(--surface-muted);
  color: var(--text);
  font: inherit;
  font-weight: 800;
  cursor: pointer;
}
.name-chip.on {
  background: var(--accent);
  color: var(--accent-ink, #fff);
}
.consequence {
  margin: var(--space-3) 0 0;
  color: var(--text-soft);
  font-size: var(--fs-small);
  font-weight: 700;
  text-align: center;
}
.over {
  /* Sous l'en-tête de page : à quel enfant appartient ce contact. */
  margin: calc(-1 * var(--space-3)) 0 var(--space-4);
  text-align: center;
  color: var(--text-soft);
  font-weight: 700;
}
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.order {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  margin-top: var(--space-3);
  padding: var(--space-3) var(--space-4);
}
.order-text {
  display: flex;
  flex: 1;
  flex-direction: column;
}
.order-text span {
  color: var(--text-soft);
  font-size: var(--fs-small);
}
.rank-badge {
  padding: 6px 12px;
  border-radius: var(--radius-sm);
  background: var(--tint-mint);
  color: var(--call);
  font-weight: 900;
}
.remove-link {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: var(--tap);
  margin-top: var(--space-3);
  padding: 0 var(--space-1);
  border: 0;
  background: none;
  color: var(--danger);
  font: inherit;
  font-weight: 800;
  cursor: pointer;
}
.remove-link:focus-visible {
  outline: var(--focus-ring);
}
</style>
