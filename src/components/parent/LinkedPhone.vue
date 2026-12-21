<script setup lang="ts">
import ChildAvatar from './ChildAvatar.vue'
import { RouterLink } from 'vue-router'
import { children } from '../../store/children'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { getPhoneDays, getPhoneEvents, isPartial, refreshChildStatus, type ChildDevice, type DeviceStatusInfo, type EscapeEvent, type PhoneDayState, type PhoneEvent } from '../../api/devices'
import { locale, useT } from '../../composables/useT'
import { formatClock, formatShortDay } from '../../lib/format'
import AppIcon from '../ui/AppIcon.vue'
import DayStrip from './DayStrip.vue'
import { getUsage } from '../../api/journal'
import PhoneTiles from './PhoneTiles.vue'
import PhoneToday from './PhoneToday.vue'
import { usePhoneTiles } from '../../composables/usePhoneTiles'
import { airplaneState, formatBytes, storageLevel, toFix, verdictTile } from '../../lib/phoneState'
import { phoneState, toneOf, type PhoneState } from '../../lib/phoneTone'
import type { IconName } from '../ui/icons'
import { netOnline } from '../../lib/netOnline'
import { activeSosFor } from '../../store/sosAlerts'

// « Téléphone de … » (maquette « refonte vivante » et sa spécification, 11/12/2026). L'écran n'affiche que ce que le
// téléphone a réellement signalé : toute valeur qui n'est pas en direct porte sa date et son heure. Deux états sur la
// même structure : en ligne (vert, un signe il y a moins de 20 min) et hors ligne (orange argile). Écarts assumés : la
// tuile « Écran » est la carte SIM (aucune donnée d'usage), pas de lieu (« maison », « école »), et dans les 12 jours
// les jours sans historique restent neutres (seuls le jour du dernier signe et ceux d'après sont certains).
// NAR-313 (maquettes du 11/12/2026) : six tuiles (PhoneTiles), verdict du mode avion avec ou sans Wi-Fi,
// « À régler sur son téléphone », stockage plein, « Aujourd'hui » (PhoneToday), « Toujours joignable ? »
// sur trois niveaux (serveur : phone-days ; serveur antérieur : jours actifs comme avant), pied de page des
// versions. Jamais le nom du Wi-Fi ni l'usage des applications.
const props = defineProps<{ childId: string, device: ChildDevice, status: DeviceStatusInfo | null, busy: boolean, confirmOpen: boolean }>()
const emit = defineEmits<{ ask: [event: MouseEvent], cancel: [], confirm: [], pairOther: [], fullProtection: [], reload: [] }>()
const t = useT()
const p = computed(() => t.value.pairing.live)

const now = ref(Date.now())
// Compteur « Aucun signe depuis » relu toutes les 20 s (spécification).
const tick = setInterval(() => { now.value = Date.now() }, 20_000)
const lastSign = computed(() => Math.max(Date.parse(props.status?.statusAt ?? '') || 0, Date.parse(props.device.lastSeenAt) || 0))
const online = computed(() => now.value - lastSign.value < 20 * 60_000)
// Maquette : « 2 déc. · 18:24 » (jour court) ; « 2 déc. 18:24 » dans le pied de l'encadré du signal.
const when = (ms: number) => `${formatShortDay(new Date(ms).toISOString(), locale.value)} · ${formatClock(new Date(ms))}`
const whenSpace = (ms: number) => `${formatShortDay(new Date(ms).toISOString(), locale.value)} ${formatClock(new Date(ms))}`

// « Réessayer de joindre » : le serveur réveille le téléphone ; l'état est relu ; sans réponse après 5 s, on le dit.
const searching = ref(false)
const triedAt = ref<number | null>(null)
let timers: ReturnType<typeof setTimeout>[] = []
async function retry() {
  if (searching.value) return
  searching.value = true
  triedAt.value = null
  const asked = Date.now()
  try { await refreshChildStatus(props.childId) } catch { /* la réponse dira « pas de réponse » */ }
  timers.push(setTimeout(() => emit('reload'), 2_500))
  timers.push(setTimeout(() => {
    emit('reload')
    searching.value = false
    if (!online.value) triedAt.value = asked
  }, 5_000))
}
watch(online, (on) => { if (on) { searching.value = false; triedAt.value = null } })
onBeforeUnmount(() => { clearInterval(tick); timers.forEach(clearTimeout); timers = [] })

// Pouls en ligne : un battement tous les 75 px, assez long pour les écrans larges (décalé de 75 px en boucle).
const beats = 'M0 22' + Array.from({ length: 16 }, (_, i) => ` H${i * 75 + 20} l6 -12 l6 22 l6 -10`).join('') + ' H1200'
const childName = computed(() => children.items.find((c) => c.id === props.childId)?.firstName ?? '')
const childColor = computed(() => children.items.find((c) => c.id === props.childId)?.avatarColor ?? 'orange')
const pd = computed(() => t.value.phoneDetail)
// Mode avion (NAR-313) : actif avec Wi-Fi et en ligne → ambre « En ligne, mode avion » ; actif sans Wi-Fi
// (dernier signal en mode avion) → rouge « Mode avion depuis … », à la place de « Muet depuis ».
const airplane = computed(() => airplaneState(props.status))
const airplaneKind = computed<'online' | 'off' | null>(() => {
  if (airplane.value === 'onWifi' && online.value) return 'online'
  if (airplane.value === 'on' || airplane.value === 'onWifi') return 'off'
  return null
})
const airplaneSince = computed(() => Date.parse(props.status?.airplaneSince ?? '') || lastSign.value)
const span = (min: number) => {
  const u = pd.value.duration
  if (min < 60) return u.min(min)
  const h = Math.floor(min / 60)
  if (h >= 24) return `${Math.floor(h / 24)} ${p.value.d}`
  const m = min % 60
  return m ? u.hMin(h, m) : u.h(h)
}
// Pastilles de statut (PDF « Pastille de statut – propositions », 12/12/2026) : même règle que la carte de
// l'accueil (phoneState), une icône dans la pastille, un titre qui nomme le problème, un anneau autour du
// téléphone et un pouls qui change d'allure : chaque état se lit sans percevoir la couleur.
const alertKinds = computed(() => props.status ? props.status.alerts.map((a) => a.kind) : null)
const sosAlert = computed(() => activeSosFor(props.childId))
const input = computed(() => ({ sos: !!sosAlert.value, parentOffline: !netOnline.value, alerts: alertKinds.value, lastSeenAt: lastSign.value || null, now: now.value, batteryPct: props.status?.batteryPct ?? null, charging: props.status?.charging ?? null }))
const st = computed(() => phoneState(input.value))
// Parent sans Internet : le dernier état connu, estompé, sous un bandeau à part.
const lastKnown = computed(() => phoneState({ ...input.value, parentOffline: false, now: lastSign.value || now.value }))
const shown = computed(() => (st.value.state === 'parentOffline' ? lastKnown.value.state : st.value.state))
const presence = computed(() => toneOf(shown.value))
const s2 = computed(() => pd.value.st)
// Espace insécable avant « % » : « 12 % » ne se coupe jamais.
const pctText = (n: number | null | undefined) => (n == null ? '?' : t.value.phoneState.percent(n).replace(' %', '\u00a0%'))
const agoText = (ms: number) => { const m = Math.max(0, Math.floor((now.value - ms) / 60_000)); return m < 1 ? p.value.justNow : p.value.minutesAgo(m) }
const quietMin = computed(() => Math.max(0, Math.floor((now.value - lastSign.value) / 60_000)))
const DOT_ICON: Partial<Record<PhoneState, IconName>> = { ok: 'check', battery: 'battery', charging: 'bolt', sim: 'sim-off', quiet: 'clock', dead: 'power' }
const DOT_TEXT: Partial<Record<PhoneState, string>> = { sos: '!', lost: '?' }
const verdict = computed(() => {
  const s = s2.value
  if (st.value.state === 'sos') return s.sos
  if (st.value.state === 'parentOffline') return lastKnown.value.state === 'ok' ? s.wasFine(formatClock(new Date(lastSign.value))) : s.wasState(formatClock(new Date(lastSign.value)))
  if (airplaneKind.value === 'online') return pd.value.verdict.onlineAirplane
  if (airplaneKind.value === 'off') return pd.value.verdict.airplaneFor(span(Math.max(0, Math.floor((now.value - airplaneSince.value) / 60_000))))
  if (attention.value) return attention.value.title
  switch (st.value.state) {
    case 'battery': return s.battery(pctText(props.status?.batteryPct))
    case 'charging': return s.charging(pctText(props.status?.batteryPct))
    case 'sim': return s.sim
    case 'quiet': return s.quiet(quietMin.value)
    case 'lost': return s.lost(span(quietMin.value))
    case 'dead': return s.dead
    case 'unknown': return p.value.lastSignal
    default: return s.ok
  }
})
const seenLine = computed(() => {
  const time = formatClock(new Date(lastSign.value)), pct = props.status?.batteryPct
  return pct == null ? s2.value.seenAt(time) : s2.value.seenWith(time, pctText(pct))
})
const verdictSub = computed(() => {
  const s = s2.value, last = p.value.lastSignalAgo(agoText(lastSign.value))
  if (st.value.state === 'sos') return sosAlert.value ? s.sosSub(formatClock(new Date(sosAlert.value.startedAt)), agoText(Date.parse(sosAlert.value.startedAt))) : ''
  if (st.value.state === 'parentOffline') return s.beforeCut
  if (airplaneKind.value === 'online') return pd.value.verdict.onlineAirplaneSub(agoText(lastSign.value))
  if (airplaneKind.value === 'off') return pd.value.verdict.airplaneAt(formatClock(new Date(airplaneSince.value)))
  // Carte SIM retirée sans alerte encore ouverte : pas d'heure à donner, la conséquence à la place.
  if (attention.value) return attention.value.key === 'sim' ? s.simSub : attention.value.sub
  switch (st.value.state) {
    case 'battery': return (props.status?.batteryPct ?? 0) >= 15 ? s.liftsAt20 : last
    case 'charging': return s.liftsAt20
    case 'sim': return s.simSub
    case 'quiet': case 'lost': return seenLine.value
    case 'dead': return s.deadSub(pctText(props.status?.batteryPct), formatClock(new Date(lastSign.value)))
    default: return last
  }
})
const verdictNote = computed(() => (st.value.state === 'sos' || st.value.state === 'parentOffline' ? '' : airplaneKind.value === 'online' ? pd.value.verdict.onlineAirplaneNote
  : airplaneKind.value === 'off' ? pd.value.verdict.airplaneNote : ''))
const childPhone = computed(() => children.items.find((c) => c.id === props.childId)?.phone ?? null)
const showAirplane = computed(() => !!airplaneKind.value && st.value.state !== 'sos' && st.value.state !== 'parentOffline')
const fixes = computed(() => toFix(props.status))
const storageFull = computed(() => {
  const s = props.status
  if (storageLevel(s?.storageFreeBytes, s?.storageTotalBytes) !== 'full' || typeof s?.storageFreeBytes !== 'number') return ''
  return formatBytes(s.storageFreeBytes, pd.value.storage, locale.value)
})
// Pied de page : versions de l'app et d'Android, heure du dernier relevé.
const footer = computed(() => {
  const app = props.status?.appVersion ?? props.device.appVersion
  const os = props.status?.osVersion ?? props.device.osVersion
  const at = Date.parse(props.status?.statusAt ?? '')
  const parts = [app ? pd.value.footer.app(app) : '', os ? pd.value.footer.android(os) : '']
  if (at) {
    const m = Math.max(0, Math.round((now.value - at) / 60_000))
    parts.push(pd.value.footer.updated(m < 1 ? p.value.justNow : m < 60 ? p.value.minutesAgo(m) : whenSpace(at)))
  }
  return parts.filter(Boolean).join(' · ')
})

// « Aujourd'hui » et « Toujours joignable ? » (NAR-313), relus à chaque nouveau signal. Serveur antérieur
// (route absente) : « Aujourd'hui » caché, la bande des jours actifs comme avant.
const events = ref<PhoneEvent[] | null>(null)
// Mêmes tuiles pour la grille et la carte du haut (NAR-349).
const { groups: tileGroups } = usePhoneTiles(() => props.status, () => events.value ?? [])
// NAR-350 : téléphone qui répond, sans alerte du serveur, mais une tuile rouge (silencieux, 12 % sans alerte
// ouverte, aucun réseau, carte SIM retirée…) : la carte du haut la nomme au lieu de « Tout va bien » (verdictTile).
// La pastille garde la couleur de l'accueil (phoneTone), avec un avertissement au lieu de la coche.
const attention = computed(() => (st.value.state === 'ok' && !showAirplane.value ? verdictTile(tileGroups.value.alerts) : null))
// Contournements du mode simple (NAR-318) : absents d'un serveur antérieur (liste vide).
const escapes = ref<EscapeEvent[]>([])
const phoneDays = ref<{ day: string, state: PhoneDayState }[] | null>(null)
// Un contournement (NAR-318) ne change pas `statusAt` : relu aussi quand leur nombre du jour change.
watch(() => [props.childId, props.status?.statusAt, props.status?.escapesToday] as const, async ([id]) => {
  const [ev, days] = await Promise.all([getPhoneEvents(id).catch(() => null), getPhoneDays(id).catch(() => null)])
  if (id !== props.childId) return
  events.value = ev ? ev.events : null
  escapes.value = ev?.escapes ?? []
  phoneDays.value = days ? days.days : null
}, { immediate: true })
const dayLabel = (day: string) => formatShortDay(`${day}T12:00:00Z`, locale.value)
// Jours actifs des 12 derniers (NAR-299) : la bande « Toujours joignable ? » ne se limite plus au dernier signe.
const activeDays = ref<string[]>([])
watch(() => props.childId, async (id) => {
  activeDays.value = []
  const usage = await getUsage(id).catch(() => null)
  if (usage && id === props.childId) activeDays.value = usage.activeDays
}, { immediate: true })
// Mode simple (NAR-318, maquette 5 « Proposé · Son téléphone ») : le mode est toujours dit, avec la liste honnête de
// ce qu'il ne bloque pas et le chemin vers la protection complète (réinitialisation + QR, le parcours existant).
const partial = computed(() => isPartial(props.status))
const tone = computed(() => (showAirplane.value ? (airplaneKind.value === 'online' ? 'amber' : 'warn') : attention.value ? 'st-attention' : `st-${shown.value}`))
</script>

<template>
  <!-- Canvas, board 26 (NAR-304) : un verdict d'abord, le téléphone dessiné avec l'enfant, trois mesures,
       « Toujours joignable ? » sur 12 jours, un seul bouton et le retrait en lien rouge. -->
  <div class="lp" :class="online ? 'is-on' : 'is-off'">
  <p v-if="st.state === 'parentOffline'" class="off-banner" role="status"><AppIcon name="signal-off" :size="18" />{{ s2.parentBanner }}</p>
  <section class="card verdict" :class="[tone, { faded: st.state === 'parentOffline' }]" :role="online ? undefined : 'status'">
    <span v-if="showAirplane" class="mini plane" aria-hidden="true"><AppIcon name="plane" :size="34" /></span>
    <span v-else class="mini" :class="`ring-${presence}`" aria-hidden="true">
      <ChildAvatar :name="childName || '?'" :color="childColor" :size="36" />
      <span v-if="shown !== 'unknown'" class="sig" :class="[presence, { live: presence === 'on' && st.state !== 'parentOffline' && !attention }]">
        <AppIcon v-if="attention" name="warning" :size="14" /><AppIcon v-else-if="DOT_ICON[shown]" :name="DOT_ICON[shown]!" :size="14" /><b v-else>{{ DOT_TEXT[shown] }}</b>
      </span>
    </span>
    <span class="v-text">
      <strong class="v-title">{{ verdict }}</strong>
      <span class="v-sub">{{ verdictSub }}</span>
      <span v-if="verdictNote" class="v-note">{{ verdictNote }}</span>
      <span v-if="st.extra.includes('sim') && !showAirplane" class="v-chip">{{ s2.plusSim }}</span>
      <span v-if="partial" class="v-partial" data-testid="partial-badge"><AppIcon name="shield" :size="16" />{{ pd.partial.badge }}</span>
      <span v-if="st.state === 'sos'" class="v-actions">
        <a v-if="childPhone" class="v-btn solid" :href="`tel:${childPhone}`">{{ s2.call }}</a>
        <RouterLink class="v-btn ghost" :to="{ name: 'position', params: { id: childId } }">{{ s2.seePosition }}</RouterLink>
      </span>
      <a v-else-if="st.state === 'lost' && childPhone" class="v-btn outline" :href="`tel:${childPhone}`">{{ s2.callToCheck }}</a>
      <svg v-if="!showAirplane && st.state !== 'sos' && st.state !== 'lost'" class="pulse" height="22" aria-hidden="true">
        <g v-if="presence === 'on' || presence === 'warn'" :class="{ scroll: st.state !== 'parentOffline' }"><path :key="lastSign" class="draw" :d="beats" pathLength="100" /></g>
        <template v-else-if="shown === 'quiet' || shown === 'dead'"><path :d="shown === 'quiet' ? 'M0 12 H20 l6 -10 l6 20 l6 -10 H95 l6 -10 l6 20 l6 -10 H130' : 'M0 12 H20 l6 -10 l6 20 l6 -10 H50'" /><path class="dash" :d="shown === 'quiet' ? 'M140 12 H1200' : 'M60 12 H1200'" /></template>
        <path v-else d="M0 12 H200" />
      </svg>
    </span>
  </section>
  <template v-if="!online">
    <button type="button" class="retry" :disabled="searching" @click="retry">
      <AppIcon name="refresh" :size="20" :class="{ spin: searching }" />{{ searching ? p.searching : p.retry }}
    </button>
    <p class="retry-note" role="status">{{ triedAt ? p.stillNothing(formatClock(new Date(triedAt))) : p.lastAnswer(when(lastSign)) }}</p>
  </template>
  <PhoneTiles :groups="tileGroups" :fresh="online && !['sos', 'parentOffline', 'lost', 'quiet', 'dead'].includes(st.state)" />
  <section v-if="fixes.length" class="card fix" :aria-label="pd.fix.title">
    <p class="fix-head"><AppIcon name="warning" :size="20" />{{ pd.fix.title }}</p>
    <p v-for="f in fixes" :key="f">{{ f === 'powerSaver' ? pd.fix.powerSaver : pd.fix.location }}</p>
  </section>
  <section v-if="storageFull" class="card storage-info" role="note">
    <p class="fix-head"><AppIcon name="storage-full" :size="20" />{{ pd.storage.infoTitle(storageFull) }}</p>
    <p>{{ pd.storage.infoText }}</p>
  </section>
  <section v-if="partial" class="card not-blocked" :aria-labelledby="`nb-${device.id}`">
    <h2 :id="`nb-${device.id}`">{{ pd.partial.title }}</h2>
    <ul>
      <li><strong>{{ pd.partial.apps }}</strong>{{ pd.partial.sep }}{{ pd.partial.appsText(childName) }}</li>
      <li><strong>{{ pd.partial.settings }}</strong>{{ pd.partial.sep }}{{ pd.partial.settingsText }}</li>
      <li><strong>{{ pd.partial.safeMode }}</strong>{{ pd.partial.sep }}{{ pd.partial.safeModeText }}</li>
      <li><strong>{{ pd.partial.uninstall }}</strong>{{ pd.partial.sep }}{{ pd.partial.uninstallText }}</li>
    </ul>
  </section>
  <template v-if="partial">
    <button type="button" class="full-btn" @click="emit('fullProtection')">{{ pd.partial.full }}</button>
    <p class="full-sub">{{ pd.partial.fullSub }}</p>
  </template>
  <PhoneToday v-if="events" :events="events" :escapes="escapes" />
  <section class="card days" :aria-label="p.alwaysReachable">
    <p class="d-head"><strong>{{ p.alwaysReachable }}</strong><span>{{ t.children.card.lastDays(12) }}</span></p>
    <template v-if="phoneDays">
      <ol class="reach">
        <li v-for="dd in phoneDays" :key="dd.day" :class="dd.state" :title="pd.dayState(dayLabel(dd.day), pd.legend[dd.state])">
          <span class="visually-hidden">{{ pd.dayState(dayLabel(dd.day), pd.legend[dd.state]) }}</span>
        </li>
      </ol>
      <p class="legend" aria-hidden="true">
        <span><span class="sq reachable" />{{ pd.legend.reachable }}</span><span><span class="sq gaps" />{{ pd.legend.gaps }}</span><span><span class="sq silent" />{{ pd.legend.silent }}</span>
      </p>
    </template>
    <template v-else>
      <DayStrip :last-seen-at="new Date(lastSign).toISOString()" :now="new Date(now)" :active-days="activeDays" bare />
      <p class="legend" aria-hidden="true"><span><span class="sq on" />{{ p.signalReceived }}</span><span><span class="sq before" />{{ p.legendBefore }}</span></p>
    </template>
  </section>
  <p v-if="footer" class="foot">{{ footer }}</p>
  <button type="button" class="np-btn" @click="emit('pairOther')">{{ t.pairing.newPhoneButton }}</button>
  <button v-if="!confirmOpen" type="button" class="rm-link" :disabled="busy" @click="emit('ask', $event)">{{ t.pairing.revokeThis }}</button>
  <div v-else class="confirm-inline" role="group" :aria-label="t.pairing.revokeAsk">
    <p>{{ t.pairing.revokeAsk }}</p>
    <div class="confirm-actions">
      <button type="button" class="c-cancel" :disabled="busy" @click="emit('cancel')">{{ t.pairing.cancel }}</button>
      <button type="button" class="c-ok" :disabled="busy" @click="emit('confirm')">{{ t.pairing.revokeYes }}</button>
    </div>
  </div>
  </div>
</template>

<style scoped>
/* Mode simple (NAR-318, maquette 5). */
.v-partial {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  width: fit-content;
  margin-top: 4px;
  padding: 4px 12px;
  border-radius: 999px;
  background: var(--k-butter, #fbf1dc);
  color: var(--k-gold-ink, #6b4300);
  font-size: 14px;
  font-weight: 800;
}
.v-partial :deep(svg) {
  color: inherit !important;
}
.not-blocked {
  display: grid;
  gap: 8px;
  margin: 0;
  padding: 16px 18px;
  border-radius: 22px;
}
.not-blocked h2 {
  margin: 0;
  font-size: 17px;
  font-weight: 900;
}
.not-blocked ul {
  display: grid;
  gap: 8px;
  margin: 0;
  padding-left: 18px;
  font-size: 15px;
  line-height: 1.45;
}
.not-blocked li::marker {
  color: var(--k-red-ink, #c2412c);
}
.full-btn {
  min-height: 56px;
  border: 0;
  border-radius: 999px;
  background: var(--k-green, #206b4a);
  color: #fff;
  font: inherit;
  font-size: 17px;
  font-weight: 900;
  cursor: pointer;
}
.full-sub {
  margin: -4px 0 0;
  color: var(--k-soft, #464a55);
  font-size: 14px;
  font-weight: 700;
  text-align: center;
}
/* Canvas, board 26 (NAR-304). */
/* NAR-313 : mode avion, carte du haut en pêche (sans Wi-Fi) ou en beurre (avec Wi-Fi). */
.verdict.amber {
  background: var(--k-butter, #fbf1dc);
}
.amber .v-title,
.amber .v-note {
  color: var(--k-gold-ink, #8a5a00);
}
.mini.plane {
  width: 74px;
  height: 74px;
  box-shadow: none;
  color: #fff;
}
.mini.plane :deep(svg) {
  color: #fff !important;
}
.v-note {
  color: var(--k-red-deep-ink, #a3261b);
  font-size: 14px;
  font-weight: 800;
}
.fix {
  display: grid;
  gap: 6px;
  margin: 0;
  padding: 16px 18px;
  border-radius: 22px;
  background: var(--k-butter, #f8efe1);
  color: var(--k-gold-ink, #6b4300);
}
.fix p,
.storage-info p {
  margin: 0;
  font-size: 15px;
  font-weight: 700;
  line-height: 1.5;
}
.fix .fix-head,
.storage-info .fix-head {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 17px;
  font-weight: 900;
}
.fix-head :deep(svg) {
  color: inherit !important;
}
.storage-info {
  display: grid;
  gap: 6px;
  margin: 0;
  padding: 16px 18px;
  border-radius: 22px;
  background: var(--k-red-soft, #fbe7e1);
  color: var(--k-red-deep-ink, #a3261b);
}
.reach {
  display: grid;
  grid-template-columns: repeat(12, minmax(0, 1fr));
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.reach li {
  aspect-ratio: 1;
  border-radius: 8px;
  background: var(--k-empty, #ece9e3);
}
.reach li.reachable,
.sq.reachable {
  background: #3a5f47;
}
.reach li.gaps,
.sq.gaps {
  background: #8db394;
}
.reach li.silent,
.sq.silent {
  background: #e4c1ae;
}
.foot {
  margin: 0;
  color: var(--k-soft, #464a55);
  font-size: 14px;
  font-weight: 700;
  text-align: center;
}
.verdict {
  display: flex;
  align-items: center;
  gap: 18px;
  padding: 18px;
  border-radius: 24px;
}
.verdict.warn {
  background: var(--k-peach, #fbe3d2);
}
.mini {
  position: relative;
  display: grid;
  flex: none;
  place-items: center;
  width: 74px;
  height: 124px;
  border-radius: 16px;
  background: #1f2330;
  box-shadow: 0 0 0 4px var(--k-ring-orange, #f3c6a6);
}
.sig {
  position: absolute;
  top: -12px;
  right: -12px;
  width: 28px;
  height: 28px;
  border-radius: 50%;
  background: #8a8478;
  box-shadow: 0 0 0 4px var(--surface);
}
.sig {
  display: grid;
  place-items: center;
  color: #fff;
}
.sig :deep(svg) {
  color: #fff !important;
}
.sig b {
  font-size: 15px;
  font-weight: 900;
  line-height: 1;
}
.sig.on {
  background: #2f9e64;
}
.sig.warn {
  background: var(--k-orange, #e07b39);
}
.sig.sos {
  background: var(--sos, #c7342b);
}
.sig.lost {
  background: var(--sos, #c7342b);
}
.sig.off {
  background: #9aa0aa;
}
/* Pastilles de statut (PDF du 12/12/2026) : l'anneau du téléphone prend la teinte de l'état. */
.mini.ring-on { box-shadow: 0 0 0 4px #c6e6d3; }
.mini.ring-warn { box-shadow: 0 0 0 4px #f3c6a6; }
.mini.ring-sos { box-shadow: 0 0 0 4px #f5b3ad; }
.mini.ring-lost { box-shadow: 0 0 0 4px #f0b8b2; }
.mini.ring-off { box-shadow: 0 0 0 4px #d6d2ca; }
.verdict.st-ok .v-title,
.verdict.st-unknown .v-title { color: var(--k-green-ink, #206b4a); }
.verdict.st-battery .v-title,
.verdict.st-charging .v-title,
.verdict.st-sim .v-title,
.verdict.st-attention .v-title { color: var(--k-orange-ink, #b4500f); }
.verdict.st-quiet .v-title,
.verdict.st-dead .v-title { color: var(--k-ink, #3a3f4b); }
.verdict.st-lost {
  background: var(--surface);
  box-shadow: inset 0 0 0 2px #e8a29a;
}
.verdict.st-lost .v-title { color: var(--k-red-deep-ink, #a3261b); }
.verdict.st-sos {
  background: var(--sos, #c7342b);
  color: #fff;
}
.verdict.st-sos .v-title,
.verdict.st-sos .v-sub { color: #fff; }
.verdict.faded .mini,
.verdict.faded .v-text { opacity: 0.55; }
.verdict.st-battery,
.verdict.st-charging,
.verdict.st-sim,
.verdict.st-attention,
.verdict.st-quiet,
.verdict.st-dead,
.verdict.st-ok,
.verdict.st-unknown,
.verdict.st-parentOffline { background: var(--surface); }
.pulse .dash {
  stroke-dasharray: 3 6;
}
.verdict.st-battery .pulse path,
.verdict.st-charging .pulse path,
.verdict.st-sim .pulse path,
.verdict.st-attention .pulse path { stroke: var(--k-orange, #e07b39) !important; }
.verdict.st-quiet .pulse path,
.verdict.st-dead .pulse path { stroke: #9a958c !important; }
/* Téléphone muet : l'enfant en gris, comme sur la carte de l'accueil. */
.mini.ring-off :deep(.avatar),
.mini.ring-lost :deep(.avatar),
.mini.ring-off > :first-child,
.mini.ring-lost > :first-child { filter: grayscale(1) opacity(0.75); }
.off-banner {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 0 -12px;
  padding: 10px 16px 22px;
  border-radius: 20px 20px 0 0;
  background: var(--k-bg, #ece6df);
  font-size: 14px;
  font-weight: 800;
}
.v-chip {
  align-self: flex-start;
  padding: 4px 10px;
  border-radius: 999px;
  background: var(--k-peach, #fbe3d2);
  color: var(--k-orange-ink, #b4500f);
  font-size: 13px;
  font-weight: 900;
}
.v-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.v-btn {
  display: inline-grid;
  place-items: center;
  align-self: flex-start;
  min-height: 44px;
  padding: 0 16px;
  border-radius: 999px;
  font-weight: 900;
  text-decoration: none;
}
.v-btn.solid { background: #fff; color: var(--sos, #c7342b); }
.v-btn.ghost { box-shadow: inset 0 0 0 2px #fff; color: #fff; }
.v-btn.outline { box-shadow: inset 0 0 0 2px var(--sos, #c7342b); color: var(--k-red-deep-ink, #a3261b); }
.sig.live {
  width: 28px;
  height: 28px;
  top: -12px;
  right: -12px;
  border: 4px solid var(--surface);
  box-shadow: 0 0 0 5px var(--k-green-soft, #c6e6d3);
  background: #2f9e64;
  animation: sig-breathe 2s var(--courbe-entree, ease-out) infinite;
}
@keyframes sig-breathe {
  0% { box-shadow: 0 0 0 5px var(--k-green-soft, #c6e6d3); }
  70%, 100% { box-shadow: 0 0 0 9px rgb(47 158 100 / 0); }
}
.v-text {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}
.v-title {
  color: var(--k-green-ink, #206b4a);
  font-size: 22px;
  line-height: 1.2;
  font-weight: 900;
}
.warn .v-title {
  color: var(--k-red-deep-ink, #a3261b);
}
.v-sub {
  color: var(--k-soft, #464a55);
  font-size: 14px;
  font-weight: 700;
}
.pulse {
  width: 100%;
  overflow: hidden;
  fill: none;
  stroke: #2f9e64;
  stroke-width: 2.5;
}
.warn .pulse {
  stroke: var(--k-red-ink, #c2412c);
}
.measures {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  margin: 12px 0;
}
.m {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 12px 6px;
  border-radius: 18px;
  background: var(--surface);
}
.m dd {
  margin: 0;
  font-size: 13px;
  font-weight: 800;
  text-align: center;
}
.m-ic {
  display: grid;
  place-items: center;
  height: 56px;
  color: var(--k-green-ink, #206b4a);
}
/* Canvas, board 12 : Wi‑Fi en bleu, carte SIM en violet, en grand. */
.m-ic.wifi {
  color: var(--k-blue, #2e6fd1);
}
.m-ic.sim {
  color: var(--k-violet, #7a5bd1);
}
.m-ic :deep(svg) {
  color: inherit !important;
}
.ring-bg {
  fill: none;
  stroke: #efede6;
  stroke-width: 5;
}
.ring-fg {
  fill: none;
  stroke: #2f9e64;
  stroke-width: 5;
  stroke-linecap: round;
}
.ring-fg.low {
  stroke: var(--k-red-ink, #c2412c);
}
.bat text {
  fill: var(--k-ink, #1f2330);
  font-size: 12px;
  font-weight: 900;
}
.days {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 16px;
  border-radius: 22px;
}
.d-head {
  display: flex;
  justify-content: space-between;
  margin: 0;
}
.d-head strong {
  font-size: 16px;
  font-weight: 900;
}
.d-head span {
  color: var(--k-mute, #5b5f6b);
  font-size: 13px;
  font-weight: 800;
}
.days :deep(.head) {
  display: none;
}
.legend {
  display: flex;
  gap: 12px;
  margin: 0;
  color: var(--k-soft, #464a55);
  font-size: 12px;
  font-weight: 800;
}
.legend > span {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.sq {
  width: 10px;
  height: 10px;
  border-radius: 3px;
}
.sq.on {
  background: var(--k-green, #206b4a);
}
.sq.before {
  background: var(--k-empty, #efede6);
}
.np-btn {
  width: 100%;
  min-height: 52px;
  margin-top: 12px;
  border: 0 !important;
  border-radius: 16px;
  background: var(--k-soft-fill, #ece6df) !important;
  color: var(--k-ink, #1f2330) !important;
  font: inherit;
  font-size: 16px;
  font-weight: 900;
  cursor: pointer;
}
.rm-link {
  display: block;
  margin: 8px auto 0;
  padding: 6px;
  border: 0 !important;
  box-shadow: none !important;
  background: none !important;
  color: var(--k-red-deep-ink, #a3261b);
  font: inherit;
  font-size: 14px;
  font-weight: 900;
  cursor: pointer;
}
/* Maquette : cartes séparées de 14 px, texte courant à 13–14 px. */
.lp {
  --tone: var(--call);
  --tone-ink: var(--accent-deep);
  display: grid;
  gap: 14px;
  font-size: 0.875rem;
}
.lp.is-off {
  --tone: var(--accent-orange-deep);
  --tone-ink: color-mix(in srgb, var(--accent-orange-deep) 75%, var(--text));
}
.lp .card {
  margin: 0;
}
.phone,
.state,
.days,
.new-phone {
  display: grid;
  gap: 12px;
  padding: 16px;
  border-radius: 22px;
}
.head {
  display: flex;
  align-items: center;
  gap: 14px;
}
.ring-icon {
  position: relative;
  flex: none;
  width: 56px;
  height: 56px;
}
.ring {
  position: absolute;
  inset: -4px;
  border: 3px solid color-mix(in srgb, var(--tone) 35%, transparent);
  border-radius: 18px;
  animation: breathe 2s ease-in-out infinite;
}
.off .ring {
  animation-duration: 3.2s;
}
.tile {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  border-radius: 14px;
  background: color-mix(in srgb, var(--tone) 14%, var(--surface));
  color: var(--tone-ink);
}
.who {
  display: grid;
  gap: 4px;
  min-width: 0;
}
.who strong {
  font-size: 0.95rem;
  overflow-wrap: anywhere;
}
.badge {
  display: inline-flex;
  align-items: center;
  justify-self: start;
  gap: 6px;
  padding: 2px 10px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--tone) 14%, var(--surface));
  color: var(--tone-ink);
  font-size: 0.8rem;
  font-weight: 800;
}
.badge .dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--tone);
}
.on .badge .dot {
  animation: blink 1.6s ease-in-out infinite;
}
.linked {
  color: var(--text-soft);
  font-size: var(--fs-small);
}
.signal {
  display: grid;
  gap: 4px;
  padding: 12px 14px;
  border-radius: 16px;
  background: color-mix(in srgb, var(--tone) 8%, var(--surface));
}
.sig-head,
.sig-foot {
  display: flex;
  justify-content: space-between;
  margin: 0;
  color: var(--tone-ink);
  font-size: 0.8rem;
  font-weight: 800;
}
.sig-foot {
  color: var(--text-soft);
  font-weight: 700;
}
.big {
  margin: 0;
  color: var(--tone-ink);
  font-size: 1.6rem;
  font-weight: 900;
}
.counter {
  font-size: 0.85rem;
}
.counter strong {
  font-size: 1.9rem;
}
.pulse-box {
  position: relative;
  height: 40px;
  overflow: hidden;
}
.pulse {
  display: block;
  width: 100%;
  height: 40px;
}
.pulse path {
  fill: none;
  stroke: var(--tone);
  stroke-width: 2.2;
  stroke-linejoin: round;
}
.is-off .pulse path:not(.flat) {
  stroke: var(--accent-deep);
}
.is-off .pulse .last {
  fill: var(--accent-deep);
}
.pulse .flat {
  stroke: color-mix(in srgb, var(--tone) 45%, transparent);
  stroke-dasharray: 4 5;
}
.pulse .last {
  fill: var(--tone);
}
.scroll {
  animation: scroll 2.4s linear infinite;
}
/* Battement du signal (canvas, animation 24, NAR-310) : à l'ouverture et à chaque nouveau signal, la ligne
   se dessine de gauche à droite (1,8 s) ; plate si le téléphone se tait ; montrée d'emblée sous
   prefers-reduced-motion. */
.draw {
  stroke-dasharray: 100;
  animation: pulse-draw 1.8s var(--courbe-entree) backwards;
}
@keyframes pulse-draw {
  from { stroke-dashoffset: 100; }
}
.sweep {
  position: absolute;
  top: 18px;
  left: 58px;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--accent-orange-deep);
  animation: sweep 1.6s ease-in-out infinite;
}
.retry {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  height: 52px;
  border: 0;
  border-radius: 999px;
  background: var(--accent-deep);
  color: var(--on-color, #fff);
  font: inherit;
  font-weight: 800;
  cursor: pointer;
}
.retry :deep(svg) {
  color: var(--on-color, #fff) !important;
}
.retry .spin {
  animation: turn 1s linear infinite;
}
.retry-note {
  margin: 0;
  color: var(--text-soft);
  font-size: var(--fs-small);
  text-align: center;
}
.state-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin: 0;
  font-size: 0.95rem;
}
.state-head span {
  color: var(--tone-ink);
  font-weight: 800;
}
.off .state-head span {
  color: var(--text-soft);
}
.tiles {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  margin: 0;
}
.t {
  display: grid;
  align-content: start;
  gap: 2px;
  padding: 10px 12px;
  border-radius: 14px;
  background: color-mix(in srgb, var(--tone) 10%, var(--surface));
}
.off .t {
  background: var(--surface-muted);
}
.t dt {
  color: var(--text-soft);
  font-size: 0.8rem;
  font-weight: 700;
}
.t dd {
  margin: 0;
  color: var(--tone-ink);
  /* Maquette : valeurs à ~19 px, libellés et précisions à 13 px. */
  font-size: 1.2rem;
  line-height: 1.2;
  font-weight: 900;
}
.off .t dd {
  color: color-mix(in srgb, var(--text) 80%, var(--accent-deep));
}
.gauge {
  height: 6px;
  margin-top: 8px !important;
  border-radius: 999px;
  background: var(--border);
  overflow: hidden;
}
.gauge span {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--tone);
}
.off .gauge span {
  background: color-mix(in srgb, var(--accent) 45%, var(--surface-muted));
}
.new-head {
  display: flex;
  align-items: flex-start;
  gap: 12px;
}
.new-head {
  align-items: center !important;
}
.new-head h2 {
  margin: 0;
  font-size: 1.15rem;
}
.new-head .sub {
  color: var(--text-soft);
  font-size: var(--fs-small);
}
.new-icon {
  display: grid;
  flex: none;
  place-items: center;
  width: 52px;
  height: 52px;
  border-radius: 14px;
  background: color-mix(in srgb, var(--call) 14%, var(--surface));
  color: var(--accent-deep);
}
.np-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  height: 56px;
  border: 0;
  border-radius: 999px;
  background: color-mix(in srgb, var(--call) 14%, var(--surface));
  color: var(--accent-deep);
  font: inherit;
  font-weight: 800;
  cursor: pointer;
}
.lock {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  margin: 0;
  padding: 14px 16px;
  border-radius: 18px;
  font-size: var(--fs-small);
}
.lock.off {
  background: color-mix(in srgb, var(--accent-orange-deep) 12%, var(--surface));
  color: color-mix(in srgb, var(--accent-orange-deep) 55%, var(--text));
}
.lock.on {
  background: color-mix(in srgb, var(--call) 12%, var(--surface));
  color: var(--accent-deep);
}
.phone-off {
  fill: none;
  stroke: currentColor;
  stroke-width: 2.2;
  stroke-linecap: round;
}
.remove,
.confirm-inline {
  box-sizing: border-box;
  width: 100%;
}
.rm-link {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  height: 52px;
  border: 1.5px solid color-mix(in srgb, var(--danger) 40%, transparent);
  border-radius: 999px;
  background: var(--surface);
  color: var(--danger);
  font: inherit;
  font-weight: 800;
  cursor: pointer;
}
.confirm-inline {
  display: grid;
  gap: 12px;
  padding: 14px;
  border-radius: 20px;
  background: color-mix(in srgb, var(--danger) 10%, var(--surface));
}
.confirm-inline p {
  margin: 0;
  color: color-mix(in srgb, var(--danger) 70%, var(--text));
  font-weight: 700;
}
.confirm-actions {
  display: flex;
  gap: 8px;
}
.confirm-actions button {
  flex: 1;
  height: 46px;
  border: 0;
  border-radius: 999px;
  font: inherit;
  font-weight: 800;
  cursor: pointer;
}
.c-cancel {
  background: var(--surface);
  color: var(--text);
}
.c-ok {
  background: var(--danger);
  color: var(--on-color, #fff);
}
.retry:focus-visible,
.new-btn:focus-visible,
.remove:focus-visible,
.confirm-actions button:focus-visible {
  outline: var(--focus-ring);
}
@keyframes breathe { 0%, 100% { transform: scale(1); opacity: 1; } 50% { transform: scale(1.08); opacity: 0.45; } }
@keyframes blink { 50% { opacity: 0.2; } }
@keyframes scroll { to { transform: translateX(-75px); } }
@keyframes sweep { from { left: 58px; } to { left: calc(100% - 8px); } }
@keyframes turn { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) {
  .ring, .on .badge .dot, .scroll, .sweep, .retry .spin {
    animation: none;
  }
}
.t dd.sub {
  color: var(--text-soft);
  font-size: 0.8rem;
  font-weight: 600;
  line-height: 1.4;
}
.t {
  padding: 10px 12px;
  border-radius: 14px;
}
.lock-ok {
  flex: none;
  fill: none;
  stroke: currentColor;
  stroke-width: 2.2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.swap-ic {
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
}
.new-btn :deep(svg) {
  color: var(--accent-deep) !important;
}
</style>
