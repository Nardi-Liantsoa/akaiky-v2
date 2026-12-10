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
import { useMediaQuery } from '../../composables/useMediaQuery'
import { contactErrorText } from '../../lib/contactErrors'
import { formatPhone } from '../../lib/phone'
import { children } from '../../store/children'
import { contacts, loadContacts } from '../../store/contacts'
import { canManage } from '../../store/family'

const props = defineProps<{ childId: string }>()
const t = useT()
// Écran large (maquette 05, NAR-232) : bouton « Modifier » par ligne. Téléphone : la ligne entière
// ouvre la fiche (NAR-207), la place va au nom et au numéro.
const wide = useMediaQuery('(min-width: 560px)')
const childName = computed(() => children.items.find((c) => c.id === props.childId)?.firstName ?? '')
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
      <span class="fill-max">{{ t.contacts.fillMax(contacts.max) }}</span>
      <span class="bar" role="meter" :aria-valuenow="shown.length" aria-valuemin="0" :aria-valuemax="contacts.max" :aria-label="t.contacts.count(shown.length, contacts.max)">
        <span class="bar-fill" :style="{ width: `${Math.min(100, (shown.length / Math.max(1, contacts.max)) * 100)}%` }" />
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
        <span class="rank" aria-hidden="true">{{ i + 1 }}</span>
        <!-- Téléphone, gestionnaire : la ligne du contact ouvre sa fiche (« Modifier Maman ») ; nom,
             rôle et numéro restent lus, en description (NAR-207). Écran large : bouton « Modifier ». -->
        <component
          :is="canManage() && !wide ? RouterLink : 'span'" class="contact"
          v-bind="canManage() && !wide ? { to: { name: 'contact', params: { childId, id: c.id } }, 'aria-label': t.contacts.edit(c.name), 'aria-describedby': `${c.memberRole ? `contact-role-${c.id} ` : ''}contact-phone-${c.id}` } : {}"
        >
          <ChildAvatar :name="c.name" :color="c.avatarColor" :size="wide ? 48 : 40" />
          <span class="who">
            <span class="name-line">
              <span class="name">{{ c.name }}</span>
              <span v-if="c.memberRole" :id="`contact-role-${c.id}`" class="role">{{ t.family.roles[c.memberRole] }}</span>
            </span>
            <span :id="`contact-phone-${c.id}`" class="phone" data-selectable>{{ formatPhone(c.phone) }}</span>
          </span>
          <!-- Téléphone : la ligne s'ouvre pour modifier ; l'icône crayon le montre (cachée sous 400 px, place au numéro). -->
          <AppIcon v-if="canManage() && !wide" class="go" name="edit" :size="20" />
        </component>
        <span v-if="canManage()" class="actions sr-move">
          <!-- Déplacement impossible (premier, dernier) : flèche absente plutôt que grisée (NAR-222) ;
               une place vide garde les flèches alignées d'une ligne à l'autre. -->
          <button v-if="i > 0" class="icon" type="button" :disabled="busy" :aria-label="t.contacts.moveUp(c.name)" @click="move(i, -1)"><AppIcon name="chevron-up" :size="22" /></button>
          <span v-else class="icon-gap" aria-hidden="true" />
          <button v-if="i < shown.length - 1" class="icon" type="button" :disabled="busy" :aria-label="t.contacts.moveDown(c.name)" @click="move(i, 1)"><AppIcon name="chevron-down" :size="22" /></button>
          <span v-else class="icon-gap" aria-hidden="true" />
        </span>
        <RouterLink
          v-if="canManage() && wide" class="btn btn-ghost edit" :to="{ name: 'contact', params: { childId, id: c.id } }"
          :aria-label="t.contacts.edit(c.name)"
        >
          <AppIcon name="edit" :size="18" />{{ t.contacts.editShort }}
        </RouterLink>
      </li>
    </ol>
    <StatusBlock v-else state="empty" :text="t.contacts.empty" />
    <p v-if="canManage() && shown.length > 1" class="drag-hint">{{ t.contacts.dragHint }}</p>
    <RouterLink v-if="canManage() && shown.length < contacts.max" class="btn btn-tinted add" :class="{ 'btn-block': flatList }" :to="{ name: 'contact-nouveau', params: { childId } }">
      <AppIcon name="plus" :size="20" />{{ t.contacts.add }}
    </RouterLink>
  </SectionCard>
</template>

<style scoped>
/* Maquette 05 (NAR-232) : compteur en badge teinté ; lignes rang · avatar · nom + rôle en badge ·
 * numéro ; flèches d'ordre sans cadre ; « Modifier » bordé (écran large) ; ajout en bouton teinté. */
.stale {
  opacity: 0.45;
  pointer-events: none;
  transition: opacity 0.15s;
}
.list {
  list-style: none;
  margin: 0;
  padding: 0;
}
.list li {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  padding: 14px 0;
  border-bottom: 1px solid var(--border);
}
.rank {
  width: 1.2em;
  color: var(--text-soft);
  font-weight: 800;
  text-align: center;
}
.contact {
  display: flex;
  /* Base 0 : la ligne ne passe à la suivante que si le contact ne tient pas à sa largeur
     minimale (numéro entier), pas dès que le nom est long. */
  flex: 1 1 0;
  align-items: center;
  gap: 12px;
  min-height: var(--tap);
  border-radius: var(--radius-sm);
  color: inherit;
  text-decoration: none;
}
.who {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 2px;
}
.name-line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
}
.name {
  font-weight: 800;
  overflow-wrap: anywhere;
}
.role {
  padding: 2px 10px;
  border-radius: 999px;
  background: var(--surface-muted);
  color: var(--text-soft);
  font-size: var(--fs-small);
  font-weight: 800;
}
/* Un numéro ne se coupe jamais au milieu. */
.phone {
  color: var(--text-soft);
  font-weight: 600;
  white-space: nowrap;
}
.actions {
  display: flex;
  flex: none;
  gap: 2px;
  /* Place trop juste (police agrandie, 320 px) : les boutons passent sous le contact, à
     droite, plutôt que le numéro, jamais coupé, ne passe dessous. */
  margin-left: auto;
}
/* Téléphone étroit : Monter au-dessus de Descendre, la ligne garde sa largeur pour le
   nom et le numéro (cibles de 48 px gardées). */
@media (max-width: 400px) {
  .actions {
    flex-direction: column;
  }
  /* Place pour le numéro entier à côté des flèches : écarts resserrés (avatar de 40 px), sans
     chevron (la ligne reste un lien « Modifier Maman »). */
  .list li,
  .contact {
    gap: 8px;
  }
  .go {
    display: none;
  }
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
.icon:hover:not(:disabled) {
  background: var(--surface-muted);
}
.icon-gap {
  width: var(--tap);
  height: var(--tap);
}
.icon:disabled {
  opacity: 0.35;
  cursor: default;
}
.edit {
  flex: none;
}
.go {
  flex: none;
}
.icon:focus-visible,
.contact:focus-visible,
.add:focus-visible {
  outline: 3px solid var(--accent);
  outline-offset: 2px;
}
.add {
  gap: 8px;
  margin-top: var(--space-4);
}
/* Liste en carte sur téléphone (maquette page 20). */
.list.card {
  padding: 4px 16px;
}
.list.card li:last-child {
  border-bottom: 0;
}
/* Remplissage (maquette page 20). */
.fill {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 6px;
  margin-bottom: var(--space-3);
  font-size: var(--fs-small);
  font-weight: 800;
}
.fill-max {
  color: var(--text-soft);
}
.bar {
  grid-column: 1 / -1;
  height: 6px;
  overflow: hidden;
  border-radius: var(--radius-pill);
  background: var(--surface-muted);
}
.bar-fill {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--accent);
}
/* Poignée ⠿ : 40 × 48 px, le doigt tient la ligne sans faire défiler la page. */
.grip {
  display: inline-grid;
  flex: none;
  place-items: center;
  width: 40px;
  height: var(--tap);
  margin: 0 -8px 0 -8px;
  color: var(--text-soft);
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
  margin: var(--space-3) 0 0;
  color: var(--text-soft);
  font-size: var(--fs-small);
  text-align: center;
}
</style>
