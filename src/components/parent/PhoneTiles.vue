<script setup lang="ts">
import { computed } from 'vue'
import AppIcon from '../ui/AppIcon.vue'
import type { IconName } from '../ui/icons'
import type { DeviceStatusInfo, PhoneEvent } from '../../api/devices'
import { locale, useT } from '../../composables/useT'
import { formatClock } from '../../lib/format'
import { airplaneState, batteryState, formatBytes, netTile, storageLevel, storageUsed } from '../../lib/phoneState'

// Six tuiles de « Son téléphone » (NAR-313, maquettes du 11/12/2026) : batterie (quatre états), Wi-Fi ou
// données mobiles, carte SIM et opérateur, sonnerie, mode avion, stockage. Rouge : ce qui empêche de le
// joindre ; ambre : à surveiller. Coque antérieure (relevés détaillés inconnus) : les trois premières
// seulement, comme avant ; jamais un faux état. Jamais le nom du Wi-Fi ni l'usage des applications.
const props = defineProps<{ status: DeviceStatusInfo | null, events: PhoneEvent[] }>()
const t = useT()
const d = computed(() => t.value.phoneDetail)

type Tone = 'plain' | 'bad' | 'warn'
interface Tile { key: string, icon: IconName, iconClass?: string, title: string, sub: string, tone: Tone, bar?: number }

const battery = computed(() => {
  const s = props.status
  const state = batteryState(s)
  const pct = s?.batteryPct ?? null
  const b = d.value.battery
  const plugged = s?.chargingSource ? b.plugged(b.sources[s.chargingSource]) : b.pluggedAny
  const text = {
    unknown: [b.normal, b.unknownSub], full: [b.full, b.fullSub], charging: [b.charging, plugged], normal: [b.normal, b.normalSub], low: [b.low, b.lowSub]
  }[state]
  return { state, pct, title: text[0], sub: text[1] }
})

const tiles = computed<Tile[]>(() => {
  const s = props.status
  const out: Tile[] = []
  const net = netTile(s?.network, props.events)
  const q = s?.wifiQuality
  if (net === 'wifi') out.push({ key: 'net', icon: 'wifi', iconClass: 'wifi', title: d.value.wifi, sub: q ? d.value.wifiQuality[q] : d.value.connected, tone: 'plain' })
  else if (net === 'wifiCut') out.push({ key: 'net', icon: 'wifi-off', title: d.value.wifiCut, sub: d.value.mobileData, tone: 'bad' })
  else if (net === 'mobile') out.push({ key: 'net', icon: 'signal', title: d.value.mobileData, sub: s?.mobileGen ?? d.value.connected, tone: 'plain' })
  else if (net === 'none') out.push({ key: 'net', icon: 'signal-off', title: d.value.noNetwork, sub: d.value.noNetworkSub, tone: 'bad' })
  else out.push({ key: 'net', icon: 'signal', title: d.value.network, sub: d.value.unknown, tone: 'plain' })

  const sim = s?.simState ?? 'unknown'
  if (sim === 'absent') {
    const since = s?.alerts.find((a) => a.kind === 'sim_absent')?.openedAt
    out.push({ key: 'sim', icon: 'sim-off', title: d.value.simRemoved, sub: since ? d.value.since(formatClock(new Date(since))) : d.value.unknown, tone: 'bad' })
  } else if (sim === 'locked') {
    out.push({ key: 'sim', icon: 'sim', title: d.value.simLocked, sub: d.value.simLockedSub, tone: 'warn' })
  } else if (sim === 'ready') {
    const radio = [s?.mobileGen, typeof s?.signalBars === 'number' ? d.value.bars(s.signalBars) : null].filter(Boolean).join(' · ')
    out.push(s?.carrier
      ? { key: 'sim', icon: 'sim', iconClass: 'sim', title: s.carrier, sub: radio || d.value.simOk, tone: 'plain' }
      : { key: 'sim', icon: 'sim', iconClass: 'sim', title: d.value.simOk, sub: radio || d.value.connected, tone: 'plain' })
  } else {
    out.push({ key: 'sim', icon: 'sim', title: d.value.simUnknown, sub: d.value.unknown, tone: 'plain' })
  }

  const r = d.value.ringer
  if (s?.ringerMode === 'silent') out.push({ key: 'ringer', icon: 'volume-off', title: r.silent, sub: r.silentSub, tone: 'bad' })
  else if (s?.ringerMode === 'vibrate') out.push({ key: 'ringer', icon: 'vibrate', title: r.vibrate, sub: r.vibrateSub, tone: 'warn' })
  else if (s?.ringerMode === 'normal') out.push({ key: 'ringer', icon: 'volume', title: r.normal, sub: r.normalSub, tone: 'plain' })

  const a = airplaneState(s)
  const av = d.value.airplane
  if (a === 'off') out.push({ key: 'airplane', icon: 'plane-off', title: av.title, sub: av.off, tone: 'plain' })
  else if (a === 'on') {
    const since = s?.airplaneSince
    out.push({ key: 'airplane', icon: 'plane', title: av.title, sub: since ? d.value.since(formatClock(new Date(since))) : d.value.unknown, tone: 'bad' })
  } else if (a === 'onWifi') out.push({ key: 'airplane', icon: 'plane', title: av.onWifi, sub: av.onWifiSub, tone: 'warn' })

  const free = s?.storageFreeBytes
  const total = s?.storageTotalBytes
  const level = storageLevel(free, total)
  if (level && typeof free === 'number' && typeof total === 'number') {
    const size = formatBytes(free, d.value.storage, locale.value)
    const st = d.value.storage
    if (level === 'ok') out.push({ key: 'storage', icon: 'storage', title: st.title, sub: st.free(size), tone: 'plain' })
    else if (level === 'almost') out.push({ key: 'storage', icon: 'storage', title: st.almost, sub: st.free(size), tone: 'warn', bar: storageUsed(free, total) })
    else out.push({ key: 'storage', icon: 'storage-full', title: st.full, sub: st.free(size), tone: 'bad', bar: storageUsed(free, total) })
  }
  return out
})

const C = 2 * Math.PI * 18
</script>

<template>
  <ul class="tiles" :aria-label="d.tiles">
    <li class="tile" :class="{ bad: battery.state === 'low' }" data-tile="battery" :data-state="battery.state">
      <span v-if="battery.state === 'full'" class="badge ok" aria-hidden="true"><AppIcon name="check" :size="16" /></span>
      <span v-else-if="battery.state === 'charging'" class="badge bolt" aria-hidden="true"><AppIcon name="bolt" :size="15" /></span>
      <svg class="ring" width="58" height="58" viewBox="0 0 44 44" aria-hidden="true">
        <circle cx="22" cy="22" r="18" class="ring-bg" />
        <circle cx="22" cy="22" r="18" class="ring-fg" :stroke-dasharray="`${((battery.pct ?? 0) / 100) * C} ${C}`" transform="rotate(-90 22 22)" />
        <text x="22" y="26" text-anchor="middle">{{ battery.pct === null ? '?' : battery.pct }}</text>
      </svg>
      <strong>{{ battery.title }}</strong>
      <span class="sub">{{ battery.sub }}</span>
    </li>
    <li v-for="tile in tiles" :key="tile.key" class="tile" :class="tile.tone" :data-tile="tile.key">
      <span class="ic" :class="tile.tone === 'plain' ? tile.iconClass : undefined" aria-hidden="true"><AppIcon :name="tile.icon" :size="34" /></span>
      <strong>{{ tile.title }}</strong>
      <span class="sub">{{ tile.sub }}</span>
      <span v-if="tile.bar !== undefined" class="bar" aria-hidden="true"><span :style="{ transform: `scaleX(${tile.bar})` }" /></span>
    </li>
  </ul>
</template>

<style scoped>
.tiles {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.tile {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  min-width: 0;
  padding: 14px 6px 12px;
  border: 2px solid transparent;
  border-radius: 18px;
  background: var(--surface);
  text-align: center;
}
.tile strong {
  max-width: 100%;
  overflow-wrap: anywhere;
  font-size: 15px;
  font-weight: 900;
  line-height: 1.2;
}
.sub {
  color: var(--k-soft, #464a55);
  font-size: 13px;
  font-weight: 700;
  line-height: 1.25;
  overflow-wrap: anywhere;
}
.tile.bad {
  border-color: color-mix(in srgb, var(--k-red-ink, #c2412c) 35%, transparent);
  background: var(--k-red-soft, #fbe7e1);
}
.tile.bad strong,
.tile.bad .sub,
.tile.bad .ic {
  color: var(--k-red-deep-ink, #a3261b);
}
.tile.warn {
  border-color: color-mix(in srgb, var(--k-gold-ink, #b8740f) 30%, transparent);
  background: var(--k-butter, #fbf1dc);
}
.tile.warn strong,
.tile.warn .sub,
.tile.warn .ic {
  color: var(--k-gold-ink, #8a5a00);
}
.ic {
  display: grid;
  place-items: center;
  height: 58px;
  color: var(--k-soft, #464a55);
}
.ic.wifi {
  color: var(--accent-blue, #3d80d1);
}
.ic.sim {
  color: var(--accent-violet, #7b5ccc);
}
.ic :deep(svg) {
  color: inherit !important;
}
.badge {
  position: absolute;
  top: 8px;
  right: 8px;
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  border-radius: 50%;
}
.badge.ok {
  background: #3d8f63;
  color: #fff;
}
.badge.bolt {
  background: var(--k-green-soft, #e3f2e8);
  color: var(--k-green-ink, #206b4a);
}
.badge :deep(svg) {
  color: inherit !important;
}
.ring-bg {
  fill: none;
  stroke: var(--k-empty, #efede6);
  stroke-width: 5;
}
.ring-fg {
  fill: none;
  stroke: #3d8f63;
  stroke-width: 5;
  stroke-linecap: round;
}
.bad .ring-fg {
  stroke: var(--k-red-ink, #c2412c);
}
.ring text {
  fill: var(--k-ink, #1f2330);
  font-size: 12px;
  font-weight: 900;
}
.bad .ring text {
  fill: var(--k-red-deep-ink, #a3261b);
}
.bar {
  display: block;
  width: 86%;
  height: 7px;
  margin-top: 6px;
  border-radius: 999px;
  background: color-mix(in srgb, currentColor 12%, transparent);
  overflow: hidden;
}
.bar span {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: currentColor;
  transform-origin: left;
}
.warn .bar {
  color: var(--k-gold-ink, #b8740f);
}
.bad .bar {
  color: var(--k-red-ink, #c2412c);
}
</style>
