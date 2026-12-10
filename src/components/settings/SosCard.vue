<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { contacts } from '../../store/contacts'
import AppIcon from '../ui/AppIcon.vue'
import { setSosSiren, type Child } from '../../api/children'
import { useT } from '../../composables/useT'
import { errorText } from '../../lib/errors'
import { children, upsertChild } from '../../store/children'
import { canManage } from '../../store/family'
import SectionCard from '../ui/SectionCard.vue'
import ToggleSwitch from '../ui/ToggleSwitch.vue'

// Réglages du SOS (NAR-151) : sirène sur le téléphone de l'enfant pendant un SOS.
// Pas d'affichage anticipé : l'interrupteur suit la valeur confirmée par le serveur.
// Un contact (member) ne voit que l'état.
const props = defineProps<{ child: Child }>()
const t = useT()
const busy = ref(false)
const error = ref('')

// Refonte (NAR-267, maquette page 27) : ce que fait un SOS, d'après la liste des contacts (ordre
// d'appel ; SMS aux contacts reliés à un parent, sinon à tous, comme le téléphone, NAR-151).
const list = computed(() => (contacts.childId === props.child.id && contacts.status === 'ready' ? contacts.items : null))
// Ordre de la cascade (sosCascade.ts / SosCascade.kt) : les contacts reliés à un parent d'abord, puis les autres,
// chacun dans l'ordre de la liste.
const isParent = (c: { memberRole: string | null }) => c.memberRole === 'owner' || c.memberRole === 'manager'
const orderText = computed(() => {
  if (!list.value) return contacts.status === 'error' ? t.value.parent.settings.unavailable : t.value.status.loading
  if (!list.value.length) return t.value.sosSettings.noContacts
  return [...list.value.filter(isParent), ...list.value.filter((c) => !isParent(c))].map((c) => c.name).join(' → ')
})
const smsText = computed(() => {
  if (!list.value) return contacts.status === 'error' ? t.value.parent.settings.unavailable : t.value.status.loading
  if (!list.value.length) return t.value.sosSettings.noContacts
  const parents = list.value.filter(isParent).length
  return parents ? t.value.sosSettings.smsParents(parents) : t.value.sosSettings.smsAll(list.value.length)
})
// Autre enfant choisi : erreur effacée, interrupteur libre.
watch(() => props.child.id, () => { busy.value = false; error.value = '' })

async function toggle() {
  if (busy.value || !canManage()) return
  const child = props.child
  busy.value = true
  error.value = ''
  try {
    const res = await setSosSiren(child.id, !child.sosSiren)
    const current = children.items.find((c) => c.id === child.id)
    if (current) upsertChild({ ...current, sosSiren: res.sosSiren })
  } catch (e) {
    if (child.id === props.child.id) error.value = errorText(e, t.value)
  } finally {
    if (child.id === props.child.id) busy.value = false
  }
}
</script>

<template>
  <SectionCard id="sos" class="sos" flat tabindex="-1" :title="t.sosSettings.title">
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <div class="card block">
      <ToggleSwitch
        :model-value="child.sosSiren" :label="t.sosSettings.siren" :description="t.sosSettings.sirenText(child.firstName)"
        :disabled="busy || !canManage()" @update:model-value="toggle"
      />
      <p v-if="!canManage()" class="state">{{ child.sosSiren ? t.sosSettings.on : t.sosSettings.off }}</p>
    </div>
    <ul class="card rows">
      <li>
        <RouterLink class="row" :to="{ name: 'reglages-contacts' }">
          <span class="icon icon-chip" aria-hidden="true"><AppIcon name="users" :size="20" /></span>
          <span class="text"><span class="title">{{ t.sosSettings.order }}</span><span class="sub">{{ orderText }}</span></span>
          <AppIcon class="chevron" name="chevron-right" :size="20" />
        </RouterLink>
      </li>
      <li class="row">
        <span class="icon icon-chip" aria-hidden="true"><AppIcon name="chat" :size="20" /></span>
        <span class="text"><span class="title">{{ t.sosSettings.offline }}</span><span class="sub">{{ smsText }}</span></span>
      </li>
      <li class="row">
        <span class="icon icon-chip" aria-hidden="true"><AppIcon name="pin" :size="20" /></span>
        <span class="text"><span class="title">{{ t.sosSettings.position }}</span><span class="sub">{{ t.sosSettings.positionText }}</span></span>
      </li>
    </ul>
  </SectionCard>
</template>

<style scoped>
/* Maquette page 27 (NAR-267). */
.block {
  padding: var(--space-4);
}
.rows {
  display: flex;
  flex-direction: column;
  margin: var(--space-3) 0 0;
  padding: var(--space-2) var(--space-4);
  list-style: none;
}
.rows li + li {
  border-top: 1px solid var(--border);
}
.row {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  min-height: 64px;
  color: var(--text);
  text-decoration: none;
}
.row:focus-visible {
  outline: var(--focus-ring);
  outline-offset: var(--focus-offset);
}
.icon {
  display: grid;
  flex: none;
  place-items: center;
  width: 40px;
  height: 40px;
  border-radius: 12px;
}
.text {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}
.title {
  font-weight: 800;
}
.sub {
  color: var(--text-soft);
  font-size: var(--fs-small);
  overflow-wrap: anywhere;
}
.chevron {
  flex: none;
  color: var(--text-soft);
}
.state {
  margin: var(--space-2) 0 0;
  color: var(--text-soft);
}
.error {
  color: var(--danger);
  font-weight: 700;
}
</style>
