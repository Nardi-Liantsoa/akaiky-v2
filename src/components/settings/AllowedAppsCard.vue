<script setup lang="ts">
import AppIcon from '../ui/AppIcon.vue'
import { summaryChanged } from '../../store/settingsSummary'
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
  <SectionCard id="applications" class="apps" flat tabindex="-1" :title="t.allowedApps.title" :help="childName ? t.allowedApps.intro(childName, max) : t.allowedApps.hint(max)">
    <StatusBlock v-if="status === 'error'" state="error" :text="`${t.allowedApps.loadError} ${loadError}`" @retry="load(childId)" />
    <p v-else-if="error && !picking" class="error" role="alert">{{ error }}</p>
    <template v-if="data">
      <!-- Toujours disponibles (maquette page 22). -->
      <section class="card group" :aria-labelledby="`apps-always-${childId}`">
        <h2 :id="`apps-always-${childId}`" class="kicker">{{ t.allowedApps.always }}</h2>
        <ul class="always">
          <li><AppIcon name="phone" :size="18" />{{ t.allowedApps.alwaysItems.phone }}</li>
          <li><AppIcon name="chat" :size="18" />{{ t.allowedApps.alwaysItems.messages }}</li>
          <li><AppIcon name="warning" :size="18" />{{ t.allowedApps.alwaysItems.sos }}</li>
        </ul>
      </section>
      <!-- Choisies par vous : une ligne par application, puis les emplacements libres. -->
      <section class="card group" :aria-labelledby="`apps-chosen-${childId}`">
        <div class="group-head">
          <h2 :id="`apps-chosen-${childId}`" ref="chosenTitle" class="kicker" tabindex="-1">{{ t.allowedApps.chosen }}</h2>
          <!-- Une case par emplacement (maquette « Réglages – version vivante », page 5). -->
          <span class="gauge" aria-hidden="true"><span v-for="n in max" :key="n" :class="{ on: n <= allowed.length }" /></span>
          <span class="count">{{ t.allowedApps.count(allowed.length, max) }}</span>
        </div>
        <p v-if="!allowed.length && data.inventory.length" class="state">{{ t.allowedApps.none }}</p>
        <ul class="chosen">
          <li v-for="a in allowed" :key="a.package" class="app" :class="{ blocked: a.blocked }">
            <img v-if="icons.get(a.package)" class="app-icon" :src="`data:image/png;base64,${icons.get(a.package)}`" alt="" width="48" height="48">
            <span v-else class="glyph" aria-hidden="true">{{ [...a.label][0] }}</span>
            <span class="app-name">{{ a.blocked ? t.allowedApps.blocked(a.label) : a.label }}</span>
            <button v-if="canManage()" class="remove" type="button" :aria-label="t.allowedApps.remove(a.label)" :disabled="busy" @click="remove(a.package)">{{ t.allowedApps.removeShort }}</button>
          </li>
          <template v-if="canManage() && data.inventory.length">
            <li v-if="free > 0">
              <button class="slot" type="button" aria-haspopup="dialog" :disabled="busy" @click="openPicker"><AppIcon name="plus" :size="20" />{{ t.allowedApps.freeSlot }}</button>
            </li>
          </template>
        </ul>
        <p v-if="!allowed.length && !data.inventory.length" class="state">{{ t.allowedApps.noInventory }}</p>
        <p v-if="canManage() && full" class="state">{{ t.allowedApps.full(max) }}</p>
      </section>
      <!-- Navigateurs (maquette page 5) : une note à part, sous les applications. -->
      <p class="browsers"><span class="globe" aria-hidden="true"><AppIcon name="globe" :size="20" /></span>{{ t.allowedApps.browsersBlocked }}</p>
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
/* Maquette « Réglages – version vivante », page 5 (NAR-291). */
.group {
  margin-top: var(--space-3);
  padding: 16px;
  border-radius: 20px;
}
.group-head {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: var(--space-3);
}
.group-head .kicker {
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
.gauge {
  display: inline-flex;
  gap: 4px;
}
.gauge span {
  width: 22px;
  height: 8px;
  border-radius: 4px;
  background: #e6e2da;
}
.gauge span.on {
  background: var(--settings-days);
}
.count {
  font-size: 0.88rem;
  font-weight: 900;
}
.always {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.always li {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 42px;
  padding: 0 14px;
  border-radius: 14px;
  background: var(--surface-muted);
  font-size: 1rem;
  font-weight: 800;
}
.chosen,
.choices {
  display: grid;
  gap: 10px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.app,
.choice {
  display: flex;
  align-items: center;
  gap: 14px;
  min-height: var(--tap);
}
.app.blocked .app-name {
  color: var(--danger);
}
.app-icon,
.glyph {
  flex: none;
  width: 48px;
  height: 48px;
  border-radius: 14px;
}
.choice .app-icon,
.choice .glyph {
  width: 40px;
  height: 40px;
  border-radius: 12px;
}
.glyph {
  display: grid;
  place-items: center;
  background: var(--settings-days);
  color: #fff;
  font-size: 1.1rem;
  font-weight: 900;
}
.app-name {
  flex: 1;
  min-width: 0;
  font-size: 1.1rem;
  font-weight: 900;
  overflow-wrap: anywhere;
}
.choice .app-name {
  font-size: 1rem;
}
.remove {
  min-height: 44px;
  padding: 0 14px;
  border: 0;
  border-radius: 12px;
  background: #fde8e6;
  color: #a3261b;
  font: inherit;
  font-weight: 900;
  cursor: pointer;
}
.slot {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  width: 100%;
  min-height: 54px;
  margin-top: 2px;
  border: 2px dashed #a9b8ea;
  border-radius: 16px;
  background: #eef2ff;
  color: var(--settings-days);
  font: inherit;
  font-size: 1rem;
  font-weight: 900;
  cursor: pointer;
}
.slot :deep(svg) {
  color: inherit;
}
.remove:disabled,
.slot:disabled {
  opacity: 0.6;
  cursor: default;
}
.remove:focus-visible,
.slot:focus-visible {
  outline: var(--focus-ring);
  outline-offset: var(--focus-offset);
}
.browsers {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: var(--space-3) 0 0;
  padding: 14px;
  border-radius: 18px;
  background: #ece6df;
  color: var(--text);
  font-weight: 800;
}
.globe {
  display: grid;
  flex: none;
  place-items: center;
  width: 38px;
  height: 38px;
  border-radius: 12px;
  background: var(--surface);
}
.globe :deep(svg) {
  color: var(--text);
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
