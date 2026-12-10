<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { addContact } from '../../api/contacts'
import { useT } from '../../composables/useT'
import { contactErrorText } from '../../lib/contactErrors'
import { formatClock } from '../../lib/format'
import { length } from '../../lib/formErrors'
import { formatPhone } from '../../lib/phone'
import { contacts, loadContacts } from '../../store/contacts'
import ChildSheet from '../parent/ChildSheet.vue'
import AppButton from '../ui/AppButton.vue'
import AppIcon from '../ui/AppIcon.vue'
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
      <p class="tried"><AppIcon name="blocked" :size="20" /><span><strong class="number">{{ formatPhone(phone) }}</strong> {{ tried }}</span></p>
      <!-- Liste illisible : dit, avec un nouvel essai (sans elle, ni rang ni plafond connus). -->
      <p v-if="failed" class="error" role="alert">{{ t.parent.log.allow.loadError }} <button type="button" class="retry" @click="loadContacts(childId, true)">{{ t.errors.retry }}</button></p>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <p v-if="full" class="error" role="alert">{{ t.parent.log.allow.full(contacts.max) }}</p>
      <template v-else>
        <FormField id="allow-name" :label="t.parent.log.allow.name(childName)" :help="t.parent.log.allow.nameHelp(childName)" :error="nameError" v-slot="{ control }">
          <input v-bind="control" v-model="name" class="input" autocomplete="off" required data-selectable />
        </FormField>
        <p v-if="ready" class="rank">{{ t.parent.log.allow.rank(rank, contacts.max) }}</p>
      </template>
      <div class="actions">
        <AppButton variant="ghost" type="button" :disabled="busy" @click="emit('close')">{{ t.parent.log.allow.cancel }}</AppButton>
        <AppButton v-if="!full" type="submit" :disabled="busy || !ready"><AppIcon name="check" :size="20" />{{ t.parent.log.allow.confirm }}</AppButton>
        <RouterLink v-else class="btn" :to="{ name: 'reglages-contacts' }" @click="emit('close')">{{ t.parent.log.allow.manage }}</RouterLink>
      </div>
    </form>
  </ChildSheet>
</template>

<style scoped>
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
