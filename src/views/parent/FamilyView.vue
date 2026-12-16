<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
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
import { canManage, family, isLastOwner, loadFamily, setFamilyName, setNoFamily } from '../../store/family'
import { notice } from '../../store/notice'
import AppButton from '../../components/ui/AppButton.vue'
import AppIcon from '../../components/ui/AppIcon.vue'
import FormField from '../../components/ui/FormField.vue'
import FamilyExport from '../../components/family/FamilyExport.vue'
import DisclosureCard from '../../components/ui/DisclosureCard.vue'
import { DESKTOP, useMediaQuery } from '../../composables/useMediaQuery'
import ChildAvatar from '../../components/parent/ChildAvatar.vue'
import { memberColor } from '../../lib/avatar'
import { children, loadChildren } from '../../store/children'
import { formatLongDate } from '../../lib/format'
import { locale } from '../../composables/useT'
import DangerZone from '../../components/ui/DangerZone.vue'
import { auth } from '../../store/auth'

const t = useT()
const router = useRouter()
const desktop = useMediaQuery(DESKTOP)
const todayLine = (() => { const d = formatLongDate(new Date(), locale.value); return d.charAt(0).toLocaleUpperCase() + d.slice(1) })()
onMounted(() => { void loadChildren() })
const exporting = ref(false)
const exportOpener = ref<HTMLElement | null>(null)
function openExport(e: Event | HTMLElement | null) { exportOpener.value = e instanceof Event ? e.currentTarget as HTMLElement : e; exporting.value = true }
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
const deleteSheet = ref<{ ask: (v: true, e?: Event) => void, close: () => void } | null>(null)
const membersList = ref<{ askLeave: (e?: Event) => void } | null>(null)
// Seul parent principal : le serveur refuse son départ (last_owner) ; « Quitter » est grisé et dit pourquoi.
const lastOwner = computed(isLastOwner)
const deleteButton = ref<HTMLElement | null>(null)
// « Exporter les données d'abord » (feuille de suppression) : la feuille se ferme, l'export s'ouvre ; à sa
// fermeture, le focus revient à « Supprimer la famille… » (le lien, dans la feuille, n'existe plus).
function exportFirst() {
  deleteSheet.value?.close()
  deleteError.value = ''
  openExport(deleteButton.value)
}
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
         « + Inviter un proche » à droite ; membres, invitations et suppression à gauche ; Mon compte et Données
         de la famille à droite (« Qui peut faire quoi ? » retiré, demande utilisateur du 11/12/2026). -->
    <header v-if="desktop && family.data" class="desk-head">
      <div>
        <p class="over">{{ t.parent.family.title }}</p>
        <h1 class="desk-title">{{ family.data.name }}<button v-if="canManage()" type="button" class="pen" :aria-label="t.family.rename" aria-haspopup="dialog" @click="edit($event)"><AppIcon name="edit" :size="20" /></button></h1>
      </div>
      <RouterLink v-if="canManage()" class="btn" :to="{ name: 'famille-inviter' }"><AppIcon name="plus" :size="20" />{{ t.family.inviteButton }}</RouterLink>
    </header>
    <!-- Canvas, board 10 (NAR-303) : la date au-dessus du titre. -->
    <!-- NAR-320 : l'avatar du compte, en haut à droite, ouvre Mon compte (la ligne « Mon compte » est retirée). -->
    <div v-else class="m-head">
      <span class="m-titles"><span class="m-over">{{ todayLine }}</span><h1>{{ t.parent.family.title }}</h1></span>
      <RouterLink v-if="auth.user" class="me-link" :to="{ name: 'securite' }" :aria-label="t.parent.account.title"><ChildAvatar :name="auth.user.name" :color="memberColor(auth.user.id)" :size="52" /></RouterLink>
    </div>
    <p class="done" role="status">{{ sentNote }}</p>
    <LoadError v-if="family.status === 'error'" />
    <div v-else-if="family.data" class="fam-cols">
      <div class="fam-main">
        <!-- Portrait de famille (board 10) : adultes grands, enfants plus petits ; un enfant ouvre son profil (gestionnaires). -->
        <div v-if="!desktop" class="card portrait">
          <span class="faces">
            <span v-for="m in family.data.members" :key="m.userId" class="face adult"><ChildAvatar :name="m.name" :color="memberColor(m.userId)" :size="58" :letters="2" /></span>
            <template v-for="c in children.items" :key="c.id">
              <RouterLink v-if="canManage()" class="face kid" :to="{ name: 'enfant', params: { id: c.id } }" :aria-label="t.children.card.editOf(c.firstName)"><ChildAvatar :name="c.firstName" :color="c.avatarColor" :size="46" :letters="2" /></RouterLink>
              <span v-else class="face kid"><ChildAvatar :name="c.firstName" :color="c.avatarColor" :size="46" :letters="2" /></span>
            </template>
          </span>
          <span class="p-name"><h2 class="name">{{ family.data.name }}</h2><button v-if="canManage()" type="button" class="p-pen" :aria-label="t.family.rename" aria-haspopup="dialog" @click="edit($event)"><AppIcon name="edit" :size="18" /></button></span>
          <span class="p-count">{{ t.family.adultsKids(family.data.members.length, children.items.length) }}</span>
        </div>
        <p v-if="error && !editing" class="error" role="alert">{{ error }}</p>
        <!-- NAR-320 : « MEMBRES », puis « Inviter un proche » collé sous la carte des membres. -->
        <template v-if="!desktop">
          <h2 class="m-kicker">{{ t.family.membersHead }}</h2>
          <div class="members-group" :class="{ 'with-invite': canManage() }">
            <MembersList ref="membersList" describe zoned @changed="sent++" />
            <RouterLink v-if="canManage()" class="invite-card" :to="{ name: 'famille-inviter' }">
              <span class="ic-plus" aria-hidden="true">+</span>
              <span class="ic-text"><strong>{{ t.family.inviteButton }}</strong><span>{{ t.family.inviteHint }}</span></span>
              <span class="chev" aria-hidden="true">›</span>
            </RouterLink>
          </div>
        </template>
        <!-- Ordinateur : titre « MEMBRES · N » dans la carte, ce que permet chaque rôle sous le nom. -->
        <section v-else class="card members-box" aria-labelledby="members-title">
          <h2 id="members-title" class="kicker">{{ t.family.membersKicker(family.data.members.length) }}</h2>
          <MembersList describe @changed="sent++" />
        </section>
        <!-- Seul dans la famille (retour utilisateur du 11/12/2026, écran trop vide) : pourquoi inviter ; le bouton reste celui de l'en-tête. -->
        <section v-if="desktop && canManage() && family.data.members.length === 1" class="solo" aria-labelledby="solo-title">
          <span class="solo-icon icon-chip soft" aria-hidden="true"><AppIcon name="users" :size="24" /></span>
          <div>
            <h2 id="solo-title">{{ t.children.desktop.soloTitle }}</h2>
            <p>{{ t.family.soloLead }}</p>
          </div>
        </section>
        <template v-if="canManage()">
          <PendingInvitations :refresh="sent" @changed="sent++" />
        </template>
        <!-- Export de la famille (NAR-178) : absent du PDF mobile, gardé (droit d'accès aux données). -->
        <!-- Board 10 : Mon compte, l'export et la suppression en lignes ; la confirmation s'ouvre à part. -->
        <!-- NAR-320 : « RÉGLAGES DE LA FAMILLE » (export), puis la zone sensible (départ, suppression). -->
        <template v-if="!desktop && canManage()">
          <h2 class="m-kicker">{{ t.family.settingsSection }}</h2>
          <div class="card links">
            <button type="button" class="link-row" aria-haspopup="dialog" @click="openExport($event)"><span class="lr-label">{{ t.family.exportRow }}</span><span class="chev" aria-hidden="true">›</span></button>
          </div>
        </template>
        <DangerZone v-if="!desktop" :title="t.deletion.zone">
          <div class="dz-block">
            <button type="button" class="dz-leave" aria-haspopup="dialog" :disabled="lastOwner" @click="membersList?.askLeave($event)">{{ t.family.leave }}</button>
            <p class="dz-text">{{ lastOwner ? t.deletion.leaveSoleOwner : t.deletion.leaveHint }}</p>
          </div>
          <div v-if="family.data.role === 'owner'" class="dz-block">
            <p class="dz-text">{{ t.deletion.familyZoneLead(children.items.length) }}</p>
            <button ref="deleteButton" type="button" class="dz-btn" aria-haspopup="dialog" @click="deleteSheet?.ask(true, $event)">{{ t.deletion.familyAction }}…</button>
          </div>
        </DangerZone>
        <ChildSheet v-if="exporting" :title="t.dataExport.title" :opener="exportOpener" @close="exporting = false"><FamilyExport /></ChildSheet>
        <!-- Suppression sous les invitations (retour utilisateur du 11/12/2026). -->
        <DeleteConfirm v-if="desktop && family.data.role === 'owner'" id="delete-family" class="delete" quiet :title="t.deletion.familyAction" :lead="t.deletion.familyLead"
          :items="t.deletion.familyItems" :action="t.deletion.familyAction" :confirm="t.deletion.familyConfirm"
          :busy="deleting" :error="deleteError" @cancel="deleteError = ''" @confirm="removeFamily" />
      </div>
      <aside v-if="desktop" class="fam-side">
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
      </aside>
    </div>
    <template v-if="!desktop || family.status === 'error'">
      <RouterLink v-if="family.status === 'error'" class="card account-link" :to="{ name: 'securite' }">
        <span class="account-icon icon-chip" aria-hidden="true"><AppIcon name="user" /></span>
        <span class="account-text">
          <span class="account-title">{{ t.parent.account.title }}</span>
          <span class="account-summary">{{ t.parent.account.summary }}</span>
        </span>
        <AppIcon name="chevron-right" :size="20" />
      </RouterLink>
      <template v-if="!desktop && family.status !== 'error' && family.data?.role === 'owner'">
        <!-- Page 3 de la maquette NAR-320. -->
        <DeleteConfirm ref="deleteSheet" id="delete-family" sheet-only :title="t.deletion.sheet.familyTitle(family.data.name)" :lead="t.deletion.familyLead"
          :items="t.deletion.sheet.familyItems(children.items.length)" :items-title="t.deletion.sheet.definitive" :password-label="t.deletion.sheet.passwordLabel"
          :action="t.deletion.familyAction" :confirm="t.deletion.sheet.confirm"
          :busy="deleting" :error="deleteError" @cancel="deleteError = ''" @confirm="removeFamily">
          <p class="note-box">{{ t.deletion.sheet.familyNote }}<template v-if="canManage()">{{ ' ' }}<button type="button" class="note-link" @click="exportFirst">{{ t.deletion.sheet.exportFirst }}</button></template></p>
        </DeleteConfirm>
      </template>
    </template>
    <!-- Renommer (PDF page 40 ; NAR-320, page 6 : feuille du bas, compteur, Enregistrer grisé tant que rien ne change ;
         boîte centrée sur ordinateur). -->
    <ChildSheet v-if="editing && family.data" :centered="desktop" :title="t.family.renameTitle" :opener="renameOpener" :close-disabled="busy" @close="editing = false">
      <form ref="renameForm" class="rename" novalidate @submit.prevent="save">
        <p v-if="error" class="error" role="alert">{{ error }}</p>
        <div class="rename-field">
          <FormField id="family-rename" :label="t.family.nameLabel" :help="desktop ? t.family.renameHelp : t.family.renameVisible" :error="nameError" v-slot="{ control }">
            <input v-bind="control" v-model="name" class="input" autocomplete="off" data-selectable />
          </FormField>
          <span v-if="!desktop" class="count" aria-hidden="true">{{ length(name) }}/{{ FAMILY_NAME_MAX }}</span>
        </div>
        <AppButton type="submit" block :disabled="busy || (!desktop && name.trim() === family.data.name)"><AppIcon name="check" :size="20" />{{ t.family.save }}</AppButton>
        <AppButton variant="ghost" block :disabled="busy" @click="editing = false">{{ t.family.cancel }}</AppButton>
      </form>
    </ChildSheet>
  </section>
</template>

<style scoped>
/* Canvas, board 10 (NAR-303). */
.m-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
}
.m-titles {
  display: flex;
  flex-direction: column;
}
/* NAR-320 : avatar du compte, anneau blanc, ouvre Mon compte. */
.me-link {
  display: inline-flex;
  flex: none;
  border-radius: 50%;
  box-shadow: 0 0 0 3px var(--surface), 0 2px 8px rgb(0 0 0 / 0.12);
}
.me-link:focus-visible {
  outline: var(--focus-ring);
  outline-offset: 3px;
}
.m-kicker {
  margin: 20px 0 8px 6px;
  color: var(--k-mute, #5b5f6b);
  font-size: 13px;
  font-weight: 900;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}
/* La carte des membres et « Inviter un proche » ne forment qu'un bloc. */
.members-group {
  overflow: hidden;
  border-radius: 22px;
}
.members-group.with-invite :deep(.members) {
  border-bottom-left-radius: 0;
  border-bottom-right-radius: 0;
}
.members-group .invite-card {
  margin: 0;
  border-radius: 0 0 22px 22px;
}
.dz-leave {
  min-height: var(--tap);
  padding: 0;
  border: 0;
  background: none;
  color: var(--k-ink, #1f2330);
  font: inherit;
  font-size: 17px;
  font-weight: 900;
  text-align: left;
  cursor: pointer;
}
.dz-leave:disabled {
  color: var(--text-soft);
  opacity: 0.7;
  cursor: default;
}
.dz-leave:focus-visible {
  outline: var(--focus-ring);
}
/* Feuille de suppression (page 3) : encadré gris, lien vert vers l'export. */
.note-box {
  margin: 4px 0 16px;
  padding: 14px 16px;
  border-radius: 16px;
  background: var(--surface-muted);
  color: var(--text);
  line-height: 1.45;
}
.note-link {
  display: inline;
  padding: 0;
  border: 0;
  background: none;
  color: var(--k-green-ink, #206b4a);
  font: inherit;
  font-weight: 900;
  text-decoration: underline;
  cursor: pointer;
}
.rename-field {
  position: relative;
}
.rename-field :deep(.field-help) {
  padding-right: 64px;
}
/* Sur la ligne de l'aide (le champ garde sa marge du bas de 16 px). */
.rename-field .count {
  position: absolute;
  right: 2px;
  bottom: 16px;
  color: var(--text-soft);
  font-size: var(--fs-small);
}
.m-over {
  color: var(--k-mute, #5b5f6b);
  font-size: 14px;
  font-weight: 800;
}
.m-head h1 {
  margin: 0;
  font-size: 28px;
  font-weight: 900;
}
.portrait {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  margin-bottom: 12px;
  padding: 20px 16px;
  border-radius: 24px;
}
.faces {
  display: flex;
  align-items: flex-end;
}
.face {
  display: inline-flex;
  border-radius: 50%;
  box-shadow: 0 0 0 4px var(--surface);
}
.face + .adult {
  margin-left: -12px;
}
.face + .kid {
  margin-left: -6px;
}
.p-name {
  display: flex;
  align-items: center;
  gap: 8px;
}
.p-name .name {
  margin: 0;
  font-size: 22px;
  font-weight: 900;
}
.p-pen {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  margin-left: -6px;
  border: 0;
  border-radius: 50%;
  background: none;
  color: var(--k-mute, #5b5f6b);
  cursor: pointer;
}
.p-pen :deep(svg) {
  color: inherit !important;
}
.p-count {
  color: var(--k-soft, #464a55);
  font-size: 14px;
  font-weight: 700;
}
.invite-card {
  display: flex;
  align-items: center;
  gap: 14px;
  margin: 12px 0;
  padding: 16px;
  border-radius: 22px;
  background: var(--k-green-soft, #e3f2e8);
  color: var(--k-ink, #1f2330);
  text-decoration: none;
}
.ic-plus {
  display: grid;
  flex: none;
  place-items: center;
  width: 40px;
  height: 40px;
  border: 2px dashed #8cbfa2;
  border-radius: 50%;
  background: var(--k-card, #fff);
  color: var(--k-green-ink, #206b4a);
  font-size: 22px;
  font-weight: 900;
  box-sizing: border-box;
}
.ic-text {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
}
.ic-text strong {
  font-size: 16px;
  font-weight: 900;
}
.ic-text span {
  color: var(--k-green-deep-ink, #3f5a4b);
  font-size: 13px;
  font-weight: 700;
}
.chev {
  color: var(--k-faint, #8a8478);
  font-size: 18px;
  font-weight: 900;
}
.invite-card .chev {
  color: var(--k-green-ink, #206b4a);
  font-size: 20px;
}
.links {
  display: flex;
  flex-direction: column;
  margin-bottom: 12px;
  padding: 4px 14px;
  border-radius: 22px;
}
.link-row {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  min-height: 48px;
  padding: 12px 0;
  border: 0;
  border-bottom: 1px solid var(--k-line, #efe9e1);
  background: none;
  color: var(--k-ink, #1f2330);
  font: inherit;
  text-align: left;
  text-decoration: none;
  cursor: pointer;
}
.link-row:last-child {
  border-bottom: 0;
}
.lr-label {
  flex: 1 1 auto;
  font-size: 15px;
  font-weight: 900;
}
.lr-sub {
  color: var(--k-mute, #5b5f6b);
  font-size: 13px;
  font-weight: 700;
}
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
.fam-side {
  display: grid;
  gap: var(--space-4);
}
.fam-side > * {
  margin: 0;
}
.fam-side .account-link {
  margin-top: 0;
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
  margin: 0;
  color: var(--text-soft);
}
</style>
