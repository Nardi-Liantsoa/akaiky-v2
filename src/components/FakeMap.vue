<script setup lang="ts">
// Fond de carte fictif (retours utilisateur du 11/12/2026) : rues, parc et plan d'eau dessinés, sans aucun lieu
// réel, quand la vraie carte n'est pas là (pas de position, hors de Madagascar où il n'y a pas de tuiles, WebGL2
// absent, fichier de tuiles manquant). Marqueur au centre avec un écho : épingle (dernière position connue, ou SOS)
// ou point (position récente), ou aucun. Décoratif : la position est toujours dite en texte à côté.
defineProps<{ marker: 'pin' | 'dot' | 'none', tone?: 'ok' | 'offline' | 'sos' }>()
</script>

<template>
  <svg class="fake-map" :class="tone ?? 'ok'" viewBox="0 0 360 200" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <rect width="360" height="200" class="land" />
    <rect x="28" y="120" width="92" height="40" rx="8" class="water" />
    <rect x="248" y="14" width="74" height="50" rx="8" class="park" />
    <path d="M0 96 L360 52" class="road" />
    <path d="M168 0 L132 200" class="road" />
    <path d="M226 0 L196 200" class="road thin" />
    <template v-if="marker === 'pin'">
      <circle cx="180" cy="106" r="14" class="echo" /><circle cx="180" cy="106" r="14" class="echo late" />
      <path d="M180 114 C170 102 166 96 166 90 a14 14 0 0 1 28 0 c0 6 -4 12 -14 24 z" class="pin" />
      <circle cx="180" cy="90" r="5" class="pin-dot" />
    </template>
    <template v-else-if="marker === 'dot'">
      <circle cx="180" cy="100" r="14" class="echo" /><circle cx="180" cy="100" r="14" class="echo late" />
      <circle cx="180" cy="100" r="8" class="pin-dot" />
      <circle cx="180" cy="100" r="5" class="pin" />
    </template>
  </svg>
</template>

<style scoped>
.fake-map {
  display: block;
  width: 100%;
  height: 100%;
  --mark: var(--call);
}
.fake-map.offline {
  --mark: var(--accent-orange-deep);
}
.fake-map.sos {
  --mark: var(--sos);
}
.land {
  fill: color-mix(in srgb, var(--accent) 10%, var(--surface));
}
.water {
  fill: color-mix(in srgb, var(--icon-call, #4a78c2) 22%, var(--surface));
}
.park {
  fill: color-mix(in srgb, var(--accent) 22%, var(--surface));
}
.road {
  fill: none;
  stroke: var(--surface);
  stroke-width: 12;
}
.road.thin {
  stroke-width: 7;
}
.pin {
  fill: var(--mark);
}
.pin-dot {
  fill: var(--surface);
}
.echo {
  fill: color-mix(in srgb, var(--mark) 30%, transparent);
  transform-box: fill-box;
  transform-origin: center;
  animation: map-echo 2.4s ease-out infinite;
}
.echo.late {
  animation-delay: 1.2s;
}
@keyframes map-echo {
  from { transform: scale(1); opacity: 0.8; }
  to { transform: scale(3); opacity: 0; }
}
@media (prefers-reduced-motion: reduce) {
  .echo {
    animation: none;
    opacity: 0;
  }
}
</style>
