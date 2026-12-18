<script setup lang="ts">
import AppIcon from '../ui/AppIcon.vue'
import type { PhoneTileData } from './phoneTile'

// Une tuile pleine taille de « Son téléphone » (NAR-313) : batterie avec son anneau, sinon une icône.
defineProps<{ tile: PhoneTileData }>()
const C = 2 * Math.PI * 18
</script>

<template>
  <li class="tile" :class="tile.tone" :data-tile="tile.key" :data-state="tile.battery?.state">
    <template v-if="tile.battery">
      <span v-if="tile.battery.state === 'full'" class="badge ok" aria-hidden="true"><AppIcon name="check" :size="16" /></span>
      <span v-else-if="tile.battery.state === 'charging'" class="badge bolt" aria-hidden="true"><AppIcon name="bolt" :size="15" /></span>
      <svg class="ring" width="58" height="58" viewBox="0 0 44 44" aria-hidden="true">
        <circle cx="22" cy="22" r="18" class="ring-bg" />
        <circle cx="22" cy="22" r="18" class="ring-fg" :stroke-dasharray="`${((tile.battery.pct ?? 0) / 100) * C} ${C}`" transform="rotate(-90 22 22)" />
        <text x="22" y="26" text-anchor="middle">{{ tile.battery.pct === null ? '?' : tile.battery.pct }}</text>
      </svg>
    </template>
    <span v-else class="ic" :class="tile.tone === 'plain' ? tile.iconClass : undefined" aria-hidden="true"><AppIcon :name="tile.icon" :size="34" /></span>
    <strong>{{ tile.title }}</strong>
    <span class="sub">{{ tile.sub }}</span>
    <span v-if="tile.bar !== undefined" class="bar" aria-hidden="true"><span :style="{ transform: `scaleX(${tile.bar})` }" /></span>
  </li>
</template>

<style scoped>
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
