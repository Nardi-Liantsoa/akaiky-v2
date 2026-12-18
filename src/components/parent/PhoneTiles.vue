<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import AppIcon from '../ui/AppIcon.vue'
import PhoneTile from './PhoneTile.vue'
import type { PhoneTileData } from './phoneTile'
import type { DeviceStatusInfo, PhoneEvent } from '../../api/devices'
import { locale, useT } from '../../composables/useT'
import { formatClock } from '../../lib/format'
import { airplaneState, batteryState, formatBytes, netTile, splitTiles, storageLevel, storageUsed } from '../../lib/phoneState'

// Six tuiles de « Son téléphone » (NAR-313, maquettes du 11/12/2026) : batterie (quatre états), Wi-Fi ou
// données mobiles, carte SIM et opérateur, sonnerie, mode avion, stockage. Rouge : ce qui empêche de le
// joindre ; ambre : à surveiller. Coque antérieure (relevés détaillés inconnus) : les trois premières
// seulement, comme avant ; jamais un faux état. Jamais le nom du Wi-Fi ni l'usage des applications.
// NAR-329 : ce qui n'est pas normal en tête, en pleine taille (rouge puis ambre) ; le reste sur une ligne
// compacte « Tout va bien », dépliable (état non gardé). Mêmes règles en protection complète et partielle.
// `fresh` : le téléphone répond en ce moment (ni silence, ni SOS, ni parent hors ligne) ; sinon la ligne compacte
// dit « Dernier relevé », jamais un « Rien à signaler » vert sous un téléphone qui ne répond plus.
const props = defineProps<{ status: DeviceStatusInfo | null, events: PhoneEvent[], fresh?: boolean }>()
const t = useT()
const d = computed(() => t.value.phoneDetail)

type Tile = PhoneTileData

const battery = computed(() => {
  const s = props.status
  const state = batteryState(s)
  const pct = s?.batteryPct ?? null
  const b = d.value.battery
  const plugged = s?.chargingSource ? b.plugged(b.sources[s.chargingSource]) : b.pluggedAny
  const text = {
    unknown: [b.normal, b.unknownSub], full: [b.full, b.fullSub], charging: [b.charging, plugged], normal: [b.normal, b.normalSub], low: [b.low, b.lowSub]
  }[state]
  return {
    key: 'battery', icon: state === 'charging' || state === 'full' ? 'bolt' : 'battery', title: text[0], sub: text[1],
    short: pct === null ? `${b.normal} · ${b.unknownSub}` : state === 'full' ? b.full : `${pct}\u00a0%`, tone: state === 'low' ? 'bad' : 'plain',
    unknown: state === 'unknown' || undefined, battery: { state, pct }
  } satisfies Tile
})

const tiles = computed<Tile[]>(() => {
  const s = props.status
  const out: Tile[] = [battery.value]
  const net = netTile(s?.network, props.events)
  const q = s?.wifiQuality
  if (net === 'wifi') out.push({ key: 'net', icon: 'wifi', iconClass: 'wifi', title: d.value.wifi, sub: q ? d.value.wifiQuality[q] : d.value.connected, short: q ? `${d.value.wifi} ${d.value.wifiQuality[q]}` : d.value.wifi, tone: 'plain' })
  else if (net === 'wifiCut') out.push({ key: 'net', icon: 'wifi-off', title: d.value.wifiCut, sub: d.value.mobileData, short: d.value.wifiCut, tone: 'bad' })
  else if (net === 'mobile') out.push({ key: 'net', icon: 'signal', title: d.value.mobileData, sub: s?.mobileGen ?? d.value.connected, short: d.value.mobileData, tone: 'plain' })
  else if (net === 'none') out.push({ key: 'net', icon: 'signal-off', title: d.value.noNetwork, sub: d.value.noNetworkSub, short: d.value.noNetwork, tone: 'bad' })
  else out.push({ key: 'net', icon: 'signal', title: d.value.network, sub: d.value.unknown, short: `${d.value.network} · ${d.value.unknown}`, tone: 'plain', unknown: true })

  const sim = s?.simState ?? 'unknown'
  if (sim === 'absent') {
    const since = s?.alerts.find((a) => a.kind === 'sim_absent')?.openedAt
    out.push({ key: 'sim', icon: 'sim-off', title: d.value.simRemoved, sub: since ? d.value.since(formatClock(new Date(since))) : d.value.unknown, short: d.value.simRemoved, tone: 'bad' })
  } else if (sim === 'locked') {
    out.push({ key: 'sim', icon: 'sim', title: d.value.simLocked, sub: d.value.simLockedSub, short: d.value.simLocked, tone: 'warn' })
  } else if (sim === 'ready') {
    const radio = [s?.mobileGen, typeof s?.signalBars === 'number' ? d.value.bars(s.signalBars) : null].filter(Boolean).join(' · ')
    out.push(s?.carrier
      ? { key: 'sim', icon: 'sim', iconClass: 'sim', title: s.carrier, sub: radio || d.value.simOk, short: [s.carrier, s.mobileGen].filter(Boolean).join(' '), tone: 'plain' }
      : { key: 'sim', icon: 'sim', iconClass: 'sim', title: d.value.simOk, sub: radio || d.value.connected, short: d.value.simOk, tone: 'plain' })
  } else {
    out.push({ key: 'sim', icon: 'sim', title: d.value.simUnknown, sub: d.value.unknown, short: d.value.simUnknown, tone: 'plain', unknown: true })
  }

  const r = d.value.ringer
  if (s?.ringerMode === 'silent') out.push({ key: 'ringer', icon: 'volume-off', title: r.silent, sub: r.silentSub, short: r.silent, tone: 'bad' })
  else if (s?.ringerMode === 'vibrate') out.push({ key: 'ringer', icon: 'vibrate', title: r.vibrate, sub: r.vibrateSub, short: r.vibrate, tone: 'warn' })
  else if (s?.ringerMode === 'normal') out.push({ key: 'ringer', icon: 'volume', title: r.normal, sub: r.normalSub, short: r.normal, tone: 'plain' })

  const a = airplaneState(s)
  const av = d.value.airplane
  if (a === 'off') out.push({ key: 'airplane', icon: 'plane-off', title: av.title, sub: av.off, short: d.value.calm.airplaneOff, tone: 'plain' })
  else if (a === 'on') {
    const since = s?.airplaneSince
    out.push({ key: 'airplane', icon: 'plane', title: av.title, sub: since ? d.value.since(formatClock(new Date(since))) : d.value.unknown, short: av.title, tone: 'bad' })
  } else if (a === 'onWifi') out.push({ key: 'airplane', icon: 'plane', title: av.onWifi, sub: av.onWifiSub, short: av.onWifi, tone: 'warn' })

  const free = s?.storageFreeBytes
  const total = s?.storageTotalBytes
  const level = storageLevel(free, total)
  if (level && typeof free === 'number' && typeof total === 'number') {
    const size = formatBytes(free, d.value.storage, locale.value)
    const st = d.value.storage
    if (level === 'ok') out.push({ key: 'storage', icon: 'storage', title: st.title, sub: st.free(size), short: st.free(size), tone: 'plain' })
    else if (level === 'almost') out.push({ key: 'storage', icon: 'storage', title: st.almost, sub: st.free(size), short: st.almost, tone: 'warn', bar: storageUsed(free, total) })
    else out.push({ key: 'storage', icon: 'storage-full', title: st.full, sub: st.free(size), short: st.full, tone: 'bad', bar: storageUsed(free, total) })
  }
  return out
})

const groups = computed(() => splitTiles(tiles.value))
const open = ref(false)
const detailId = useId()
// « Rien à signaler » seulement si le téléphone répond et qu'au moins un relevé normal est connu.
const calmOk = computed(() => props.fresh !== false && groups.value.calm.some((t) => !t.unknown))
const calmTitle = computed(() => (!calmOk.value ? d.value.calm.lastReading : groups.value.alerts.length ? d.value.calm.restOk : d.value.calm.allOk))
</script>

<template>
  <section class="phone-tiles" :aria-label="d.tiles">
    <ul v-if="groups.alerts.length" class="tiles" :style="{ '--cols': Math.min(groups.alerts.length, 3) }">
      <PhoneTile v-for="tile in groups.alerts" :key="tile.key" :tile="tile" />
    </ul>
    <div v-if="groups.calm.length" class="calm">
      <div class="calm-head">
        <span class="calm-title" :class="{ neutral: !calmOk }"><AppIcon v-if="calmOk" name="check" :size="18" />{{ calmTitle }}</span>
        <button type="button" class="calm-toggle" :aria-expanded="open" :aria-controls="detailId" @click="open = !open">
          {{ open ? d.calm.hide : d.calm.show }}<AppIcon :name="open ? 'chevron-up' : 'chevron-down'" :size="18" />
        </button>
      </div>
      <div :id="detailId">
      <ul v-if="!open" class="calm-list">
        <li v-for="tile in groups.calm" :key="tile.key" :data-calm="tile.key">
          <AppIcon :name="tile.icon" :size="18" />{{ tile.short }}
        </li>
      </ul>
      <ul v-else class="tiles">
        <PhoneTile v-for="tile in groups.calm" :key="tile.key" :tile="tile" />
      </ul>
      </div>
    </div>
  </section>
</template>

<style scoped>
.phone-tiles {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.tiles {
  display: grid;
  /* Une ou deux tuiles anormales prennent toute la largeur ; trois par ligne au-delà. */
  grid-template-columns: repeat(var(--cols, 3), minmax(0, 1fr));
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.calm {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 14px;
  border-radius: 18px;
  background: var(--surface);
}
.calm-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.calm-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--k-green-ink, #206b4a);
  font-size: 15px;
  font-weight: 900;
}
.calm-title.neutral {
  color: var(--k-soft, #464a55);
}
.calm-title :deep(svg),
.calm-toggle :deep(svg) {
  color: inherit !important;
}
.calm-toggle {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 48px;
  margin: -12px -8px -12px 0;
  padding: 0 8px;
  border: 0;
  background: none;
  color: var(--k-ink, #1f2330);
  font: inherit;
  font-size: 14px;
  font-weight: 800;
  cursor: pointer;
}
.calm-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 14px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.calm-list li {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--k-soft, #464a55);
  font-size: 14px;
  font-weight: 700;
}
.calm-list li :deep(svg) {
  color: inherit !important;
}
</style>
