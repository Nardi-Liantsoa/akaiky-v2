<script setup lang="ts">
import { ref } from 'vue'
import AppIcon from '../ui/AppIcon.vue'
import ChildSheet from './ChildSheet.vue'
import { useT } from '../../composables/useT'

// Maquette NAR-327 : aide « Ça ne marche pas ? », ouverte depuis chaque étape du parcours de
// protection complète. Feuille du bas commune (Teleport, pile des feuilles) ; une question ouverte
// à la fois, la première d'emblée (le blocage le plus fréquent).
defineProps<{ opener?: HTMLElement | null }>()
const emit = defineEmits<{ close: [] }>()
const t = useT()
const open = ref<number | null>(0)
const toggle = (i: number) => { open.value = open.value === i ? null : i }
</script>

<template>
  <ChildSheet :title="t.pairing.help.title" :opener="opener" @close="emit('close')">
    <ul class="faq">
      <li v-for="(it, i) in t.pairing.help.items" :key="i">
        <button :id="`pairing-help-q${i}`" type="button" class="q" :aria-expanded="open === i" :aria-controls="`pairing-help-a${i}`" @click="toggle(i)">
          {{ it.q }}<AppIcon name="chevron-right" :size="18" class="chev" :class="{ up: open === i }" />
        </button>
        <p v-show="open === i" :id="`pairing-help-a${i}`" class="a">{{ it.a }}</p>
      </li>
    </ul>
    <p class="stuck">{{ t.pairing.help.stuck }}</p>
  </ChildSheet>
</template>

<style scoped>
.faq {
  margin: 0;
  padding: 0;
  list-style: none;
}
.faq li {
  border-bottom: 1px solid var(--k-line, #efebe4);
}
.q {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
  min-height: 52px;
  padding: 6px 0;
  border: 0;
  background: none;
  color: var(--ink);
  font: inherit;
  font-weight: 800;
  text-align: left;
  cursor: pointer;
}
.chev {
  flex: none;
  transition: transform var(--duree-petit, 0.2s);
}
.chev.up {
  transform: rotate(90deg);
}
.a {
  margin: 0 0 12px;
  color: var(--text-soft);
  line-height: 1.45;
}
.stuck {
  margin: 16px 0 0;
  padding: 12px 14px;
  border-radius: 18px;
  background: var(--tint-butter);
  color: var(--warning-ink, #5c3d00);
  font-size: 14px;
  line-height: 1.4;
}
</style>
