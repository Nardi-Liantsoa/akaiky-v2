<script setup lang="ts">
import AppIcon from '../ui/AppIcon.vue'
import { computed, ref } from 'vue'
import { removeMember, setMemberRole, type FamilyMember, type FamilyRole } from '../../api/families'
import { useConfirm } from '../../composables/useConfirm'
import { useT } from '../../composables/useT'
import { familyErrorText } from '../../lib/familyErrors'
import { family, isLastOwner, loadFamily } from '../../store/family'
import AppButton from '../ui/AppButton.vue'
import ConfirmSheet from '../ui/ConfirmSheet.vue'
import ChildAvatar from '../parent/ChildAvatar.vue'
import ChildSheet from '../parent/ChildSheet.vue'

const emit = defineEmits<{ changed: [] }>()
// describe : ce que permet le rôle, sous le nom (ordinateur, maquette web page 3).
// zoned : la zone sensible de la page porte « Quitter la famille » et son explication (NAR-320) :
// pas de note « Seul parent principal » sous la liste.
defineProps<{ describe?: boolean, zoned?: boolean }>()
const t = useT()
const busy = ref(false)
const error = ref('')
// Retrait (ou départ) confirmé par la feuille commune (NAR-184) : membre à confirmer.
const confirming = useConfirm<FamilyMember>()

const myRole = computed(() => family.data?.role)
// Mêmes règles que le serveur, pour n'afficher que les actions possibles :
// owner touche à tout ; manager entre manager et member, jamais un owner.
const canEdit = (m: FamilyMember) => !m.isMe && (myRole.value === 'owner' || (myRole.value === 'manager' && m.role !== 'owner'))
// Le serveur refuse le départ du dernier owner (last_owner) : « Quitter » n'est pas proposé,
// un texte dit quoi faire à la place (NAR-209).
const lastOwner = computed(isLastOwner)
const canLeave = (m: FamilyMember) => m.isMe && !lastOwner.value
const roleChoices = computed<FamilyRole[]>(() => myRole.value === 'owner' ? ['owner', 'manager', 'member'] : ['manager', 'member'])

async function run(task: () => Promise<unknown>) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    await task()
  } catch (e) {
    error.value = familyErrorText(e, t.value)
  } finally {
    // Dans tous les cas, l'état affiché est relu : un refus vient souvent d'un changement fait ailleurs.
    await loadFamily(true)
    // Un rôle retiré ou un départ peut supprimer des invitations en attente.
    emit('changed')
    busy.value = false
    // Erreur montrée au-dessus de la liste, feuille refermée.
    confirming.close()
  }
}

const changeRole = (m: FamilyMember, role: FamilyRole) => run(() => setMemberRole(m.userId, role))
// Feuille d'un membre (PDF page 41) : rôle en choix, « Enregistrer le rôle », retrait en lien rouge.
const sheetFor = ref<FamilyMember | null>(null)
const sheetOpener = ref<HTMLElement | null>(null)
const picked = ref<FamilyRole>('member')
function openSheet(m: FamilyMember, e: MouseEvent) { sheetOpener.value = e.currentTarget as HTMLElement; picked.value = m.role; sheetFor.value = m }
async function saveRole() {
  const m = sheetFor.value
  if (!m) return
  sheetFor.value = null
  if (picked.value !== m.role) await changeRole(m, picked.value)
}
// Le focus revient à la ligne du membre (la feuille, refermée, n'est plus là).
function askRemove() {
  const m = sheetFor.value
  const row = sheetOpener.value
  sheetFor.value = null
  if (m) confirming.ask(m, row ? ({ currentTarget: row } as unknown as Event) : undefined)
}
const opens = (m: FamilyMember) => canEdit(m) || canLeave(m)
// « Quitter la famille » de la zone sensible (NAR-320) : même confirmation que depuis la feuille du membre.
function askLeave(e?: Event) {
  const me = family.data?.members.find((m) => m.isMe)
  if (me && canLeave(me)) confirming.ask(me, e)
}
defineExpose({ askLeave })
function remove() {
  const m = confirming.target.value
  if (m) void run(() => removeMember(m.userId))
}
</script>

<template>
  <div>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <!-- Une ligne par membre : avatar, nom, rôle en pastille ; canvas, board 10 (describe) : « Parent principal · peut tout régler » sous le nom, sans pastille. Elle ouvre la feuille du membre. -->
    <ul v-if="family.data" class="card members">
      <li v-for="m in family.data.members" :key="m.userId">
        <button v-if="opens(m)" type="button" class="row" aria-haspopup="dialog" :disabled="busy" @click="openSheet(m, $event)">
          <ChildAvatar :name="m.name" :color="m.role === 'owner' ? 'orange' : m.role === 'manager' ? 'blue' : 'violet'" :size="40" />
          <span class="who"><span class="name">{{ m.name }}</span><span v-if="m.isMe" class="me"> ({{ t.family.you }})</span><span v-if="describe" class="hint">{{ `${t.family.roles[m.role]} · ${t.family.roleShort[m.role]}` }}</span></span>
          <span v-if="!describe" class="role">{{ t.family.roles[m.role] }}</span>
          <AppIcon class="chevron" name="chevron-right" :size="20" />
        </button>
        <span v-else class="row">
          <ChildAvatar :name="m.name" :color="m.role === 'owner' ? 'orange' : m.role === 'manager' ? 'blue' : 'violet'" :size="40" />
          <span class="who"><span class="name">{{ m.name }}</span><span v-if="m.isMe" class="me"> ({{ t.family.you }})</span><span v-if="describe" class="hint">{{ `${t.family.roles[m.role]} · ${t.family.roleShort[m.role]}` }}</span></span>
          <span v-if="!describe" class="role">{{ t.family.roles[m.role] }}</span>
        </span>
      </li>
    </ul>
    <ChildSheet v-if="sheetFor" :title="sheetFor.name" :subtitle="t.family.roles[sheetFor.role]" :opener="sheetOpener" @close="sheetFor = null">
      <form class="member-sheet" @submit.prevent="saveRole">
        <fieldset v-if="canEdit(sheetFor)" class="roles">
          <legend class="visually-hidden">{{ t.family.memberOptions(sheetFor.name) }}</legend>
          <label v-for="r in roleChoices" :key="r" class="choice" :class="{ on: picked === r }">
            <input v-model="picked" type="radio" name="member-role" :value="r">
            <span><strong>{{ t.family.roles[r] }}</strong><span>{{ t.family.roleHints[r] }}</span></span>
          </label>
        </fieldset>
        <AppButton v-if="canEdit(sheetFor)" type="submit" block :disabled="busy"><AppIcon name="check" :size="20" />{{ t.family.saveRole }}</AppButton>
        <button type="button" class="remove-link" :disabled="busy" @click="askRemove"><AppIcon name="trash" :size="18" />{{ sheetFor.isMe ? t.family.leave : t.family.removeFrom(sheetFor.name) }}</button>
      </form>
    </ChildSheet>
    <p v-if="family.data && lastOwner && !zoned" class="help last-owner">{{ t.family.lastOwnerLeave }}</p>
    <ConfirmSheet
      v-if="confirming.target.value" id="member-remove"
      :title="confirming.target.value.isMe ? t.family.leaveTitle : t.family.removeTitle(confirming.target.value.name)"
      :items="confirming.target.value.isMe ? t.family.leaveItems : t.family.removeItems"
      :confirm="confirming.target.value.isMe ? t.family.confirmLeave : t.family.confirmRemove"
      :busy="busy" :opener="confirming.opener.value" @close="confirming.close()" @confirm="remove"
    />
  </div>
</template>

<style scoped>
/* PDF pages 30 et 41 (NAR-268). */
.members {
  list-style: none;
  margin: 0;
  padding: var(--space-1) var(--space-4);
}
.members li + li {
  border-top: 1px solid var(--border);
}
.row {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  width: 100%;
  min-height: 64px;
  padding: 0;
  border: 0;
  background: none;
  color: var(--text);
  font: inherit;
  text-align: left;
}
button.row {
  cursor: pointer;
}
button.row:focus-visible {
  outline: var(--focus-ring);
  outline-offset: var(--focus-offset);
}
.who {
  flex: 1;
  min-width: 0;
}
.name {
  font-weight: 800;
}
.me {
  color: var(--text-soft);
  font-weight: 600;
}
.role {
  padding: 2px 10px;
  border-radius: var(--radius-pill);
  background: var(--surface-muted);
  color: var(--text-soft);
  font-size: var(--fs-small);
  font-weight: 800;
  white-space: nowrap;
}
.chevron {
  flex: none;
  color: var(--text-soft);
}
.last-owner {
  margin: var(--space-3) 0 0;
}
.member-sheet {
  display: grid;
  gap: var(--space-3);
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
.remove-link {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: var(--tap);
  border: 0;
  border-top: 1px solid var(--border);
  background: none;
  color: var(--danger);
  font: inherit;
  font-weight: 800;
  cursor: pointer;
}
.error {
  color: var(--danger);
  font-weight: 700;
}
.hint {
  display: block;
  color: var(--text-soft);
  font-size: var(--fs-small);
  font-weight: 600;
}
</style>
