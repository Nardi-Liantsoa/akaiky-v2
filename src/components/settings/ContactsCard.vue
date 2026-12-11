<script setup lang="ts">
import { computed, inject, nextTick, ref, watch, type Ref } from 'vue'
import { RouterLink } from 'vue-router'
import { ApiError } from '../../api/http'
import { reorderContacts } from '../../api/contacts'
import ChildAvatar from '../parent/ChildAvatar.vue'
import AppIcon from '../ui/AppIcon.vue'
import SectionCard from '../ui/SectionCard.vue'
import StatusBlock from '../ui/StatusBlock.vue'
import { useT } from '../../composables/useT'
import { contactErrorText } from '../../lib/contactErrors'
import { formatPhone } from '../../lib/phone'
import { children } from '../../store/children'
import { contacts, loadContacts } from '../../store/contacts'
import { canManage } from '../../store/family'

const props = defineProps<{ childId: string }>()
const t = useT()
const childName = computed(() => children.items.find((c) => c.id === props.childId)?.firstName ?? '')
const childColor = computed(() => children.items.find((c) => c.id === props.childId)?.avatarColor ?? 'orange')
// Places autour de l'enfant (canvas, board 05) : une par contact possible, sur un cercle, la première en haut.
const places = computed(() => Array.from({ length: contacts.max }, (_, i) => {
  const a = (i / contacts.max) * 2 * Math.PI
  return { x: 50 + 38 * Math.sin(a), y: 50 - 38 * Math.cos(a) }
}))
// Page de section sur téléphone : liste en carte, ajout sur toute la largeur (maquette page 20).
const inHeader = inject<Ref<boolean> | null>('sectionTitleInHeader', null)
const flatList = computed(() => !!inHeader?.value)
const busy = ref(false)
const error = ref('')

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
const ordered = computed(() => {
  const order = dragOrder.value
  if (!order) return shown.value
  return order.map((id) => shown.value.find((c) => c.id === id)).filter((c): c is (typeof shown.value)[number] => !!c)
})
function dragStart(e: PointerEvent, id: string) {
  if (busy.value || !fresh.value || (e.pointerType === 'mouse' && e.button !== 0)) return
  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  startY = e.clientY
  rows = [...(list.value?.querySelectorAll<HTMLElement>('li[data-id]') ?? [])].map((li) => { const r = li.getBoundingClientRect(); return { id: li.dataset.id ?? '', mid: r.top + r.height / 2 } })
  dragOrder.value = contacts.items.map((c) => c.id)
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
  const index = others.filter((r) => r.mid < y).length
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
  const same = order.every((id, i) => contacts.items[i]?.id === id)
  if (same) { dragOrder.value = null; return }
  await save(order)
  dragOrder.value = null
}
async function move(index: number, delta: number) {
  const target = index + delta
  if (busy.value || target < 0 || target >= contacts.items.length) return
  const ids = contacts.items.map((c) => c.id)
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
async function save(ids: string[]): Promise<boolean> {
  busy.value = true
  error.value = ''
  try {
    await reorderContacts(props.childId, ids)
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
  <SectionCard class="contacts" flat :class="{ stale: !fresh }" :aria-busy="!fresh" :title="t.contacts.title" :help="childName ? t.contacts.intro(childName) : t.contacts.orderHint">
    <!-- Remplissage (maquette page 20) : « 3 contacts » et « 6 maximum » au-dessus d'une barre. -->
    <div class="fill">
      <span class="fill-count">{{ t.contacts.fillCount(shown.length) }}</span>
      <span class="fill-max">{{ t.contacts.fillMaxFree(contacts.max, Math.max(0, contacts.max - shown.length)) }}</span>
      <!-- Une case par place (maquette « Réglages – version vivante », page 3). -->
      <span class="bar visually-hidden" role="meter" :aria-valuenow="shown.length" aria-valuemin="0" :aria-valuemax="contacts.max" :aria-label="t.contacts.count(shown.length, contacts.max)">
        <span v-for="n in contacts.max" :key="n" class="seg" :class="{ on: n <= shown.length }" />
      </span>
    </div>
    <!-- Canvas, board 05 (NAR-297) : l'enfant au centre de son cercle, ses contacts autour, places libres en pointillés. -->
    <div class="circle" aria-hidden="true">
      <span class="ring" />
      <span class="center"><ChildAvatar :name="childName || '?'" :color="childColor" :size="60" /></span>
      <span v-for="(p, i) in places" :key="i" class="spot" :style="{ left: `${p.x}%`, top: `${p.y}%` }">
        <template v-if="ordered[i]"><ChildAvatar :name="ordered[i].name" :color="ordered[i].avatarColor" :size="38" /><span class="spot-name" :data-name="ordered[i].name" /></template>
        <span v-else class="free" />
      </span>
    </div>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <ol v-if="shown.length" ref="list" class="list" :class="{ dragging: !!dragging, card: flatList }">
      <li v-for="(c, i) in ordered" :key="c.id" :data-id="c.id" :class="{ held: dragging === c.id }" :style="dragging === c.id ? { transform: `translateY(${heldShift}px)` } : undefined">
        <!-- Poignée ⠿ (doigt, souris) : cachée aux lecteurs d'écran, qui ont Monter / Descendre. -->
        <span
          v-if="canManage() && shown.length > 1" class="grip" aria-hidden="true"
          @pointerdown="dragStart($event, c.id)" @pointermove="dragMove" @pointerup="dragEnd" @pointercancel="dragCancel"
        ><AppIcon name="grip" :size="20" /></span>
        <!-- Avatar avec son rang d'appel en pastille, nom, « Parent principal », numéro ; crayon à droite. -->
        <span class="contact">
          <span class="av-wrap">
            <ChildAvatar :name="c.name" :color="c.avatarColor" :size="46" />
            <span class="rank" :class="{ parent: c.memberRole === 'owner' || c.memberRole === 'manager' }" aria-hidden="true">{{ i + 1 }}</span>
          </span>
          <span class="who">
            <span class="name-line">
              <span class="name">{{ c.name }}</span>
              <span v-if="c.memberRole" :id="`contact-role-${c.id}`" class="role">{{ t.family.roles[c.memberRole] }}</span>
            </span>
            <span :id="`contact-phone-${c.id}`" class="phone" data-selectable>{{ formatPhone(c.phone) }}</span>
          </span>
        </span>
        <span v-if="canManage()" class="actions sr-move">
          <!-- Déplacement impossible (premier, dernier) : flèche absente plutôt que grisée (NAR-222) ;
               une place vide garde les flèches alignées d'une ligne à l'autre. -->
          <button v-if="i > 0" class="icon" type="button" :disabled="busy" :aria-label="t.contacts.moveUp(c.name)" @click="move(i, -1)"><AppIcon name="chevron-up" :size="22" /></button>
          <span v-else class="icon-gap" aria-hidden="true" />
          <button v-if="i < shown.length - 1" class="icon" type="button" :disabled="busy" :aria-label="t.contacts.moveDown(c.name)" @click="move(i, 1)"><AppIcon name="chevron-down" :size="22" /></button>
          <span v-else class="icon-gap" aria-hidden="true" />
        </span>
        <RouterLink
          v-if="canManage()" class="edit" :to="{ name: 'contact', params: { childId, id: c.id } }"
          :aria-label="t.contacts.edit(c.name)"
        >
          <AppIcon name="edit" :size="20" />
        </RouterLink>
      </li>
    </ol>
    <StatusBlock v-else state="empty" :text="t.contacts.empty" />
    <p v-if="canManage() && shown.length > 1" class="drag-hint">{{ t.contacts.dragHintBefore }}<AppIcon name="grip" :size="16" />{{ t.contacts.dragHintAfter }}</p>
    <RouterLink v-if="canManage() && shown.length < contacts.max" class="add" :to="{ name: 'contact-nouveau', params: { childId } }">
      <AppIcon name="plus" :size="20" />{{ t.contacts.add }}
    </RouterLink>
  </SectionCard>
</template>

<style scoped>
/* Canvas, board 05 (NAR-297) : cercle de confiance. */
.circle {
  position: relative;
  height: 240px;
  margin-bottom: var(--space-3);
  border-radius: 24px;
  background: var(--surface);
}
.ring {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 182px;
  height: 182px;
  transform: translate(-50%, -50%);
  border: 2px dashed var(--border-strong);
  border-radius: 50%;
}
.center {
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  border-radius: 50%;
  box-shadow: 0 0 0 5px var(--surface), 0 0 0 8px color-mix(in srgb, var(--accent) 25%, var(--surface));
}
.spot {
  position: absolute;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  transform: translate(-50%, -19px);
  animation: spot-in var(--duree-feuille, 280ms) var(--courbe-entree, ease-out);
}
@keyframes spot-in {
  from { transform: translate(-50%, -19px) scale(0.4); opacity: 0; }
}
.spot-name::after {
  content: attr(data-name);
}
.spot-name {
  max-width: 72px;
  overflow: hidden;
  font-size: 0.7rem;
  font-weight: 900;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.free {
  width: 32px;
  height: 32px;
  margin-top: 3px;
  border: 2px dashed var(--border-strong);
  border-radius: 50%;
}
.rank.parent {
  border-radius: 6px;
}
/* Maquette « Réglages – version vivante », page 3 (NAR-291). */
.stale {
  opacity: 0.45;
  pointer-events: none;
  transition: opacity 0.15s;
}
.fill {
  display: grid;
  grid-template-columns: 1fr auto;
  align-items: baseline;
  gap: 8px;
  margin-bottom: var(--space-3);
}
.fill-count {
  font-size: 1rem;
  font-weight: 900;
}
.fill-max {
  color: var(--text-soft);
  font-size: 0.85rem;
  font-weight: 800;
}
.bar {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: 1fr;
  grid-column: 1 / -1;
  gap: 5px;
}
.seg {
  height: 9px;
  border-radius: 5px;
  background: #e6e2da;
}
.seg.on {
  background: var(--journal-green);
}
.list {
  margin: 0;
  padding: 4px 14px;
  border-radius: 20px;
  background: var(--surface);
  list-style: none;
}
.list li {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 0;
  border-bottom: 1px solid var(--border);
}
.list li:last-child {
  border-bottom: 0;
}
.contact {
  display: flex;
  flex: 1 1 0;
  align-items: center;
  gap: 12px;
  min-width: 0;
}
.av-wrap {
  position: relative;
  flex: none;
}
.rank {
  position: absolute;
  top: -4px;
  right: -6px;
  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
  border: 2px solid var(--surface);
  border-radius: 50%;
  background: var(--ink, #1f2330);
  color: #fff;
  font-size: 0.7rem;
  font-weight: 900;
}
.who {
  display: grid;
  min-width: 0;
}
.name-line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
}
.name {
  font-size: 1.05rem;
  font-weight: 900;
  overflow-wrap: anywhere;
}
.role {
  padding: 2px 8px;
  border-radius: 6px;
  background: var(--surface-muted);
  color: var(--text-soft);
  font-size: 0.72rem;
  font-weight: 800;
}
/* Un numéro ne se coupe jamais au milieu. */
.phone {
  color: var(--text-soft);
  font-size: 0.92rem;
  font-weight: 700;
  white-space: nowrap;
}
.edit {
  display: grid;
  flex: none;
  place-items: center;
  width: var(--tap);
  height: var(--tap);
  border-radius: 12px;
  background: #eef2ff;
  color: var(--navy);
}
.edit :deep(svg) {
  color: inherit;
}
.actions {
  display: flex;
  flex: none;
  gap: 2px;
}
.icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: var(--tap);
  height: var(--tap);
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--text-soft);
  cursor: pointer;
}
.icon-gap {
  width: var(--tap);
  height: var(--tap);
}
.icon:disabled {
  opacity: 0.35;
  cursor: default;
}
.icon:focus-visible,
.edit:focus-visible,
.add:focus-visible {
  outline: 3px solid var(--accent);
  outline-offset: 2px;
}
/* Poignée ⠿ : 32 × 48 px, le doigt tient la ligne sans faire défiler la page. */
.grip {
  display: inline-grid;
  flex: none;
  place-items: center;
  width: 28px;
  height: var(--tap);
  margin: 0 -6px 0 -4px;
  color: var(--text-mute);
  cursor: grab;
  touch-action: none;
}
.dragging .grip {
  cursor: grabbing;
}
.list li.held {
  position: relative;
  z-index: 2;
  border-radius: var(--radius-sm);
  background: var(--surface-card);
  box-shadow: var(--shadow-float);
}
.dragging {
  user-select: none;
}
/* Monter / Descendre : pour le clavier et les lecteurs d'écran ; visibles seulement avec le focus. */
.sr-move:not(:focus-within) {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
.drag-hint {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  margin: var(--space-3) 0 0;
  color: var(--text-soft);
  font-size: 0.85rem;
  font-weight: 700;
}
.drag-hint :deep(svg) {
  color: var(--text);
}
.add {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  min-height: 56px;
  margin-top: var(--space-4);
  border: 2px dashed color-mix(in srgb, var(--journal-green) 45%, transparent);
  border-radius: 18px;
  background: #e3f5ea;
  color: var(--journal-green);
  font-size: 1.05rem;
  font-weight: 900;
  text-decoration: none;
}
.add :deep(svg) {
  color: inherit;
}
</style>
