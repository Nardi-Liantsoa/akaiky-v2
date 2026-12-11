<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import type { Child } from '../../api/children'
import { getApps, type ChildApps } from '../../api/apps'
import { listContacts, type ContactList } from '../../api/contacts'
import { getSchedules, type Schedule } from '../../api/schedules'
import { useT } from '../../composables/useT'
import { formatClock, TZ } from '../../lib/format'
import { activeWindow } from '../../lib/schedule'
import { selectChild } from '../../store/children'
import { canManage } from '../../store/family'

// Carte d'un enfant sur ordinateur (refonte NAR-271, PDF page 5) : quatre tuiles (plage active, contacts,
// applications, sirène du SOS) lues avec les réglages, puis les raccourcis « Où est Fy ? », « Déverrouiller
// 15 min » (page du code parent) et « Tous les réglages de Fy ». Une lecture en échec laisse la tuile à « — ».
const props = defineProps<{ child: Child }>()
const t = useT()
const schedules = ref<Schedule[] | null>(null)
const contacts = ref<ContactList | null>(null)
const apps = ref<ChildApps | null>(null)
// Relues chaque minute (page visible) et au retour sur la page, comme les cartes : un réglage changé
// par un autre parent apparaît, une lecture en échec est retentée.
function load(id: string) {
  void getSchedules(id).then((r) => { if (id === props.child.id) schedules.value = r }).catch(() => {})
  void listContacts(id).then((r) => { if (id === props.child.id) contacts.value = r }).catch(() => {})
  void getApps(id).then((r) => { if (id === props.child.id) apps.value = r }).catch(() => {})
}
watch(() => props.child.id, (id) => { schedules.value = contacts.value = apps.value = null; load(id) }, { immediate: true })
const visible = () => document.visibilityState === 'visible'
const now = ref(new Date())
const tick = setInterval(() => { now.value = new Date(); if (visible()) load(props.child.id) }, 60_000)
const onVisible = () => { if (visible()) { now.value = new Date(); load(props.child.id) } }
document.addEventListener('visibilitychange', onVisible)
onBeforeUnmount(() => { clearInterval(tick); document.removeEventListener('visibilitychange', onVisible) })
const d = computed(() => t.value.children.desktop)
const plage = computed(() => {
  if (!schedules.value) return null
  const on = schedules.value.filter((s) => s.enabled)
  const w = activeWindow(now.value, on, TZ)
  return w ? { value: w.label, sub: w.until ? d.value.until(formatClock(w.until)) : '' } : { value: d.value.none, sub: on.length ? d.value.schedulesOn(on.length) : '' }
})
const contactTile = computed(() => {
  const c = contacts.value
  if (!c) return null
  return { value: t.value.contacts.count(c.contacts.length, c.max), sub: c.contacts[0] ? d.value.first(c.contacts[0].name) : '' }
})
const appTile = computed(() => {
  const a = apps.value
  if (!a) return null
  return { value: t.value.allowedApps.count(a.allowed.length, a.max), sub: a.allowed.filter((x) => !x.blocked).map((x) => x.label).join(', ') }
})
</script>

<template>
  <div class="desk">
    <dl class="tiles">
      <div><dt>{{ d.plage }}</dt><dd>{{ plage?.value ?? '—' }}</dd><dd class="sub">{{ plage?.sub }}</dd></div>
      <div><dt>{{ d.contacts }}</dt><dd>{{ contactTile?.value ?? '—' }}</dd><dd class="sub">{{ contactTile?.sub }}</dd></div>
      <div><dt>{{ d.apps }}</dt><dd>{{ appTile?.value ?? '—' }}</dd><dd class="sub">{{ appTile?.sub }}</dd></div>
      <div><dt>{{ d.siren }}</dt><dd>{{ child.sosSiren ? t.sosSettings.on : t.sosSettings.off }}</dd><dd class="sub">{{ child.sosSiren ? d.sirenMax : '' }}</dd></div>
    </dl>
    <nav class="chips" :aria-label="t.children.card.shortcuts(child.firstName)">
      <RouterLink class="chip" :to="{ name: 'position', params: { id: child.id } }">{{ t.locate.menu(child.firstName) }}</RouterLink>
      <!-- Code posé : « Déverrouiller 15 min » ; sinon « Code parent » pour le poser (gestionnaires). -->
      <RouterLink v-if="canManage()" class="chip" :to="{ name: 'reglages-code-parent' }" @click="selectChild(child.id)">{{ child.parentCodeSetAt ? t.parentCode.unlock : t.children.parentCode }}</RouterLink>
      <RouterLink class="chip" :to="{ name: 'reglages' }" @click="selectChild(child.id)">{{ d.allSettings(child.firstName) }}</RouterLink>
    </nav>
  </div>
</template>

<style scoped>
.desk {
  display: grid;
  gap: var(--space-3);
  margin-top: var(--space-3);
}
.tiles {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: var(--space-2);
  margin: 0;
}
.tiles div {
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius-sm);
  background: var(--surface-muted);
}
.tiles dt {
  color: var(--text-soft);
  font-size: 0.72rem;
  font-weight: 900;
  letter-spacing: 0.05em;
  text-transform: uppercase;
}
.tiles dd {
  margin: 0;
  font-weight: 900;
  overflow-wrap: anywhere;
}
.tiles dd.sub {
  overflow: hidden;
  color: var(--text-soft);
  font-size: var(--fs-small);
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.chips {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
.chip {
  display: inline-flex;
  align-items: center;
  min-height: 40px;
  padding: 0 var(--space-3);
  border: 1.5px solid var(--border-strong);
  border-radius: var(--radius-sm);
  background: var(--surface);
  color: var(--text);
  font-weight: 800;
  text-decoration: none;
}
.chip:focus-visible {
  outline: var(--focus-ring);
}
</style>
