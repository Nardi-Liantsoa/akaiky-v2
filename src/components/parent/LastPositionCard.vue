<script setup lang="ts">
import { defineAsyncComponent, onBeforeUnmount, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import type { Child } from '../../api/children'
import { getPosition, type ChildPosition } from '../../api/location'
import { locale, useT } from '../../composables/useT'
import { formatClock, formatDay } from '../../lib/format'
import AppIcon from '../ui/AppIcon.vue'
import { inMadagascar } from '../../lib/mapArea'
import FakeMap from '../FakeMap.vue'

// « Où est … ? » sur la carte de l'enfant (maquette « Carte Rasoa », NAR-289) : la dernière position déjà
// relevée (aucune demande au téléphone : elle ne part que depuis l'écran « Où est … ? »), sur un aperçu de la
// carte, puis la date. Sans position : la carte invite à la demander. Toute la carte ouvre l'écran.
const MapView = defineAsyncComponent(() => import('../MapView.vue'))
// offline : épingle orange (dernière position connue) ; sinon point vert (position récente), comme la maquette.
const props = defineProps<{ child: Child, offline?: boolean }>()
const t = useT()
const position = ref<ChildPosition | null>(null)
const mapOff = ref(false)
// Position hors de la zone couverte par les tuiles : carte factice et « pas de carte à cet endroit ».
const noTiles = ref(false)
async function load(id: string) {
  try {
    const r = await getPosition(id)
    if (id === props.child.id) position.value = r.position
  } catch { /* lien seul */ }
}
watch(() => props.child.id, (id) => { position.value = null; void load(id) }, { immediate: true })
const timer = setInterval(() => { if (document.visibilityState === 'visible') void load(props.child.id) }, 60_000)
onBeforeUnmount(() => clearInterval(timer))
const when = (iso: string) => `${formatDay(iso, locale.value)} ${formatClock(new Date(iso))}`
</script>

<template>
  <RouterLink class="where" :to="{ name: 'position', params: { id: child.id } }">
    <div class="map" aria-hidden="true" inert>
      <!-- Fond fictif (retours utilisateur du 11/12/2026) : sans position, hors de Madagascar (pas de tuiles), ou carte indisponible (fichier absent,
           pas de WebGL2), un dessin de rues ; il ne montre aucun lieu réel. Sous la vraie carte pendant son chargement. -->
      <FakeMap class="fake" :marker="position ? (offline ? 'pin' : 'dot') : 'none'" :tone="offline ? 'offline' : 'ok'" />
      <MapView
        v-if="position && !mapOff && inMadagascar(position.lat, position.lng)" class="real" :lat="position.lat" :lng="position.lng" :accuracy-m="position.accuracyM" :name="child.firstName"
        :color="child.avatarColor" :label="t.locate.mapLabel(child.firstName)" @unavailable="mapOff = true" @outside="mapOff = true; noTiles = true"
      />
    </div>
    <span class="text">
      <strong>{{ t.locate.menu(child.firstName) }}</strong>
      <span>{{ position ? t.locate.lastPosition(when(position.recordedAt)) : t.locate.askHint }}</span>
    </span>
    <AppIcon name="chevron-right" :size="20" />
  </RouterLink>
</template>

<style scoped>
.where {
  display: grid;
  grid-template-columns: 1fr auto;
  align-items: center;
  overflow: hidden;
  border-radius: var(--radius-sm);
  background: var(--surface-muted);
  color: var(--text);
  text-decoration: none;
}
.where:focus-visible {
  outline: var(--focus-ring);
  outline-offset: var(--focus-offset);
}
.map {
  position: relative;
  grid-column: 1 / -1;
  height: 130px;
  overflow: hidden;
  pointer-events: none;
}
.fake,
.real {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}
.text {
  display: grid;
  gap: 2px;
  padding: var(--space-3) var(--space-4);
}
.text span {
  color: var(--text-soft);
  font-size: var(--fs-small);
}
.where > :last-child {
  margin-right: var(--space-3);
}
</style>
