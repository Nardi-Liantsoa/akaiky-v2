<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import type { Child } from '../../api/children'
import AppIcon from '../../components/ui/AppIcon.vue'
import { lastSeen } from '../../lib/childStatus'
import { listDevices } from '../../api/devices'
import { canManage } from '../../store/family'
import StatusBlock from '../../components/ui/StatusBlock.vue'
import { useSettingsSummary } from '../../composables/useSettingsSummary'
import { locale, useT } from '../../composables/useT'
import { formatClock, formatDay } from '../../lib/format'
import { appsSummary, schedulesSummary, sectionTitle, SETTINGS_SECTIONS, sosSummary, templatesSummary, type SettingsSection } from '../../lib/settingsSections'
import { contacts, loadContacts } from '../../store/contacts'
import { summaryVersion } from '../../store/settingsSummary'

// Résumé de Réglages (NAR-185) : une ligne par section (icône, titre, état réel en une
// ligne), qui ouvre sa page. Lectures : celles des cartes, lancées ensemble ; une lecture
// en cours se lit « Chargement… » sur sa ligne, une lecture en échec « Indisponible »,
// avec un seul bandeau « Réessayer » au-dessus des lignes.
const props = defineProps<{ child: Child }>()
const t = useT()
const { state, retry, refresh } = useSettingsSummary(() => props.child.id)
watch(summaryVersion, refresh)

type Line = { status: 'loading' | 'ready' | 'error', text: string, warn?: boolean, badge?: string }
const contactsLine = computed<Line>(() => {
  if (contacts.childId !== props.child.id) return { status: 'loading', text: '' }
  // Relecture en échec, liste connue : son nombre reste juste à cette lecture près.
  if (contacts.status === 'ready') return { status: 'ready', text: t.value.parent.settings.summary.contactsOrder(t.value.contacts.count(contacts.items.length, contacts.max)) }
  return { status: contacts.status === 'error' ? 'error' : 'loading', text: '' }
})
const fromState = <T,>(s: { status: string, data: T | null }, text: (d: T) => string): Line =>
  (s.status === 'ready' && s.data !== null ? { status: 'ready', text: text(s.data) } : { status: s.status === 'error' ? 'error' : 'loading', text: '' })

const lines = computed<Record<SettingsSection, Line>>(() => ({
  contacts: contactsLine.value,
  apps: fromState(state.apps, (d) => appsSummary(d, t.value)),
  parentCode: props.child.parentCodeSetAt
    ? { status: 'ready', text: t.value.parent.settings.summary.codeSet(formatDay(props.child.parentCodeSetAt, locale.value)) }
    : { status: 'ready', text: t.value.parent.settings.summary.codeNotSet, warn: true },
  // Pastille « Active » (maquette page 19) dès qu'une plage est activée.
  schedules: { ...fromState(state.schedules, (d) => schedulesSummary(d, t.value)), ...(state.schedules.status === 'ready' && state.schedules.data?.some((x) => x.enabled) ? { badge: t.value.parent.settings.summary.scheduleOn } : {}) },
  sos: { status: 'ready', text: sosSummary(props.child.sosSiren, t.value) },
  templates: fromState(state.templates, (d) => templatesSummary(d, t.value))
}))
const rows = computed(() => SETTINGS_SECTIONS.map((s) => ({ ...s, title: sectionTitle(s.key, t.value), line: lines.value[s.key] })))
// Refonte (NAR-267, maquette page 19) : trois groupes, chacun sa carte et son titre.
const GROUPS: { key: 'reach' | 'use' | 'safety', sections: SettingsSection[] }[] = [
  { key: 'reach', sections: ['contacts', 'templates'] },
  { key: 'use', sections: ['apps', 'schedules'] },
  { key: 'safety', sections: ['parentCode', 'sos'] }
]
const groups = computed(() => GROUPS.map((g) => ({
  key: g.key,
  title: g.key === 'safety' ? t.value.parent.settings.groups.safety : t.value.parent.settings.groups[g.key](props.child.firstName),
  rows: g.sections.map((k) => rows.value.find((r) => r.key === k)!).filter(Boolean)
})))

// Carte du téléphone en tête (maquette page 19) : modèle du téléphone vu en dernier, « Relié · vu à
// 16:20 », et « déverrouillé jusqu'à … » pendant une sortie rapportée ; elle ouvre « Téléphone de Fy »
// pour un gestionnaire. « verrouillé » n'est jamais dit : le serveur ne sait pas si le téléphone est
// armé (libéré par le parent, pas encore armé). Modèle illisible : « Téléphone de Fy » à sa place.
// Relu seulement quand l'enfant change ou que son téléphone est relié / retiré (pas à chaque relecture).
const model = ref<string | null>(null)
watch(() => [props.child.id, !!props.child.phoneLastSeenAt] as const, async ([id, linked], old) => {
  if (!old || old[0] !== id || !linked) model.value = null
  if (!linked) return
  const list = await listDevices(id).catch(() => null)
  if (id !== props.child.id || !list?.length) return
  model.value = [...list].sort((a, b) => Date.parse(b.lastSeenAt) - Date.parse(a.lastSeenAt))[0].model
}, { immediate: true })
// Échéance d'une sortie : relue chaque 30 s, jamais montrée passée.
const now = ref(Date.now())
const clock = setInterval(() => { now.value = Date.now() }, 30_000)
onBeforeUnmount(() => clearInterval(clock))
const phoneLine = computed(() => {
  const c = props.child
  const p = t.value.parent.settings.phoneCard
  if (!c.phoneLastSeenAt) return p.notLinked
  const until = c.phoneUnlock ? Date.parse(c.phoneUnlock.until) : NaN
  const lock = until > now.value ? p.unlockedUntil(formatClock(new Date(until))) : ''
  return [p.linked, lastSeen(c.phoneLastSeenAt, t.value, locale.value), lock].filter(Boolean).join(' · ')
})
const busy = computed(() => rows.value.some((r) => r.line.status === 'loading'))
const failed = computed(() => rows.value.filter((r) => r.line.status === 'error'))

function retryAll() {
  if (contactsLine.value.status === 'error') void loadContacts(props.child.id, true)
  retry()
}
</script>

<template>
  <StatusBlock
    v-if="failed.length" state="error"
    :text="t.parent.settings.summaryError(failed.map((r) => r.title).join(', '))" @retry="retryAll"
  />
  <!-- Téléphone de l'enfant en tête (refonte NAR-267, maquette page 19) : son modèle et son état ; il
       ouvre « Téléphone de Fy » pour un gestionnaire (relier, retirer). -->
  <component
    :is="canManage() ? RouterLink : 'section'" class="phone-card card" :class="{ link: canManage() }"
    v-bind="canManage() ? { to: { name: 'telephone', params: { id: child.id } } } : { 'aria-label': t.contacts.phoneOf(child.firstName) }"
  >
    <span class="icon phone-icon" aria-hidden="true"><AppIcon name="smartphone" /></span>
    <span class="text">
      <span class="title">{{ child.phoneLastSeenAt ? (model ?? t.contacts.phoneOf(child.firstName)) : t.contacts.phoneOf(child.firstName) }}</span>
      <span class="summary wrap">{{ phoneLine }}</span>
    </span>
    <AppIcon v-if="canManage()" class="chevron" name="chevron-right" :size="20" />
  </component>
  <nav :aria-label="t.parent.settings.sectionsLabel" :aria-busy="busy">
    <section v-for="g in groups" :key="g.key" class="group" :aria-labelledby="`group-${g.key}`">
      <h2 :id="`group-${g.key}`" class="group-title">{{ g.title }}</h2>
      <ul class="rows card">
        <li v-for="r in g.rows" :key="r.key">
          <RouterLink class="row" :to="{ name: r.route }">
            <span class="icon icon-chip" aria-hidden="true"><AppIcon :name="r.icon" /></span>
            <span class="text">
              <span class="title">{{ r.title }}</span>
              <span v-if="r.line.status === 'ready'" class="summary" :class="{ warn: r.line.warn }">{{ r.line.text }}</span>
              <span v-else-if="r.line.status === 'error'" class="summary warn">{{ t.parent.settings.unavailable }}</span>
              <span v-else class="summary pending">{{ t.status.loading }}</span>
            </span>
            <span v-if="r.line.status === 'ready' && r.line.badge" class="badge">{{ r.line.badge }}</span>
            <AppIcon class="chevron" name="chevron-right" :size="20" />
          </RouterLink>
        </li>
      </ul>
    </section>
  </nav>
</template>

<style scoped>
/* Liste des sections (maquette 05, NAR-232) : une seule carte, lignes séparées d'un petit espace,
 * pastille d'icône en carré arrondi ; section ouverte sur fond --accent-soft, pastille blanche. */
.rows {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0;
  padding: var(--space-2);
  list-style: none;
}
.row {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  min-height: 60px;
  /* 6 px : les six lignes tiennent sans défiler à 360 × 640 (NAR-185). */
  padding: 6px var(--space-3);
  border-radius: var(--radius-sm);
  color: var(--text);
  text-decoration: none;
}
/* Section ouverte (maître/détail sur ordinateur, NAR-223) : surlignée ; aria-current la
 * nomme pour un lecteur d'écran (posé par RouterLink). */
.row[aria-current='page'] {
  background: var(--accent-soft);
}
.row[aria-current='page'] .icon {
  background: var(--surface);
  color: var(--accent-deep);
}
.row:focus-visible {
  outline: var(--focus-ring);
  outline-offset: var(--focus-offset);
  border-radius: var(--space-2);
}
.icon {
  display: grid;
  flex: none;
  place-items: center;
  width: 44px;
  height: 44px;
  border-radius: 12px;
  background: var(--surface-muted);
  color: var(--ink);
}
.text {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}
.title {
  font-weight: 800;
  line-height: 1.3;
}
/* Une ligne : un résumé long (noms d'applications) s'arrête sur « … ». */
.summary {
  overflow: hidden;
  color: var(--text-soft);
  font-size: var(--fs-small);
  font-weight: 700;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.summary.warn {
  color: var(--danger);
}
.summary.pending {
  font-weight: 600;
}
.phone-card {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  margin-bottom: var(--space-4);
  padding: var(--space-3);
  color: var(--text);
  text-decoration: none;
}
.phone-card.link:focus-visible {
  outline: var(--focus-ring);
  outline-offset: var(--focus-offset);
}
.phone-icon {
  background: var(--tint-mint);
  color: var(--call);
}
.summary.wrap {
  white-space: normal;
}
/* Groupes (maquette page 19) : titre en petites capitales au-dessus de chaque carte. */
.group + .group {
  margin-top: var(--space-4);
}
.group-title {
  margin: 0 0 var(--space-2) var(--space-1);
  color: var(--text-soft);
  font-size: var(--fs-small);
  font-weight: 900;
  letter-spacing: 0.05em;
  text-transform: uppercase;
}
.badge {
  flex: none;
  padding: 2px 10px;
  border-radius: var(--radius-pill);
  background: var(--tint-mint);
  color: var(--call);
  font-size: var(--fs-small);
  font-weight: 800;
}
.chevron {
  flex: none;
  color: var(--text-soft);
}
</style>
