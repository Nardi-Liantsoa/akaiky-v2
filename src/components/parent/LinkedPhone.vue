<script setup lang="ts">
import ChildAvatar from './ChildAvatar.vue'
import { children } from '../../store/children'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { refreshChildStatus, type ChildDevice, type DeviceStatusInfo } from '../../api/devices'
import { locale, useT } from '../../composables/useT'
import { formatClock, formatShortDay } from '../../lib/format'
import AppIcon from '../ui/AppIcon.vue'
import DayStrip from './DayStrip.vue'
import { getUsage } from '../../api/journal'

// « Téléphone de … » (maquette « refonte vivante » et sa spécification, 11/12/2026). L'écran n'affiche que ce que le
// téléphone a réellement signalé : toute valeur qui n'est pas en direct porte sa date et son heure. Deux états sur la
// même structure : en ligne (vert, un signe il y a moins de 20 min) et hors ligne (orange argile). Écarts assumés : la
// tuile « Écran » est la carte SIM (aucune donnée d'usage), pas de lieu (« maison », « école »), et dans les 12 jours
// les jours sans historique restent neutres (seuls le jour du dernier signe et ceux d'après sont certains).
const props = defineProps<{ childId: string, device: ChildDevice, status: DeviceStatusInfo | null, busy: boolean, confirmOpen: boolean }>()
const emit = defineEmits<{ ask: [event: MouseEvent], cancel: [], confirm: [], pairOther: [], reload: [] }>()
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
const since = computed(() => {
  const m = Math.max(0, Math.floor((now.value - lastSign.value) / 60_000))
  return { d: Math.floor(m / 1440), h: Math.floor((m % 1440) / 60), m: m % 60 }
})
const agoMin = computed(() => Math.max(0, Math.round((now.value - lastSign.value) / 60_000)))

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
const battery = computed(() => props.status?.batteryPct ?? null)
const network = computed(() => props.status?.network ?? 'unknown')
const sim = computed(() => props.status?.simState ?? 'unknown')
const childName = computed(() => children.items.find((c) => c.id === props.childId)?.firstName ?? '')
const childColor = computed(() => children.items.find((c) => c.id === props.childId)?.avatarColor ?? 'orange')
// Verdict (board 26) : « Tout va bien », sinon ce qui ne va pas, en pêche.
const verdict = computed(() => {
  if (!online.value) return p.value.silentFor(since.value.d ? `${since.value.d} ${p.value.d}` : since.value.h ? `${since.value.h} ${p.value.h}` : `${since.value.m} ${p.value.min}`)
  if (battery.value !== null && battery.value < 15) return p.value.batteryLow
  if (sim.value === 'absent') return p.value.noSim
  return p.value.allGood
})
// Jours actifs des 12 derniers (NAR-299) : la bande « Toujours joignable ? » ne se limite plus au dernier signe.
const activeDays = ref<string[]>([])
watch(() => props.childId, async (id) => {
  activeDays.value = []
  const usage = await getUsage(id).catch(() => null)
  if (usage && id === props.childId) activeDays.value = usage.activeDays
}, { immediate: true })
const tone = computed(() => (verdict.value === p.value.allGood ? 'good' : 'warn'))
</script>

<template>
  <!-- Canvas, board 26 (NAR-304) : un verdict d'abord, le téléphone dessiné avec l'enfant, trois mesures,
       « Toujours joignable ? » sur 12 jours, un seul bouton et le retrait en lien rouge. -->
  <div class="lp" :class="online ? 'is-on' : 'is-off'">
  <section class="card verdict" :class="tone" :role="online ? undefined : 'status'">
    <span class="mini" aria-hidden="true">
      <ChildAvatar :name="childName || '?'" :color="childColor" :size="36" />
      <span class="sig" :class="{ live: online }" />
    </span>
    <span class="v-text">
      <strong class="v-title">{{ verdict }}</strong>
      <span class="v-sub">{{ online ? p.lastSignalAgo(agoMin < 1 ? p.justNow : p.minutesAgo(agoMin)) : p.lastSeen(whenSpace(lastSign)) }}</span>
      <svg class="pulse" height="22" aria-hidden="true"><g v-if="online" class="scroll"><path :key="lastSign" class="draw" :d="beats" pathLength="100" /></g><path v-else d="M0 12 H200" /></svg>
    </span>
  </section>
  <template v-if="!online">
    <button type="button" class="retry" :disabled="searching" @click="retry">
      <AppIcon name="refresh" :size="20" :class="{ spin: searching }" />{{ searching ? p.searching : p.retry }}
    </button>
    <p class="retry-note" role="status">{{ triedAt ? p.stillNothing(formatClock(new Date(triedAt))) : p.lastAnswer(when(lastSign)) }}</p>
  </template>
  <dl class="measures" :aria-label="online ? p.liveState : p.lastKnown">
    <div class="m">
      <dt class="visually-hidden">{{ t.phoneState.battery }}</dt>
      <svg class="bat" width="58" height="58" viewBox="0 0 44 44" aria-hidden="true">
        <circle cx="22" cy="22" r="18" class="ring-bg" />
        <circle cx="22" cy="22" r="18" class="ring-fg" :class="{ low: (battery ?? 100) < 20 }" :stroke-dasharray="`${((battery ?? 0) / 100) * 113.1} 113.1`" transform="rotate(-90 22 22)" />
        <text x="22" y="26" text-anchor="middle">{{ battery === null ? '?' : battery }}</text>
      </svg>
      <dd>{{ battery === null ? t.phoneState.unknown : t.phoneState.battery }}</dd>
    </div>
    <div class="m">
      <dt class="visually-hidden">{{ t.phoneState.network }}</dt>
      <span class="m-ic" :class="{ wifi: network === 'wifi' }" aria-hidden="true"><AppIcon :name="network === 'wifi' ? 'wifi' : network === 'none' ? 'signal-off' : 'signal'" :size="48" /></span>
      <dd>{{ network === 'unknown' ? t.phoneState.unknown : t.phoneState.networks[network] }}</dd>
    </div>
    <div class="m">
      <dt class="visually-hidden">{{ p.sim }}</dt>
      <span class="m-ic" :class="{ sim: sim === 'ready' }" aria-hidden="true"><AppIcon :name="sim === 'absent' ? 'sim-off' : 'sim'" :size="48" /></span>
      <dd>{{ `${p.sim} ${p.simValue[sim]}` }}</dd>
    </div>
  </dl>
  <section class="card days" :aria-label="p.alwaysReachable">
    <p class="d-head"><strong>{{ p.alwaysReachable }}</strong><span>{{ t.children.card.lastDays(12) }}</span></p>
    <DayStrip :last-seen-at="new Date(lastSign).toISOString()" :now="new Date(now)" :active-days="activeDays" bare />
    <p class="legend" aria-hidden="true"><span><span class="sq on" />{{ p.signalReceived }}</span><span><span class="sq before" />{{ p.legendBefore }}</span></p>
  </section>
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
/* Canvas, board 26 (NAR-304). */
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
  top: -8px;
  right: -8px;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: #8a8478;
  box-shadow: 0 0 0 4px var(--surface);
}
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
  font-size: 26px;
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
