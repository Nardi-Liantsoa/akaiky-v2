<script setup lang="ts">
import { ref } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { listDevices } from '../../api/devices'
import type { Child } from '../../api/children'
import { useT } from '../../composables/useT'
import { selectChild } from '../../store/children'
import { canManage } from '../../store/family'
import ChildSheet from './ChildSheet.vue'
import AppIcon from '../ui/AppIcon.vue'

// Actions d'un enfant (« ⋯ » de sa carte) : « Où est … ? » pour tout membre si un téléphone est
// relié (NAR-205) ; modifier, téléphone, code parent pour les gestionnaires. Fermé par ×, le
// fond, Échap ou le retour Android (ChildSheet).
// subtitle : état de l'enfant (« En sécurité · vu à 16:19 »), fourni par la carte.
const props = defineProps<{ child: Child, opener?: HTMLElement | null, subtitle?: string }>()
const emit = defineEmits<{ close: [] }>()
const t = useT()
const router = useRouter()
// Modèle du téléphone vu en dernier (maquette page 32 : « Samsung Galaxy A10 · relié ») ; illisible : l'aide générale.
const model = ref<string | null>(null)
if (props.child.phoneLastSeenAt) {
  void listDevices(props.child.id).then((list) => {
    const last = [...list].sort((a, b) => Date.parse(b.lastSeenAt) - Date.parse(a.lastSeenAt))[0]
    model.value = last?.model ?? null
  }).catch(() => {})
}
// Journal de CET enfant (NAR-265) : sélectionné avant d'ouvrir l'onglet.
function openJournal() {
  selectChild(props.child.id)
  emit('close')
}
// Le code parent est dans Réglages, pour l'enfant sélectionné : on le sélectionne d'abord.
async function openParentCode() {
  selectChild(props.child.id)
  emit('close')
  await router.push({ name: 'reglages-code-parent' })
}
</script>

<template>
  <!-- Refonte (NAR-265, maquette page 32) : le prénom en titre, l'état en sous-titre ; Où est,
       Journal, Code parent, Téléphone, Modifier le profil. -->
  <ChildSheet :title="child.firstName" :subtitle="subtitle" :label="t.children.actions(child.firstName)" :opener="opener" @close="emit('close')">
    <nav class="menu">
      <RouterLink v-if="child.phoneLastSeenAt" class="item" :to="{ name: 'position', params: { id: child.id } }" @click="emit('close')"><span class="icon icon-chip" aria-hidden="true"><AppIcon name="pin" :size="20" /></span><span class="text"><span class="label">{{ t.locate.menu(child.firstName) }}</span><span class="hint">{{ t.children.menu.locateHint }}</span></span><AppIcon class="go" name="chevron-right" :size="20" /></RouterLink>
      <RouterLink v-if="child.phoneLastSeenAt" class="item" :to="{ name: 'journal' }" @click="openJournal"><span class="icon icon-chip" aria-hidden="true"><AppIcon name="list" :size="20" /></span><span class="text"><span class="label">{{ t.children.menu.journal(child.firstName) }}</span><span class="hint">{{ t.children.menu.journalHint }}</span></span><AppIcon class="go" name="chevron-right" :size="20" /></RouterLink>
      <template v-if="canManage()">
        <button class="item" type="button" @click="openParentCode"><span class="icon icon-chip" aria-hidden="true"><AppIcon name="lock" :size="20" /></span><span class="text"><span class="label">{{ t.children.parentCode }}</span><span class="hint">{{ t.children.menu.parentCodeHint }}</span></span><AppIcon class="go" name="chevron-right" :size="20" /></button>
        <!-- Sans téléphone relié (même test que la carte, phoneLastSeenAt), la carte offre déjà
             « Relier le téléphone » : pas de doublon ici (NAR-195). -->
        <RouterLink v-if="child.phoneLastSeenAt" class="item" :to="{ name: 'telephone', params: { id: child.id } }" @click="emit('close')"><span class="icon icon-chip" aria-hidden="true"><AppIcon name="smartphone" :size="20" /></span><span class="text"><span class="label">{{ t.children.menu.phone(child.firstName) }}</span><span class="hint">{{ model ? t.children.menu.phoneLinked(model) : t.children.menu.phoneHint }}</span></span><AppIcon class="go" name="chevron-right" :size="20" /></RouterLink>
        <RouterLink class="item" :to="{ name: 'enfant', params: { id: child.id } }" @click="emit('close')"><span class="icon icon-chip" aria-hidden="true"><AppIcon name="edit" :size="20" /></span><span class="text"><span class="label">{{ t.children.menu.edit }}</span><span class="hint">{{ t.children.menu.editHint }}</span></span><AppIcon class="go" name="chevron-right" :size="20" /></RouterLink>
      </template>
    </nav>
  </ChildSheet>
</template>

<style scoped>
.menu {
  display: flex;
  flex-direction: column;
}
.item {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 56px;
  padding: 0 4px;
  border: 0;
  border-bottom: 1px solid var(--border);
  background: none;
  color: var(--text);
  font: inherit;
  font-size: 1.05rem;
  font-weight: 800;
  text-align: left;
  text-decoration: none;
  cursor: pointer;
}
/* Libellé puis ce que fait l'action, en dessous (02/12/2026). */
.text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  padding: 8px 0;
}
.hint {
  color: var(--text-soft);
  font-size: var(--fs-small);
  font-weight: 600;
}
/* Icône de chaque action (02/12/2026), dans une pastille neutre comme celles de la feuille du filtre du journal. */
.icon {
  display: grid;
  flex: none;
  place-items: center;
  width: 36px;
  height: 36px;
  border-radius: 10px;
  background: var(--surface-muted);
  color: var(--text);
}
.item:focus-visible {
  outline: 3px solid var(--accent);
  outline-offset: -3px;
}
/* Flèche à droite (maquette page 32) : la ligne ouvre un écran. */
.text {
  flex: 1;
}
.go {
  flex: none;
  color: var(--text-soft);
}
/* Pas de séparateur sous la dernière ligne. */
.item:last-child {
  border-bottom: 0;
}
</style>
