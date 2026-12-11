<script setup lang="ts">
import { getSchedules, type Schedule } from '../../api/schedules'
import { toTimeInput } from '../../lib/schedule'
import AppIcon from '../ui/AppIcon.vue'
import { summaryChanged } from '../../store/settingsSummary'
import { afterSave } from '../../composables/useConfigSync'
import { computed, nextTick, ref, watch } from 'vue'
import { getApps, setAllowedApps, type ChildApps } from '../../api/apps'
import { ApiError } from '../../api/http'
import { useT } from '../../composables/useT'
import { errorText } from '../../lib/errors'
import { canManage } from '../../store/family'
import ChildSheet from '../parent/ChildSheet.vue'
import { children } from '../../store/children'
import SectionCard from '../ui/SectionCard.vue'
import StatusBlock from '../ui/StatusBlock.vue'

// Applications autorisées sur le téléphone de l'enfant (NAR-143, maquette écran 8) : puces
// « ✓ Appareil photo », « + Ajouter » ouvre la liste des applications envoyée par le
// téléphone. 4 au plus. Un contact (member) voit la liste sans pouvoir la changer. Pas
// d'affichage anticipé : la liste suit la réponse du serveur.
const props = defineProps<{ childId: string }>()
// « Cachées pendant l'école, de 08:00 à 16:00 » (canvas, board 07) : la première plage active de l'enfant.
const slots = ref<Schedule[]>([])
watch(() => props.childId, async (id) => { slots.value = []; const list = await getSchedules(id).catch(() => null); if (list && id === props.childId) slots.value = list }, { immediate: true })
const firstSlot = computed(() => slots.value.find((x) => x.enabled) ?? null)
const t = useT()

const data = ref<ChildApps | null>(null)
const status = ref<'loading' | 'ready' | 'error'>('loading')
// Deux erreurs distinctes, jamais affichées ensemble : celle du chargement (avec
// « Réessayer ») l'emporte sur celle de la dernière action.
const loadError = ref('')
const error = ref('')
const busy = ref(false)
const picking = ref(false)

let loadId = 0
async function load(childId: string) {
  const id = ++loadId
  status.value = 'loading'
  try {
    const res = await getApps(childId)
    if (id !== loadId) return
    data.value = res
    status.value = 'ready'
  } catch (e) {
    if (id !== loadId) return
    loadError.value = errorText(e, t.value)
    status.value = 'error'
  }
}
// Autre enfant : liste fermée, erreur effacée, données relues.
watch(() => props.childId, (id) => { picking.value = false; error.value = ''; busy.value = false; data.value = null; void load(id) }, { immediate: true })

const max = computed(() => data.value?.max ?? 4)
const allowed = computed(() => data.value?.allowed ?? [])
const icons = computed(() => new Map((data.value?.inventory ?? []).map((a) => [a.package, a.icon])))
const addable = computed(() => (data.value?.inventory ?? []).filter((a) => !a.allowed))
const full = computed(() => allowed.value.length >= max.value)
// Suggestions de l'inventaire (canvas « Encore plus loin », board G, NAR-311) : aucune application autorisée,
// trois d'abord celles d'usage courant pour un enfant (appareil photo, calculatrice, horloge…), repérées par
// leur paquet, sinon dans l'ordre reçu ; ensuite une seule, comme avant.
const USEFUL = ['camera', 'calculator', 'clock', 'music', 'gallery', 'photos', 'calendar']
const usefulRank = (pkg: string) => { const i = USEFUL.findIndex((w) => pkg.toLowerCase().includes(w)); return i < 0 ? USEFUL.length : i }
const suggestions = computed(() => (allowed.value.length ? addable.value.slice(0, 1) : [...addable.value].sort((a, b) => usefulRank(a.package) - usefulRank(b.package)).slice(0, 3)))
// Refonte (NAR-267, maquette pages 22 et 34) : emplacements libres en pointillés, feuille d'ajout avec recherche.
const childName = computed(() => children.items.find((c) => c.id === props.childId)?.firstName ?? '')
const free = computed(() => Math.max(0, max.value - allowed.value.length))
const query = ref('')
const opener = ref<HTMLElement | null>(null)
const matches = computed(() => { const q = query.value.trim().toLocaleLowerCase(); return q ? addable.value.filter((a) => a.label.toLocaleLowerCase().includes(q)) : addable.value })
function openPicker(e: MouseEvent) { opener.value = e.currentTarget as HTMLElement; query.value = ''; error.value = ''; picking.value = true }
// Après un ajout, l'emplacement touché peut disparaître : le focus va au premier emplacement libre, sinon au titre.
const chosenTitle = ref<HTMLElement | null>(null)
watch(picking, async (open) => {
  if (open || opener.value?.isConnected) return
  await nextTick()
  const next = chosenTitle.value?.closest('section')?.querySelector<HTMLElement>('.slot')
  ;(next ?? chosenTitle.value)?.focus()
})

function messageOf(e: unknown) {
  const errs = t.value.allowedApps.errors
  if (e instanceof ApiError && e.code && e.code in errs) {
    const text = errs[e.code as keyof typeof errs]
    // Paquet nommé par le serveur : son nom affiché (liste autorisée ou inventaire), sinon le paquet.
    if (!e.pkg) return text
    const name = allowed.value.find((a) => a.package === e.pkg)?.label ?? data.value?.inventory.find((a) => a.package === e.pkg)?.label ?? e.pkg
    return t.value.allowedApps.refused(name, text)
  }
  return errorText(e, t.value)
}

async function save(packages: string[]) {
  if (busy.value || !canManage()) return
  const childId = props.childId
  busy.value = true
  error.value = ''
  try {
    await setAllowedApps(childId, packages)
    summaryChanged()
    afterSave(childId)
    if (childId !== props.childId) return
    picking.value = false
    // Relu : drapeaux « autorisée » de l'inventaire et liste à jour, en une seule source.
    await load(childId)
  } catch (e) {
    if (childId === props.childId) error.value = messageOf(e)
  } finally {
    if (childId === props.childId) busy.value = false
  }
}
const add = (pkg: string) => save([...allowed.value.map((a) => a.package), pkg])
const remove = (pkg: string) => save(allowed.value.map((a) => a.package).filter((p) => p !== pkg))
</script>

<template>
  <SectionCard id="applications" class="apps" flat tabindex="-1" :title="t.allowedApps.title" :help="data ? t.allowedApps.placesTaken(allowed.length, max) : undefined">
    <StatusBlock v-if="status === 'error'" state="error" :text="`${t.allowedApps.loadError} ${loadError}`" @retry="load(childId)" />
    <p v-else-if="error && !picking" class="error" role="alert">{{ error }}</p>
    <template v-if="data">
      <!-- Canvas, board 07 (NAR-300) : l'écran de l'enfant en sombre, quatre places ; retirer par la
           petite croix ; les places libres en pointillés, la première ouvre le choix. -->
      <section class="screen" :aria-labelledby="`apps-chosen-${childId}`">
        <div class="screen-head">
          <h2 :id="`apps-chosen-${childId}`" ref="chosenTitle" class="screen-title" tabindex="-1">{{ t.allowedApps.onPhone(childName) }}</h2>
        </div>
        <ul class="places">
          <li v-for="(a, i) in allowed" :key="a.package" class="app" :class="{ blocked: a.blocked }">
            <span class="tile" :class="`c${i % 4}`">
              <img v-if="icons.get(a.package)" class="app-icon" :src="`data:image/png;base64,${icons.get(a.package)}`" alt="" width="48" height="48">
              <span v-else class="glyph" aria-hidden="true">{{ [...a.label][0] }}</span>
              <button v-if="canManage()" class="remove" type="button" :aria-label="t.allowedApps.remove(a.label)" :disabled="busy" @click="remove(a.package)"><AppIcon name="cross" :size="14" /></button>
            </span>
            <span class="app-name">{{ a.blocked ? t.allowedApps.blocked(a.label) : a.label }}</span>
          </li>
          <li v-for="n in free" :key="`free-${n}`" class="app free">
            <button v-if="n === 1 && canManage() && data.inventory.length" class="tile slot" type="button" :aria-label="t.allowedApps.freeSlot" aria-haspopup="dialog" :disabled="busy" @click="openPicker"><AppIcon name="plus" :size="24" /></button>
            <span v-else class="tile slot" aria-hidden="true" />
            <span class="app-name" aria-hidden="true">{{ t.allowedApps.freeShort }}</span>
          </li>
        </ul>
        <p class="screen-note"><AppIcon name="clock" :size="16" />{{ firstSlot ? t.allowedApps.hiddenDuring(firstSlot.label, toTimeInput(firstSlot.startMin), toTimeInput(firstSlot.endMin)) : t.allowedApps.hiddenDuringSchedules }}</p>
      </section>
      <p v-if="!allowed.length && data.inventory.length" class="state">{{ t.allowedApps.none }}</p>
      <p v-if="!allowed.length && !data.inventory.length" class="state">{{ t.allowedApps.noInventory }}</p>
      <p v-if="canManage() && full" class="state">{{ t.allowedApps.full(max) }}</p>
      <!-- Suggestions de l'inventaire, sous l'aperçu, tant qu'une place est libre. -->
      <section v-if="canManage() && !full && addable.length" class="card suggest" :aria-labelledby="`apps-suggest-${childId}`">
        <h3 :id="`apps-suggest-${childId}`" class="suggest-title">{{ t.allowedApps.suggestTitle }}</h3>
        <ul class="choices">
          <li v-for="a in suggestions" :key="a.package" class="choice">
            <img v-if="a.icon" class="app-icon" :src="`data:image/png;base64,${a.icon}`" alt="" width="40" height="40">
            <span v-else class="glyph" aria-hidden="true">{{ [...a.label][0] }}</span>
            <span class="app-name">{{ a.label }}<small>{{ t.allowedApps.installed }}</small></span>
            <button class="btn btn-tinted btn-small" type="button" :aria-label="t.allowedApps.addOne(a.label)" :disabled="busy" @click="add(a.package)">{{ t.allowedApps.add }}</button>
          </li>
        </ul>
      </section>
      <!-- Toujours là et navigateurs bloqués, en une carte verte. -->
      <section class="always-card" :aria-labelledby="`apps-always-${childId}`">
        <span class="shield" aria-hidden="true"><AppIcon name="shield" :size="20" /></span>
        <span class="always-text">
          <strong :id="`apps-always-${childId}`">{{ t.allowedApps.alwaysLine }}</strong>
          <span>{{ t.allowedApps.browsersBlocked }}</span>
        </span>
      </section>
      <ChildSheet v-if="picking && canManage() && !full" :title="t.allowedApps.sheetTitle" :subtitle="t.allowedApps.freeCount(free, max)" :opener="opener" @close="picking = false">
        <div class="picker">
          <p v-if="error" class="error" role="alert">{{ error }}</p>
          <label class="search">
            <AppIcon name="search" :size="20" />
            <input v-model="query" type="search" :aria-label="t.allowedApps.search" autocomplete="off" data-selectable>
          </label>
          <h3 class="kicker">{{ t.allowedApps.onPhone(childName) }}</h3>
          <StatusBlock v-if="!addable.length" state="empty" :text="t.allowedApps.nothingToAdd" />
          <p v-else-if="!matches.length" class="state">{{ t.allowedApps.noMatch }}</p>
          <ul v-else class="choices">
            <li v-for="a in matches" :key="a.package" class="choice">
              <img v-if="a.icon" class="app-icon" :src="`data:image/png;base64,${a.icon}`" alt="" width="40" height="40">
              <span v-else class="glyph" aria-hidden="true">{{ [...a.label][0] }}</span>
              <span class="app-name">{{ a.label }}</span>
              <button class="btn btn-tinted btn-small" type="button" :aria-label="t.allowedApps.addOne(a.label)" :disabled="busy" @click="add(a.package)">{{ t.allowedApps.add }}</button>
            </li>
          </ul>
          <p class="note"><AppIcon name="info" :size="18" />{{ t.allowedApps.browsersNote }}</p>
        </div>
      </ChildSheet>
    </template>
    <StatusBlock v-else-if="status === 'loading'" state="loading" />
  </SectionCard>
</template>

<style scoped>
/* Canvas, board 07 (NAR-300). Icônes : couleur imposée (le jeu commun teinte certaines icônes). */
.screen-note :deep(svg),
.slot :deep(svg) {
  color: #d7dbe4 !important;
}
.shield :deep(svg) {
  color: #fff !important;
}
.screen {
  display: grid;
  gap: 14px;
  margin-top: var(--space-3);
  padding: 18px;
  border-radius: 24px;
  background: #1f2330;
  color: #fff;
}
.screen-head {
  display: flex;
  align-items: baseline;
  gap: 10px;
}
.screen-title {
  flex: 1;
  margin: 0;
  color: #d7dbe4;
  font-size: var(--fs-small);
  font-weight: 800;
}
.screen-title:focus {
  outline: none;
}
.count {
  color: #d7dbe4;
  font-size: var(--fs-small);
  font-weight: 900;
}
.places {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.app {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.tile {
  position: relative;
  display: grid;
  place-items: center;
  width: 58px;
  height: 58px;
  border-radius: 16px;
  background: #3c4f9c;
}
.tile.c1 { background: #2f8a5e; }
.tile.c2 { background: #c4572c; }
.tile.c3 { background: #7a5bd1; }
.app-icon {
  width: 44px;
  height: 44px;
  border-radius: 10px;
}
.glyph {
  color: #fff;
  font-size: 1.4rem;
  font-weight: 900;
}
.app-name {
  max-width: 100%;
  overflow: hidden;
  color: #fff;
  font-size: 0.75rem;
  font-weight: 800;
  text-align: center;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.app.blocked .app-name {
  color: #f6b8ae;
  white-space: normal;
}
.app.free .app-name {
  color: #9aa1b0;
}
.remove {
  position: absolute;
  top: -8px;
  right: -8px;
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: var(--k-card, #fff);
  color: var(--k-ink, #1f2330);
  cursor: pointer;
}
/* Zone tactile de 44 px autour de la petite croix. */
.remove::before {
  content: '';
  position: absolute;
  inset: -9px;
}
.slot {
  border: 2px dashed #5c6375;
  background: transparent;
  color: #d7dbe4;
}
button.slot {
  cursor: pointer;
}
.remove:disabled,
.slot:disabled {
  opacity: 0.5;
  cursor: default;
}
.remove:focus-visible,
.slot:focus-visible {
  outline: 3px solid #8fd3ad;
  outline-offset: 2px;
}
.screen-note {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  padding: 10px 12px;
  border-radius: 14px;
  background: #2b3040;
  color: #d7dbe4;
  font-size: var(--fs-small);
  font-weight: 800;
}
.suggest {
  margin-top: 14px;
  padding: 16px;
  border-radius: 22px;
}
.suggest-title {
  margin: 0 0 10px;
  font-size: 1rem;
  font-weight: 900;
}
.choices {
  display: grid;
  gap: 10px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.choice {
  display: flex;
  align-items: center;
  gap: 12px;
}
.choice .app-icon,
.choice .glyph {
  display: grid;
  place-items: center;
  flex: none;
  width: 40px;
  height: 40px;
  border-radius: 12px;
  background: var(--surface-muted);
  color: var(--text);
  font-size: 1rem;
}
.choice .app-name {
  display: grid;
  flex: 1;
  color: var(--text);
  font-size: 0.95rem;
  text-align: left;
  white-space: normal;
}
.choice .app-name small {
  color: var(--text-soft);
  font-size: 0.75rem;
  font-weight: 700;
}
.always-card {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 14px;
  padding: 14px 16px;
  border-radius: 20px;
  background: var(--accent-soft);
}
.shield {
  display: grid;
  flex: none;
  place-items: center;
  width: 40px;
  height: 40px;
  border-radius: 50%;
  background: var(--accent);
  color: var(--accent-ink, #fff);
}
.always-text {
  display: grid;
  gap: 2px;
  font-size: var(--fs-small);
  font-weight: 700;
  color: var(--text-soft);
}
.always-text strong {
  color: var(--text);
  font-weight: 900;
}
.kicker {
  flex: 1;
  margin: 0;
}
.kicker {
  margin: 0 0 var(--space-3);
  color: var(--text-soft);
  font-size: 0.8rem;
  font-weight: 900;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}
.state {
  margin: var(--space-2) 0 0;
  color: var(--text-soft);
}
.error {
  margin: var(--space-3) 0 0;
  color: var(--danger);
  font-weight: 700;
}
.picker {
  display: grid;
  gap: var(--space-3);
}
.search {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-height: var(--tap);
  padding: 0 var(--space-3);
  border: 1.5px solid var(--border-strong);
  border-radius: var(--radius-sm);
  color: var(--text-soft);
}
.search input {
  flex: 1;
  min-width: 0;
  border: 0;
  background: none;
  color: var(--text);
  font: inherit;
  outline: none;
}
.search:focus-within {
  outline: var(--focus-ring);
}
.picker .kicker {
  margin: 0;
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
</style>
