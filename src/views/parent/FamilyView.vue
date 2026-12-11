<script setup lang="ts">
import { nextTick, onMounted, ref, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { deleteFamily, renameFamily } from '../../api/families'
import DeleteConfirm from '../../components/account/DeleteConfirm.vue'
import { ApiError } from '../../api/http'
import ChildSheet from '../../components/parent/ChildSheet.vue'
import { flash } from '../../store/flash'
import LoadError from '../../components/family/LoadError.vue'
import MembersList from '../../components/family/MembersList.vue'
import PendingInvitations from '../../components/family/PendingInvitations.vue'
import { useT } from '../../composables/useT'
import { FAMILY_NAME_MAX, familyNameValid } from '../../lib/familyName'
import { focusFirstInvalid, length } from '../../lib/formErrors'
import { errorText } from '../../lib/errors'
import { canManage, family, loadFamily, setFamilyName, setNoFamily } from '../../store/family'
import { notice } from '../../store/notice'
import AppButton from '../../components/ui/AppButton.vue'
import AppIcon from '../../components/ui/AppIcon.vue'
import FormField from '../../components/ui/FormField.vue'
import FamilyExport from '../../components/family/FamilyExport.vue'
import DisclosureCard from '../../components/ui/DisclosureCard.vue'
import { DESKTOP, useMediaQuery } from '../../composables/useMediaQuery'

const t = useT()
const router = useRouter()
const desktop = useMediaQuery(DESKTOP)
const editing = ref(false)
const name = ref('')
const busy = ref(false)
const error = ref('')
const sent = ref(0)
// Invitation envoyée depuis sa page (NAR-268) : annoncée ici une fois.
// Rendue vide puis remplie après le montage : la zone d'annonce la lit ; effacée au premier changement
// de la liste (invitation annulée, membre retiré…).
const sentNote = ref('')
const pendingNote = flash.value
flash.value = ''
onMounted(() => { if (pendingNote) void nextTick(() => { sentNote.value = pendingNote }) })
watch(sent, () => { sentNote.value = '' })
const renameOpener = ref<HTMLElement | null>(null)
// Nom refusé à l'envoi : erreur sous le champ, focus dessus (NAR-222) ; le bouton n'est jamais grisé.
const nameError = ref('')
const renameForm = ref<HTMLFormElement | null>(null)
watch(name, (v) => { if (nameError.value && familyNameValid(v)) nameError.value = '' })

onMounted(() => { void loadFamily() })

function edit(e?: MouseEvent) {
  renameOpener.value = (e?.currentTarget as HTMLElement | undefined) ?? null
  name.value = family.data?.name ?? ''
  error.value = ''
  nameError.value = ''
  editing.value = true
}

// Zone sensible (owner) : suppression de la famille, mot de passe redemandé.
const deleting = ref(false)
const deleteError = ref('')
async function removeFamily(password: string) {
  if (deleting.value) return
  deleting.value = true
  deleteError.value = ''
  try {
    await deleteFamily(password)
    // État « sans famille » posé localement (pas de relecture qui pourrait échouer) :
    // l'accueil présente la création, avec la confirmation.
    // Clé posée avant la navigation : CreateFamily la lit à son montage.
    setNoFamily()
    notice.value = 'familyDeleted'
    await router.replace({ name: 'espace' })
  } catch (e) {
    deleteError.value = e instanceof ApiError && e.code === 'wrong_password' ? t.value.deletion.wrongPassword : errorText(e, t.value)
    // Rôle changé ailleurs : l'état affiché est périmé.
    if (e instanceof ApiError && (e.status === 403 || e.status === 404)) await loadFamily(true)
  } finally {
    deleting.value = false
  }
}

async function save() {
  if (busy.value) return
  if (!familyNameValid(name.value)) {
    nameError.value = length(name.value) ? t.value.forms.tooLong(FAMILY_NAME_MAX) : t.value.forms.familyName
    await focusFirstInvalid(renameForm.value)
    return
  }
  nameError.value = ''
  busy.value = true
  error.value = ''
  try {
    setFamilyName((await renameFamily(name.value.trim())).name)
    editing.value = false
  } catch (e) {
    error.value = errorText(e, t.value)
    // Rôle changé ou famille quittée ailleurs : l'état affiché est périmé.
    if (e instanceof ApiError && (e.status === 403 || e.status === 404)) {
      editing.value = false
      await loadFamily(true)
    }
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <!-- Famille (refonte NAR-268, PDF pages 30 et 40) : nom en carte (crayon → boîte « Renommer »), membres,
       invitations en attente, « + Inviter un proche » (page à part), suppression en lien rouge. -->
  <section :class="{ desk: desktop }">
    <!-- Ordinateur (refonte web NAR-287, page 3) : « Famille » puis le nom de la famille en titre (crayon),
         « + Inviter un proche » à droite ; membres et invitations à gauche ; « Qui peut faire quoi ? »,
         Mon compte, Données de la famille et la suppression à droite. -->
    <header v-if="desktop && family.data" class="desk-head">
      <div>
        <p class="over">{{ t.parent.family.title }}</p>
        <h1 class="desk-title">{{ family.data.name }}<button v-if="canManage()" type="button" class="pen" :aria-label="t.family.rename" aria-haspopup="dialog" @click="edit($event)"><AppIcon name="edit" :size="20" /></button></h1>
      </div>
      <RouterLink v-if="canManage()" class="btn" :to="{ name: 'famille-inviter' }"><AppIcon name="plus" :size="20" />{{ t.family.inviteButton }}</RouterLink>
    </header>
    <h1 v-else>{{ t.parent.family.title }}</h1>
    <p class="done" role="status">{{ sentNote }}</p>
    <LoadError v-if="family.status === 'error'" />
    <div v-else-if="family.data" class="fam-cols">
      <div class="fam-main">
        <div v-if="!desktop" class="card name-card">
          <span class="name-text">
            <span class="name-kicker">{{ t.family.nameKicker }}</span>
            <h2 class="name">{{ family.data.name }}</h2>
          </span>
          <button v-if="canManage()" type="button" class="icon-button" :aria-label="t.family.rename" aria-haspopup="dialog" @click="edit($event)"><AppIcon name="edit" :size="20" /></button>
        </div>
        <p v-if="error && !editing" class="error" role="alert">{{ error }}</p>
        <h2 v-if="!desktop" class="kicker">{{ t.family.membersKicker(family.data.members.length) }}</h2>
        <MembersList v-if="!desktop" @changed="sent++" />
        <!-- Ordinateur : titre « MEMBRES · N » dans la carte, ce que permet chaque rôle sous le nom. -->
        <section v-else class="card members-box" aria-labelledby="members-title">
          <h2 id="members-title" class="kicker">{{ t.family.membersKicker(family.data.members.length) }}</h2>
          <MembersList describe @changed="sent++" />
        </section>
        <!-- Seul dans la famille (retour utilisateur du 11/12/2026, écran trop vide) : pourquoi inviter, et le bouton. -->
        <section v-if="canManage() && family.data.members.length === 1" class="solo" aria-labelledby="solo-title">
          <span class="solo-icon icon-chip soft" aria-hidden="true"><AppIcon name="users" :size="24" /></span>
          <div>
            <h2 id="solo-title">{{ t.children.desktop.soloTitle }}</h2>
            <p>{{ t.family.soloLead }}</p>
            <RouterLink class="btn btn-small" :to="{ name: 'famille-inviter' }"><AppIcon name="plus" :size="20" />{{ t.family.inviteButton }}</RouterLink>
          </div>
        </section>
        <template v-if="canManage()">
          <PendingInvitations :refresh="sent" @changed="sent++" />
          <RouterLink v-if="!desktop" class="btn btn-block invite-link" :to="{ name: 'famille-inviter' }"><AppIcon name="plus" :size="20" />{{ t.family.inviteButton }}</RouterLink>
        </template>
        <!-- Export de la famille (NAR-178) : absent du PDF mobile, gardé (droit d'accès aux données). -->
        <DisclosureCard v-if="canManage() && !desktop" class="part" :title="t.dataExport.title" icon="download" :summary="t.family.dataSummary">
          <FamilyExport />
        </DisclosureCard>
      </div>
      <aside v-if="desktop" class="fam-side">
        <section class="card who" aria-labelledby="who-title">
          <h2 id="who-title">{{ t.family.whoTitle }}</h2>
          <dl>
            <div v-for="r in (['owner', 'manager', 'member'] as const)" :key="r"><dt>{{ t.family.roles[r] }}</dt><dd>{{ t.family.whoCan[r] }}</dd></div>
          </dl>
        </section>
        <RouterLink class="card account-link" :to="{ name: 'securite' }">
          <span class="account-icon icon-chip soft" aria-hidden="true"><AppIcon name="user" /></span>
          <span class="account-text">
            <span class="account-title">{{ t.parent.account.title }}</span>
            <span class="account-summary">{{ t.parent.account.summary }}</span>
          </span>
          <AppIcon name="chevron-right" :size="20" />
        </RouterLink>
        <DisclosureCard v-if="canManage()" :title="t.dataExport.title" icon="download" :summary="t.family.dataSummary">
          <FamilyExport />
        </DisclosureCard>
        <DeleteConfirm v-if="family.data.role === 'owner'" id="delete-family" quiet :title="t.deletion.familyAction" :lead="t.deletion.familyLead"
          :items="t.deletion.familyItems" :action="t.deletion.familyAction" :confirm="t.deletion.familyConfirm"
          :busy="deleting" :error="deleteError" @cancel="deleteError = ''" @confirm="removeFamily" />
      </aside>
    </div>
    <template v-if="!desktop">
      <RouterLink class="card account-link" :to="{ name: 'securite' }">
        <span class="account-icon icon-chip" aria-hidden="true"><AppIcon name="user" /></span>
        <span class="account-text">
          <span class="account-title">{{ t.parent.account.title }}</span>
          <span class="account-summary">{{ t.parent.account.summary }}</span>
        </span>
        <AppIcon name="chevron-right" :size="20" />
      </RouterLink>
      <template v-if="family.status !== 'error' && family.data?.role === 'owner'">
        <DeleteConfirm id="delete-family" class="delete" :title="t.deletion.familyAction" :lead="t.deletion.familyLead"
          :items="t.deletion.familyItems" :action="t.deletion.familyAction" :confirm="t.deletion.familyConfirm"
          :busy="deleting" :error="deleteError" @cancel="deleteError = ''" @confirm="removeFamily" />
      </template>
    </template>
    <!-- Renommer (PDF page 40) : boîte centrée, champ, aide, Enregistrer / Annuler. -->
    <ChildSheet v-if="editing && family.data" centered :title="t.family.renameTitle" :opener="renameOpener" :close-disabled="busy" @close="editing = false">
      <form ref="renameForm" class="rename" novalidate @submit.prevent="save">
        <p v-if="error" class="error" role="alert">{{ error }}</p>
        <FormField id="family-rename" :label="t.family.nameLabel" :help="t.family.renameHelp" :error="nameError" v-slot="{ control }">
          <input v-bind="control" v-model="name" class="input" autocomplete="off" data-selectable />
        </FormField>
        <AppButton type="submit" block :disabled="busy"><AppIcon name="check" :size="20" />{{ t.family.save }}</AppButton>
        <AppButton variant="ghost" block :disabled="busy" @click="editing = false">{{ t.family.cancel }}</AppButton>
      </form>
    </ChildSheet>
  </section>
</template>

<style scoped>
.name-card {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-4);
}
.name-text {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}
.name-kicker {
  color: var(--text-soft);
  font-size: var(--fs-small);
}
.name {
  margin: 0;
  font-size: 1.25rem;
  font-weight: 900;
  overflow-wrap: anywhere;
}
.icon-button {
  display: grid;
  flex: none;
  place-items: center;
  width: var(--tap);
  height: var(--tap);
  border: 0;
  border-radius: var(--radius-sm);
  background: var(--surface-muted);
  color: var(--text);
  cursor: pointer;
}
.icon-button:focus-visible {
  outline: var(--focus-ring);
}
.kicker {
  margin: var(--space-4) 0 var(--space-2) var(--space-1);
  color: var(--text-soft);
  font-size: var(--fs-small);
  font-weight: 900;
  letter-spacing: 0.05em;
  text-transform: uppercase;
}
.invite-link {
  margin-top: var(--space-3);
  text-decoration: none;
}
.rename {
  display: grid;
  gap: var(--space-3);
}
.done {
  font-weight: 700;
}

h1 {
  margin: 8px 0 20px;
}
.head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.head h2 {
  margin: 0;
  font-size: 1.4rem;
  font-weight: 900;
}
.rename {
  width: 100%;
}
.actions {
  display: flex;
  gap: 8px;
}
.section {
  margin: var(--space-6) 0 var(--space-3);
}
.part {
  margin-top: var(--space-3);
}
.invite {
  margin-top: 28px;
}
.delete {
  /* Séparée de « Mon compte » (retour utilisateur du 10/12/2026). */
  margin-top: var(--space-5);
}
.account-link {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  min-height: var(--tap);
  margin-top: var(--space-3);
  padding-block: var(--space-4);
  color: var(--text);
  text-decoration: none;
}
.account-link:focus-visible {
  outline: var(--focus-ring);
  outline-offset: var(--focus-offset);
}
.account-icon {
  display: grid;
  flex: none;
  place-items: center;
  width: 40px;
  height: 40px;
  border-radius: var(--radius-pill);
  background: var(--surface-muted);
  color: var(--ink);
}
.account-text {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}
.account-title {
  font-weight: 800;
}
.account-summary {
  color: var(--text-soft);
  font-size: var(--fs-small);
}
.account-link :deep(svg) {
  flex: none;
  color: var(--text-soft);
}
.desk-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: var(--space-3);
  margin-bottom: var(--space-4);
}
.over {
  margin: 0;
  color: var(--text-soft);
  font-weight: 700;
}
.desk-title {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin: 0;
}
.pen {
  display: grid;
  place-items: center;
  width: var(--tap);
  height: var(--tap);
  border: 0;
  border-radius: var(--radius-sm);
  background: none;
  color: var(--accent-deep);
  cursor: pointer;
}
.pen:focus-visible {
  outline: var(--focus-ring);
}
.desk .fam-cols {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 340px;
  align-items: start;
  gap: var(--space-4);
}
.desk .fam-main > .kicker:first-child {
  margin-top: 0;
}
.fam-side {
  display: grid;
  gap: var(--space-4);
}
.fam-side .account-link {
  margin-top: 0;
}
.who {
  padding: var(--space-4);
}
.who h2 {
  margin: 0 0 var(--space-3);
}
.who dl {
  display: grid;
  gap: var(--space-3);
  margin: 0;
}
.who dt {
  font-weight: 800;
}
.who dd {
  margin: 0;
  color: var(--text-soft);
  font-size: var(--fs-small);
}
.members-box {
  padding: var(--space-3) var(--space-4) var(--space-2);
}
.members-box .kicker {
  margin: 0 0 var(--space-1);
}
.members-box :deep(.members) {
  padding: 0;
  box-shadow: none;
}
.solo {
  display: flex;
  align-items: flex-start;
  gap: var(--space-3);
  margin-top: var(--space-4);
  padding: var(--space-4) var(--space-5);
  border-radius: var(--radius);
  background: color-mix(in srgb, var(--accent) 12%, var(--surface));
}
.solo h2 {
  margin: 0 0 var(--space-2);
}
.solo p {
  margin: 0 0 var(--space-3);
  color: var(--text-soft);
}
</style>
