<script setup lang="ts">
import AppIcon from '../ui/AppIcon.vue'
import { computed, ref, watch } from 'vue'
import { createFamily } from '../../api/families'
import { ApiError } from '../../api/http'
import { useT } from '../../composables/useT'
import { FAMILY_NAME_MAX, familyNameValid } from '../../lib/familyName'
import { focusFirstInvalid, length } from '../../lib/formErrors'
import { errorText } from '../../lib/errors'
import { loadFamily } from '../../store/family'
import { takeNotice } from '../../store/notice'
import AppButton from '../ui/AppButton.vue'
import FormField from '../ui/FormField.vue'
import { RouterLink } from 'vue-router'
import { auth } from '../../store/auth'
import { hasSavedInvite } from '../../lib/inviteToken'

const t = useT()
// Invitation ouverte plus tôt dans cet onglet : « Ouvrir mon invitation » y mène ; sinon, rouvrir le lien du courriel.
const savedInvite = hasSavedInvite()
const firstName = computed(() => auth.user?.name.trim().split(/\s+/)[0] ?? '')
// Nom pré-rempli à partir du nom du compte (board 32), modifiable.
const accountLast = auth.user?.name.trim().split(/\s+/).at(-1) ?? ''
const name = ref(accountLast ? t.value.family.defaultName(accountLast) : '')
const busy = ref(false)
const error = ref('')
// Erreur du champ, montrée à l'envoi seulement (NAR-222) ; effacée dès que la saisie redevient valable.
const nameError = ref('')
const form = ref<HTMLFormElement | null>(null)
watch(name, (v) => { if (nameError.value && familyNameValid(v)) nameError.value = '' })
// Arrivée ici juste après la suppression de la famille : on le confirme.
const deleted = takeNotice('familyDeleted')

async function submit() {
  if (busy.value) return
  if (!familyNameValid(name.value)) {
    nameError.value = length(name.value) ? t.value.forms.tooLong(FAMILY_NAME_MAX) : t.value.forms.familyName
    await focusFirstInvalid(form.value)
    return
  }
  busy.value = true
  error.value = ''
  try {
    await createFamily(name.value.trim())
    await loadFamily(true)
  } catch (e) {
    // Déjà une famille (autre onglet, double envoi) : on l'affiche.
    if (e instanceof ApiError && e.code === 'family_exists') await loadFamily(true)
    else error.value = errorText(e, t.value)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <!-- Création de la famille (refonte NAR-269, PDF page 10) : « Bienvenue, Hanta », le nom en carte avec un
       exemple, « Ouvrir mon invitation » pour qui a été invité, « Continuer » sous le contenu. -->
  <section class="create">
    <p v-if="deleted" class="notice" role="status">{{ t.deletion.familyDeleted }}</p>
    <!-- Canvas, board 32 (NAR-308) : le chemin complet dès le premier écran, le nom pré-rempli, le bouton sous le contenu. -->
    <h1>{{ t.family.welcomeName(firstName) }}</h1>
    <p class="lead">{{ t.family.installSteps }}</p>
    <form id="create-family" ref="form" novalidate @submit.prevent="submit">
      <ol class="path card">
        <li class="on">
          <span class="n" aria-hidden="true">1</span>
          <div class="p-body">
            <strong>{{ t.family.stepName }}</strong>
            <p v-if="error" class="error" role="alert">{{ error }}</p>
            <FormField id="family-name" :label="t.family.nameLabel" :error="nameError" v-slot="{ control }">
              <input v-bind="control" v-model="name" class="input" required autocomplete="off" data-selectable />
            </FormField>
          </div>
        </li>
        <li><span class="n" aria-hidden="true">2</span><span class="p-body"><strong>{{ t.family.stepChild }}</strong><span>{{ t.family.stepChildSub }}</span></span></li>
        <li><span class="n" aria-hidden="true">3</span><span class="p-body"><strong>{{ t.family.stepPhone }}</strong><span>{{ t.family.stepPhoneSub }}</span></span></li>
      </ol>
      <AppButton type="submit" block class="go" :disabled="busy">{{ t.family.continue }}</AppButton>
      <component :is="savedInvite ? RouterLink : 'div'" class="invited-card" :to="savedInvite ? { name: 'invitation' } : undefined">
        <span class="ic" aria-hidden="true"><AppIcon name="mail" :size="20" /></span>
        <span class="ic-text"><strong>{{ t.family.invitedQ }}</strong><span>{{ savedInvite ? t.family.openInvite : t.family.openInviteMail }}</span></span>
      </component>
    </form>
  </section>
</template>

<style scoped>
/* Canvas, board 32 (NAR-308). */
.path {
  display: flex;
  flex-direction: column;
  gap: 14px;
  margin: 0;
  padding: 16px;
  border-radius: 22px;
  list-style: none;
}
.path li {
  display: flex;
  gap: 12px;
}
.n {
  display: grid;
  flex: none;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  background: var(--k-empty, #efede6);
  color: var(--k-mute, #5b5f6b);
  font-weight: 900;
}
.on .n {
  background: var(--k-green, #206b4a);
  color: #fff;
}
.p-body {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.p-body > span {
  color: var(--k-mute, #5b5f6b);
  font-size: 13px;
  font-weight: 700;
}
.go {
  min-height: 54px;
  margin-top: 14px;
}
.invited-card {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 14px;
  padding: 14px;
  border-radius: 18px;
  background: var(--surface);
  color: var(--k-ink, #1f2330);
  text-decoration: none;
}
.ic {
  display: grid;
  flex: none;
  place-items: center;
  width: 40px;
  height: 40px;
  border-radius: 12px;
  background: var(--k-blue-soft, #e7eefb);
  color: #2e6fd1;
}
.ic :deep(svg) {
  color: inherit !important;
}
.ic-text {
  display: flex;
  flex-direction: column;
}
.ic-text span {
  color: var(--k-mute, #5b5f6b);
  font-size: 13px;
  font-weight: 700;
}
.notice {
  padding: 11px 14px;
  border: 1px solid var(--border-strong);
  border-radius: 10px;
  margin: 8px 0 16px;
}
h1 {
  margin: 8px 0 8px;
}
.lead {
  margin: 0 0 20px;
  color: var(--text-soft);
}
.invited {
  margin: var(--space-6) 0 0;
  text-align: center;
  color: var(--text-soft);
}
.invited a {
  font-weight: 800;
}
</style>
