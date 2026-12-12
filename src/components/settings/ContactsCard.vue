<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { ApiError } from '../../api/http'
import { reorderContacts } from '../../api/contacts'
import { afterSave, useConfigSync, type RowChange } from '../../composables/useConfigSync'
import ChildAvatar from '../parent/ChildAvatar.vue'
import FamilyCircle from './FamilyCircle.vue'
import { dayKey } from '../../lib/format'
import AppIcon from '../ui/AppIcon.vue'
import SectionCard from '../ui/SectionCard.vue'
import StatusBlock from '../ui/StatusBlock.vue'
import { locale, useT } from '../../composables/useT'
import { getJournal, type JournalItem } from '../../api/journal'
import { contactExchange } from '../../lib/contactExchange'
import { contactErrorText } from '../../lib/contactErrors'
import { formatPhone } from '../../lib/phone'
import { children } from '../../store/children'
import { contacts, loadContacts } from '../../store/contacts'
import { canManage, family } from '../../store/family'
import { AVATAR_COLORS } from '../../lib/avatar'
import { hasSchoolPlage } from '../../lib/schoolPlage'

const props = defineProps<{ childId: string }>()
const t = useT()
const childName = computed(() => children.items.find((c) => c.id === props.childId)?.firstName ?? '')
// Dernier échange de chaque contact (canvas, board 05) : le dernier appel du journal, à la place du numéro.
const lastCall = ref<Record<string, JournalItem>>({})
let callsGen = 0
watch(() => props.childId, async (id) => {
  const mine = ++callsGen
  lastCall.value = {}
  const page = await getJournal(id, { kind: 'calls', limit: 50 }).catch(() => null)
  if (mine !== callsGen || !page) return
  const map: Record<string, JournalItem> = {}
  for (const i of page.items) if ((i.kind === 'call_in' || i.kind === 'call_out') && i.contactId && !map[i.contactId]) map[i.contactId] = i
  lastCall.value = map
}, { immediate: true })
const school = ref(false)
watch(() => props.childId, async (id) => { school.value = false; const yes = await hasSchoolPlage(id, t.value); if (id === props.childId) school.value = yes }, { immediate: true })
const isParent = (c: { memberRole: string | null }) => c.memberRole === 'owner' || c.memberRole === 'manager'
// Ligne modifiée à l'instant (NAR-311, board B) : liseré vert et ce qui a changé, à la place du dernier échange.
const { rowChange } = useConfigSync()
const CHANGE_TEXT: Record<RowChange, 'rowName' | 'rowPhone' | 'rowAdded' | 'rowOther'> = { name: 'rowName', phone: 'rowPhone', added: 'rowAdded', other: 'rowOther' }
const changeOf = (id: string) => { const c = rowChange(props.childId, id); return c ? t.value.sync[CHANGE_TEXT[c]] : null }
function lineOf(c: { id: string, memberRole: string | null }): string {
  const call = lastCall.value[c.id]
  if (call && (call.kind === 'call_in' || call.kind === 'call_out')) return contactExchange(call.at, call.durationS, childName.value, t.value, locale.value)
  return isParent(c) ? t.value.contacts.noCallYet : school.value ? t.value.contacts.notDuringSchool : t.value.contacts.notDuringSchedules
}
const childColor = computed(() => children.items.find((c) => c.id === props.childId)?.avatarColor ?? 'orange')
// Cercle animé : l'ordre enregistré (les parents d'abord), jamais l'ordre provisoire d'un glisser en cours : l'animation
// ne repart qu'une fois le nouvel ordre appliqué (retour du 12/12/2026).
const circlePeople = computed(() => base.value.map((c) => {
  const parent = isParent(c)
  const call = lastCall.value[c.id]
  const days = call ? Math.round((Date.parse(dayKey(new Date())) - Date.parse(dayKey(new Date(call.at)))) / 86_400_000) : null
  const C = t.value.contacts.circle
  // Maquette « Cercle de contacts de l'enfant » : le dernier appel, ou « hors école » pour un contact non parent.
  const sub = !parent ? (school.value ? C.outSchool : C.outSlots) : days === null ? C.never : days <= 0 ? C.today : days === 1 ? C.yesterday : C.daysAgo(days)
  return { id: c.id, name: c.name, color: c.avatarColor, parent, sub, recent: days !== null && days < 7, restricted: !parent }
}))
const L = computed(() => t.value.contacts.circle)
// Deux bulles échangées dans le cercle (même groupe) : nouvel ordre enregistré.
function swap(from: string, to: string) {
  if (busy.value) return
  const ids = base.value.map((c) => c.id)
  const i = ids.indexOf(from), j = ids.indexOf(to)
  if (i < 0 || j < 0) return
  ;[ids[i], ids[j]] = [ids[j], ids[i]]
  void save(ids)
}
const editTo = computed(() => (canManage() ? (id: string) => ({ name: 'contact', params: { childId: props.childId, id } }) : null))
const addTo = computed(() => (canManage() ? { name: 'contact-nouveau', params: { childId: props.childId } } : null))
const busy = ref(false)
const error = ref('')
// Membres de la famille proposés quand personne ne peut encore appeler l'enfant (NAR-311), couleurs en rotation.
const familyMembers = computed(() => (family.data?.members ?? []).map((m, i) => ({ ...m, color: AVATAR_COLORS[(i + 1) % AVATAR_COLORS.length] })))

// Changement d'enfant : la liste précédente reste affichée, estompée et inactive, le
// temps que celle du nouvel enfant arrive (pas de carte qui disparaît puis revient).
const fresh = computed(() => contacts.status === 'ready' && contacts.childId === props.childId)
const snapshot = ref<typeof contacts.items>([])
watch(fresh, (ok) => { if (ok) snapshot.value = contacts.items }, { immediate: true })
watch(() => contacts.items, (items) => { if (fresh.value) snapshot.value = items })
const shown = computed(() => (fresh.value ? contacts.items : snapshot.value))

// Réorganisation (refonte NAR-267, maquette page 20) : au doigt et à la souris, poignée ⠿ glissée
// (évènements de pointeur, jamais le glisser-déposer HTML, absent des WebView mobiles) ; au clavier et
// au lecteur d'écran, boutons Monter / Descendre, invisibles jusqu'à ce qu'ils aient le focus.
const list = ref<HTMLOListElement | null>(null)
// Glisser en cours : ordre provisoire affiché, contact tenu et décalage vertical du doigt.
const dragOrder = ref<string[] | null>(null)
const dragging = ref<string | null>(null)
const dragDy = ref(0)
let startY = 0
let rows: { id: string, mid: number }[] = []
// Les parents d'abord (décision utilisateur du 12/12/2026, même règle que le serveur) : chaque groupe dans son ordre.
const parentsFirst = <T extends { memberRole: string | null }>(list: readonly T[]) => [...list.filter(isParent), ...list.filter((c) => !isParent(c))]
const base = computed(() => parentsFirst(shown.value))
const ordered = computed(() => {
  const order = dragOrder.value
  if (!order) return base.value
  return order.map((id) => shown.value.find((c) => c.id === id)).filter((c): c is (typeof shown.value)[number] => !!c)
})
// Rangs que le contact tenu peut prendre : ceux de son groupe (un parent ne descend pas sous un autre contact).
const parentCount = computed(() => base.value.filter(isParent).length)
const groupRange = (id: string) => {
  const c = base.value.find((x) => x.id === id)
  return c && isParent(c) ? [0, parentCount.value - 1] : [parentCount.value, base.value.length - 1]
}
function dragStart(e: PointerEvent, id: string) {
  if (busy.value || !fresh.value || (e.pointerType === 'mouse' && e.button !== 0)) return
  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  startY = e.clientY
  rows = [...(list.value?.querySelectorAll<HTMLElement>('li[data-id]') ?? [])].map((li) => { const r = li.getBoundingClientRect(); return { id: li.dataset.id ?? '', mid: r.top + r.height / 2 } })
  dragOrder.value = base.value.map((c) => c.id)
  dragging.value = id
  dragDy.value = 0
}
function dragMove(e: PointerEvent) {
  if (!dragging.value || !dragOrder.value) return
  dragDy.value = e.clientY - startY
  // Place visée : le nombre de lignes (hors celle tenue) dont le milieu est au-dessus du doigt.
  const own = rows.find((r) => r.id === dragging.value)
  if (!own) return
  const y = own.mid + dragDy.value
  const others = rows.filter((r) => r.id !== dragging.value)
  const [lo, hi] = groupRange(dragging.value)
  const index = Math.min(hi, Math.max(lo, others.filter((r) => r.mid < y).length))
  const next = others.map((r) => r.id)
  next.splice(index, 0, dragging.value)
  dragOrder.value = next
}
// Ligne tenue : sous le doigt, compté depuis la place qu'elle occupe dans l'ordre provisoire.
const heldShift = computed(() => {
  const own = rows.find((r) => r.id === dragging.value)
  const slot = dragOrder.value?.indexOf(dragging.value ?? '') ?? -1
  if (!own || slot < 0 || !rows[slot]) return 0
  return dragDy.value - (rows[slot].mid - own.mid)
})
// Glisser interrompu (appel entrant, geste du système) : rien n'est enregistré, l'ordre revient.
function dragCancel() {
  dragging.value = null
  dragDy.value = 0
  dragOrder.value = null
}
async function dragEnd() {
  const order = dragOrder.value
  dragging.value = null
  dragDy.value = 0
  if (!order) return
  const same = order.every((id, i) => base.value[i]?.id === id)
  if (same) { dragOrder.value = null; return }
  await save(order)
  dragOrder.value = null
}
// Monter / descendre possible dans son groupe seulement.
const canMove = (index: number, delta: number) => {
  const c = base.value[index]
  if (!c) return false
  const [lo, hi] = groupRange(c.id)
  return index + delta >= lo && index + delta <= hi
}
async function move(index: number, delta: number) {
  const target = index + delta
  if (busy.value || !canMove(index, delta)) return
  const ids = base.value.map((c) => c.id)
  ;[ids[index], ids[target]] = [ids[target], ids[index]]
  if (!(await save(ids))) return
  // La flèche touchée peut disparaître (contact arrivé premier ou dernier, NAR-222) : le focus
  // suit le contact déplacé, sur sa flèche dans le même sens, sinon sur l'autre.
  const moved = contacts.items.find((c) => c.id === ids[target])
  if (moved) {
    await nextTick()
    const labels = delta < 0 ? [t.value.contacts.moveUp(moved.name), t.value.contacts.moveDown(moved.name)] : [t.value.contacts.moveDown(moved.name), t.value.contacts.moveUp(moved.name)]
    const buttons = [...(list.value?.querySelectorAll<HTMLButtonElement>('button.icon') ?? [])]
    labels.map((l) => buttons.find((b) => b.getAttribute('aria-label') === l)).find(Boolean)?.focus()
  }
}
// Enregistre un ordre complet ; true si la liste a été relue (succès ou ordre changé ailleurs).
// Cercle animé rejoué quand un réglage est appliqué sur le téléphone, une fois la pastille rangée (retour du 12/12/2026).
const { appliedCount } = useConfigSync()
const replay = computed(() => appliedCount(props.childId))
async function save(ids: string[]): Promise<boolean> {
  busy.value = true
  error.value = ''
  try {
    await reorderContacts(props.childId, ids)
    afterSave(props.childId)
  } catch (e) {
    error.value = contactErrorText(e, t.value)
    if (!(e instanceof ApiError && e.code === 'order_mismatch')) { busy.value = false; return false }
  }
  // Autre enfant choisi pendant l'enregistrement : Réglages charge déjà le sien.
  if (contacts.childId !== props.childId) { busy.value = false; return false }
  // Relecture en échec : Réglages l'annonce déjà (bandeau avec « Réessayer »).
  await loadContacts(props.childId, true)
  busy.value = false
  return true
}
</script>

<template>
  <SectionCard class="contacts" flat :class="{ stale: !fresh }" :aria-busy="!fresh" :title="t.contacts.title" :help="t.contacts.countOf(shown.length, contacts.max)">
    <!-- Canvas, board 05 (NAR-297) : l'enfant au centre de son cercle, ses contacts autour, places libres en pointillés. -->
    <!-- Maquette « Cercle familial animé » (12/12/2026) : chacun sur son orbite, l'enfant les appelle dans l'ordre. -->
    <FamilyCircle :child-name="childName || '?'" :child-color="childColor" :people="circlePeople" :max="contacts.max" :replay="replay" :add-to="addTo" :edit-to="editTo" @swap="swap" />
    <span class="visually-hidden" role="meter" :aria-valuenow="shown.length" aria-valuemin="0" :aria-valuemax="contacts.max" :aria-label="t.contacts.count(shown.length, contacts.max)" />
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <!-- Liste masquée pour l'instant (retour du 12/12/2026) : le cercle la remplace à l'écran ; gardée pour les lecteurs
         d'écran et le clavier (Monter / Descendre). -->
    <ol v-if="shown.length" ref="list" class="list visually-hidden" :class="{ dragging: !!dragging }">
      <li v-for="(c, i) in ordered" :key="c.id" :data-id="c.id" class="row" :class="{ held: dragging === c.id, changed: !!changeOf(c.id) }" :style="dragging === c.id ? { transform: `translateY(${heldShift}px)` } : undefined">
        <!-- Rang SOS en carré (foncé : parent, sable : autre) ; glissé pour changer l'ordre. -->
        <span
          class="rank" :class="{ parent: isParent(c), grab: canManage() && shown.length > 1 }" aria-hidden="true"
          @pointerdown="canManage() && shown.length > 1 && dragStart($event, c.id)" @pointermove="dragMove" @pointerup="dragEnd" @pointercancel="dragCancel"
        >{{ i + 1 }}</span>
        <component :is="canManage() ? RouterLink : 'span'" class="contact" :to="canManage() ? { name: 'contact', params: { childId, id: c.id } } : undefined" :aria-label="canManage() ? t.contacts.edit(c.name) : undefined">
          <ChildAvatar :name="c.name" :color="c.avatarColor" :size="40" />
          <span class="who">
            <strong class="name">{{ c.name }}<span v-if="isParent(c)" :id="`contact-role-${c.id}`" class="role">{{ t.contacts.parentPill }}</span></strong>
            <span v-if="changeOf(c.id)" class="line changed-line">{{ changeOf(c.id) }}</span>
            <span v-else class="line">{{ lineOf(c) }}</span>
            <span :id="`contact-phone-${c.id}`" class="visually-hidden" data-selectable>{{ formatPhone(c.phone) }}</span>
          </span>
        </component>
        <!-- Poignée visible (retour utilisateur du 12/12/2026 : l'ordre ne se changeait pas) : glissée au doigt ou à la souris,
             dans le groupe du contact. -->
        <span
          v-if="canManage() && shown.length > 1 && groupRange(c.id)[0] < groupRange(c.id)[1]" class="grip" aria-hidden="true"
          @pointerdown="dragStart($event, c.id)" @pointermove="dragMove" @pointerup="dragEnd" @pointercancel="dragCancel"
        ><AppIcon name="grip" :size="22" /></span>
        <span v-if="canManage() && shown.length > 1" class="sr-move">
          <button v-if="canMove(i, -1)" class="icon" type="button" :disabled="busy" :aria-label="t.contacts.moveUp(c.name)" @click="move(i, -1)"><AppIcon name="chevron-up" :size="22" /></button>
          <button v-if="canMove(i, 1)" class="icon" type="button" :disabled="busy" :aria-label="t.contacts.moveDown(c.name)" @click="move(i, 1)"><AppIcon name="chevron-down" :size="22" /></button>
        </span>
      </li>
    </ol>
    <!-- Canvas « Encore plus loin », board G (NAR-311) : liste vide, la famille d'abord, en un toucher
         (nom et lien au membre préremplis ; le numéro reste à saisir : l'API n'en connaît pas pour un membre). -->
    <div v-else-if="canManage() && fresh" class="start">
      <p class="start-title">{{ t.homeStates.contactsEmpty.title }}</p>
      <template v-if="familyMembers.length">
        <h3 class="start-family">{{ t.homeStates.contactsEmpty.family }}</h3>
        <ul class="members">
          <li v-for="m in familyMembers" :key="m.userId" class="member">
            <ChildAvatar :name="m.name" :color="m.color" :size="40" />
            <span class="m-who"><strong>{{ m.isMe ? t.homeStates.contactsEmpty.you(m.name) : m.name }}</strong><span>{{ t.family.roles[m.role] }}</span></span>
            <RouterLink class="m-add" :to="{ name: 'contact-nouveau', params: { childId }, query: { name: m.name, member: m.userId } }" :aria-label="t.homeStates.contactsEmpty.addNamed(m.name)">{{ t.homeStates.contactsEmpty.add }}</RouterLink>
          </li>
        </ul>
      </template>
      <RouterLink class="other" :to="{ name: 'contact-nouveau', params: { childId } }">{{ t.homeStates.contactsEmpty.other }}</RouterLink>
    </div>
    <StatusBlock v-else state="empty" :text="t.contacts.empty" />
    <!-- Maquette « Cercle de contacts de l'enfant » : comment lire le cercle. -->
    <section v-if="shown.length" class="legend" aria-labelledby="circle-legend">
      <h3 id="circle-legend" class="lg-title">{{ L.legendTitle }}</h3>
      <p class="lg-lead">{{ L.legendLead(childName || '?') }}</p>
      <p class="lg-k">{{ L.distTitle }}</p>
      <div class="lg-dist">
        <svg width="76" height="76" viewBox="0 0 76 76" aria-hidden="true"><circle cx="38" cy="38" r="36" fill="#FBF6EF" stroke="#E9DFD0" stroke-width="1.5" /><circle cx="38" cy="38" r="25" fill="#F8EFE3" stroke="#E5D6C2" stroke-width="1.5" /><circle cx="38" cy="38" r="15" fill="#F5E6D4" stroke="#E0CAAE" stroke-width="1.5" /><circle cx="38" cy="38" r="8" fill="#D9774A" /></svg>
        <ul>
          <li><span class="sw" style="background:#F5E6D4;border-color:#E0CAAE" /><strong>{{ L.center }}</strong><span>{{ L.centerSub }}</span></li>
          <li><span class="sw" style="background:#F8EFE3;border-color:#E5D6C2" /><strong>{{ L.middle }}</strong><span>{{ L.middleSub }}</span></li>
          <li><span class="sw" style="background:#FBF6EF;border-color:#E9DFD0" /><strong>{{ L.edge }}</strong><span>{{ L.edgeSub }}</span></li>
        </ul>
      </div>
      <p class="lg-note"><span class="num" aria-hidden="true">1</span>{{ L.badgeNote }}</p>
      <p class="lg-k">{{ L.lineTitle }}</p>
      <div class="lg-grid">
        <div class="lg-cell"><svg width="100%" height="22" viewBox="0 0 132 22" aria-hidden="true"><line x1="14" y1="11" x2="116" y2="11" stroke="#3F72C9" stroke-width="6" stroke-linecap="round" /><circle cx="9" cy="11" r="8" fill="#D9774A" /><circle cx="122" cy="11" r="8" fill="#3F72C9" /></svg><strong>{{ L.thick }}</strong><span>{{ L.thickSub }}</span></div>
        <div class="lg-cell"><svg width="100%" height="22" viewBox="0 0 132 22" aria-hidden="true"><line x1="14" y1="11" x2="116" y2="11" stroke="#7357C4" stroke-width="3" stroke-linecap="round" opacity="0.5" /><circle cx="9" cy="11" r="8" fill="#D9774A" /><circle cx="122" cy="11" r="8" fill="#7357C4" /></svg><strong>{{ L.thin }}</strong><span>{{ L.thinSub }}</span></div>
        <div class="lg-cell"><svg width="100%" height="22" viewBox="0 0 132 22" aria-hidden="true"><line x1="14" y1="11" x2="116" y2="11" stroke="#2F7356" stroke-width="2.5" stroke-dasharray="5 6" stroke-linecap="round" /><circle cx="9" cy="11" r="8" fill="#D9774A" /><circle cx="122" cy="11" r="8" fill="#2F7356" /><g transform="translate(58 1)" stroke="#2F7356" stroke-width="2" fill="#FFFFFF" stroke-linecap="round"><circle cx="9" cy="10" r="8" /><path d="M9 6v4l2.5 1.5" fill="none" /></g></svg><strong>{{ L.dashed }}</strong><span>{{ L.dashedSub }}</span></div>
        <div class="lg-cell"><svg width="100%" height="22" viewBox="0 0 132 22" aria-hidden="true"><circle cx="11" cy="11" r="9.5" fill="#EEF5F0" stroke="#7FAF94" stroke-width="1.5" stroke-dasharray="3 3" /><path d="M11 6.5v9M6.5 11h9" stroke="#2F7356" stroke-width="2.2" stroke-linecap="round" /></svg><strong>{{ L.free }}</strong><span>{{ L.freeSub }}</span></div>
      </div>
    </section>
    <RouterLink v-if="canManage() && shown.length && shown.length < contacts.max" class="add" :to="{ name: 'contact-nouveau', params: { childId } }">
      {{ t.contacts.addPerson(contacts.max - shown.length) }}
    </RouterLink>
  </SectionCard>
</template>

<style scoped>
/* Canvas, board 05 (NAR-297). */
.stale {
  opacity: 0.45;
  pointer-events: none;
  transition: opacity 0.15s;
}
.circle {
  position: relative;
  height: 312px;
  margin-bottom: 12px;
  border-radius: 24px;
  background: var(--surface);
}
.ring {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 220px;
  height: 220px;
  transform: translate(-50%, -50%);
  border: 2px dashed var(--k-line, #e6dccf);
  border-radius: 50%;
}
.center {
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  border-radius: 50%;
  box-shadow: 0 0 0 5px var(--surface), 0 0 0 8px var(--k-ring-orange, #f3c6a6);
}
.spot {
  position: absolute;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  transform: translate(-50%, -22px);
  animation: spot-in var(--duree-feuille, 280ms) var(--courbe-entree, ease-out);
}
.spot.empty {
  transform: translate(-50%, -16px);
}
/* Animation 20 (canvas) : le contact ajouté grandit dans sa place en pointillés, 280 ms ; fondu seul si réduit. */

.spot.pop > :first-child {
  animation: spot-grow var(--duree-feuille, 280ms) var(--courbe-entree, ease-out) both;
}
.spot.pop::before {
  content: '';
  position: absolute;
  top: 0;
  left: 50%;
  width: 44px;
  height: 44px;
  border: 2px dashed #b9b2a6;
  border-radius: 50%;
  transform: translateX(-50%);
  animation: spot-ring var(--duree-feuille, 280ms) var(--courbe-sortie, ease-in) both;
  pointer-events: none;
}
@keyframes spot-grow {
  from { opacity: 0; transform: scale(0.4); }
}
@keyframes spot-ring {
  to { opacity: 0; transform: translateX(-50%) scale(1.2); }
}
@keyframes spot-in {
  from { opacity: 0; }
}
.spot-name {
  max-width: 72px;
  overflow: hidden;
  font-size: 11px;
  font-weight: 900;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.spot-name::after {
  content: attr(data-name);
}
.free {
  display: block;
  width: 32px;
  height: 32px;
  border: 2px dashed #b9b2a6;
  border-radius: 50%;
  box-sizing: border-box;
}
.list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.row {
  position: relative;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  border-radius: 18px;
  background: var(--surface);
}
.grip {
  display: grid;
  flex: none;
  place-items: center;
  width: 44px;
  height: 44px;
  margin: -6px -6px -6px 0;
  border-radius: 12px;
  color: var(--text-mute, #8a8f99);
  cursor: grab;
  touch-action: none;
}
.grip :deep(svg) {
  color: inherit !important;
}
.dragging .grip {
  cursor: grabbing;
}
.row.changed {
  box-shadow: inset 0 0 0 2px #8cbfa2;
}
.changed-line {
  color: #206b4a;
  font-weight: 800;
}
.row.held {
  z-index: 1;
  box-shadow: 0 10px 24px rgb(31 35 48 / 0.18);
}
.list:not(.dragging) .row {
  transition: transform var(--duree-petit, 200ms) var(--courbe-entree, ease-out);
}
.rank {
  display: grid;
  flex: none;
  place-items: center;
  width: 26px;
  height: 26px;
  border-radius: 8px;
  background: var(--k-soft-fill, #ece6df);
  color: var(--k-ink, #1f2330);
  font-size: 13px;
  font-weight: 900;
  touch-action: none;
}
.rank.parent {
  background: #1f2330;
  color: #fff;
}
.rank.grab {
  cursor: grab;
}
.contact {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  gap: 12px;
  min-width: 0;
  min-height: 48px;
  color: inherit;
  text-decoration: none;
}
.who {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-width: 0;
}
.name {
  font-size: 16px;
  font-weight: 900;
}
.role {
  margin-left: 6px;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--k-soft-fill, #ece6df);
  color: var(--k-mute, #5b5f6b);
  font-size: 11px;
  font-weight: 900;
  vertical-align: 2px;
}
.line {
  color: var(--k-soft, #464a55);
  font-size: 13px;
  font-weight: 700;
}
/* Clavier et lecteur d'écran : Monter / Descendre, visibles au focus seulement. */
.sr-move {
  position: absolute;
  right: 8px;
  display: flex;
  gap: 4px;
  opacity: 0;
  pointer-events: none;
}
.sr-move:focus-within {
  opacity: 1;
  pointer-events: auto;
}
.icon {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border: 0;
  border-radius: 12px;
  background: var(--surface-muted);
  color: var(--text);
  cursor: pointer;
}
.add {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 52px;
  margin-top: 12px;
  border: 2px dashed #8cbfa2;
  border-radius: 16px;
  background: var(--k-green-soft, #e3f2e8);
  color: var(--k-green-ink, #206b4a);
  font-size: 16px;
  font-weight: 900;
  text-decoration: none;
}
/* Canvas « Encore plus loin », board G (NAR-311) : la famille d'abord. */
.start {
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin-top: 8px;
}
.start-title {
  margin: 0;
  color: #5b5f6b;
  font-size: 14px;
  font-weight: 800;
  text-align: center;
}
.start-family {
  margin: 0;
  font-size: 18px;
  font-weight: 900;
  text-align: center;
}
.members {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.member {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px;
  border-radius: 18px;
  background: #fff;
}
.m-who {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-width: 0;
}
.m-who strong {
  font-size: 15px;
  font-weight: 900;
  overflow-wrap: anywhere;
}
.m-who span {
  color: #5b5f6b;
  font-size: 12px;
  font-weight: 700;
}
.m-add {
  display: grid;
  flex: none;
  place-items: center;
  min-height: 44px;
  padding: 0 14px;
  border-radius: 12px;
  background: #e3f2e8;
  color: #206b4a;
  font-size: 13px;
  font-weight: 900;
  text-decoration: none;
}
.other {
  align-self: center;
  padding: 10px;
  color: #206b4a;
  font-size: 14px;
  font-weight: 900;
  text-decoration: none;
}
.m-add:focus-visible,
.other:focus-visible {
  outline: var(--focus-ring);
  outline-offset: var(--focus-offset);
}
.legend {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 12px;
  padding: 18px;
  border-radius: 22px;
  background: var(--surface);
}
.lg-title {
  margin: 0;
  font-size: 18px;
  font-weight: 900;
}
.lg-lead {
  margin: -6px 0 4px;
  color: var(--text-soft);
  font-size: 13px;
  font-weight: 600;
}
.lg-k {
  margin: 4px 0 0;
  color: var(--text-mute, #6b6a66);
  font-size: 12px;
  font-weight: 800;
  letter-spacing: 0.05em;
  text-transform: uppercase;
}
.lg-dist {
  display: flex;
  align-items: center;
  gap: 14px;
}
.lg-dist svg {
  flex: none;
}
.lg-dist ul {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.lg-dist li {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 13px;
}
.lg-dist li span:last-child {
  color: var(--text-soft);
  font-weight: 600;
}
.sw {
  flex: none;
  width: 14px;
  height: 14px;
  border: 1.5px solid;
  border-radius: 50%;
}
.lg-note {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 0;
  padding: 8px 12px;
  border-radius: 12px;
  background: var(--surface-muted, #f8f5ef);
  font-size: 13px;
  font-weight: 600;
}
.num {
  display: grid;
  flex: none;
  place-items: center;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background: #1e1f2b;
  color: #fff;
  font-size: 12px;
  font-weight: 900;
}
.lg-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.lg-cell {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 12px;
  border-radius: 16px;
  background: var(--surface-muted, #f8f5ef);
}
.lg-cell strong {
  margin-top: 4px;
  font-size: 14px;
  font-weight: 900;
  line-height: 1.2;
}
.lg-cell span {
  color: var(--text-soft);
  font-size: 12px;
  font-weight: 600;
  line-height: 1.3;
}
</style>
