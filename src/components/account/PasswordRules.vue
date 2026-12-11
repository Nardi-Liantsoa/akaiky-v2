<script setup lang="ts">
import { computed } from 'vue'
import { useT } from '../../composables/useT'

// Règles du mot de passe vérifiées pendant la frappe (refonte NAR-269, PDF page 8) : la longueur (12
// caractères, le reste à taper), puis le conseil d'une phrase facile à retenir (neutre : un conseil, pas
// une règle). Le serveur reste juge (mots de passe courants, adresse dedans). Liée au champ par
// aria-describedby, sans zone d'annonce (pas de relecture à chaque frappe).
const props = defineProps<{ password: string, id?: string }>()
const t = useT()
// Même compte que le serveur (unités UTF-16, server/src/security.js).
const left = computed(() => Math.max(0, 12 - props.password.length))
</script>

<template>
  <!-- Canvas, board 29 (NAR-308) : jauge de 12 segments qui se remplit à chaque lettre ; ton encourageant en jaune,
       vert quand c'est bon ; jamais de rouge avant l'envoi. -->
  <div :id="id" class="gauge-wrap">
    <span class="gauge" aria-hidden="true"><span v-for="n in 12" :key="n" class="g" :class="{ on: n <= 12 - left, done: !left }" /></span>
    <p class="g-text" :class="{ done: !left }">{{ left ? t.auth.stillChars(left) : t.auth.longEnough }}</p>
  </div>
</template>

<style scoped>
.gauge-wrap {
  display: grid;
  gap: 6px;
  margin-top: 8px;
}
.gauge {
  display: grid;
  grid-template-columns: repeat(12, minmax(0, 1fr));
  gap: 3px;
}
.g {
  height: 6px;
  border-radius: 999px;
  background: var(--k-empty, #efede6);
  transition: background var(--duree-petit, 200ms);
}
.g.on {
  background: #e0a526;
}
.g.done {
  background: #2f9e64;
}
.g-text {
  margin: 0;
  color: var(--k-gold-ink, #8a5a00);
  font-size: 13px;
  font-weight: 700;
}
.g-text.done {
  color: var(--k-green-ink, #206b4a);
}
</style>
