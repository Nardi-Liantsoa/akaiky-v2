<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import type { Child } from '../../api/children'
import type { Schedule } from '../../api/schedules'
import { scheduleIcon } from '../../lib/scheduleIcons'
import AppIcon from '../../components/ui/AppIcon.vue'
import StatusBlock from '../../components/ui/StatusBlock.vue'
import { useSettingsSummary } from '../../composables/useSettingsSummary'
import { locale, useT } from '../../composables/useT'
import { formatDay, TZ } from '../../lib/format'
import { activeWindow, clock, daysSummary, toTimeInput, weekMinute } from '../../lib/schedule'
import { QUICK_SLOTS, quickText } from '../../lib/quickMessages'
import { accentToken, initial } from '../../lib/avatar'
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

// Résumé vivant (maquette « Réglages Rasoa – version vivante », page 1, NAR-291) : carte d'état (plage en cours,
// temps restant, nombres), puis une carte par section avec son aperçu (avatars, pastilles, jours, points).
const now = ref(Date.now())
const clockTimer = setInterval(() => { now.value = Date.now() }, 30_000)
onBeforeUnmount(() => clearInterval(clockTimer))
const live = computed(() => t.value.parent.settings.live)
const enabledSchedules = computed(() => (state.schedules.status === 'ready' ? state.schedules.data.filter((x) => x.enabled) : []))
// Plage en cours (heure de Madagascar) : nom, début et fin de la règle qui couvre maintenant, temps restant.
const current = computed(() => {
  const at = new Date(now.value)
  const win = activeWindow(at, enabledSchedules.value, TZ)
  if (!win) return null
  const m = weekMinute(at, TZ) % 1440
  // Toutes les plages en cours en même temps (retour utilisateur du 11/12/2026) : la première (ordre du parent) en
  // tête, les autres en lignes dessous ; chacune avec sa progression et sa fin.
  const progress = (r: Schedule) => {
    const span = (r.endMin - r.startMin + 1440) % 1440 || 1440
    return Math.min(100, Math.max(0, (((m - r.startMin + 1440) % 1440) / span) * 100))
  }
  const running = enabledSchedules.value.filter((r) => activeWindow(at, [r], TZ))
  const rule = running[0] ?? enabledSchedules.value[0]
  const left = win.until ? Math.max(0, Math.round((win.until.getTime() - at.getTime()) / 60_000)) : null
  return { id: rule.id, label: rule.label, start: clock(rule.startMin), end: clock(rule.endMin), pct: progress(rule), left, running: running.length }
})
// Toutes les activités de la journée (retour utilisateur du 11/12/2026) : les plages actives prévues aujourd'hui
// (jour de Madagascar), hors celle en tête ; en cours (progression et fin), à venir (début) ou terminées.
const todayOthers = computed(() => {
  const at = new Date(now.value)
  const wm = weekMinute(at, TZ)
  const day = Math.floor(wm / 1440) % 7
  const m = wm % 1440
  return enabledSchedules.value
    .filter((r) => r.id !== current.value?.id && ((r.days >> day) & 1) === 1)
    .sort((a, b) => a.startMin - b.startMin)
    .map((r) => {
      const on = !!activeWindow(at, [r], TZ)
      const span = (r.endMin - r.startMin + 1440) % 1440 || 1440
      const state: 'on' | 'next' | 'done' = on ? 'on' : r.startMin > m ? 'next' : 'done'
      return { id: r.id, label: r.label, icon: scheduleIcon(r.icon), state, start: clock(r.startMin), end: clock(r.endMin), pct: on ? Math.min(100, (((m - r.startMin + 1440) % 1440) / span) * 100) : 0 }
    })
})
const heroTitle = computed(() => {
  const c = current.value, name = props.child.firstName
  if (!c) return live.value.free(name)
  const school = live.value.schoolNames.includes(c.label.trim().toLocaleLowerCase())
  // Téléphone injoignable (retour utilisateur du 11/12/2026) : on dit ce qui est prévu, pas ce qui se passe.
  if (!online.value) return school ? live.value.shouldBeAtSchool(name) : live.value.plannedWindow(c.label)
  return school ? live.value.atSchool(name) : live.value.inWindow(name, c.label)
})
const online = computed(() => { const s = props.child.phoneLastSeenAt; return !!s && now.value - Date.parse(s) < 20 * 60_000 })
const contactList = computed(() => (contacts.childId === props.child.id && contacts.status === 'ready' ? [...contacts.items].sort((a, b) => a.position - b.position) : []))
const appsData = computed(() => (state.apps.status === 'ready' ? state.apps.data : null))
const appIcons = computed(() => new Map((appsData.value?.inventory ?? []).map((a) => [a.package, a.icon])))
const templateTexts = computed(() => (state.templates.status === 'ready'
  ? QUICK_SLOTS.map((slot) => quickText(slot, t.value.child.quick.texts, state.templates.data?.find((x) => x.slot === slot)?.text ?? null))
  : []))
// Couleurs des plages dans la frise et la légende (maquette : vert, puis bleu nuit).
const PALETTE = ['var(--journal-green)', 'var(--settings-days)', 'var(--accent-orange-deep)', 'var(--accent-violet)']
const hhmm = toTimeInput
const nowMinute = computed(() => weekMinute(new Date(now.value), TZ) % 1440)
const nowPct = computed(() => (nowMinute.value / 1440) * 100)
const scheduleSegments = computed(() => enabledSchedules.value.flatMap((s, k) => {
  const color = PALETTE[k % PALETTE.length]
  const parts = s.endMin > s.startMin ? [[s.startMin, s.endMin]] : [[s.startMin, 1440], [0, s.endMin]]
  return parts.filter(([a, b]) => b > a).map(([a, b]) => ({ left: (a / 1440) * 100, width: ((b - a) / 1440) * 100, color }))
}))
// Premier appelé d'un SOS : les contacts reliés à un parent d'abord (même ordre que la cascade, SosCard).
const isParent = (c: { memberRole: string | null }) => c.memberRole === 'owner' || c.memberRole === 'manager'
const sosFirst = computed(() => (contactList.value.find(isParent) ?? contactList.value[0])?.name ?? null)
// Nombres de la carte d'état : « — » tant que la lecture n'est pas faite (jamais un 0 faux).
const effContacts = computed(() => (current.value ? contactList.value.filter(isParent).length : contactList.value.length))
const effApps = computed(() => (current.value ? 0 : appsData.value?.allowed.length ?? 0))
const contactsReady = computed(() => contacts.childId === props.child.id && contacts.status === 'ready')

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
  <!-- Carte d'état (page 1) : où en est l'enfant, et ce qui est réglé. -->
  <!-- Téléphone injoignable (pas relié, ou pas vu depuis 20 min) : la carte passe en gris. -->
  <section class="hero" :class="{ unreachable: !online }" :aria-label="live.statusLabel(child.firstName)">
    <span class="hero-deco" aria-hidden="true" /><span class="hero-deco small" aria-hidden="true" />
    <div class="hero-top">
      <span class="hero-av" aria-hidden="true">
        <span class="hero-initial">{{ initial(child.firstName) }}</span>
        <span v-if="online" class="hero-dot" />
      </span>
      <span class="hero-text">
        <strong>{{ heroTitle }}</strong>
        <span>{{ !online ? live.unconfirmed : !current ? (todayOthers.length ? live.todayCount(todayOthers.length) : live.noWindow) : todayOthers.length ? live.othersOn(todayOthers.length) : live.windowOn(current.label) }}</span>
      </span>
    </div>
    <template v-if="current">
      <div class="hero-bar" aria-hidden="true"><span :style="{ width: `${current.pct}%` }" /></div>
      <div class="hero-times">
        <span>{{ current.start }}</span>
        <span v-if="current.left !== null">{{ online ? live.left(Math.floor(current.left / 60), current.left % 60) : live.plannedUntil(current.end) }}</span>
        <span>{{ current.end }}</span>
      </div>
    </template>
    <!-- Les autres activités du jour : en cours (progression, fin), à venir (début), terminées (estompées). -->
    <ul v-if="todayOthers.length" class="hero-others">
      <li v-for="o in todayOthers" :key="o.id" :class="o.state">
        <AppIcon :name="o.icon" :size="18" />
        <span class="o-label">{{ o.label }}</span>
        <span v-if="o.state === 'on'" class="o-bar" aria-hidden="true"><span :style="{ width: `${o.pct}%` }" /></span>
        <span class="o-end">{{ o.state === 'on' ? o.end : o.state === 'next' ? live.from(o.start) : live.ended(o.end) }}</span>
      </li>
    </ul>
    <ul class="hero-stats">
      <!-- Pendant une plage (une ou plusieurs, la plus stricte l'emporte) : ce qui marche vraiment sur le téléphone,
           les contacts parents seuls et aucune application (NAR-148, NAR-143). -->
      <li><strong>{{ contactsReady ? effContacts : '—' }}</strong><span>{{ live.contacts(effContacts) }}</span></li>
      <li><strong>{{ appsData ? effApps : '—' }}</strong><span>{{ live.apps(effApps) }}</span></li>
      <li><strong>{{ t.parent.settings.live.sosWord }}</strong><span>{{ !contactsReady ? '—' : contactList.length ? live.sosReady : live.sosTodo }}</span></li>
    </ul>
    <p v-if="current && current.running > 1" class="hero-note">{{ live.combined }}</p>
  </section>
  <nav :aria-label="t.parent.settings.sectionsLabel" :aria-busy="busy">
    <section v-for="g in groups" :key="g.key" class="group" :aria-labelledby="`group-${g.key}`">
      <h2 :id="`group-${g.key}`" class="group-title">{{ g.title }}</h2>
      <ul class="rows">
        <li v-for="r in g.rows" :key="r.key">
          <RouterLink class="row card" :class="[`row-${r.key}`, { none: r.key === 'schedules' && r.line.status === 'ready' && !enabledSchedules.length }]" :to="{ name: r.route }">
            <span class="icon" aria-hidden="true"><AppIcon :name="r.icon" /></span>
            <span class="text">
              <span class="title-line">
                <span class="title">{{ r.title }}</span>
                <span v-if="r.key === 'apps' && appsData" class="title-count">{{ live.appsCount(appsData.allowed.length, appsData.max) }}</span>
                <span v-if="r.line.status === 'ready' && r.line.badge && r.key !== 'schedules'" class="badge"><span class="badge-dot" aria-hidden="true" />{{ r.line.badge }}</span>
              </span>
              <span v-if="r.line.status === 'error'" class="summary warn">{{ t.parent.settings.unavailable }}</span>
              <span v-else-if="r.line.status !== 'ready'" class="summary pending">{{ t.status.loading }}</span>
              <!-- Contacts : avatars en file, puis « 4 sur 6 · ordre SOS ». -->
              <span v-else-if="r.key === 'contacts'" class="preview">
                <span v-if="contactList.length" class="avs" aria-hidden="true">
                  <span v-for="c in contactList" :key="c.id" class="av" :style="{ background: accentToken(c.avatarColor) }">{{ initial(c.name) }}</span>
                </span>
                <span class="summary">{{ live.contactsLine(contactList.length, contacts.max) }}</span>
              </span>
              <!-- Messages rapides : deux premiers en pastilles, puis « +2 ». -->
              <span v-else-if="r.key === 'templates'" class="chips">
                <span v-for="m in templateTexts.slice(0, 2)" :key="m" class="chip mint">{{ m }}</span>
                <span v-if="templateTexts.length > 2" class="chip grey">{{ live.more(templateTexts.length - 2) }}</span>
              </span>
              <!-- Applications : icône et nom de chacune. -->
              <span v-else-if="r.key === 'apps' && appsData?.allowed.length" class="chips">
                <span v-for="a in appsData.allowed" :key="a.package" class="chip app">
                  <img v-if="appIcons.get(a.package)" :src="`data:image/png;base64,${appIcons.get(a.package)}`" alt="" width="18" height="18">
                  <span v-else class="app-sq" aria-hidden="true" />{{ a.label }}
                </span>
              </span>
              <!-- Plages : première plage active, puis ses jours (aujourd'hui entouré). -->
              <!-- Plages (maquette « Carte Plages horaires ») : pastille d'état sous le titre ; frise et légende dessous. -->
              <span v-else-if="r.key === 'schedules'" class="pill" :class="current ? 'on' : 'idle'">
                <span class="pill-dot" aria-hidden="true" />{{ current ? live.windowUntil(current.label, current.end) : enabledSchedules.length ? live.noWindowNow : live.noSchedule }}
              </span>
              <!-- Code parent : points, puis la date. -->
              <span v-else-if="r.key === 'parentCode'" class="preview">
                <span v-if="child.parentCodeSetAt" class="dots" aria-hidden="true"><span v-for="i in 4" :key="i" /></span>
                <span class="summary" :class="{ warn: r.line.warn }">{{ r.line.text }}</span>
              </span>
              <span v-else-if="r.key === 'sos'" class="summary">{{ live.sosLine(r.line.text, sosFirst) }}</span>
              <span v-else class="summary" :class="{ warn: r.line.warn }">{{ r.line.text }}</span>
            </span>
            <AppIcon class="chevron" name="chevron-right" :size="20" />
            <template v-if="r.key === 'schedules' && r.line.status === 'ready'">
              <!-- Frise de 24 h : chaque plage active dans sa couleur, l'heure actuelle en trait. -->
              <span v-if="enabledSchedules.length" class="sched-block">
                <span class="frise" aria-hidden="true">
                  <span v-for="(seg, k) in scheduleSegments" :key="k" class="seg" :style="{ left: `${seg.left}%`, width: `${seg.width}%`, background: seg.color }" />
                  <span v-if="current" class="now" :style="{ left: `${nowPct}%` }" />
                </span>
                <span class="legend">
                  <span v-for="(s, k) in enabledSchedules" :key="s.id" class="leg">
                    <span class="leg-sq" :style="{ background: PALETTE[k % PALETTE.length] }" aria-hidden="true" />
                    <strong>{{ s.label }}</strong>{{ live.scheduleLine(hhmm(s.startMin), hhmm(s.endMin), daysSummary(s.days, t.schedules.days, t.schedules.everyDay).toLocaleLowerCase()) }}
                  </span>
                </span>
              </span>
              <!-- Aucune plage : le téléphone reste accessible, « + Ajouter » (la carte ouvre la page). -->
              <span v-else class="sched-empty">
                <span>{{ live.alwaysOpen }}</span>
                <span class="sched-add"><AppIcon name="plus" :size="16" />{{ live.add }}</span>
              </span>
            </template>
          </RouterLink>
        </li>
      </ul>
    </section>
  </nav>
</template>

<style scoped>
/* Carte d'état (page 1) : orange de la maquette, cercle décoratif, avatar blanc, barre de la plage, trois tuiles. */
.hero {
  position: relative;
  overflow: hidden;
  display: grid;
  gap: 12px;
  margin-bottom: var(--space-4);
  padding: 18px;
  border-radius: 22px;
  background: var(--settings-hero);
  color: #fff;
}
.hero.unreachable {
  background: #8d8a86;
}
.hero.unreachable .hero-dot {
  border-color: #8d8a86;
}
.hero.unreachable .hero-initial {
  color: #6f6b67;
}
.hero-others {
  position: relative;
  display: grid;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.hero-others li {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 44px;
  padding: 0 14px;
  border-radius: 14px;
  background: rgb(255 255 255 / 16%);
  font-weight: 800;
}
.hero-others :deep(svg) {
  flex: none;
  color: inherit;
}
.hero-others li.done {
  opacity: 0.6;
}
.o-label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.o-bar {
  flex: none;
  width: 56px;
  height: 5px;
  border-radius: 3px;
  background: rgb(255 255 255 / 30%);
}
.o-bar span {
  display: block;
  height: 100%;
  border-radius: 3px;
  background: #fff;
}
.o-end {
  flex: none;
  font-size: 0.85rem;
}
.hero-note {
  position: relative;
  margin: 0;
  font-size: 0.82rem;
  font-weight: 700;
  opacity: 0.92;
}
.hero-deco {
  position: absolute;
  top: -50px;
  right: -60px;
  width: 190px;
  height: 190px;
  border-radius: 50%;
  background: rgb(255 255 255 / 8%);
}
.hero-deco.small {
  top: 58px;
  right: 22px;
  width: 72px;
  height: 72px;
  background: rgb(255 255 255 / 12%);
}
.hero-top {
  position: relative;
  display: flex;
  align-items: center;
  gap: 14px;
}
.hero-av {
  position: relative;
  display: grid;
  flex: none;
  place-items: center;
  width: 58px;
  height: 58px;
  border-radius: 50%;
  background: #fff8f2;
}
.hero-initial {
  color: var(--settings-hero);
  font-size: 1.5rem;
  font-weight: 900;
}
.hero-dot {
  position: absolute;
  right: -2px;
  bottom: -2px;
  width: 18px;
  height: 18px;
  border: 3px solid var(--settings-hero);
  border-radius: 50%;
  background: var(--journal-online);
}
.hero-text {
  display: grid;
  min-width: 0;
}
.hero-text strong {
  font-size: 1.25rem;
  font-weight: 900;
  line-height: 1.2;
}
.hero-text span {
  font-size: 0.9rem;
  font-weight: 600;
  opacity: 0.92;
}
.hero-bar {
  position: relative;
  height: 8px;
  border-radius: 4px;
  background: rgb(255 255 255 / 25%);
}
.hero-bar span {
  display: block;
  height: 100%;
  border-radius: 4px;
  background: #fff;
}
.hero-times {
  position: relative;
  display: flex;
  justify-content: space-between;
  margin-top: -4px;
  font-size: 0.8rem;
  font-weight: 800;
}
.hero-stats {
  position: relative;
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.hero-stats li {
  display: grid;
  padding: 10px 12px;
  border-radius: 14px;
  background: rgb(255 255 255 / 16%);
}
.hero-stats strong {
  font-size: 1.15rem;
  font-weight: 900;
}
.hero-stats span {
  font-size: 0.78rem;
  font-weight: 700;
}
.group + .group {
  margin-top: var(--space-4);
}
.group-title {
  margin: 0 var(--space-1) var(--space-2);
  color: var(--text-soft);
  font-size: 0.82rem;
  font-weight: 900;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}
.rows {
  display: grid;
  gap: 10px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.row {
  display: flex;
  align-items: center;
  gap: 14px;
  min-height: 72px;
  padding: 14px 16px;
  border-radius: 18px;
  color: var(--text);
  text-decoration: none;
}
.row[aria-current='page'] {
  box-shadow: inset 0 0 0 2px var(--journal-green);
}
.row:focus-visible {
  outline: var(--focus-ring);
  outline-offset: var(--focus-offset);
}
.icon {
  display: grid;
  flex: none;
  place-items: center;
  width: 48px;
  height: 48px;
  border-radius: 14px;
}
.icon :deep(svg) {
  color: inherit;
}
.row-contacts .icon { background: var(--tint-lilac); color: var(--accent-violet); }
.row-templates .icon { background: var(--tint-mint); color: var(--journal-green); }
.row-apps .icon { background: #e5ecff; color: var(--navy); }
.row-schedules .icon { background: var(--tint-mint); color: var(--journal-green); }
.row-schedules.none .icon { background: var(--surface-muted); color: var(--text-soft); }
.row-parentCode .icon { background: var(--tint-peach); color: var(--accent-orange-deep); }
.row-sos { background: #fde7e5; box-shadow: inset 0 0 0 1.5px #f6c3bd; }
.row-sos .icon { background: var(--journal-red); color: #fff; box-shadow: 0 0 0 4px rgb(210 58 42 / 15%); }
.row-sos .title { color: #8f1d12; }
.row-sos .summary { color: #8f1d12; }
.text {
  display: grid;
  flex: 1;
  gap: 4px;
  min-width: 0;
}
.title-line {
  display: flex;
  align-items: center;
  gap: 8px;
}
.title {
  font-size: 1.05rem;
  font-weight: 900;
}
.title-count {
  color: var(--text-soft);
  font-size: 0.88rem;
  font-weight: 700;
}
.badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-left: auto;
  padding: 4px 10px;
  border-radius: var(--radius-pill);
  background: var(--accent-soft);
  color: var(--journal-green);
  font-size: 0.85rem;
  font-weight: 800;
}
.badge-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--journal-online);
}
.summary {
  color: var(--text-soft);
  font-size: 0.88rem;
  font-weight: 600;
}
.summary.warn {
  color: var(--danger);
}
.preview {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.avs {
  display: flex;
}
.av {
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  margin-left: -6px;
  border: 2px solid var(--surface);
  border-radius: 50%;
  color: #fff;
  font-size: 0.72rem;
  font-weight: 900;
}
.av:first-child {
  margin-left: 0;
}
.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.chip {
  display: inline-flex;
  overflow: hidden;
  max-width: 100%;
  text-overflow: ellipsis;
  align-items: center;
  gap: 5px;
  padding: 3px 8px;
  border-radius: 8px;
  font-size: 0.76rem;
  font-weight: 800;
  white-space: nowrap;
}
.chip.mint {
  background: var(--tint-mint);
  color: var(--journal-green);
}
.chip.grey,
.chip.app {
  background: var(--surface-muted);
  color: var(--text);
}
.chip.app img,
.app-sq {
  width: 16px;
  height: 16px;
  border-radius: 4px;
}
.app-sq {
  background: var(--navy);
}
.row-schedules {
  flex-wrap: wrap;
}
.pill {
  display: inline-flex;
  align-items: center;
  justify-self: start;
  gap: 8px;
  padding: 4px 12px;
  border-radius: var(--radius-pill);
  font-size: 0.85rem;
  font-weight: 800;
}
.pill.on {
  background: var(--tint-mint);
  color: var(--journal-green);
}
.pill.idle {
  background: var(--surface-muted);
  color: var(--text-soft);
}
.pill-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: currentColor;
}
.pill.on .pill-dot {
  background: var(--journal-online);
}
.pill.idle .pill-dot {
  background: var(--text-mute);
}
.sched-block {
  display: grid;
  flex: 1 0 100%;
  gap: 10px;
}
.frise {
  position: relative;
  height: 8px;
  border-radius: 4px;
  background: #ebe8e1;
}
.seg {
  position: absolute;
  top: 0;
  bottom: 0;
  border-radius: 4px;
}
.now {
  position: absolute;
  top: -4px;
  bottom: -4px;
  width: 3px;
  margin-left: -1.5px;
  border-radius: 2px;
  background: var(--text);
}
.legend {
  display: grid;
  gap: 6px;
}
.leg {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--text-soft);
  font-size: 0.88rem;
  font-weight: 600;
}
.leg strong {
  color: var(--text);
  font-weight: 900;
}
.leg-sq {
  width: 10px;
  height: 10px;
  border-radius: 3px;
}
.sched-empty {
  display: flex;
  flex: 1 0 100%;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 12px 14px;
  border: 1.5px dashed color-mix(in srgb, var(--journal-green) 40%, transparent);
  border-radius: 14px;
  background: #f1f7f2;
  color: var(--text);
  font-size: 0.88rem;
  font-weight: 700;
}
.sched-add {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 6px;
  color: var(--journal-green);
  font-weight: 900;
}
.sched-add :deep(svg) {
  color: inherit;
}
.dots {
  display: inline-flex;
  gap: 4px;
}
.dots span {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: var(--accent-orange-deep);
}
.chevron {
  flex: none;
  color: var(--text-mute);
}
</style>
