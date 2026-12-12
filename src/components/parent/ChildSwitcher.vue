<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { getChildStatus, type DeviceStatusInfo } from '../../api/devices'
import { netOnline } from '../../lib/netOnline'
import { phoneTone } from '../../lib/phoneTone'
import { activeSosFor } from '../../store/sosAlerts'
import { RouterLink } from 'vue-router'
import { useT } from '../../composables/useT'
import AppIcon from '../ui/AppIcon.vue'
import { children, selectChild, selectedChild } from '../../store/children'
import { canManage } from '../../store/family'
import ChildAvatar from './ChildAvatar.vue'
import ChildSheet from './ChildSheet.vue'

// Sélecteur compact (Journal, Réglages ; NAR-174) : « (F) Fy ▾ » ouvre la liste des
// enfants avec l'état de leur téléphone. Même sélection que l'accueil.
// Refonte (NAR-267, maquette page 44) : « Afficher les réglages de » (ou « le journal de »), chaque
// enfant en carte (téléphone relié ou non), l'enfant affiché bordé et coché, « + Ajouter un enfant »,
// et pour Réglages une note : les réglages s'appliquent au téléphone de l'enfant choisi.
// compact : avatar et chevron seuls (titre long, maquette « Messages rapides — éditeur fusionné »).
const props = withDefaults(defineProps<{ context?: 'settings' | 'log', compact?: boolean }>(), { context: 'settings', compact: false })
const t = useT()
const open = ref(false)
const opener = ref<HTMLElement | null>(null)
function show(e: MouseEvent) {
  opener.value = e.currentTarget instanceof HTMLElement ? e.currentTarget : null
  open.value = true
}
const current = computed(selectedChild)
// Horloge relue chaque minute : l'état passe à « hors ligne » sans attendre une relecture.
const now = ref(Date.now())
const clock = setInterval(() => { now.value = Date.now() }, 60_000)
onBeforeUnmount(() => clearInterval(clock))
// Pastille : même règle et mêmes couleurs que la carte de l'accueil et « Son téléphone » (phoneTone, décision
// utilisateur du 12/12/2026) : alertes du serveur, SOS en cours, parent sans Internet ; état relu chaque minute.
const status = ref<DeviceStatusInfo[] | null>(null)
async function loadStatus(id: string | undefined) {
  if (!id || !current.value?.phoneLastSeenAt) { status.value = null; return }
  const res = await getChildStatus(id).catch(() => null)
  if (id === current.value?.id) status.value = res ? res.devices : null
}
watch(() => current.value?.id, (id) => { status.value = null; void loadStatus(id) }, { immediate: true })
const statusTimer = setInterval(() => { void loadStatus(current.value?.id) }, 60_000)
onBeforeUnmount(() => clearInterval(statusTimer))
const phoneState = computed(() => {
  const c = current.value
  if (!c?.phoneLastSeenAt) return 'none'
  const d = status.value?.[0]
  return phoneTone({
    sos: !!activeSosFor(c.id), parentOffline: !netOnline.value,
    alerts: status.value ? status.value.flatMap((x) => x.alerts.map((a) => a.kind)) : null,
    lastSeenAt: Date.parse(c.phoneLastSeenAt) || null, now: now.value,
    batteryPct: d?.batteryPct ?? null, charging: d?.charging ?? null
  })
})
function pick(id: string) {
  selectChild(id)
  open.value = false
}
</script>

<template>
  <button v-if="current" type="button" class="switch" :class="{ log: true }" :aria-label="t.children.switchLabel(current.firstName) + ` (${t.children.switcher.phoneState[phoneState]})`" aria-haspopup="dialog" @click="show">
    <span class="av">
      <ChildAvatar :name="current.firstName" :color="current.avatarColor" :size="32" />
      <!-- Journal et Réglages : état du téléphone sur l'avatar, même pastille que l'accueil (phoneTone) ; gris s'il n'est pas relié. -->
      <span class="online" :class="phoneState" aria-hidden="true" />
    </span>
    <span v-if="!props.compact" class="name">{{ current.firstName }}</span>
    <AppIcon name="chevron-down" :size="18" />
  </button>
  <ChildSheet v-if="open" :title="t.children.switcher[props.context]" :opener="opener" @close="open = false">
    <ul class="list">
      <li v-for="c in children.items" :key="c.id">
        <button type="button" class="row" :aria-pressed="c.id === children.selectedId" @click="pick(c.id)">
          <ChildAvatar :name="c.firstName" :color="c.avatarColor" :size="40" />
          <span class="who">
            <span class="name">{{ c.firstName }}</span>
            <span class="status">{{ c.phoneLastSeenAt ? t.children.switcher.linked : t.children.card.notLinked }}</span>
          </span>
          <AppIcon v-if="c.id === children.selectedId" class="check" name="check" :size="22" />
        </button>
      </li>
    </ul>
    <RouterLink v-if="canManage()" class="add" :to="{ name: 'enfant-nouveau' }" @click="open = false"><AppIcon name="plus" :size="20" />{{ t.children.add }}</RouterLink>
    <p v-if="props.context === 'settings'" class="note">{{ t.children.switcher.settingsNote }}</p>
  </ChildSheet>
</template>

<style scoped>
.switch {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  min-height: var(--tap);
  margin-bottom: 12px;
  padding: 6px 16px 6px 6px;
  border: 1.5px solid var(--border-strong);
  border-radius: 999px;
  background: var(--surface);
  color: var(--text);
  font: inherit;
  font-weight: 800;
  cursor: pointer;
}
.name {
  font-weight: 900;
}
.switch.log {
  margin-bottom: 0;
  border: 2px solid var(--border);
}
.av {
  position: relative;
  display: inline-flex;
}
.online {
  position: absolute;
  right: -3px;
  bottom: -3px;
  width: 14px;
  height: 14px;
  border: 2.5px solid var(--surface);
  border-radius: 50%;
  background: #9aa0aa;
}
/* Mêmes couleurs que la pastille de la carte de l'accueil et de « Son téléphone ». */
.online.on {
  background: #2f9e64;
}
.online.warn {
  background: var(--k-orange, #e07b39);
}
.online.sos,
.online.lost {
  background: var(--sos, #c7342b);
}
.list {
  display: grid;
  gap: var(--space-2);
  list-style: none;
  margin: 0;
  padding: 0;
}
/* Chaque enfant en carte bordée (maquette page 44) ; l'enfant affiché : bord et fond d'accent, coché. */
.row {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  min-height: 64px;
  padding: 8px 12px;
  border: 1.5px solid var(--border);
  border-radius: var(--radius-sm);
  background: none;
  color: var(--text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.row[aria-pressed='true'] {
  border-color: var(--accent);
  background: var(--accent-soft);
}
.who {
  display: flex;
  flex: 1;
  flex-direction: column;
}
.check {
  flex: none;
  color: var(--accent-deep);
}
.note {
  margin: var(--space-3) 0 0;
  color: var(--text-soft);
  font-size: var(--fs-small);
  text-align: center;
}
.status {
  color: var(--text-soft);
  font-size: 0.92rem;
  font-weight: 700;
}
.add {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  min-height: var(--tap);
  margin-top: var(--space-2);
  color: var(--accent-deep);
  font-weight: 800;
  text-decoration: none;
}
.switch:focus-visible,
.row:focus-visible,
.add:focus-visible {
  outline: 3px solid var(--accent);
  outline-offset: 2px;
}
</style>
