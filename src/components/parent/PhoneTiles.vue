<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import AppIcon from '../ui/AppIcon.vue'
import PhoneTile from './PhoneTile.vue'
import type { PhoneTileData } from './phoneTile'
import { useT } from '../../composables/useT'

// Tuiles de « Son téléphone », construites par `usePhoneTiles` (NAR-349) et seulement affichées ici.
// NAR-329 : ce qui n'est pas normal en tête, en pleine taille (rouge puis ambre) ; le reste sur une ligne
// compacte, dépliable (état non gardé). Mêmes règles en protection complète et partielle.
// `fresh` : le téléphone répond en ce moment (ni silence, ni SOS, ni parent hors ligne) ; sinon la ligne compacte
// dit « Dernier relevé », jamais un « Rien à signaler » vert sous un téléphone qui ne répond plus.
const props = defineProps<{ groups: { alerts: PhoneTileData[], calm: PhoneTileData[] }, fresh?: boolean }>()
const t = useT()
const d = computed(() => t.value.phoneDetail)
const groups = computed(() => props.groups)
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
