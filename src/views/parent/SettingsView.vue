<script setup lang="ts">
import { getJournal } from '../../api/journal'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import type { Child } from '../../api/children'
import type { Schedule } from '../../api/schedules'
import AppIcon from '../../components/ui/AppIcon.vue'
import StatusBlock from '../../components/ui/StatusBlock.vue'
import { useSettingsSummary } from '../../composables/useSettingsSummary'
import { locale, useT } from '../../composables/useT'
import { dayKey, formatClock, formatDay, formatShortDay, TZ } from '../../lib/format'
import { configSync } from '../../lib/configSync'
import { useConfigSync } from '../../composables/useConfigSync'
import { activeWindow, clock, toTimeInput, weekMinute } from '../../lib/schedule'
import { continuesAfter, plageAround } from '../../lib/plageAround'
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
const templateTexts = computed(() => (state.templates.status === 'ready'
  ? QUICK_SLOTS.map((slot) => quickText(slot, t.value.child.quick.texts, state.templates.data?.find((x) => x.slot === slot)?.text ?? null))
  : []))
// Revue du 12/12/2026 : pendant une plage, la suivante d'aujourd'hui et combien d'autres encore ; frise : l'heure actuelle.
const around = computed(() => plageAround(new Date(now.value), enabledSchedules.value, TZ))
const nextToday = computed(() => (current.value && around.value.next?.dayOffset === 0 ? around.value.next : null))
// Une autre plage en cours qui continue après la première prend le relais (« Ensuite : Repos jusqu'à 17:45 »).
const relay = computed(() => (current.value ? continuesAfter(new Date(now.value), enabledSchedules.value.filter((r) => activeWindow(new Date(now.value), [r], TZ)), TZ) : null))
const nowPct = computed(() => ((weekMinute(new Date(now.value), TZ) % 1440) / 1440) * 100)
// Couleurs des plages dans la frise et la légende (maquette : vert, puis bleu nuit).
const PALETTE = ['var(--journal-green)', 'var(--settings-days)', 'var(--accent-orange-deep)', 'var(--accent-violet)']
const scheduleSegments = computed(() => enabledSchedules.value.flatMap((s, k) => {
  const color = PALETTE[k % PALETTE.length]
  const parts = s.endMin > s.startMin ? [[s.startMin, s.endMin]] : [[s.startMin, 1440], [0, s.endMin]]
  return parts.filter(([a, b]) => b > a).map(([a, b]) => ({ left: (a / 1440) * 100, width: ((b - a) / 1440) * 100, color }))
}))
// Premier appelé d'un SOS : les contacts reliés à un parent d'abord (même ordre que la cascade, SosCard).
const isParent = (c: { memberRole: string | null }) => c.memberRole === 'owner' || c.memberRole === 'manager'
const sosFirst = computed(() => (contactList.value.find(isParent) ?? contactList.value[0])?.name ?? null)

// Board 03 : route et ligne de chaque tuile ; « … » pendant la lecture, « indisponible » en erreur.
const route = (k: SettingsSection) => rows.value.find((r) => r.key === k)!.route
const line = (k: SettingsSection, ready: string) => { const l = lines.value[k]; return l.status === 'error' ? t.value.parent.settings.unavailable : l.status !== 'ready' ? t.value.status.loading : ready }
const APP_COLORS = ['#3c4f9c', '#d9473c', '#2f9e64', '#e0a526']
const heroSentence = computed(() => {
  if (!current.value) return live.value.allOpen
  const parents = contactList.value.filter(isParent).map((c) => c.name)
  return live.value.seesOnly(parents)
})
// Messages envoyés aujourd'hui (journal du jour).
const sentToday = ref<number | null>(null)
watch(() => props.child.id, async (id) => {
  sentToday.value = null
  const page = await getJournal(id, { kind: 'messages', counts: true, limit: 1, day: 'today' }).catch(() => null)
  if (id === props.child.id) sentToday.value = page?.today?.messages ?? null
}, { immediate: true })
// « Arrivé sur son téléphone » (NAR-311, board B) : à jour (et l'heure du dernier réglage appliqué), en cours
// d'envoi, ou en attente du téléphone ; rien sans téléphone ni version relue.
const { watching, savesOf } = useConfigSync()
const syncState = computed(() => configSync(props.child, { watching: watching(props.child.id), saves: savesOf(props.child.id) }))
const appliedLine = computed(() => {
  const s = syncState.value
  if (s.state !== 'synced' || !s.appliedAt) return null
  const at = new Date(s.appliedAt)
  return dayKey(at) === dayKey(new Date(now.value)) ? t.value.sync.appliedAt(formatClock(at)) : t.value.sync.appliedOn(formatShortDay(s.appliedAt, locale.value), formatClock(at))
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
  <!-- Canvas « Encore plus loin », board B (NAR-311) : les réglages sont-ils arrivés sur son téléphone ? -->
  <div v-if="syncState.state === 'synced'" class="sync-state ok" role="status" data-testid="sync-state">
    <span class="sync-icon" aria-hidden="true"><AppIcon name="check" :size="18" /></span>
    <span class="sync-text"><strong>{{ t.sync.synced }}</strong><span v-if="appliedLine">{{ appliedLine }}</span></span>
  </div>
  <div v-else-if="syncState.state === 'sending'" class="sync-state ok" role="status" data-testid="sync-state">
    <span class="sync-icon sending" aria-hidden="true"><span class="spin" /></span>
    <span class="sync-text"><strong>{{ t.sync.sending(child.firstName) }}</strong></span>
  </div>
  <div v-else-if="syncState.state === 'pending'" class="sync-state wait" role="status" data-testid="sync-state">
    <span class="sync-text"><strong>{{ t.sync.pending(syncState.saves) }}</strong></span>
  </div>
  <!-- Canvas, board 03 (NAR-295) : le téléphone de l'enfant en miniature et une phrase qui dit l'effet. -->
  <section class="hero" :class="{ unreachable: !online, free: !current }" :aria-label="live.statusLabel(child.firstName)">
    <span class="mini" aria-hidden="true">
      <span class="mini-grid">
        <span class="mt mint" /><span class="mt peach" /><span class="mt butter" /><span class="mt sky" />
        <span class="mt sos" />
      </span>
    </span>
    <span class="hero-text">
      <strong>{{ current ? live.untilEnd(heroTitle, current.end) : heroTitle }}</strong>
      <span>{{ heroSentence }}</span>
      <span v-if="relay || nextToday" class="hero-next">
        <span v-if="relay" class="then-text">{{ live.thenUntil(relay.label, toTimeInput(relay.endMin)) }}</span>
        <span v-else-if="nextToday" class="then-text">{{ live.thenShort(nextToday.label, toTimeInput(nextToday.startMin)) }}</span>
        <RouterLink v-if="around.laterToday" class="hero-more" :to="{ name: route('schedules') }" :aria-label="live.moreLabel(around.laterToday)">{{ live.moreShort(around.laterToday) }}<AppIcon name="chevron-right" :size="14" /></RouterLink>
      </span>
    </span>
  </section>
  <nav :aria-label="t.parent.settings.sectionsLabel" :aria-busy="busy">
    <ul class="tiles">
      <li>
        <RouterLink class="tile" :to="{ name: route('contacts') }">
          <span class="avs" aria-hidden="true"><span v-for="c in contactList" :key="c.id" class="av" :style="{ background: accentToken(c.avatarColor) }">{{ initial(c.name) }}</span></span>
          <strong>{{ live.tileContacts }}</strong>
          <span class="sub">{{ line('contacts', live.contactsOf(contactList.length, contacts.max)) }}</span>
        </RouterLink>
      </li>
      <li>
        <RouterLink class="tile" :to="{ name: route('templates') }">
          <span v-if="templateTexts.length" class="bubble" aria-hidden="true">{{ templateTexts[0] }}</span>
          <strong>{{ live.tileMessages }}</strong>
          <span class="sub">{{ line('templates', live.messagesOf(sentToday)) }}</span>
        </RouterLink>
      </li>
      <li>
        <RouterLink class="tile" :to="{ name: route('apps') }">
          <span class="sqs" aria-hidden="true">
            <span v-for="(a, k) in appsData?.allowed ?? []" :key="a.package" class="sq" :style="{ background: APP_COLORS[k % APP_COLORS.length] }" />
            <span v-for="n in Math.max(0, (appsData?.max ?? 4) - (appsData?.allowed.length ?? 0))" :key="`f${n}`" class="sq free" />
          </span>
          <strong>{{ live.tileApps }}</strong>
          <span class="sub">{{ line('apps', live.appsOf(appsData?.allowed.length ?? 0, appsData?.max ?? 4, enabledSchedules[0]?.label ?? null)) }}</span>
        </RouterLink>
      </li>
      <li>
        <RouterLink class="tile" :to="{ name: route('schedules') }">
          <span class="frise" aria-hidden="true"><span v-for="(seg, k) in scheduleSegments" :key="k" class="seg" :style="{ left: `${seg.left}%`, width: `${seg.width}%`, background: seg.color }" /><span v-if="scheduleSegments.length" class="now-mark" :style="{ left: `${nowPct}%` }" /></span>
          <strong>{{ live.tileSchedules }}</strong>
          <span class="sub">{{ line('schedules', enabledSchedules.length ? enabledSchedules.map((x) => x.label).join(', ') : live.noSchedule) }}</span>
        </RouterLink>
      </li>
    </ul>
    <RouterLink class="row" :to="{ name: route('parentCode') }">
      <span class="r-icon lock" aria-hidden="true"><AppIcon name="lock" :size="20" /></span>
      <span class="r-text"><strong>{{ t.parentCode.title }}</strong><span :class="{ warn: !child.parentCodeSetAt }">{{ child.parentCodeSetAt ? live.codeLocked(formatDay(child.parentCodeSetAt, locale)) : t.parent.settings.summary.codeNotSet }}</span></span>
      <span class="chev" aria-hidden="true">›</span>
    </RouterLink>
    <RouterLink class="row sos" :to="{ name: route('sos') }">
      <span class="r-icon" aria-hidden="true">SOS</span>
      <span class="r-text"><strong>{{ live.ifSos(child.firstName) }}</strong><span>{{ live.sosChain(child.sosSiren, sosFirst) }}</span></span>
      <span class="chev" aria-hidden="true">›</span>
    </RouterLink>
  </nav>
</template>

<style scoped>
/* Canvas « Encore plus loin », board B (NAR-311). */
.sync-state {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 12px;
  padding: 12px 14px;
  border-radius: 18px;
}
.sync-state.ok {
  background: #e3f2e8;
}
.sync-state.wait {
  background: #fff1d6;
  color: #5c4300;
}
.sync-icon {
  display: grid;
  flex: none;
  place-items: center;
  width: 36px;
  height: 36px;
  border-radius: 50%;
  background: #206b4a;
  color: #fff;
}
.sync-icon :deep(svg) {
  color: inherit !important;
}
.sync-icon.sending {
  background: #fff;
}
.spin {
  width: 16px;
  height: 16px;
  border: 3px solid #206b4a;
  border-right-color: transparent;
  border-radius: 50%;
  box-sizing: border-box;
  animation: sync-spin 0.9s linear infinite;
}
@keyframes sync-spin {
  to { transform: rotate(360deg); }
}
.sync-text {
  display: flex;
  flex-direction: column;
}
.sync-text strong {
  font-size: 15px;
  font-weight: 900;
}
.wait .sync-text strong {
  font-size: 13px;
  font-weight: 800;
}
.sync-text span {
  color: #3f5a4b;
  font-size: 13px;
  font-weight: 700;
}
/* Canvas, board 03 (NAR-295). */
.hero {
  display: flex;
  align-items: center;
  gap: 14px;
  margin-bottom: 12px;
  padding: 16px;
  border-radius: 22px;
  background: #c4572c;
  color: #fff;
}
.hero.free {
  background: var(--k-green, #206b4a);
}
.hero.unreachable {
  background: #5b5f6b;
}
.mini {
  display: grid;
  flex: none;
  place-items: center;
  width: 62px;
  height: 104px;
  border-radius: 14px;
  background: #1f2330;
  box-shadow: 0 0 0 3px rgb(255 255 255 / 0.35);
}
.mini-grid {
  display: grid;
  grid-template-columns: repeat(2, 18px);
  gap: 5px;
}
.mt {
  height: 18px;
  border-radius: 5px;
}
.mt.mint { background: var(--k-green-soft, #e3f2e8); }
.mt.peach { background: var(--k-peach, #fbe3d2); }
.mt.butter { background: var(--k-butter, #fff1d6); }
.mt.sky { background: var(--k-blue-soft, #e7eefb); }
.mt.sos {
  grid-column: span 2;
  height: 12px;
  border-radius: 4px;
  background: var(--k-sos, #c7342b);
}
.hero-text {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.hero-text strong {
  font-size: 19px;
  font-weight: 900;
  line-height: 1.25;
}
.hero-text span {
  color: #fde3d3;
  font-size: 14px;
  font-weight: 700;
  line-height: 1.4;
}
.free .hero-text span,
.unreachable .hero-text span {
  color: rgb(255 255 255 / 0.85);
}
.tiles {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  margin: 0 0 10px;
  padding: 0;
  list-style: none;
}
.tile {
  display: flex;
  flex-direction: column;
  gap: 10px;
  height: 100%;
  padding: 14px;
  border-radius: 20px;
  background: var(--surface);
  color: var(--k-ink, #1f2330);
  text-decoration: none;
  box-sizing: border-box;
}
.tile strong {
  font-size: 16px;
  font-weight: 900;
}
.sub {
  color: var(--k-soft, #464a55);
  font-size: 13px;
  font-weight: 700;
}
.avs {
  display: flex;
  min-height: 30px;
}
.av {
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  border-radius: 50%;
  box-shadow: 0 0 0 2px var(--surface);
  color: #fff;
  font-size: 13px;
  font-weight: 900;
}
.av + .av {
  margin-left: -8px;
}
.bubble {
  align-self: flex-start;
  max-width: 100%;
  overflow: hidden;
  padding: 6px 10px;
  border-radius: 12px 12px 12px 3px;
  background: var(--k-green, #206b4a);
  color: #fff;
  font-size: 13px;
  font-weight: 900;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.sqs {
  display: flex;
  gap: 6px;
}
.sq {
  width: 30px;
  height: 30px;
  border-radius: 9px;
  box-sizing: border-box;
}
.sq.free {
  border: 2px dashed #b9b2a6;
}
.frise {
  position: relative;
  display: block;
  height: 10px;
  margin: 10px 0;
  border-radius: 999px;
  background: var(--k-empty, #efede6);
}
.seg {
  position: absolute;
  top: 0;
  bottom: 0;
  border-radius: 3px;
}
/* Revue du 12/12/2026 : l'heure actuelle sur la frise. */
.now-mark {
  position: absolute;
  top: -5px;
  bottom: -5px;
  width: 2px;
  margin-left: -1px;
  border-radius: 1px;
  background: var(--k-ink, #1f2330);
}
.hero-text {
  flex: 1;
  min-width: 0;
}
.hero-next {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-top: 4px;
  padding-top: 10px;
  border-top: 1px solid rgb(255 255 255 / 0.3);
}
.then-text::before {
  content: '→ ';
}
.hero-more {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 2px;
  min-height: 32px;
  padding: 0 10px;
  border-radius: 999px;
  background: rgb(255 255 255 / 0.2);
  color: #fff;
  font-size: 14px;
  font-weight: 900;
  text-decoration: none;
}
.hero-more :deep(svg) {
  color: inherit !important;
}
.row {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 10px;
  padding: 14px;
  border-radius: 20px;
  background: var(--surface);
  color: var(--k-ink, #1f2330);
  text-decoration: none;
}
.r-icon {
  display: grid;
  flex: none;
  place-items: center;
  width: 42px;
  height: 42px;
  border-radius: 12px;
}
.r-icon.lock {
  background: var(--k-peach, #fbe3d2);
  color: var(--k-orange-ink, #a5501f);
}
.r-icon :deep(svg) {
  color: inherit !important;
}
.r-text {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
}
.r-text strong {
  font-size: 16px;
  font-weight: 900;
}
.r-text span {
  color: var(--k-soft, #464a55);
  font-size: 13px;
  font-weight: 700;
}
.r-text .warn {
  color: var(--danger);
}
.chev {
  color: var(--k-faint, #8a8478);
  font-size: 20px;
  font-weight: 900;
}
.row.sos {
  background: var(--k-sos, #c7342b);
  color: #fff;
}
.row.sos .r-icon {
  background: var(--k-card, #fff);
  color: var(--k-sos-ink, #c7342b);
  font-size: 13px;
  font-weight: 900;
}
.row.sos .r-text span {
  color: #fde0dc;
}
.row.sos .chev {
  color: #fff;
}
</style>
