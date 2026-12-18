<script setup lang="ts">
import FakeMap from '../../components/FakeMap.vue'
import { inMadagascar } from '../../lib/mapArea'
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink, onBeforeRouteLeave, useRoute, useRouter } from 'vue-router'
import { resetJournalView } from '../../store/journalView'
import { backTo } from '../../lib/navigation'
import { ApiError } from '../../api/http'
import { getChildStatus } from '../../api/devices'
import { getSos, markSos, setSosNote, type SosDetails } from '../../api/sos'
import ChildAvatar from '../../components/parent/ChildAvatar.vue'
import { memberColor } from '../../lib/avatar'
import { auth } from '../../store/auth'
import SosRunSteps from '../../components/sos/SosRunSteps.vue'
import AppIcon from '../../components/ui/AppIcon.vue'
import StatusBlock from '../../components/ui/StatusBlock.vue'
import { locale, useT } from '../../composables/useT'
import { errorText } from '../../lib/errors'
import { formatClock } from '../../lib/format'
import { removeSosNotification } from '../../lib/sosNotifications'
import { emergencyNumber } from '../../lib/emergency'
import { sosStory } from '../../lib/sosStory'
import { dial } from '../../lib/dial'
import { sosScreenAction } from '../../lib/pushRoute'
import { formatCoord, shortDuration } from '../../lib/sosTime'
import { children, loadChildren } from '../../store/children'

const MapView = defineAsyncComponent(() => import('../../components/MapView.vue'))

// Alerte SOS côté parent (NAR-249, maquette 08) : bandeau rouge, position en direct (carte avec
// NAR-205 ; d'ici là, la position en texte), qui a vu, qui arrive, qui s'en occupe. Relue toutes
// les 3 s (le téléphone envoie sa position toutes les 30 s). Ouverte au toucher de la
// notification `sos` ou depuis le bandeau des alertes en cours. Tous les rôles, `member` compris.
const POLL_MS = 3000
// Pastilles des membres (maquette 08 : une couleur par personne).
const PEOPLE_COLORS = ['blue', 'violet', 'green', 'orange'] as const
// Ma pastille : la couleur de mon compte, la même sur tous les écrans (NAR-321). Les autres n'ont que leur nom.
const meColor = computed(() => memberColor(auth.user?.id ?? ''))
// Batterie relue chaque minute ; un relevé de plus de 30 min n'est pas montré (il tromperait).
const BATTERY_MS = 60_000
const BATTERY_MAX_AGE_MS = 30 * 60_000
const t = useT()
const route = useRoute()
const id = computed(() => String(route.params.id ?? ''))
const alert = ref<SosDetails | null>(null)
const status = ref<'loading' | 'ready' | 'error' | 'missing'>('loading')
const loadError = ref('')
const actionError = ref('')
const busy = ref<'coming' | 'handle' | 'resolve' | 'reopen' | 'release' | null>(null)
const battery = ref<number | null>(null)
const batteryAt = ref<string | null>(null)
// Carte impossible sur ce téléphone (WebGL2, fond non installé) : position en texte seulement.
const mapOff = ref(false)
// Position hors de la zone couverte par les tuiles : carte factice et « pas de carte à cet endroit ».
const noTiles = ref(false)
const now = ref(Date.now())

const child = computed(() => children.items.find((c) => c.id === alert.value?.childId) ?? null)
const name = computed(() => child.value?.firstName ?? '…')
const ago = (iso: string) => shortDuration(now.value - Date.parse(iso), t.value)
const open = computed(() => alert.value?.status === 'active')
// Plus rien ne change (annulée, échue, introuvable) : la relecture s'arrête.
const settled = computed(() => status.value === 'missing' || alert.value?.status === 'cancelled' || alert.value?.status === 'ended')
// « Je ne peux plus y aller » (revue « SOS pris en charge ») : un geste compte tant qu'aucun retrait ne le suit.
const at = (iso: string) => Date.parse(iso) || 0
const releasedAt = (isMe: boolean, name: string) => Math.max(0, ...(alert.value?.events ?? []).filter((e) => e.kind === 'released' && (isMe ? e.isMe : !e.isMe && e.name === name)).map((e) => at(e.at)))
const mine = (kind: 'coming' | 'handled') => !!alert.value?.events.some((e) => e.kind === kind && e.isMe && at(e.at) > releasedAt(true, ''))
// Une ligne par membre : son geste le plus fort (s'en occupe > arrive > ne peut plus y aller > a vu) ; un retrait
// efface « arrive » et « s'en occupe » qui le précèdent.
const people = computed(() => {
  const rank = { seen: 0, released: 1, coming: 2, handled: 3 } as const
  const best = new Map<string, { kind: keyof typeof rank, name: string, isMe: boolean }>()
  for (const e of alert.value?.events ?? []) {
    if ((e.kind === 'coming' || e.kind === 'handled') && at(e.at) <= releasedAt(e.isMe, e.name)) continue
    const key = e.isMe ? '\u0000me' : e.name
    const prev = best.get(key)
    if (!prev || rank[e.kind] > rank[prev.kind]) best.set(key, { kind: e.kind, name: e.name, isMe: e.isMe })
  }
  return [...best.values()].sort((a, b) => rank[b.kind] - rank[a.kind])
})
// Revue « SOS pris en charge » (12/12/2026, page 1) : celui qui a pris en charge (ou dit « J'arrive ») voit
// « Vous allez vers Rasoa », sa route depuis telle heure et une seule frise « Ce qui s'est passé ».
const live = computed(() => alert.value?.status === 'active' || alert.value?.status === 'handled')
const enRoute = computed(() => live.value && (mine('handled') || (alert.value?.status === 'active' && mine('coming'))))
const routeSince = computed(() => {
  const at = (alert.value?.events ?? []).filter((e) => e.isMe && e.kind !== 'seen').map((e) => Date.parse(e.at)).filter(Number.isFinite)
  return at.length ? formatClock(new Date(Math.min(...at))) : ''
})
// Page 2 : rien reçu depuis 2 min (le téléphone envoie sa position toutes les 30 s) = le téléphone ne répond plus.
const STALE_MS = 2 * 60_000
// NAR-332 : aucune position et localisation coupée sur son téléphone : rien ne viendra, l'appel passe devant.
const locationOff = computed(() => !alert.value?.position && alert.value?.locationOff === true && live.value)
const stale = computed(() => live.value && !!alert.value?.position && now.value - Date.parse(alert.value.position.recordedAt) > STALE_MS)
const story = computed(() => (alert.value ? sosStory(alert.value, name.value, t.value) : []))
const others = computed(() => people.value.filter((p) => !p.isMe))
const helpNumber = emergencyNumber('MG')
// Page 3 : « Rasoa est en sécurité », récapitulatif, un mot pour les autres (son auteur seul), rouvrir (10 min).
const done = computed(() => alert.value?.status === 'resolved')
const doneMine = computed(() => done.value && !!alert.value?.resolvedBy?.isMe)
const alertLength = computed(() => (alert.value?.resolvedAt ? shortDuration(Date.parse(alert.value.resolvedAt) - Date.parse(alert.value.startedAt), t.value) : ''))
const recap = computed(() => {
  const a = alert.value
  if (!a?.resolvedAt) return story.value
  return [...story.value, { key: 'resolved', at: Date.parse(a.resolvedAt), text: t.value.sosAlert.storyResolved(name.value), strong: true }]
})
const noteDraft = ref('')
const noteState = ref<'idle' | 'saving' | 'saved'>('idle')
watch(() => (done.value ? alert.value?.id : ''), (k) => { if (k) { noteDraft.value = alert.value?.note ?? ''; noteState.value = 'idle' } }, { immediate: true })
async function saveNote() {
  const a = alert.value
  const text = noteDraft.value.trim()
  if (!a || !doneMine.value || text === (a.note ?? '') || noteState.value === 'saving') return
  noteState.value = 'saving'
  actionError.value = ''
  const n = ++issued
  try {
    apply(n, await setSosNote(a.id, text || null))
    noteState.value = 'saved'
  } catch (e) {
    noteState.value = 'idle'
    actionError.value = errorText(e, t.value)
  }
}
const personText = (p: { kind: 'seen' | 'coming' | 'handled' | 'released', name: string, isMe: boolean }) =>
  p.isMe ? t.value.sosAlert[`${p.kind}Me`] : t.value.sosAlert[p.kind](p.name || t.value.sosAlert.someone)

let timer: ReturnType<typeof setInterval> | undefined
let clock: ReturnType<typeof setInterval> | undefined
let batteryTimer: ReturnType<typeof setInterval> | undefined
let seenSent = ''
// Réponses appliquées dans l'ordre des requêtes : une relecture partie avant « Je prends en
// charge » ne remet jamais l'ancien état par-dessus sa réponse.
let issued = 0
let applied = 0
function apply(n: number, a: SosDetails) {
  if (n < applied || a.id !== id.value) return
  applied = n
  alert.value = a
}

async function load() {
  const current = id.value
  const n = ++issued
  try {
    const a = await getSos(current)
    if (current !== id.value || n < applied) return
    apply(n, a)
    status.value = 'ready'
    loadError.value = ''
    // Vu une fois par alerte et par écran (le serveur n'en garde qu'un par membre). Alerte en
    // cours seulement : rouvrir un SOS fini depuis le journal (NAR-252) ne réécrit pas l'histoire.
    if (a.status === 'active' && seenSent !== a.id && !a.events.some((e) => e.kind === 'seen' && e.isMe)) {
      seenSent = a.id
      const m = ++issued
      void markSos(a.id, 'seen').then((fresh) => apply(m, fresh)).catch(() => { seenSent = '' })
    }
  } catch (e) {
    if (current !== id.value) return
    if (e instanceof ApiError && e.status === 404) { status.value = 'missing'; return }
    // Hors ligne : la dernière alerte connue reste affichée, l'erreur est dite.
    if (!alert.value) status.value = 'error'
    loadError.value = errorText(e, t.value)
  }
}
async function readBattery() {
  const childId = alert.value?.childId
  if (!childId) return
  const s = await getChildStatus(childId).catch(() => null)
  const fresh = s?.devices.find((d) => typeof d.batteryPct === 'number' && d.statusAt && Date.now() - Date.parse(d.statusAt) < BATTERY_MAX_AGE_MS)
  battery.value = fresh?.batteryPct ?? null
  batteryAt.value = fresh?.statusAt ?? null
}
watch(() => alert.value?.childId, (childId) => {
  if (!childId) return
  void readBattery()
  // Enfant absent de la liste connue (ajouté depuis un autre téléphone) : liste relue.
  if (!children.items.some((c) => c.id === childId)) void loadChildren(true)
})

async function act(kind: 'coming' | 'handle' | 'resolve' | 'reopen' | 'release') {
  if (!alert.value || busy.value) return
  busy.value = kind
  actionError.value = ''
  const n = ++issued
  try {
    apply(n, await markSos(alert.value.id, kind))
  } catch (e) {
    actionError.value = e instanceof ApiError && e.code === 'sos_already_handled' ? t.value.sosAlert.alreadyHandled : errorText(e, t.value)
    void load()
  } finally {
    busy.value = null
  }
}

const tick = () => { if (document.visibilityState === 'visible' && !settled.value && !busy.value) void load() }
// Retour au premier plan : relue tout de suite, sans attendre le tour suivant.
// Une notification arrivée pendant l'arrière-plan pour l'alerte affichée est retirée aussi.
const onVisible = () => { if (document.visibilityState === 'visible') { now.value = Date.now(); tick(); void readBattery(); if (alert.value) void removeSosNotification(alert.value.id) } }
function start() {
  stop()
  void load()
  timer = setInterval(tick, POLL_MS)
  clock = setInterval(() => { now.value = Date.now() }, 1000)
  batteryTimer = setInterval(() => { if (!settled.value) void readBattery() }, BATTERY_MS)
}
function stop() { clearInterval(timer); clearInterval(clock); clearInterval(batteryTimer) }
// Notification de l'alerte retirée du volet (NAR-251) : à l'ouverture (vue), puis à chaque
// changement d'état (prise en charge, annulation reçue entre-temps, fin).
watch(() => (alert.value ? `${alert.value.id}:${alert.value.status}` : ''), (k) => { if (k && alert.value) void removeSosNotification(alert.value.id) })
watch(id, () => { alert.value = null; status.value = 'loading'; seenSent = ''; start() })
onMounted(() => { void loadChildren(); start(); document.addEventListener('visibilitychange', onVisible) })
onBeforeUnmount(() => { stop(); document.removeEventListener('visibilitychange', onVisible) })
const router = useRouter()
// Bouton de la notification (NAR-311, ?action=) : « J'arrive » envoyé dès l'alerte lue (en cours,
// pas déjà envoyé ni prise en charge) ; « Appeler » ouvre le composeur dès le numéro de l'enfant
// connu (relu par l'API, jamais venu de la notification). Une fois, puis le paramètre est retiré :
// un retour en arrière ou un rechargement ne le rejoue pas.
watch(() => [sosScreenAction(route.query.action), alert.value?.id, alert.value?.status, child.value?.phone] as const, ([action, alertId]) => {
  if (!action || !alertId || alertId !== id.value || !alert.value) return
  if (action === 'coming') {
    if (alert.value.status === 'active' && !mine('coming') && !mine('handled')) void act('coming')
  } else if (!child.value) return // liste des enfants pas encore lue : attendre
  else dial(child.value.phone)
  void router.replace({ query: { ...route.query, action: undefined } })
}, { immediate: true })
// Ouvert depuis le journal (retour utilisateur du 11/12/2026) : le retour ramène au journal (même filtre, même jour, gardés
// par journalView), sinon à l'accueil. Retour de l'historique quand l'écran précédent est la cible (backTo).
const backPath = router.options.history.state.back
const fromLog = typeof backPath === 'string' && router.resolve(backPath).name === 'journal'
// Quitté pour un autre écran que le journal : l'état gardé du journal est oublié (il repart d'aujourd'hui, « Tout »).
onBeforeRouteLeave((to) => { if (to.name !== 'journal') resetJournalView() })
const backTarget = fromLog ? { name: 'journal' as const } : { name: 'espace' as const }
const goBack = () => backTo(router, backTarget)
// Canvas, board 23 : « Batterie 74 % · son téléphone sonne », majuscule en tête.
const capFirst = (x: string) => x.charAt(0).toLocaleUpperCase() + x.slice(1)
</script>

<template>
  <section class="sos-alert" :class="[alert?.status, { route: enRoute }]">
    <StatusBlock v-if="status === 'loading'" state="loading" fill />
    <template v-else-if="status === 'missing' || status === 'error'">
      <h1 class="visually-hidden">{{ t.sosAlert.label }}</h1>
      <StatusBlock :state="status === 'missing' ? 'empty' : 'error'" card :text="status === 'missing' ? t.sosAlert.notFound : loadError" @retry="load" />
      <RouterLink class="back" :to="backTarget" @click.prevent="goBack">{{ fromLog ? t.sosAlert.backLog : t.sosAlert.back }}</RouterLink>
    </template>
    <template v-else-if="alert">
      <!-- Refonte (NAR-270, PDF page 2) : retour en haut à gauche, « • SOS EN COURS · 1 MIN » à droite. -->
      <header class="head" :class="{ done }">
        <!-- Canvas (NAR-310, animation 21) : prise en charge = couche verte qui apparaît en fondu (400 ms). -->
        <span class="head-ok" aria-hidden="true" />
        <p class="kicker">
          <RouterLink class="head-back" :to="backTarget" :aria-label="fromLog ? t.sosAlert.backLog : t.sosAlert.back" @click.prevent="goBack"><AppIcon name="chevron-left" :size="24" /></RouterLink>
          <span v-if="done" class="since pill">{{ t.sosAlert.doneAt(formatClock(new Date(alert.resolvedAt!))) }}</span>
          <span v-else-if="enRoute" class="since pill">{{ t.sosAlert.routePill(formatClock(new Date(alert.startedAt))) }}</span>
          <span v-else class="since"><span v-if="alert.status === 'active'" class="live-dot" aria-hidden="true" />{{ alert.status === 'active' ? t.sosAlert.runningFor(ago(alert.startedAt)) : `${t.sosAlert.label} · ${t.sosAlert.ago(ago(alert.startedAt))}` }}</span>
        </p>
        <!-- Canvas, board 34 (NAR-307) : l'enfant à sa couleur, la batterie dans la phrase, Appeler en premier. -->
        <div class="who-row">
          <span class="h-av"><span v-if="alert.status === 'active'" class="ring" aria-hidden="true" /><span v-if="alert.status === 'active'" class="ring late" aria-hidden="true" /><ChildAvatar :name="name" :color="child?.avatarColor ?? 'yellow'" :size="52" /><span v-if="done" class="safe-badge" aria-hidden="true"><AppIcon name="check" :size="16" /></span></span>
          <span class="h-text">
            <h1>{{ done ? t.sosAlert.safe(name) : enRoute ? t.sosAlert.goingTo(name) : t.sosAlert.title(name) }}</h1>
            <p v-if="done" class="meta">{{ alert.resolvedBy?.isMe ? t.sosAlert.confirmedByMe(alertLength) : t.sosAlert.confirmedBy(alert.resolvedBy?.name || t.sosAlert.someone, alertLength) }}</p>
            <p v-else-if="enRoute" class="meta">{{ battery !== null && batteryAt ? t.sosAlert.batteryAgo(battery, ago(batteryAt)) : t.sosAlert.started(formatClock(new Date(alert.startedAt))) }}</p>
            <p v-else class="meta">{{ capFirst([battery !== null ? t.sosAlert.battery(battery) : '', alert.status === 'active' && child?.sosSiren ? t.sosAlert.ringing : t.sosAlert.started(formatClock(new Date(alert.startedAt)))].filter(Boolean).join(' · ')) }}</p>
          </span>
        </div>
        <a v-if="child?.phone && alert.status !== 'cancelled' && !done && !locationOff" class="head-call" :href="`tel:${child.phone}`" :aria-label="t.sosAlert.callLabel(name)"><AppIcon name="phone" :size="22" />{{ t.sosAlert.callChild(name) }}</a>
      </header>

      <!-- Carte auto-hébergée (NAR-205) ; sans position, ou carte impossible sur ce téléphone :
           l'enfant et son cercle, la position reste en texte dessous. -->
      <div v-if="done" class="sheet">
        <div class="card warned" role="status">
          <AppIcon name="shield" :size="26" />
          <span><strong>{{ t.sosAlert.familyWarned }}</strong><span>{{ t.sosAlert.sharingStopped(name) }}</span></span>
        </div>
        <section v-if="doneMine" class="card" aria-labelledby="sos-note">
          <h2 id="sos-note" class="who-title"><label for="sos-note-input">{{ t.sosAlert.noteTitle }}</label></h2>
          <input id="sos-note-input" v-model="noteDraft" class="note-input" type="text" maxlength="140" :placeholder="t.sosAlert.notePlaceholder" enterkeyhint="done" @blur="saveNote" @keydown.enter.prevent="saveNote">
          <p class="note-state" role="status">{{ noteState === 'saved' ? t.sosAlert.noteSaved : '' }}</p>
        </section>
        <section v-else-if="alert.note" class="card" aria-labelledby="sos-note">
          <h2 id="sos-note" class="who-title">{{ t.sosAlert.noteBy(alert.resolvedBy?.name || t.sosAlert.someone) }}</h2>
          <p class="note-text">{{ alert.note }}</p>
        </section>
        <section class="card" aria-labelledby="sos-recap">
          <h2 id="sos-recap" class="who-title">{{ t.sosAlert.recapTitle }}</h2>
          <ol class="story">
            <li v-for="l in recap" :key="l.key" :class="{ strong: l.strong }"><time>{{ formatClock(new Date(l.at)) }}</time><span>{{ l.text }}</span></li>
          </ol>
        </section>
        <p v-if="actionError" class="error" role="alert">{{ actionError }}</p>
        <div class="done-actions">
          <button type="button" class="btn close-btn" @click="goBack">{{ t.sosAlert.close }}</button>
          <button v-if="alert.canReopen" type="button" class="link-btn" :disabled="busy !== null" @click="act('reopen')">{{ t.sosAlert.reopen }}</button>
        </div>
      </div>
      <div v-else class="sheet">
      <div class="map-card card">
      <div class="map">
        <MapView
          v-if="alert.position && !mapOff && inMadagascar(alert.position.lat, alert.position.lng)" :lat="alert.position.lat" :lng="alert.position.lng" :accuracy-m="alert.position.accuracyM"
          :name="name" :color="child?.avatarColor ?? 'yellow'" :label="t.locate.mapLabel(name)" attribution="top-right" follow class="live-map" @unavailable="mapOff = true" @outside="mapOff = true; noTiles = true"
        />
        <template v-else>
          <FakeMap class="fake" :marker="alert.position ? 'pin' : 'none'" tone="sos" />
          <span v-if="alert.position && (mapOff || !inMadagascar(alert.position.lat, alert.position.lng))" class="soon">{{ !inMadagascar(alert.position.lat, alert.position.lng) ? t.locate.mapOutside : noTiles ? t.locate.mapNoTiles : t.locate.mapUnavailable }}</span>
        </template>
        <!-- Revue « SOS pris en charge » : l'état de la position posé sur la carte (page 1 en direct, page 2 périmée). -->
        <span v-if="enRoute && alert.position" class="map-chip" :class="{ stale }"><span class="chip-dot" aria-hidden="true" />{{ stale ? t.sosAlert.lastChip(ago(alert.position.recordedAt)) : t.sosAlert.liveChip(alert.position.accuracyM, ago(alert.position.recordedAt)) }}</span>
      </div>

        <div v-if="!enRoute || !alert.position || mapOff || !inMadagascar(alert.position.lat, alert.position.lng)" class="place" role="status">
          <span class="dot" :class="{ off: !alert.position || !open }" aria-hidden="true" />
          <div v-if="alert.position">
            <strong>{{ t.sosAlert.liveShort(alert.position.accuracyM) }}</strong>
            <span>{{ t.sosAlert.live(ago(alert.position.recordedAt), alert.position.accuracyM) }}</span>
            <!-- Carte indisponible : les coordonnées, seule façon de lire la position. -->
            <span v-if="mapOff || !inMadagascar(alert.position.lat, alert.position.lng)">{{ t.sosAlert.coords(formatCoord(alert.position.lat, locale), formatCoord(alert.position.lng, locale)) }}</span>
          </div>
          <div v-else-if="locationOff" class="loc-off">
            <strong>{{ t.sosAlert.locationOff }}</strong>
            <span>{{ t.sosAlert.locationOffBody(name) }}</span>
          </div>
          <div v-else><strong>{{ t.sosAlert.waiting }}</strong></div>
        </div>
        <!-- NAR-332 : l'appel, seul moyen de savoir où est l'enfant, passe devant (hors de la région « status »). -->
        <a v-if="locationOff && child?.phone" class="loc-call" :href="`tel:${child.phone}`" :aria-label="t.sosAlert.callLabel(name)"><AppIcon name="phone" :size="22" />{{ t.sosAlert.callChild(name) }}</a>
      </div>

        <p v-if="alert.status === 'cancelled'" class="state cancelled" role="status">{{ t.sosAlert.cancelled(name) }}</p>
        <p v-else-if="alert.status === 'handled' && !enRoute" class="state handled" role="status">
          <AppIcon name="shield" :size="20" />{{ alert.handledBy?.isMe ? t.sosAlert.handledByMe : t.sosAlert.handledBy(alert.handledBy?.name || t.sosAlert.someone) }}
        </p>
        <p v-else-if="alert.status === 'ended'" class="state" role="status">{{ t.sosAlert.ended }}</p>

        <div v-if="stale" class="stale-card" role="status">
          <AppIcon name="warning" :size="24" />
          <!-- Localisation coupée après quelques positions (NAR-332) : le téléphone répond, seule la position manque. -->
          <span v-if="alert.locationOff === true"><strong>{{ t.sosAlert.locationOff }}</strong><span>{{ t.sosAlert.locationOffBody(name) }}</span></span>
          <span v-else><strong>{{ t.sosAlert.staleTitle(name) }}</strong><span>{{ t.sosAlert.staleBody(formatClock(new Date(alert.position!.recordedAt)), name) }}</span></span>
        </div>

        <section v-if="enRoute" class="card" aria-labelledby="sos-who">
          <h2 id="sos-who" class="who-title">{{ t.sosAlert.whoTitle }}</h2>
          <ul class="people">
            <li class="me-row"><ChildAvatar :name="t.sosAlert.meInitial" :color="meColor" :size="40" /><strong>{{ t.sosAlert.enRouteSince(routeSince) }}</strong></li>
            <li v-for="(p, i) in others" :key="p.name"><ChildAvatar :name="p.name || '?'" :color="PEOPLE_COLORS[(i + 1) % PEOPLE_COLORS.length]" :size="28" /><span :class="{ strong: p.kind !== 'seen' }">{{ personText(p) }}</span></li>
          </ul>
        </section>
        <section v-if="enRoute" class="card" aria-labelledby="sos-story">
          <h2 id="sos-story" class="who-title">{{ t.sosAlert.storyTitle }}</h2>
          <ol class="story">
            <li v-for="l in story" :key="l.key" :class="{ strong: l.strong }"><time>{{ formatClock(new Date(l.at)) }}</time><span>{{ l.text }}</span></li>
          </ol>
        </section>

        <section v-if="people.length && !enRoute" class="card" aria-labelledby="sos-who">
        <h2 id="sos-who" class="who-title">{{ t.sosAlert.whoTitle }}</h2>
        <ul class="people">
          <li v-for="(p, i) in people" :key="p.isMe ? 'me' : p.name">
            <ChildAvatar :name="p.isMe ? t.sosAlert.meInitial : p.name || '?'" :color="p.isMe ? meColor : PEOPLE_COLORS[i % PEOPLE_COLORS.length]" :size="28" />
            <span :class="{ strong: p.kind !== 'seen' }">{{ personText(p) }}</span>
          </li>
        </ul>
        </section>

        <!-- Déroulé sur le téléphone (NAR-255), reçu au retour du réseau : SMS et appels, sans position. -->
        <section v-if="!enRoute && alert.runs?.some((r) => r.steps.length)" class="run card" aria-labelledby="sos-run-title">
          <h2 id="sos-run-title" class="run-title"><AppIcon name="smartphone" :size="20" />{{ t.sosAlert.runTitle(name) }}</h2>
          <SosRunSteps :runs="alert.runs ?? []" :child-name="name" />
        </section>

        <p v-if="actionError" class="error" role="alert">{{ actionError }}</p>
        <p v-if="loadError && status === 'ready'" class="help" role="status">{{ loadError }}</p>

        <!-- Annulée ou échue (15 min) : plus d'action, seulement l'appel (handled : J'arrive grisé). -->
        <!-- Board 34 : deux boutons de même taille ; Appeler est dans l'en-tête. -->
        <div v-if="alert.status !== 'cancelled' && alert.status !== 'ended' && !(enRoute && mine('handled'))" class="actions two">
          <button v-if="alert.status === 'active'" type="button" class="btn handle" :disabled="busy !== null" @click="act('handle')">{{ t.sosAlert.handleMine }}</button>
          <button v-if="!enRoute" type="button" class="btn coming" :disabled="busy !== null || mine('coming') || alert.status === 'handled'" @click="act('coming')">{{ people.some((p) => p.kind === 'coming' && !p.isMe) ? t.sosAlert.comingToo : t.sosAlert.comingAction }}</button>
        </div>
        <p v-if="alert.status === 'active' && !enRoute" class="hint">{{ t.sosAlert.handleNote }}</p>
        <button v-if="enRoute" type="button" class="btn safe-btn" :disabled="busy !== null" @click="act('resolve')">{{ t.sosAlert.safe(name) }}</button>
        <!-- Page 1 : « Je ne peux plus y aller » à gauche, « Appeler les secours » à droite. -->
        <div v-if="enRoute" class="route-links">
          <button type="button" class="release-link" :disabled="busy !== null" @click="act('release')">{{ t.sosAlert.releaseAction }}</button>
          <a class="help-call" :href="`tel:${helpNumber}`">{{ t.sosAlert.callHelp }}</a>
        </div>
      </div>
    </template>
  </section>
</template>

<style scoped>
/* Page 3 : terminé, en-tête vert. */
.sos-alert .head.done {
  background: #23704a;
}
.sos-alert .head.done .head-ok {
  opacity: 0;
}
.h-av {
  position: relative;
}
.safe-badge {
  position: absolute;
  right: -4px;
  bottom: -4px;
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  border-radius: 50%;
  background: #fff;
  color: #23704a;
  box-shadow: 0 1px 4px rgb(0 0 0 / 20%);
}
.warned {
  display: flex;
  align-items: center;
  gap: 14px;
}
.warned > span {
  display: flex;
  flex-direction: column;
}
.warned :deep(svg) {
  flex: none;
  color: #23704a;
}
.warned span span {
  color: var(--text-soft);
  font-size: var(--fs-small);
}
.note-input {
  width: 100%;
  min-height: 48px;
  padding: 10px 14px;
  border: 1px solid var(--line, #d9d2c7);
  border-radius: 12px;
  background: var(--surface-muted);
  color: var(--text);
  font: inherit;
}
.note-state {
  min-height: 1.2em;
  margin: 6px 0 0;
  color: #23704a;
  font-size: var(--fs-small);
  font-weight: 700;
}
.note-text {
  margin: 0;
}
.done-actions {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  margin-top: auto;
}
.close-btn {
  width: 100%;
  min-height: 54px;
  border: 2px solid #23704a;
  background: transparent;
  color: #23704a;
  font-weight: 900;
}
.link-btn {
  border: 0;
  background: none;
  color: #23704a;
  font: inherit;
  font-weight: 800;
  text-decoration: underline;
  cursor: pointer;
}
.safe-btn {
  width: 100%;
  min-height: 54px;
  background: #23704a;
  color: #fff;
  font-weight: 900;
}
/* Revue « SOS pris en charge » (12/12/2026) : en route vers l'enfant, en-tête brun. */
.sos-alert.route .head {
  background: #9a4a0a;
}
.sos-alert.route .head-ok {
  opacity: 0;
}
.sos-alert.route .head h1 {
  font-size: 1.6rem;
}
.kicker .since.pill {
  padding: 6px 12px;
  letter-spacing: 0;
  text-transform: none;
  border-radius: var(--radius-pill);
  background: rgb(0 0 0 / 0.22);
  font-weight: 800;
}
.route .head-call {
  color: var(--sos-deep);
}
.map-chip {
  position: absolute;
  right: 10px;
  bottom: 10px;
  z-index: 2;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 6px 12px;
  border-radius: 10px;
  background: var(--surface);
  color: var(--text);
  font-size: var(--fs-small);
  font-weight: 800;
  box-shadow: 0 2px 8px rgb(0 0 0 / 12%);
}
.map-chip .chip-dot {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: #2f9e64;
}
.map-chip.stale .chip-dot {
  background: #9aa0aa;
}
.stale-card {
  display: flex;
  gap: 12px;
  padding: var(--space-3) var(--space-4);
  border: 1px solid #f0c9a8;
  border-radius: var(--radius-sm);
  background: #fdeee1;
  color: #7a3a0c;
}
.stale-card span {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.stale-card strong {
  color: #6b3008;
}
.people .me-row {
  gap: 14px;
  color: var(--text);
  font-size: 1.05rem;
}
.story {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.story li {
  display: flex;
  gap: 12px;
}
.story time {
  flex: none;
  color: var(--text-mute);
  font-variant-numeric: tabular-nums;
}
.story li.strong span {
  font-weight: 800;
}
.route-links {
  display: flex;
  justify-content: space-between;
  gap: 12px;
}
.release-link {
  padding: 0;
  border: 0;
  background: none;
  color: var(--text-soft);
  font: inherit;
  font-weight: 800;
  text-decoration: underline;
  cursor: pointer;
}
.help-call {
  align-self: flex-end;
  color: var(--sos-deep);
  font-weight: 800;
  text-decoration: underline;
}
/* Canvas, board 34 (NAR-307). */
.who-row {
  display: flex;
  align-items: center;
  gap: 14px;
  margin-top: 8px;
}
.h-av {
  flex: none;
  border-radius: 50%;
  box-shadow: 0 0 0 4px rgb(255 255 255 / 0.9);
}
.h-text h1 {
  margin: 0;
}
.head-call {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 54px;
  margin-top: 14px;
  border-radius: 16px;
  background: var(--k-card, #fff);
  color: var(--k-sos-ink, #c7342b);
  font-size: 17px;
  font-weight: 900;
  text-decoration: none;
}
.head-call :deep(svg) {
  color: inherit !important;
}
.actions.two {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(0, 1fr));
  gap: 10px;
}
.actions.two .btn {
  min-height: 54px;
  font-weight: 900;
}
.actions.two .coming {
  background: var(--k-soft-fill, #ece6df);
  color: var(--k-ink, #1f2330);
}
.sos-alert {
  min-height: 100dvh;
  display: flex;
  flex-direction: column;
  background: var(--bg);
}
.head {
  background: var(--sos);
  color: var(--on-color);
  padding: calc(var(--space-5) + var(--safe-top)) calc(var(--gutter) + var(--safe-right)) var(--space-5) calc(var(--gutter) + var(--safe-left));
}
.cancelled .head,
.ended .head {
  background: var(--ink-soft);
}
.handled .head {
  background: var(--sos-deep);
}
/* Couche verte de la prise en charge, sous le texte (isolation) : seule son opacité change. */
.head {
  position: relative;
  isolation: isolate;
}
.head-ok {
  position: absolute;
  inset: 0;
  z-index: -1;
  background: var(--call);
  opacity: 0;
  transition: opacity 400ms var(--courbe-entree);
}
.handled .head-ok {
  opacity: 1;
}
.kicker {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  margin: 0 0 var(--space-2);
  font-weight: 800;
  letter-spacing: 0.12em;
  text-transform: uppercase;
}
.kicker > span:first-child {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
.since {
  letter-spacing: 0;
  text-transform: none;
  font-weight: 700;
}
.head h1 {
  margin: 0;
  color: inherit;
  font-size: clamp(1.9rem, 1.5rem + 2vw, 2.4rem);
  line-height: 1.15;
}
.meta {
  margin: var(--space-1) 0 0;
  font-weight: 700;
}
.map {
  position: relative;
  display: grid;
  place-items: center;
  height: 280px;
  background: var(--surface-muted);
  overflow: hidden;
}
/* NAR-339 : la carte remplit le cadre (bouton « Recentrer » au bas visible du cadre). */
.live-map {
  position: absolute;
  inset: 0;
}
.live-map :deep(.map-view) {
  min-height: 0;
}
.soon {
  position: absolute;
  top: var(--space-2);
  right: var(--space-3);
  font-size: var(--fs-small);
  color: var(--text-mute);
  font-weight: 700;
}
.sheet {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  margin-top: var(--space-3);
  padding: 0 calc(var(--gutter) + var(--safe-right)) calc(var(--space-5) + var(--safe-bottom)) calc(var(--gutter) + var(--safe-left));
  position: relative;
}
.card {
  background: var(--surface);
  border-radius: var(--radius-sm);
  box-shadow: 0 2px 10px rgb(0 0 0 / 8%);
  padding: var(--space-3) var(--space-4);
}
.place {
  display: flex;
  align-items: flex-start;
  gap: var(--space-3);
}
.place strong,
.place span {
  display: block;
}
.place span {
  color: var(--text-mute);
  font-size: var(--fs-small);
}
.dot {
  flex-shrink: 0;
  width: 12px;
  height: 12px;
  margin-top: 6px;
  border-radius: 50%;
  background: var(--sos);
  box-shadow: 0 0 0 4px color-mix(in srgb, var(--sos) 22%, transparent);
}
.dot.off {
  background: var(--text-mute);
  box-shadow: none;
}
.loc-off {
  flex: 1;
  min-width: 0;
}
.loc-off strong {
  color: var(--sos);
}
.loc-call {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 54px;
  margin: 0 var(--space-4) var(--space-4);
  border-radius: 16px;
  background: var(--call);
  color: var(--on-color);
  font-size: 17px;
  font-weight: 900;
  text-decoration: none;
}
.loc-call :deep(svg) {
  color: inherit !important;
}
.people {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: var(--space-2);
}
.people li {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  color: var(--text-soft);
}
.people .strong {
  color: var(--text);
  font-weight: 800;
}
.run-title {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 0 var(--space-2);
  font-size: 1rem;
}
.state {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius-sm);
  background: var(--surface);
  font-weight: 800;
}
.state.handled {
  color: var(--accent-deep);
}
.actions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--space-2);
}
.actions .btn {
  min-height: 60px;
  border: 0;
  justify-content: center;
}
.btn.call {
  background: var(--call);
  color: var(--accent-ink);
}
/* Seul (pas de numéro de l'enfant) : J'arrive prend la ligne. */
.btn.handle {
  grid-column: 1 / -1;
  background: var(--ink);
  color: var(--k-on-ink, var(--on-color));
}
.btn:disabled {
  opacity: 0.55;
}
.hint {
  margin: 0;
  text-align: center;
  color: var(--text-mute);
  font-size: var(--fs-small);
}
.back {
  align-self: center;
  margin-top: var(--space-2);
  font-weight: 700;
}
.error {
  margin: 0;
}
.head-back {
  display: grid;
  place-items: center;
  width: var(--tap);
  height: var(--tap);
  margin-left: calc(-1 * var(--space-2));
  color: inherit;
}
.h-av {
  position: relative;
  display: inline-grid;
}
/* Ondes du SOS (canvas, animation 7) : deux anneaux décalés autour de l'enfant, boucle de 2 s, tant que l'alerte est
   active ; immobiles (un anneau fixe) sous prefers-reduced-motion. */
.ring {
  position: absolute;
  z-index: -1;
  inset: -4px;
  border: 2px solid currentColor;
  border-radius: 50%;
  opacity: 0.45;
  transform: scale(1.25);
  animation: sos-ring 2s var(--courbe-sortie) infinite;
}
.ring.late {
  animation-delay: -1s;
}
@media (prefers-reduced-motion: reduce) {
  .ring.late {
    display: none;
  }
}
@keyframes sos-ring {
  from { opacity: 0.7; transform: scale(1); }
  to { opacity: 0; transform: scale(1.7); }
}
.live-dot {
  display: inline-block;
  width: 8px;
  height: 8px;
  margin-right: 6px;
  border-radius: 50%;
  background: currentColor;
}
.head .since {
  font-size: var(--fs-small);
  font-weight: 900;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}
.map-card {
  padding: 0;
  overflow: hidden;
}
.map-card .map {
  height: 200px;
}
.map-card .place {
  padding: var(--space-3) var(--space-4);
}
.who-title {
  margin: 0 0 var(--space-2);
  color: var(--text-soft);
  font-size: var(--fs-small);
  font-weight: 900;
  letter-spacing: 0.05em;
  text-transform: uppercase;
}
.actions {
  display: grid !important;
  grid-template-columns: 1fr !important;
  gap: var(--space-2);
}
.actions .btn {
  width: 100%;
}
.actions .handle {
  border: 1.5px solid var(--text);
  background: var(--surface);
  color: var(--text);
}
.coming-link {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: var(--tap);
  border: 0;
  background: none;
  color: var(--accent-deep);
  font: inherit;
  font-weight: 800;
  cursor: pointer;
}
.coming-link:disabled {
  opacity: 0.5;
  cursor: default;
}
.map .fake {
  position: absolute;
  inset: 0;
}
</style>
