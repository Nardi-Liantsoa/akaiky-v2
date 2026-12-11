<script setup lang="ts">
import { computed } from 'vue'
import { useT } from '../../composables/useT'
import AppIcon from '../ui/AppIcon.vue'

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
  <ul :id="id" class="rules">
    <li :class="left ? 'ko' : 'ok'"><AppIcon :name="left ? 'cross' : 'check'" :size="16" />{{ t.auth.ruleLength(left) }}</li>
    <li class="tip"><AppIcon name="info" :size="16" />{{ t.auth.ruleTip }}</li>
  </ul>
</template>

<style scoped>
.rules {
  display: grid;
  gap: 2px;
  margin: var(--space-2) 0 0;
  padding: 0;
  list-style: none;
  font-size: var(--fs-small);
  font-weight: 700;
}
.rules li {
  display: flex;
  align-items: center;
  gap: 6px;
}
.ok {
  color: var(--call);
}
.ko {
  color: var(--danger);
}
.tip {
  color: var(--text-soft);
}
</style>
