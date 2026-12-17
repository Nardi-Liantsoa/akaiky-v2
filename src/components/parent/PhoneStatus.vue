<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { getChildStatus, isPartial, isSilentAlert, refreshChildStatus, type AlertKind, type DeviceStatusInfo, type PhoneReading } from '../../api/devices'
import { RouterLink } from 'vue-router'
import { canManage } from '../../store/family'
import { ApiError } from '../../api/http'
import { locale, useT } from '../../composables/useT'
import { formatDay, relativeTime } from '../../lib/format'
import AppIcon from '../ui/AppIcon.vue'
import type { IconName } from '../ui/icons'

// État du téléphone sur la carte de l'enfant (NAR-147, maquette écran 6) : bandeau par
// alerte ouverte, ligne d'état Batterie · Réseau · Carte SIM (02/12/2026 : une ligne de texte
// discrète au lieu de pavés qui ressemblaient à des boutons) et âge du relevé. Relu chaque minute et au retour au
// premier plan ; pendant une relecture, le contenu connu reste affiché (estompé seulement
// s'il appartient à un autre enfant), jamais de clignotement.
// NAR-193 : un seul bandeau (le plus grave) ; « +N » (bouton à aria-expanded) déplie les autres.
// NAR-192, NAR-227 : chaque bandeau porte une icône ; une pastille en défaut est rouge, encadrée
// et lue « en défaut » (jamais la couleur seule) ; le dernier passage est dans la ligne d'état de la carte, qui reçoit les alertes
// lues ici (`alerts`) pour sa pastille, sans second chargement : `null` tant que l'état
// n'est pas lu, après un échec (jamais un « Tout va bien » périmé) et sans aucun relevé
// (« Pas encore de nouvelles » ne vaut pas « Tout va bien »). Pendant le premier
// chargement, la hauteur de la ligne d'état est réservée : la carte ne saute pas.
// boxed : ligne d'état en encadré pointillé « Dernier état connu » (accueil ordinateur, maquette web page 1) ;
// skipSilent : l'alerte « ne répond plus » est rendue par la fiche elle-même (avec ses actions).
// layout (carte du téléphone, maquette « Carte Rasoa », NAR-289) : « tiles » = tuiles Batterie, Réseau, Carte SIM ;
// « offline » = encadré « Dernier état connu · date » et « Réessayer de joindre ».
// skipBattery (décision utilisateur du 11/12/2026) : pas de bandeau « Batterie faible » sur la carte de l'accueil ; le parent
// est prévenu par la notification `battery_low`, la carte garde la pile rouge et la pastille orange.
const props = defineProps<{ childId: string, name: string, boxed?: boolean, skipSilent?: boolean, skipBattery?: boolean, layout?: 'line' | 'tiles' | 'offline' | 'none' }>()
// reading (NAR-311) : dernier relevé connu (« Ce qu'on savait à 12:15 ») et la demande « Me prévenir
// quand il revient » de ce membre ; null tant que rien n'est lu ou sans relevé.
const emit = defineEmits<{ alerts: [kinds: AlertKind[] | null], battery: [info: { pct: number | null, charging: boolean | null } | null], reading: [info: PhoneReading | null] }>()
const t = useT()
const devices = ref<DeviceStatusInfo[]>([])
const status = ref<'loading' | 'ready' | 'error'>('loading')
const loadedFor = ref<string | null>(null)
const reloading = ref(false)
const now = ref(new Date())
let generation = 0

async function load() {
  const mine = ++generation
  const childId = props.childId
  try {
    const res = await getChildStatus(childId)
    if (mine !== generation) return
    devices.value = res.devices
    loadedFor.value = childId
    status.value = 'ready'
    emit('alerts', res.devices.some((d) => d.statusAt) ? res.devices.flatMap((d) => d.alerts.map((a) => a.kind)) : null)
    { const d = res.devices.find((x) => x.statusAt); emit('battery', d ? { pct: d.batteryPct, charging: d.charging } : null) }
    { const d = res.devices.find((x) => x.statusAt); emit('reading', d?.statusAt ? { statusAt: d.statusAt, batteryPct: d.batteryPct, network: d.network, backOnlineWatch: res.backOnlineWatch === true } : null) }
  } catch {
    if (mine !== generation) return
    emit('alerts', null)
    // Relevés d'un autre enfant : jamais affichés. Sinon les derniers connus restent.
    if (loadedFor.value !== childId) { devices.value = []; status.value = 'error' }
  } finally {
    // Relecture plus récente en cours : c'est elle qui lèvera `reloading`.
    if (mine === generation) { now.value = new Date(); reloading.value = false }
  }
}
// « Actualiser » (02/12/2026) : le serveur réveille le téléphone (push silencieux `status`), qui
// envoie aussitôt son état ; relu toutes les 3 s jusqu'à un relevé postérieur à la demande (heures
// du serveur des deux côtés), 30 s au plus, sinon « le téléphone n'a pas répondu ».
const REFRESH_POLL_MS = 3_000
const REFRESH_TRIES = 10
const refreshing = ref(false)
const refreshNote = ref<'' | 'noAnswer' | 'unreachable' | 'failed' | 'tooMany'>('')
// Canvas (NAR-310, animation 22) : valeurs reçues après « Actualiser » éclairées en vert 600 ms (calque
// d'opacité). Sous prefers-reduced-motion, rien ne s'allume : « Actualisation… » a dit l'attente.
const lit = ref(0)
let refreshRun = 0
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
async function refreshNow() {
  if (refreshing.value) return
  const run = ++refreshRun
  const childId = props.childId
  refreshing.value = true
  refreshNote.value = ''
  try {
    const asked = await refreshChildStatus(childId)
    if (run !== refreshRun) return
    // Aucun téléphone joignable à distance (pas de jeton push) : dit tout de suite, sans attendre 30 s.
    if (!asked.pending) { refreshNote.value = 'unreachable'; return }
    const since = Date.parse(asked.requestedAt)
    for (let i = 0; i < REFRESH_TRIES; i++) {
      await pause(REFRESH_POLL_MS)
      if (run !== refreshRun) return
      await load()
      if (run !== refreshRun) return
      if (devices.value.some((d) => d.statusAt && Date.parse(d.statusAt) >= since)) { lit.value++; return }
    }
    refreshNote.value = 'noAnswer'
  } catch (e) {
    if (run === refreshRun) refreshNote.value = e instanceof ApiError && e.status === 429 ? 'tooMany' : 'failed'
  } finally {
    if (run === refreshRun) refreshing.value = false
  }
}
const refreshText = computed(() => {
  const p = t.value.phoneState
  return refreshNote.value === 'noAnswer' ? p.noAnswer : refreshNote.value === 'unreachable' ? p.unreachable : refreshNote.value === 'tooMany' ? p.refreshTooMany : refreshNote.value === 'failed' ? p.refreshFailed : ''
})
watch(() => props.childId, () => {
  // Montage ou autre enfant : les alertes connues (ancien téléphone, autre enfant) ne valent plus.
  // Une actualisation en cours appartient à l'enfant précédent : abandonnée.
  refreshRun++
  refreshing.value = false
  refreshNote.value = ''
  emit('alerts', null)
  reloading.value = true
  void load()
}, { immediate: true })
const timer = setInterval(() => { if (document.visibilityState === 'visible') void load() }, 60_000)
const onVisible = () => { if (document.visibilityState === 'visible') void load() }
document.addEventListener('visibilitychange', onVisible)
onBeforeUnmount(() => { clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); generation++; refreshRun++ })

// Les plus graves d'abord : injoignable (protection partielle, 2 min), silence, carte SIM, batterie.
const ORDER: AlertKind[] = ['unreachable', 'silent', 'sim_absent', 'battery_low']
// Rouge : le téléphone ne répond plus ; jaune : batterie faible, carte SIM absente.
const BANNER: Record<AlertKind, { icon: IconName, tone: 'alert' | 'warn' }> = {
  unreachable: { icon: 'cross', tone: 'alert' },
  silent: { icon: 'cross', tone: 'alert' },
  sim_absent: { icon: 'sim', tone: 'warn' },
  battery_low: { icon: 'warning', tone: 'warn' }
}
const alerts = computed(() => devices.value
  .flatMap((d) => d.alerts.map((a) => ({ ...a, deviceId: d.id })))
  .filter((a) => ORDER.includes(a.kind) && !(props.skipSilent && isSilentAlert(a.kind)) && !(props.skipBattery && a.kind === 'battery_low'))
  .sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind)))
// Autres alertes repliées par défaut ; repliées aussi pour un autre enfant ou s'il n'en reste qu'une.
const showAll = ref(false)
watch(() => props.childId, () => { showAll.value = false })
watch(() => alerts.value.length, (n) => { if (n < 2) showAll.value = false })
const stale = computed(() => reloading.value && loadedFor.value !== props.childId)
// Mode simple (NAR-318, maquette 5 « Proposé · carte ») : bande ambre « Protection partielle » dès qu'un téléphone de
// l'enfant est protégé sans Device Owner, avec les contournements du jour s'il y en a ; jamais pour un téléphone
// en protection complète. Elle ouvre « Son téléphone » (gestionnaires seulement : un contact n'y a pas accès).
const partial = computed(() => (loadedFor.value === props.childId ? devices.value.filter(isPartial) : []))
const escapesToday = computed(() => partial.value.reduce((n, d) => n + (d.escapesToday ?? 0), 0))
const ago = (iso: string | null) => relativeTime(iso, t.value, locale.value, now.value)
const battery = (d: DeviceStatusInfo) => d.batteryPct === null ? t.value.phoneState.unknown : t.value.phoneState.percent(d.batteryPct)
const network = (d: DeviceStatusInfo) => d.network && d.network !== 'unknown' ? t.value.phoneState.networks[d.network] : t.value.phoneState.unknown
const lowBattery = (d: DeviceStatusInfo) => d.batteryPct !== null && d.batteryPct < 15 && !d.charging
// Ligne d'état (une par téléphone) : batterie, réseau, carte SIM, chacun avec une icône qui suit
// le relevé (batterie remplie selon le pourcentage, éclair en charge ; Wi-Fi, mobile ou aucun
// réseau ; carte barrée si absente). Discrète quand tout va bien ; une valeur en défaut passe en
// tête, en couleur, encadrée et lue « en défaut ». Simple texte : rien n'y est cliquable.
type Item = { key: 'battery' | 'network' | 'sim', label: string, text: string, low: boolean }
function items(d: DeviceStatusInfo): Item[] {
  const p = t.value.phoneState
  const list: Item[] = [
    { key: 'battery', label: p.battery, text: battery(d) + (d.charging ? ` · ${p.charging}` : ''), low: lowBattery(d) },
    { key: 'network', label: p.network, text: network(d), low: d.network === 'none' },
    { key: 'sim', label: p.sim, text: p.simChip[d.simState ?? 'unknown'], low: d.simState === 'absent' }
  ]
  return [...list.filter((i) => i.low), ...list.filter((i) => !i.low)]
}
// Niveau dessiné dans la batterie (cadre de 24 × 12, intérieur de 18 de large) ; relevé inconnu : aucun
// niveau (jamais une batterie vide dessinée pour « Inconnu »), icône estompée.
const level = (d: DeviceStatusInfo) => (d.batteryPct === null ? null : Math.max(0, Math.min(100, d.batteryPct)) / 100 * 18)
// Réseau : Wi-Fi, mobile (barres), aucun (barres barrées) ; inconnu : barres estompées.
const networkIcon = (d: DeviceStatusInfo): IconName => (d.network === 'wifi' ? 'wifi' : d.network === 'none' ? 'signal-off' : 'signal')
const networkUnknown = (d: DeviceStatusInfo) => !d.network || d.network === 'unknown'
// Relevé de plus de 30 min : dit « ancien », jamais présenté comme l'état du moment.
const OLD_MS = 30 * 60_000
// Âge relatif (« il y a 3 minutes »), comme le reste de la carte : jamais une heure d'un autre fuseau.
const readAt = (d: DeviceStatusInfo) => {
  if (!d.statusAt) return null
  const old = now.value.getTime() - Date.parse(d.statusAt) > OLD_MS
  return { text: (old ? t.value.phoneState.oldReading : t.value.phoneState.readAt)(ago(d.statusAt)), old }
}
// Titre du bandeau (maquette 01) : « Batterie faible · 12 % » quand le relevé est connu.
function alertTitle(a: { kind: AlertKind, deviceId: string }) {
  const title = t.value.phoneState.alerts[a.kind]
  const pct = a.kind === 'battery_low' ? devices.value.find((d) => d.id === a.deviceId)?.batteryPct : null
  return pct === null || pct === undefined ? title : `${title} · ${t.value.phoneState.percent(pct)}`
}
</script>

<template>
  <!-- Bandeau d'alerte, actions de la carte (slot, hors de la région d'état : Appeler et Message
       ne sont pas lus comme « état du téléphone »), puis la région des pastilles (maquette 01,
       NAR-227). Même gabarit pendant le premier chargement : la carte ne bouge pas. -->
  <div v-if="status === 'loading' || devices.length || status === 'error'" class="phone-state" :class="{ stale, boxed }">
    <!-- NAR-193 : un seul bandeau, l'alerte la plus grave ; « +N » déplie les autres. -->
    <div v-if="alerts.length" class="alerts">
      <div class="top">
        <div v-for="a in alerts.slice(0, 1)" :key="`${a.deviceId}-${a.kind}`" class="banner" :class="BANNER[a.kind].tone" role="alert">
          <AppIcon :name="BANNER[a.kind].icon" :size="22" class="icon" />
          <span class="text">
            <strong>{{ alertTitle(a) }}</strong>
            <span class="since">{{ t.phoneState.since(ago(a.openedAt)) }}. {{ t.phoneState.hints[a.kind] }}</span>
          </span>
        </div>
        <button
          v-if="alerts.length > 1" type="button" class="more-alerts" :aria-expanded="showAll" :aria-controls="`alerts-${childId}`"
          @click="showAll = !showAll"
        >
          <!-- Nommé « +2 autres alertes » : le texte visible fait partie du nom. -->
          <span>+{{ alerts.length - 1 }}</span>
          <span class="visually-hidden">{{ ` ${t.phoneState.moreAlerts(alerts.length - 1)}` }}</span>
          <AppIcon name="chevron-right" :size="18" class="chevron" />
        </button>
      </div>
      <ul v-if="alerts.length > 1" v-show="showAll" :id="`alerts-${childId}`" class="others">
        <li v-for="a in alerts.slice(1)" :key="`${a.deviceId}-${a.kind}`" class="banner" :class="BANNER[a.kind].tone">
          <AppIcon :name="BANNER[a.kind].icon" :size="22" class="icon" />
          <span class="text">
            <strong>{{ alertTitle(a) }}</strong>
            <span class="since">{{ t.phoneState.since(ago(a.openedAt)) }}. {{ t.phoneState.hints[a.kind] }}</span>
          </span>
        </li>
      </ul>
    </div>
    <RouterLink v-if="partial.length && canManage()" class="partial" data-testid="partial-badge" :to="{ name: 'telephone', params: { id: childId } }">
      <AppIcon name="shield" :size="18" class="icon" />
      <span class="partial-label">{{ t.phoneState.partial.badge }}</span>
      <span v-if="escapesToday" class="partial-count">{{ t.phoneState.partial.escapes(escapesToday) }}</span>
    </RouterLink>
    <p v-else-if="partial.length" class="partial" data-testid="partial-badge">
      <AppIcon name="shield" :size="18" class="icon" />
      <span class="partial-label">{{ t.phoneState.partial.badge }}</span>
      <span v-if="escapesToday" class="partial-count">{{ t.phoneState.partial.escapes(escapesToday) }}</span>
    </p>
    <!-- Encadré : même boîte pendant le chargement (hauteur fixe), la carte ne bouge pas à l'arrivée. -->
    <!-- « none » (carte hors ligne, retour utilisateur du 11/12/2026) : ni relevé ni bouton, seulement les alertes et les actions. -->
    <template v-if="layout === 'none'" />
    <div v-else-if="status === 'loading' && boxed" class="tiles-region" aria-hidden="true">
      <div class="device"><div class="line"><span class="box-label">{{ t.children.desktop.lastState }}</span><span class="placeholder">&nbsp;</span></div></div>
    </div>
    <!-- Tuiles : même hauteur pendant le chargement (la carte ne bouge pas à l'arrivée de l'état). -->
    <div v-else-if="status === 'loading' && layout === 'tiles'" class="device" aria-hidden="true">
      <div class="tiles"><div v-for="n in 3" :key="n" class="tile item"><span>&nbsp;</span><span class="tile-value">&nbsp;</span><span class="gauge" /></div></div>
      <div class="meta tiles-meta"><span class="at">&nbsp;</span><span class="refresh ghost"><AppIcon name="refresh" :size="16" />{{ t.phoneState.refresh }}</span></div>
    </div>
    <div v-else-if="status === 'loading'" class="device" aria-hidden="true">
      <p class="line placeholder">&nbsp;</p>
    </div>
    <section v-else class="tiles-region" :aria-busy="reloading" :aria-label="t.phoneState.label(name)">
      <p v-if="status === 'error'" class="unavailable">{{ t.phoneState.loadError }}</p>
      <div v-for="(d, i) in devices" :key="d.id" class="device">
        <span v-if="lit && d.statusAt" :key="lit" class="lit" aria-hidden="true" />
        <p v-if="devices.length > 1 && d.model" class="model">{{ d.model }}</p>
        <!-- Tuiles (en ligne) : valeur, puis jauge de batterie ou barres du réseau. -->
        <template v-if="d.statusAt && layout === 'tiles'">
          <!-- Même ordre que la ligne : une valeur en défaut passe en tête. -->
          <dl class="tiles">
            <div v-for="it in items(d)" :key="it.key" class="tile item" :class="[it.key, { low: it.low }]">
              <dt>{{ it.label }}</dt>
              <dd><span v-if="it.low" class="visually-hidden">{{ t.phoneState.faulty }} </span>{{ it.text }}</dd>
              <span v-if="it.key === 'battery'" class="gauge" aria-hidden="true"><span :style="{ width: `${Math.max(0, Math.min(100, d.batteryPct ?? 0))}%` }" /></span>
            </div>
          </dl>
          <div class="meta tiles-meta">
            <span v-if="readAt(d)" class="at" :class="{ old: readAt(d)?.old }">{{ readAt(d)?.text }}</span>
            <button v-if="i === 0" type="button" class="refresh" :disabled="refreshing" :aria-label="t.phoneState.refreshLabel(name)" @click="refreshNow">
              <AppIcon name="refresh" :size="16" :class="{ spin: refreshing }" />{{ refreshing ? t.phoneState.refreshing : t.phoneState.refresh }}
            </button>
          </div>
        </template>
        <!-- Hors ligne : le dernier relevé, daté, et « Réessayer de joindre » (réveil du téléphone). -->
        <div v-else-if="d.statusAt && layout === 'offline'" class="offline-box">
          <p class="offline-title">{{ t.phoneState.lastKnown(formatDay(d.statusAt, locale)) }}</p>
          <dl class="items">
            <div v-for="it in items(d)" :key="it.key" class="item" :class="[it.key, { low: it.low }]">
              <dt class="visually-hidden">{{ it.label }}</dt>
              <dd>
                <AppIcon :name="it.key === 'battery' ? 'battery' : it.key === 'network' ? networkIcon(d) : (d.simState === 'absent' ? 'sim-off' : 'sim')" :size="18" class="icon" />
                {{ it.text }}
              </dd>
            </div>
          </dl>
          <button v-if="i === 0" type="button" class="retry" :disabled="refreshing" :aria-label="t.phoneState.refreshLabel(name)" @click="refreshNow">
            <AppIcon name="refresh" :size="20" :class="{ spin: refreshing }" />{{ refreshing ? t.phoneState.refreshing : t.phoneState.retryReach }}
          </button>
        </div>
        <template v-else-if="d.statusAt">
          <!-- Une ligne discrète (et non des pavés qui ressemblent à des boutons) : icône et valeur ;
               le libellé reste lu (dt). Valeur en défaut : en tête, en rouge, encadrée, « en défaut » lu ;
               le bandeau d'alerte au-dessus la nomme en toutes lettres : jamais la couleur seule. -->
          <div class="line">
            <span v-if="boxed" class="box-label">{{ t.children.desktop.lastState }}</span>
            <dl class="items">
              <div v-for="it in items(d)" :key="it.key" class="item" :class="[it.key, { low: it.low }]">
                <dt class="visually-hidden">{{ it.label }}</dt>
                <dd>
                  <span v-if="it.key === 'battery'" class="battery-icon" :class="{ unknown: level(d) === null }">
                    <AppIcon name="battery" :size="20" class="icon">
                      <rect v-if="level(d) !== null" x="1.5" y="1.5" :width="level(d) ?? 0" height="9" rx="1.5" fill="currentColor" stroke="none" class="level" />
                    </AppIcon>
                    <AppIcon v-if="d.charging" name="bolt" :size="12" class="bolt" />
                  </span>
                  <AppIcon v-else-if="it.key === 'network'" :name="networkIcon(d)" :size="18" class="icon" :class="{ unknown: networkUnknown(d) }" />
                  <AppIcon v-else :name="d.simState === 'absent' ? 'sim-off' : 'sim'" :size="18" class="icon" />
                  <span v-if="it.low" class="visually-hidden">{{ t.phoneState.faulty }} </span>{{ it.text }}
                </dd>
              </div>
            </dl>
            <div class="meta">
              <span v-if="readAt(d)" class="at" :class="{ old: readAt(d)?.old }">{{ readAt(d)?.text }}</span>
              <!-- Une demande réveille tous les téléphones de l'enfant : un seul bouton, sur le premier. -->
              <button v-if="i === 0" type="button" class="refresh" :disabled="refreshing" :aria-label="t.phoneState.refreshLabel(name)" @click="refreshNow">
                <AppIcon name="refresh" :size="16" :class="{ spin: refreshing }" />{{ refreshing ? t.phoneState.refreshing : t.phoneState.refresh }}
              </button>
            </div>
          </div>
        </template>
        <div v-else class="meta">
          <p class="seen">{{ t.phoneState.noSignal }}</p>
          <button v-if="i === 0" type="button" class="refresh" :disabled="refreshing" :aria-label="t.phoneState.refreshLabel(name)" @click="refreshNow">
            <AppIcon name="refresh" :size="16" :class="{ spin: refreshing }" />{{ refreshing ? t.phoneState.refreshing : t.phoneState.refresh }}
          </button>
        </div>
      </div>
      <p v-if="refreshText" class="refresh-note" role="status">{{ refreshText }}</p>
    </section>
    <!-- Actions sous la ligne d'état (maquette page 1, NAR-262). -->
    <slot name="actions" />
  </div>
  <!-- Pas encore de relevé : la carte garde ses actions (Appeler, Message). -->
  <slot v-else name="actions" />
</template>

<style scoped>
.partial {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 48px;
  margin: 0;
  padding: 10px 14px;
  border-radius: 16px;
  background: var(--k-butter, #fbf1dc);
  color: var(--k-gold-ink, #6b4300);
  font-size: 15px;
  font-weight: 800;
  text-decoration: none;
}
.partial .icon {
  flex: none;
  color: inherit !important;
}
.partial-label {
  flex: 1;
  min-width: 0;
}
.partial-count {
  flex: none;
  color: var(--k-red-deep-ink, #a3261b);
  font-weight: 900;
}
.phone-state {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin: 8px 0 4px;
  transition: opacity 0.15s;
}
.tiles-region {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.line.placeholder {
  margin: 0;
}
.stale {
  opacity: 0.45;
  pointer-events: none;
}
.alerts,
.others {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.top {
  display: flex;
  align-items: stretch;
  gap: 8px;
}
.top .banner {
  flex: 1;
  min-width: 0;
}
/* « +N » : cible ≥ 48 px, chevron vers le bas replié, vers le haut déplié. */
.more-alerts {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 2px;
  min-width: var(--tap);
  min-height: var(--tap);
  padding: 0 8px 0 12px;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
  background: var(--surface);
  color: var(--ink);
  font: inherit;
  font-weight: 900;
  cursor: pointer;
}
.more-alerts .chevron {
  transform: rotate(90deg);
  transition: transform 0.15s;
}
.more-alerts[aria-expanded='true'] .chevron {
  transform: rotate(-90deg);
}
.more-alerts:focus-visible {
  outline: var(--focus-ring);
  outline-offset: var(--focus-offset);
}
.banner {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 10px 14px;
  border-radius: var(--radius-sm);
  color: var(--ink);
}
.banner .text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.banner .icon {
  flex: none;
  margin-top: 1px;
}
.banner.alert .icon {
  color: var(--k-sos-ink, var(--sos));
}
.banner.warn .icon {
  color: var(--warning-ink);
}
.banner.alert {
  background: color-mix(in srgb, var(--sos) 14%, var(--surface-card));
  box-shadow: inset 4px 0 0 var(--sos);
}
.banner.warn {
  background: var(--tint-butter);
  box-shadow: inset 4px 0 0 var(--accent-yellow);
}
.since,
.seen,
.unavailable,
.model {
  color: var(--ink-soft);
  font-size: 0.9rem;
  font-weight: 700;
}
.seen,
.unavailable,
.model {
  margin: 0;
}
.device {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.lit {
  position: absolute;
  inset: -4px;
  border-radius: var(--radius-sm);
  background: var(--call);
  opacity: 0;
  pointer-events: none;
  animation: status-lit var(--duree-progression) var(--courbe-sortie);
}
@keyframes status-lit {
  from { opacity: 0.22; }
}
/* Ligne d'état : valeurs, puis l'âge du relevé dessous ; même hauteur que la réserve du premier
   chargement (deux lignes) : la carte ne saute pas. */
.line {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  min-height: 52px;
}
.items {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 0;
  margin: 0;
}
.item + .item::before {
  content: '·';
  margin: 0 8px;
  color: var(--ink-mute);
  font-weight: 700;
}
.item dd {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin: 0;
  line-height: 24px;
  color: var(--ink-soft);
  font-size: 0.92rem;
  font-weight: 700;
  white-space: nowrap;
}
.item .icon {
  flex: none;
  color: var(--ink-mute);
}
.battery-icon {
  position: relative;
  display: inline-flex;
  align-items: center;
}
.battery-icon .level {
  color: var(--call);
}
.bolt {
  position: absolute;
  left: 4px;
  /* Encre foncée : lisible sur le niveau vert comme sur le fond clair. */
  color: var(--warning-ink);
}
/* Relevé inconnu : icône estompée (le texte dit « Inconnu »). */
.icon.unknown,
.battery-icon.unknown .icon {
  opacity: 0.4;
}
/* En défaut : valeur en rouge, encadrée (jamais la couleur seule : « en défaut » est lu). */
.item.low dd {
  padding: 1px 8px;
  border-radius: var(--radius-pill);
  box-shadow: inset 0 0 0 1.5px var(--sos);
  color: var(--sos-deep);
  font-weight: 800;
}
.item.low .icon,
.item.low .battery-icon .level {
  color: var(--k-sos-ink, var(--sos));
}
.at {
  line-height: 18px;
  color: var(--ink-mute);
  font-size: 0.85rem;
  font-weight: 700;
  white-space: nowrap;
}
.at.old {
  color: var(--warning-ink);
}
/* Âge du relevé et « Actualiser » sur une ligne ; le bouton garde une cible de 48 px sans
   agrandir la ligne (marges négatives). */
.meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0 12px;
}
.refresh {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: var(--tap);
  /* 48 px − 2 × 15 = 18 px : la hauteur de la ligne « relevé … », la carte ne bouge pas. */
  margin: -15px 0;
  padding: 0 4px;
  border: 0;
  background: transparent;
  color: var(--accent-blue);
  font: inherit;
  font-size: 0.85rem;
  font-weight: 800;
  cursor: pointer;
}
.refresh:disabled {
  color: var(--ink-mute);
  cursor: default;
}
.refresh:focus-visible {
  outline: var(--focus-ring);
  outline-offset: 2px;
  border-radius: var(--radius-sm);
}
.spin {
  animation: refresh-spin 0.9s linear infinite;
}
@keyframes refresh-spin {
  to { transform: rotate(360deg); }
}
@media (prefers-reduced-motion: reduce) {
  .spin { animation: none; }
}
.refresh-note {
  margin: 0;
  color: var(--warning-ink);
  font-size: 0.85rem;
  font-weight: 700;
}
.boxed .tiles-region {
  box-sizing: border-box;
  padding: 6px var(--space-3);
  border: 1.5px dashed var(--border-strong);
  border-radius: var(--radius-sm);
}
.box-label {
  display: none;
  margin-right: var(--space-2);
  font-weight: 800;
}
/* Téléphone : encadré seul (place comptée à 360 × 640) ; ordinateur : libellé « Dernier état connu »
   et hauteur fixe pendant le chargement. */
@media (min-width: 1024px) {
  .box-label {
    display: inline;
  }
  .boxed .tiles-region {
    min-height: 84px;
  }
  .boxed .line {
    flex-direction: row;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2) var(--space-4);
    min-height: 0;
  }
  .boxed .meta {
    margin-left: auto;
  }
}
.tile.item::before {
  content: none !important;
  display: none !important;
}
.tiles {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--space-2);
  margin: 0;
}
.tile {
  display: grid;
  align-content: start;
  gap: 2px;
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--accent) 8%, var(--surface));
}
.tile dt,
.tile > span:first-child {
  font-size: var(--fs-small);
  font-weight: 700;
}
.tile-value {
  font-size: 1.05rem;
}
.tiles-meta {
  margin-top: var(--space-1);
}
.refresh.ghost {
  visibility: hidden;
}
.tile dd {
  margin: 0;
  font-size: 1.05rem;
  font-weight: 900;
  color: var(--accent-deep);
}
.tile.low dd {
  color: var(--sos-deep);
}
.gauge {
  display: block;
  height: 6px;
  margin-top: 4px;
  border-radius: 999px;
  background: var(--border);
  overflow: hidden;
}
.gauge span {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--accent);
}
.bars {
  display: flex;
  align-items: flex-end;
  gap: 3px;
  height: 6px;
  margin-top: 4px;
}
.bars span {
  width: 6px;
  border-radius: 1px;
  background: var(--border);
}
.bars span:nth-child(1) { height: 3px; }
.bars span:nth-child(2) { height: 4px; }
.bars span:nth-child(3) { height: 5px; }
.bars span:nth-child(4) { height: 6px; }
.bars span.on {
  background: var(--accent);
}
.offline-box {
  display: grid;
  gap: var(--space-2);
  padding: var(--space-3) var(--space-4);
  border-radius: var(--radius-sm);
  background: var(--surface-muted);
}
.offline-title {
  margin: 0;
  color: var(--text-soft);
  font-size: var(--fs-small);
  font-weight: 800;
}
.offline-box .items {
  color: var(--text-soft);
}
.retry {
  display: inline-flex;
  align-items: center;
  justify-self: start;
  gap: var(--space-2);
  min-height: var(--tap);
  padding: 0 var(--space-4);
  border: 1.5px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--surface);
  color: var(--accent-deep);
  font: inherit;
  font-weight: 800;
  cursor: pointer;
}
.retry :deep(svg) {
  color: var(--accent-deep) !important;
}
.retry:focus-visible {
  outline: var(--focus-ring);
}
</style>
