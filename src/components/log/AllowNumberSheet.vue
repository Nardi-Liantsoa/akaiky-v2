<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { addContact } from '../../api/contacts'
import { useT } from '../../composables/useT'
import { contactErrorText } from '../../lib/contactErrors'
import { formatClock } from '../../lib/format'
import { length } from '../../lib/formErrors'
import { formatPhone } from '../../lib/phone'
import { accentToken } from '../../lib/avatar'
import { contacts, loadContacts } from '../../store/contacts'
import ChildSheet from '../parent/ChildSheet.vue'
import AppButton from '../ui/AppButton.vue'
import FormField from '../ui/FormField.vue'

// « Autoriser ce numéro ? » (refonte NAR-266, maquette page 35) : depuis « À traiter » du journal,
// un gestionnaire ajoute le numéro qui a été bloqué aux contacts de l'enfant, avec le nom que
// l'enfant verra. Rang annoncé d'après la liste relue (« le 4e contact sur 6, appelé en dernier en
// cas de SOS ») ; liste pleine : rien à envoyer, renvoi vers Réglages. Le serveur reste juge
// (rôle, numéro, doublon, plafond).
// day : date du jour affiché quand ce n'est pas aujourd'hui (l'heure seule tromperait).
const props = defineProps<{ childId: string, childName: string, phone: string, at: string, day?: string | null, opener?: HTMLElement | null }>()
const emit = defineEmits<{ close: [], done: [] }>()
const t = useT()
const name = ref('')
const nameError = ref('')
const error = ref('')
const busy = ref(false)
const nameValid = computed(() => { const n = length(name.value); return n >= 1 && n <= 40 })
watch(name, () => { if (nameError.value && nameValid.value) nameError.value = '' })
void loadContacts(props.childId, true)
const ready = computed(() => contacts.status === 'ready' && contacts.childId === props.childId)
const failed = computed(() => contacts.status === 'error' && contacts.childId === props.childId)
const rank = computed(() => contacts.items.length + 1)
const tried = computed(() => { const time = formatClock(new Date(props.at)); return props.day ? t.value.parent.log.allow.triedOn(props.childName, props.day, time) : t.value.parent.log.allow.tried(props.childName, time) })
const full = computed(() => ready.value && contacts.items.length >= contacts.max)

async function allow() {
  if (busy.value || !ready.value || full.value) return
  if (!nameValid.value) { nameError.value = length(name.value) ? t.value.forms.tooLong(40) : t.value.forms.contactName; return }
  busy.value = true
  error.value = ''
  try {
    await addContact(props.childId, { name: name.value.trim(), phone: props.phone })
    void loadContacts(props.childId, true)
    emit('done')
  } catch (e) {
    error.value = contactErrorText(e, t.value)
    void loadContacts(props.childId, true)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <ChildSheet :title="t.parent.log.allow.title" :opener="opener" :close-disabled="busy" @close="emit('close')">
    <form class="allow" novalidate @submit.prevent="allow">
      <!-- Canvas, board 28 (NAR-308) : le numéro inconnu en tête, « C'est qui ? » et des noms en un toucher,
           la place qu'il prendra dans le cercle, refuser sans culpabiliser. -->
      <div class="who">
        <span class="q" aria-hidden="true">?</span>
        <span class="who-text"><strong class="number" data-selectable>{{ formatPhone(phone) }}</strong><span>{{ tried }}</span></span>
      </div>
      <!-- Liste illisible : dit, avec un nouvel essai (sans elle, ni rang ni plafond connus). -->
      <p v-if="failed" class="error" role="alert">{{ t.parent.log.allow.loadError }} <button type="button" class="retry" @click="loadContacts(childId, true)">{{ t.errors.retry }}</button></p>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <p v-if="full" class="error" role="alert">{{ t.parent.log.allow.full(contacts.max) }}</p>
      <template v-else>
        <FormField id="allow-name" :label="t.parent.log.allow.whoIs" :error="nameError" v-slot="{ control }">
          <input v-bind="control" v-model="name" class="input" autocomplete="off" required :placeholder="t.parent.log.allow.example" data-selectable />
        </FormField>
        <div class="chips">
          <button v-for="n in t.parent.log.allow.names" :key="n" type="button" class="chip" :class="{ on: name.trim() === n }" @click="name = n">{{ n }}</button>
        </div>
        <div v-if="ready" class="circle-line">
          <span class="faces" aria-hidden="true">
            <span v-for="c in contacts.items" :key="c.id" class="face" :style="{ background: accentToken(c.avatarColor) }" />
            <span class="face new" />
          </span>
          <span class="rank">{{ t.parent.log.allow.place(rank, contacts.max, rank === contacts.max || rank === contacts.items.length + 1) }}</span>
        </div>
      </template>
      <AppButton v-if="!full" type="submit" block class="go" :disabled="busy || !ready">{{ t.parent.log.allow.confirm }}</AppButton>
      <RouterLink v-else class="btn btn-block" :to="{ name: 'reglages-contacts' }" @click="emit('close')">{{ t.parent.log.allow.manage }}</RouterLink>
      <button type="button" class="leave" :disabled="busy" @click="emit('close')">{{ t.parent.log.allow.leaveBlocked }}</button>
    </form>
  </ChildSheet>
</template>

<style scoped>
/* Canvas, board 28 (NAR-308). */
.who {
  display: flex;
  align-items: center;
  gap: 14px;
}
.q {
  display: grid;
  flex: none;
  place-items: center;
  width: 56px;
  height: 56px;
  border-radius: 50%;
  background: var(--k-peach, #fbe3d2);
  color: var(--k-red-ink, #c2412c);
  font-size: 24px;
  font-weight: 900;
}
.who-text {
  display: flex;
  flex-direction: column;
}
.who-text strong {
  font-size: 18px;
  font-weight: 900;
}
.who-text span {
  color: var(--k-soft, #464a55);
  font-size: 13px;
  font-weight: 700;
}
.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.chip {
  min-height: 40px;
  padding: 8px 12px;
  border: 0;
  border-radius: 999px;
  background: var(--k-bg, #f6f3ee);
  color: var(--k-ink, #1f2330);
  font: inherit;
  font-size: 13px;
  font-weight: 800;
  cursor: pointer;
}
.chip.on {
  background: var(--k-green, #206b4a);
  color: #fff;
}
.circle-line {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 14px;
  border-radius: 16px;
  background: var(--k-bg, #f6f3ee);
}
.faces {
  display: flex;
  flex: none;
}
.face {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  box-shadow: 0 0 0 2px var(--k-bg, #f6f3ee);
  box-sizing: border-box;
}
.face + .face {
  margin-left: -6px;
}
.face.new {
  border: 2px dashed var(--k-green, #206b4a);
  background: var(--k-card, #fff);
}
.circle-line .rank {
  margin: 0;
  color: var(--k-soft, #464a55);
  font-size: 13px;
  font-weight: 700;
}
.go {
  min-height: 54px;
}
.leave {
  align-self: center;
  min-height: 44px;
  padding: 6px;
  border: 0;
  background: none;
  color: var(--k-mute, #5b5f6b);
  font: inherit;
  font-size: 14px;
  font-weight: 900;
  cursor: pointer;
}
.allow {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.tried {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  margin: 0;
  padding: var(--space-3);
  border-radius: var(--radius-sm);
  background: var(--tint-peach);
  color: var(--accent-orange-deep);
}
.tried :deep(svg) {
  flex: none;
  margin-top: 2px;
}
.number {
  white-space: nowrap;
}
.rank {
  margin: 0;
  color: var(--text-soft);
  font-size: var(--fs-small);
}
.error {
  margin: 0;
  color: var(--danger);
  font-weight: 700;
}
.actions {
  display: grid;
  grid-template-columns: 1fr 2fr;
  gap: var(--space-2);
}
.retry {
  padding: 0;
  border: 0;
  background: none;
  color: var(--accent-deep);
  font: inherit;
  text-decoration: underline;
  cursor: pointer;
}
.actions .btn {
  text-decoration: none;
}
</style>
