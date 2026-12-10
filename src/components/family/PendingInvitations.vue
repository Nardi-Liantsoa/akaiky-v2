<script setup lang="ts">
import AppIcon from '../ui/AppIcon.vue'
import { onMounted, ref, watch } from 'vue'
import { cancelInvitation, listInvitations, type Invitation } from '../../api/families'
import { locale, useT } from '../../composables/useT'
import { familyErrorText } from '../../lib/familyErrors'
import { formatDay } from '../../lib/format'
import AppButton from '../ui/AppButton.vue'

const props = defineProps<{ refresh: number }>()
const emit = defineEmits<{ changed: [] }>()
const t = useT()
const items = ref<Invitation[]>([])
const busy = ref(false)
const error = ref('')

// Seule la réponse du dernier chargement lancé est appliquée.
let generation = 0
async function load() {
  const mine = ++generation
  error.value = ''
  try {
    const list = await listInvitations()
    if (mine === generation) items.value = list
  } catch (e) {
    if (mine === generation) error.value = familyErrorText(e, t.value)
  }
}
async function cancel(id: string) {
  if (busy.value) return
  busy.value = true
  let failure: unknown = null
  try { await cancelInvitation(id) } catch (e) { failure = e }
  await load()
  // Message posé après le rechargement, qui efface l'erreur précédente.
  if (failure) error.value = familyErrorText(failure, t.value)
  else emit('changed')
  busy.value = false
}

onMounted(load)
watch(() => props.refresh, load)
</script>

<template>
  <!-- Invitations en attente (PDF page 30) : icône courrier, adresse, rôle et échéance, « Annuler » bordé. -->
  <section v-if="items.length || error">
    <h2 class="kicker">{{ items.length ? t.family.pendingKicker(items.length) : t.family.pendingTitle }}</h2>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <ul v-if="items.length" class="card list">
      <li v-for="i in items" :key="i.id">
        <span class="mail" aria-hidden="true"><AppIcon name="mail" :size="20" /></span>
        <span class="who">
          <span class="email" data-selectable>{{ i.email }}</span>
          <span class="meta">{{ t.family.roles[i.role] }} · {{ t.family.expires(formatDay(i.expiresAt, locale)) }}</span>
        </span>
        <AppButton variant="ghost" small :disabled="busy" :aria-label="`${t.family.cancelInvite} ${i.email}`" @click="cancel(i.id)">{{ t.family.cancelInvite }}</AppButton>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.kicker {
  margin: var(--space-4) 0 var(--space-2) var(--space-1);
  color: var(--text-soft);
  font-size: var(--fs-small);
  font-weight: 900;
  letter-spacing: 0.05em;
  text-transform: uppercase;
}
.list {
  list-style: none;
  margin: 0;
  padding: var(--space-1) var(--space-4);
}
.list li {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  min-height: 64px;
}
.list li + li {
  border-top: 1px solid var(--border);
}
.mail {
  display: grid;
  flex: none;
  place-items: center;
  width: 40px;
  height: 40px;
  border-radius: 12px;
  background: var(--surface-muted);
  color: var(--text-soft);
}
.who {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}
.email {
  font-weight: 800;
  overflow-wrap: anywhere;
}
.meta {
  color: var(--text-soft);
  font-size: var(--fs-small);
}
.error {
  color: var(--danger);
  font-weight: 700;
}
</style>
