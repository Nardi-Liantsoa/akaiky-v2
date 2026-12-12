<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { ApiError } from '../../api/http'
import { getPosition, requestLocate, type PositionState } from '../../api/location'
import AppIcon from '../../components/ui/AppIcon.vue'
import PageHeader from '../../components/ui/PageHeader.vue'
import FakeMap from '../../components/FakeMap.vue'
import { inMadagascar } from '../../lib/mapArea'
import StatusBlock from '../../components/ui/StatusBlock.vue'
import { locale, useT } from '../../composables/useT'
import { errorText } from '../../lib/errors'
import { formatCoord, shortDuration } from '../../lib/sosTime'
import { children, loadChildren } from '../../store/children'

// « Où est Fy ? » (NAR-205, tranche parent de NAR-146) : tout membre demande la position ; le
// téléphone de l'enfant la relève une fois (et l'enfant le voit), la carte la montre avec sa
// précision et son heure. Jamais de suivi : une demande par ouverture de l'écran (2 minutes
// d'attente au plus), jamais renouvelée seule ; « Redemander » pour un nouveau relevé.
// Pas de maquette : langage de l'alerte SOS (NAR-249).
const MapView = defineAsyncComponent(() => import('../../components/MapView.vue'))
const POLL_MS = 3000
const t = useT()
const route = useRoute()
const id = computed(() => String(route.params.id ?? ''))
const child = computed(() => children.items.find((c) => c.id === id.value) ?? null)
const name = computed(() => child.value?.firstName ?? '…')
const state = ref<PositionState | null>(null)
const error = ref('')
const asked = ref(false)
// Heure de notre dernière demande (horloge du serveur) : un relevé pris après elle y répond,
// même une fois l'attente de 2 minutes finie.
const askedAt = ref<string | null>(null)
const failed = ref(false)
const missing = ref(false)
const mapOff = ref(false)
// Position hors de la zone couverte par les tuiles : carte factice et « pas de carte à cet endroit ».
const noTiles = ref(false)
// Une demande à la fois : un double appui n'use pas le quota (10 par 10 min).
const busy = ref(false)
const now = ref(Date.now())

const position = computed(() => state.value?.position ?? null)
// Relevé pris après notre demande : la réponse du téléphone.
const fresh = computed(() => {
  const p = position.value, req = askedAt.value ?? state.value?.requestedAt
  return !!p && !!req && Date.parse(p.recordedAt) >= Date.parse(req)
})
const watching = computed(() => !!state.value?.watchingUntil && Date.parse(state.value.watchingUntil) > now.value)
// Canvas (NAR-310, animation 18) : ondes d'attente sur la carte tant que la demande court sans relevé neuf ;
// le point se pose (0,6 → 1) à l'arrivée du relevé. Sous prefers-reduced-motion : le texte « Demande
// envoyée… » seul, puis le point fixe. Aucune donnée ni requête de plus.
const pending = computed(() => asked.value && watching.value && !fresh.value && !failed.value)
const ago = (iso: string) => shortDuration(now.value - Date.parse(iso), t.value)
const statusText = computed(() => {
  const p = position.value
  if (p && fresh.value) return t.value.locate.updated(ago(p.recordedAt), p.accuracyM)
  if (asked.value && !watching.value) return t.value.locate.noAnswer(name.value)
  if (p) return t.value.locate.old(ago(p.recordedAt))
  // Demande refusée (trop de demandes, réseau) : l'erreur le dit, rien n'est « envoyé ».
  return failed.value ? '' : t.value.locate.asking(name.value)
})

let poll: ReturnType<typeof setInterval> | undefined
let clock: ReturnType<typeof setInterval> | undefined

async function read() {
  try {
    state.value = await getPosition(id.value)
    if (!failed.value) error.value = ''
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) missing.value = true
    else error.value = errorText(e, t.value)
  }
}
async function ask() {
  if (busy.value) return
  busy.value = true
  try { await askOnce() } finally { busy.value = false }
}
async function askOnce() {
  error.value = ''
  failed.value = false
  try {
    const r = await requestLocate(id.value)
    askedAt.value = r.requestedAt
    asked.value = true
  } catch (e) {
    failed.value = true
    if (e instanceof ApiError && e.status === 404) { missing.value = true; return }
    error.value = e instanceof ApiError && e.status === 429 ? t.value.locate.limited : errorText(e, t.value)
  }
  await read()
}
const visible = () => document.visibilityState === 'visible'
function start() {
  stop()
  void ask()
  poll = setInterval(() => { if (visible() && !missing.value) void read() }, POLL_MS)
  clock = setInterval(() => { now.value = Date.now() }, 1000)
}
function stop() { clearInterval(poll); clearInterval(clock) }
const onVisible = () => { if (visible()) { now.value = Date.now(); void read() } }
watch(id, () => { state.value = null; asked.value = false; askedAt.value = null; failed.value = false; missing.value = false; start() })
onMounted(() => { void loadChildren(); start(); document.addEventListener('visibilitychange', onVisible) })
onBeforeUnmount(() => { stop(); document.removeEventListener('visibilitychange', onVisible) })
</script>

<template>
  <section class="locate">
    <!-- Canvas, board 33 (NAR-306) : la carte en grand (fond auto-hébergé), l'enfant à sa couleur entouré de sa
         précision ; dessous, la réponse en une phrase, l'âge et la précision du relevé, la transparence envers
         l'enfant, puis Appeler à côté de Redemander. Rien de plus n'est montré ni envoyé qu'avant. -->
    <PageHeader :back="{ name: 'espace' }" :back-label="t.locate.back" :title="t.locate.title(name)" />
    <StatusBlock v-if="missing" state="empty" card :text="t.locate.notFound" />
    <template v-else>
      <div class="map panel">
        <!-- Ondes d'attente au centre, seulement sans position affichée : jamais par-dessus l'épingle (bug du 11/12/2026). -->
        <span v-if="pending && !position" class="ripples" aria-hidden="true"><span class="rip" /><span class="rip late" /></span>
        <MapView
          v-if="position && !mapOff && inMadagascar(position.lat, position.lng)" :lat="position.lat" :lng="position.lng" :accuracy-m="position.accuracyM"
          :name="name" :color="child?.avatarColor ?? 'yellow'" :label="t.locate.mapLabel(name)" @unavailable="mapOff = true" @outside="mapOff = true; noTiles = true"
        />
        <FakeMap v-else :marker="position ? (fresh ? 'dot' : 'pin') : 'none'" :tone="position && !fresh ? 'offline' : 'ok'" />
      </div>
      <div class="sheet-card">
        <div class="place" role="status">
          <span :key="fresh ? 'fresh' : 'wait'" class="dot" :class="{ off: !fresh, settle: fresh }" aria-hidden="true" />
          <div class="place-text">
            <strong>{{ position ? (fresh ? t.locate.isHere(name) : t.locate.wasHere(name)) : t.locate.waitingFor(name) }}</strong>
            <span v-if="statusText">{{ statusText }}</span>
            <!-- Carte indisponible ou hors de Madagascar : les coordonnées, seule façon de lire la position. -->
            <span v-if="position && (mapOff || !inMadagascar(position.lat, position.lng))" class="coords">{{ t.sosAlert.coords(formatCoord(position.lat, locale), formatCoord(position.lng, locale)) }} · {{ !inMadagascar(position.lat, position.lng) ? t.locate.mapOutside : noTiles ? t.locate.mapNoTiles : t.locate.mapUnavailable }}</span>
          </div>
        </div>
        <p class="seen"><AppIcon name="info" :size="18" />{{ t.locate.childSees(name) }}</p>
        <p v-if="error" class="error" role="alert">{{ error }}</p>
        <div class="acts">
          <a v-if="child?.phone" class="act call" :href="`tel:${child.phone}`">{{ t.children.card.callChild(name) }}</a>
          <button v-if="(asked && !watching && !fresh) || failed || fresh" type="button" class="act again" :disabled="busy" @click="ask">{{ t.locate.askAgain }}</button>
        </div>
      </div>
    </template>
  </section>
</template>

<style scoped>
/* Canvas, board 33 (NAR-306). */
.locate .map {
  height: min(56vh, 520px);
  overflow: hidden;
  border-radius: 24px;
}
.sheet-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin-top: -24px;
  position: relative;
  padding: 18px 16px;
  border-radius: 24px 24px 22px 22px;
  background: var(--surface);
  box-shadow: 0 -6px 18px rgb(31 35 48 / 0.08);
}
.place-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.place-text strong {
  font-size: 20px;
  font-weight: 900;
}
.place-text span {
  color: var(--k-soft, #464a55);
  font-size: 14px;
  font-weight: 700;
}
.coords {
  font-size: 13px !important;
}
.locate .seen {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  padding: 10px 12px;
  border-radius: 14px;
  background: var(--k-bg, #f6f3ee);
  color: var(--k-soft, #464a55);
  font-size: 13px;
  font-weight: 800;
}
.acts {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(0, 1fr));
  gap: 10px;
}
.act {
  display: grid;
  place-items: center;
  min-height: 52px;
  border: 0;
  border-radius: 16px;
  font: inherit;
  font-size: 16px;
  font-weight: 900;
  text-decoration: none;
  cursor: pointer;
}
.act.call {
  background: var(--k-green, #206b4a);
  color: #fff;
}
.act.again {
  background: var(--k-soft-fill, #ece6df);
  color: var(--k-ink, #1f2330);
}
.locate {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.locate h1 {
  margin: 0;
}
.seen {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  padding: var(--space-3);
  border-radius: var(--radius-sm);
  background: var(--surface-muted);
  color: var(--text-soft);
  font-weight: 700;
}
.panel {
  background: var(--surface);
  border-radius: var(--radius-sm);
  box-shadow: 0 2px 10px rgb(0 0 0 / 8%);
}
.map {
  position: relative;
}
.ripples {
  position: absolute;
  z-index: 2;
  top: 50%;
  left: 50%;
  width: 64px;
  height: 64px;
  margin: -32px 0 0 -32px;
  pointer-events: none;
}
.rip {
  position: absolute;
  inset: 0;
  border: 3px solid var(--call);
  border-radius: 50%;
  opacity: 0;
  animation: akaiky-wave 2s var(--courbe-sortie) infinite;
}
.rip.late {
  animation-delay: -1s;
}
@media (prefers-reduced-motion: reduce) {
  .ripples {
    display: none;
  }
}
.dot.settle {
  animation: locate-settle var(--duree-feuille) var(--courbe-entree);
}
@keyframes locate-settle {
  from { transform: scale(0.6); }
}
.map {
  height: min(60vh, 420px);
  overflow: hidden;
  background: var(--surface-muted);
}
.placeholder {
  display: grid;
  place-items: center;
  height: 100%;
  color: var(--text-mute);
}
.place {
  display: flex;
  align-items: flex-start;
  gap: var(--space-3);
  padding: var(--space-3) var(--space-4);
}
.place strong,
.place span {
  display: block;
}
.place span {
  color: var(--text-mute);
  font-size: var(--fs-small);
}
.place .note {
  margin-top: 4px;
}
.dot {
  flex-shrink: 0;
  width: 12px;
  height: 12px;
  margin-top: 6px;
  border-radius: 50%;
  background: var(--call);
  box-shadow: 0 0 0 4px color-mix(in srgb, var(--call) 22%, transparent);
}
.dot.off {
  background: var(--text-mute);
  box-shadow: none;
}
.btn {
  align-self: flex-start;
}
.error {
  margin: 0;
}
</style>
