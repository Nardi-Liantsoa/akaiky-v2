<script setup lang="ts">
import { RouterLink } from 'vue-router'
import { DESKTOP, useMediaQuery } from '../../composables/useMediaQuery'
import AppIcon from '../ui/AppIcon.vue'
import { ref, watch } from 'vue'
import { inviteMember, type InviteRole } from '../../api/families'
import { useT } from '../../composables/useT'
import { familyErrorText } from '../../lib/familyErrors'
import { focusFirstInvalid } from '../../lib/formErrors'
import AppButton from '../ui/AppButton.vue'
import FormField from '../ui/FormField.vue'
import FormBar from '../ui/FormBar.vue'

const emit = defineEmits<{ sent: [email: string] }>()
const t = useT()
const desktop = useMediaQuery(DESKTOP)
const email = ref('')
const role = ref<InviteRole>('member')
const busy = ref(false)
const error = ref('')
const done = ref('')
const emailError = ref('')
const form = ref<HTMLFormElement | null>(null)
watch(email, () => { emailError.value = '' })

async function submit() {
  if (busy.value) return
  // Format vérifié ici (novalidate a retiré celui du navigateur) ; le serveur revérifie.
  const value = email.value.trim()
  if (!value || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
    emailError.value = value ? t.value.family.invalidEmail : t.value.forms.email
    await focusFirstInvalid(form.value)
    return
  }
  busy.value = true
  error.value = ''
  done.value = ''
  try {
    const invitation = await inviteMember(email.value.trim(), role.value)
    done.value = t.value.family.invited(invitation.email)
    email.value = ''
    emit('sent', invitation.email)
  } catch (e) {
    error.value = familyErrorText(e, t.value)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <!-- Page « Inviter un proche » (refonte NAR-268, PDF page 31) : adresse, rôle en choix, note, envoi en bas. -->
  <form id="invite-form" ref="form" class="invite" novalidate @submit.prevent="submit">
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <p v-if="done" class="done" role="status">{{ done }}</p>
    <div class="card block">
      <FormField id="invite-email" :label="t.family.emailLabel" :help="t.family.inviteHelp" :error="emailError" v-slot="{ control }">
        <input v-bind="control" v-model="email" class="input" type="email" autocomplete="off" required data-selectable />
      </FormField>
    </div>
    <fieldset class="roles">
      <legend class="kicker">{{ t.family.whichRole }}</legend>
      <label v-for="r in (['member', 'manager'] as const)" :key="r" class="choice" :class="{ on: role === r }">
        <input v-model="role" type="radio" name="invite-role" :value="r">
        <span><strong>{{ t.family.roles[r] }}</strong><span>{{ t.family.inviteRoleHints[r] }}</span></span>
      </label>
    </fieldset>
    <p class="note"><AppIcon name="info" :size="18" />{{ t.family.ownerOnly }}</p>
    <FormBar>
      <!-- Ordinateur (maquette web page 4) : « Annuler » à côté de l'envoi, en bas de la carte. -->
      <template v-if="desktop" #cancel><RouterLink class="btn btn-ghost" :to="{ name: 'famille' }">{{ t.family.cancel }}</RouterLink></template>
      <AppButton type="submit" :disabled="busy"><AppIcon name="navigate" :size="20" />{{ t.family.inviteSend }}</AppButton>
    </FormBar>
  </form>
</template>


<style scoped>
.invite {
  display: grid;
  gap: var(--space-3);
}
.block {
  padding: var(--space-4);
}
.kicker {
  margin-bottom: var(--space-2);
  padding: 0;
  color: var(--text-soft);
  font-size: var(--fs-small);
  font-weight: 900;
  letter-spacing: 0.05em;
  text-transform: uppercase;
}
.roles {
  display: grid;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  border: 0;
}
.choice {
  display: flex;
  align-items: flex-start;
  gap: var(--space-3);
  padding: var(--space-3);
  border: 1.5px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--surface);
  cursor: pointer;
}
.choice.on {
  border-color: var(--accent);
  background: var(--accent-soft);
}
.choice input {
  margin-top: 3px;
  accent-color: var(--accent);
}
.choice span {
  display: flex;
  flex-direction: column;
}
.choice span span {
  color: var(--text-soft);
  font-size: var(--fs-small);
}
.note {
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
.error {
  margin: 0;
  color: var(--danger);
  font-weight: 700;
}
.done {
  margin: 0;
  font-weight: 700;
}
</style>
