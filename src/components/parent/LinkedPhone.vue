<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { refreshChildStatus, type ChildDevice, type DeviceStatusInfo } from '../../api/devices'
import { locale, useT } from '../../composables/useT'
import { dayKey, formatClock, formatDay, formatShortDay } from '../../lib/format'
import AppIcon from '../ui/AppIcon.vue'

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

// Bande des 12 jours : avant la liaison, « pas encore relié » ; le jour du dernier signe et, en ligne, aujourd'hui :
// « en ligne » ; après le dernier signe : « aucun signe » (certain) ; entre la liaison et le dernier signe : sans
// historique (l'app ne le garde pas encore, NAR-288).
const days = computed(() => {
  const today = dayKey(new Date(now.value))
  const linked = dayKey(new Date(props.device.createdAt))
  const seen = dayKey(new Date(lastSign.value))
  const base = Date.parse(`${today}T12:00:00Z`)
  return Array.from({ length: 12 }, (_, i) => {
    const d = new Date(base - (11 - i) * 86_400_000)
    const key = d.toISOString().slice(0, 10)
    const state = key < linked ? 'before' : key === seen || (online.value && key === today) ? 'on' : key > seen ? 'none' : 'unknown'
    // Jour de la liaison : à moitié vert (le téléphone n'est relié que depuis ce jour-là).
    return { key, state, half: state === 'on' && key === linked, today: key === today, letter: t.value.children.card.weekLetters[(d.getUTCDay() + 6) % 7] }
  })
})
const hasUnknown = computed(() => days.value.some((d) => d.state === 'unknown'))
// Pouls en ligne : un battement tous les 75 px, assez long pour les écrans larges (décalé de 75 px en boucle).
const beats = 'M0 22' + Array.from({ length: 16 }, (_, i) => ` H${i * 75 + 20} l6 -12 l6 22 l6 -10`).join('') + ' H1200'
const battery = computed(() => props.status?.batteryPct ?? null)
const network = computed(() => props.status?.network ?? 'unknown')
const sim = computed(() => props.status?.simState ?? 'unknown')
</script>

<template>
  <div class="lp" :class="online ? 'is-on' : 'is-off'">
  <section class="card phone" :class="online ? 'on' : 'off'">
    <div class="head">
      <span class="ring-icon" aria-hidden="true">
        <span class="ring" />
        <span class="tile">
          <AppIcon v-if="online" name="smartphone" :size="24" />
          <!-- Téléphone barré (maquette). -->
          <svg v-else width="24" height="24" viewBox="0 0 24 24" class="phone-off"><rect x="6" y="2" width="12" height="20" rx="2.5" /><path d="M11 18h2M3 3l18 18" /></svg>
        </span>
      </span>
      <span class="who">
        <strong>{{ device.model || t.pairing.unknownModel }}</strong>
        <span class="badge"><span class="dot" aria-hidden="true" />{{ online ? t.children.card.online : p.offline }}</span>
        <span class="linked">{{ t.pairing.linkedOn(formatDay(device.createdAt, locale)) }}</span>
      </span>
    </div>

    <div class="signal" :class="{ searching }" :role="online ? undefined : 'status'">
      <template v-if="online">
        <p class="sig-head"><span>{{ p.lastSignal }}</span></p>
        <p class="big">{{ agoMin < 1 ? p.justNow : p.minutesAgo(agoMin) }}</p>
      </template>
      <template v-else>
        <p class="sig-head"><span>{{ p.noSignSince }}</span></p>
        <p class="big counter"><strong>{{ since.d }}</strong> {{ p.d }} <strong>{{ since.h }}</strong> {{ p.h }} <strong>{{ since.m }}</strong> {{ p.min }}</p>
      </template>
      <!-- Unités en pixels (pas de viewBox) : la ligne garde ses proportions quelle que soit la largeur de l'écran ;
           en ligne, un motif de 75 px répété et décalé en boucle ; hors ligne, le pouls puis un trait plat jusqu'au bord. -->
      <div class="pulse-box" aria-hidden="true">
        <svg class="pulse" height="40">
          <g v-if="online" class="scroll">
            <path :d="beats" />
          </g>
          <template v-else>
            <path d="M0 22 H14 l6 -12 l6 22 l6 -10 H60" />
            <line x1="66" y1="22" x2="100%" y2="22" class="flat" />
            <circle cx="62" cy="22" r="4" class="last" />
          </template>
        </svg>
        <span v-if="!online && searching" class="sweep" />
      </div>
      <p class="sig-foot">
        <span>{{ online ? p.liveSince(formatClock(new Date(lastSign))) : p.lastSeen(whenSpace(lastSign)) }}</span>
        <span v-if="!online">{{ p.nowLabel }}</span>
      </p>
    </div>

    <template v-if="!online">
      <button type="button" class="retry" :disabled="searching" @click="retry">
        <AppIcon name="refresh" :size="20" :class="{ spin: searching }" />{{ searching ? p.searching : p.retry }}
      </button>
      <p class="retry-note" role="status">{{ triedAt ? p.stillNothing(formatClock(new Date(triedAt))) : p.lastAnswer(when(lastSign)) }}</p>
    </template>
  </section>

  <section class="card state" :class="online ? 'on' : 'off'" :aria-label="online ? p.liveState : p.lastKnown">
    <p class="state-head"><strong>{{ online ? p.liveState : p.lastKnown }}</strong><span>{{ online ? (agoMin < 1 ? p.justNow : p.minutesAgo(agoMin)) : when(lastSign) }}</span></p>
    <dl class="tiles">
      <div class="t">
        <dt>{{ t.phoneState.battery }}</dt>
        <dd>{{ battery === null ? t.phoneState.unknown : t.phoneState.percent(battery) }}</dd>
        <dd class="gauge" aria-hidden="true"><span :style="{ width: `${battery ?? 0}%` }" /></dd>
      </div>
      <div class="t">
        <dt>{{ t.phoneState.network }}</dt>
        <dd>{{ network === 'unknown' ? t.phoneState.unknown : t.phoneState.networks[network] }}</dd>
      </div>
      <div class="t">
        <dt>{{ p.sim }}</dt>
        <dd>{{ p.simValue[sim] }}</dd>
        <dd class="sub">{{ p.simSub[sim] }}</dd>
      </div>
    </dl>
  </section>

  <section class="card days" :aria-label="p.days">
    <p class="days-head">{{ p.days }}</p>
    <ol aria-hidden="true">
      <li v-for="d in days" :key="d.key" :class="[d.state, { today: d.today, half: d.half }]"><span class="box" /><span class="letter">{{ d.letter }}</span></li>
    </ol>
    <ul class="legend">
      <li class="before"><span class="box" />{{ p.legendBefore }}</li>
      <li class="on"><span class="box" />{{ p.legendOn }}</li>
      <li class="none"><span class="box" />{{ p.legendNone }}</li>
      <li v-if="hasUnknown" class="unknown"><span class="box" />{{ p.legendUnknown }}</li>
    </ul>
  </section>

  <section class="card new-phone" :aria-labelledby="`new-${device.id}`">
    <div class="new-head">
      <span class="new-icon" aria-hidden="true"><svg width="22" height="22" viewBox="0 0 24 24" class="swap-ic"><rect x="3" y="4" width="7" height="13" rx="1.6" /><rect x="14" y="4" width="7" height="13" rx="1.6" /><path d="M10 20h4m-2-2v4" /></svg></span>
      <span><h2 :id="`new-${device.id}`">{{ t.pairing.newTitle }}</h2><span class="sub">{{ p.newText }}</span></span>
    </div>
    <button type="button" class="new-btn" @click="emit('pairOther')"><AppIcon name="qr" :size="20" />{{ t.pairing.linkOther }}</button>
  </section>

  <!-- Verrou : hors ligne, le texte d'origine (on n'affirme pas qu'il est toujours verrouillé) ; en ligne, « Verrouillé »
       et un cadenas coché (spécification). -->
  <p v-if="online" class="lock on"><svg class="lock-ok" width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2.5" /><path d="M8 11V8a4 4 0 0 1 8 0v3M9 16l2 2 4-4" /></svg><span><strong>{{ p.locked }}</strong>{{ p.lockedRest }}<strong>{{ t.pairing.warnCode }}</strong>{{ t.pairing.warnC }}</span></p>
  <p v-else class="lock off"><AppIcon name="lock" :size="18" /><span>{{ t.pairing.warnA }}<strong>{{ t.pairing.warnLocked }}</strong>{{ t.pairing.warnB }}<strong>{{ t.pairing.warnCode }}</strong>{{ t.pairing.warnC }}</span></p>

  <button v-if="!confirmOpen" type="button" class="remove" :disabled="busy" @click="emit('ask', $event)">
    <AppIcon name="trash" :size="19" />{{ t.pairing.revokeThis }}
  </button>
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
.days-head {
  margin: 0;
  font-size: 1.05rem;
  font-weight: 900;
}
.days ol {
  display: grid;
  grid-template-columns: repeat(12, minmax(0, 1fr));
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.days li {
  display: grid;
  justify-items: center;
  gap: 4px;
}
.box {
  display: block;
  box-sizing: border-box;
  width: 100%;
  aspect-ratio: 0.82;
  border-radius: 8px;
}
.before .box {
  border: 1.5px dashed var(--border-strong);
}
.on .box,
li.on .box {
  background: var(--call);
}
.none .box {
  /* Maquette : gris un peu plus soutenu que les fonds. */
  background: var(--border);
}
.unknown .box {
  border: 1.5px solid var(--border);
  background: var(--surface);
}
.days li.today .box {
  border: 2.5px solid var(--tone);
  background: var(--surface);
  animation: today 2s ease-in-out infinite;
}
.days li.today.on .box {
  background: var(--call);
}
.letter {
  color: var(--text-soft);
  font-size: 0.78rem;
  font-weight: 800;
}
.before .letter {
  color: var(--text-mute);
}
.legend {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 12px;
  margin: 0;
  padding: 0;
  color: var(--text-soft);
  font-size: 0.72rem;
  list-style: none;
}
.legend li {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.legend .box {
  width: 15px;
  aspect-ratio: 1;
  border-radius: 4px;
}
.legend {
  font-size: 0.8rem !important;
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
.new-btn {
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
.remove {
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
@keyframes today { 50% { border-color: color-mix(in srgb, var(--tone) 35%, transparent); } }
@media (prefers-reduced-motion: reduce) {
  .ring, .on .badge .dot, .scroll, .sweep, .retry .spin, .days li.today .box {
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
.days li.half .box {
  background: linear-gradient(90deg, var(--border) 55%, var(--call) 55%);
}
.days li.today .letter {
  color: var(--tone);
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
