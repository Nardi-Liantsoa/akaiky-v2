<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { listInvitations, type Invitation } from '../../api/families'
import AppIcon from '../../components/ui/AppIcon.vue'
import ChildAvatar from '../../components/parent/ChildAvatar.vue'
import { DESKTOP, useMediaQuery } from '../../composables/useMediaQuery'
import { formatDay } from '../../lib/format'
import InviteForm from '../../components/family/InviteForm.vue'
import LoadError from '../../components/family/LoadError.vue'
import PageHeader from '../../components/ui/PageHeader.vue'
import StatusBlock from '../../components/ui/StatusBlock.vue'
import { locale, useT } from '../../composables/useT'
import { canManage, family, loadFamily } from '../../store/family'
import { flash } from '../../store/flash'

// « Inviter un proche » en page (refonte NAR-268, PDF page 31), réservée aux gestionnaires (le serveur
// le vérifie aussi). Invitation partie : retour à Famille, qui l'annonce et la montre en attente.
const t = useT()
const router = useRouter()
const desktop = useMediaQuery(DESKTOP)
// Invitations en attente (carte de droite) : lues pour un gestionnaire seulement ; en échec, la carte n'est pas montrée.
const pending = ref<Invitation[] | null>(null)
onMounted(() => { void loadFamily() })
watch(() => family.status === 'ready' && canManage(), (ok) => { if (ok && !pending.value) void listInvitations().then((r) => { pending.value = r }).catch(() => {}) }, { immediate: true })
watch(() => [family.status, family.data?.role] as const, ([s]) => { if (s === 'ready' && !canManage()) void router.replace({ name: 'famille' }) }, { immediate: true })
async function sent(email: string) {
  flash.value = t.value.family.invited(email)
  await router.push({ name: 'famille' })
}
</script>

<template>
  <section>
    <PageHeader :back="{ name: 'famille' }" :back-label="t.family.backLabel" :title="t.family.inviteTitle" :subtitle="family.data ? t.family.inFamily(family.data.name) : undefined" />
    <LoadError v-if="family.status === 'error'" />
    <StatusBlock v-else-if="family.status !== 'ready'" state="loading" fill />
    <!-- Ordinateur (refonte web NAR-287, page 4) : formulaire en carte ; à droite les invitations en attente et
         les membres. Un seul formulaire, quelle que soit la largeur (rien de perdu au redimensionnement). -->
    <div v-else :class="{ 'inv-cols': desktop }">
      <!-- Canvas, board 22 : la famille, et la place du proche en pointillés. -->
      <div v-if="!desktop && family.data" class="faces" aria-hidden="true">
        <span v-for="m in family.data.members" :key="m.userId" class="face"><ChildAvatar :name="m.name" :color="m.role === 'owner' ? 'orange' : m.role === 'manager' ? 'blue' : 'violet'" :size="54" /></span>
        <span class="face plus">+</span>
      </div>
      <div :class="{ 'card inv-card': desktop }"><InviteForm @sent="sent" /></div>
      <aside v-if="desktop" class="inv-side">
        <section v-if="pending" class="card side-card" aria-labelledby="inv-pending">
          <h2 id="inv-pending">{{ t.family.alreadyPending(pending.length) }}</h2>
          <ul v-if="pending.length">
            <li v-for="i in pending" :key="i.id"><strong data-selectable>{{ i.email }}</strong><span>{{ t.family.roles[i.role] }} · {{ t.family.expires(formatDay(i.expiresAt, locale)) }}</span></li>
          </ul>
          <RouterLink class="side-link" :to="{ name: 'famille' }">{{ t.family.manageInvites }}<AppIcon name="chevron-right" :size="16" /></RouterLink>
        </section>
        <section v-if="family.data" class="card side-card" aria-labelledby="inv-members">
          <h2 id="inv-members">{{ t.family.alreadyMembers(family.data.members.length) }}</h2>
          <p>{{ family.data.members.map((m) => m.name).join(' · ') }}</p>
        </section>
      </aside>
    </div>
  </section>
</template>

<style scoped>
.faces {
  display: flex;
  justify-content: center;
  align-items: center;
  padding: 18px 0 12px;
}
.face {
  display: inline-flex;
  border-radius: 50%;
  box-shadow: 0 0 0 4px var(--bg, var(--k-bg, #f6f3ee));
}
.face + .face {
  margin-left: -10px;
}
.face.plus {
  display: grid;
  place-items: center;
  width: 54px;
  height: 54px;
  border: 3px dashed #8cbfa2;
  background: var(--k-card, #fff);
  color: var(--k-green-ink, #206b4a);
  font-size: 26px;
  font-weight: 900;
  box-sizing: border-box;
}
.inv-cols {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 340px;
  align-items: start;
  gap: var(--space-4);
}
.inv-card {
  padding: var(--space-4) var(--space-5);
}
/* Le formulaire porte ses propres cartes sur téléphone : dans la carte de l'ordinateur, elles s'effacent. */
.inv-card :deep(.card.block) {
  padding: 0;
  box-shadow: none;
}
.inv-card :deep(.form-bar) {
  position: static;
  display: flex;
  justify-content: flex-end;
  padding: var(--space-3) 0 0;
  border-top: 1px solid var(--border);
  background: none;
}
.inv-side {
  display: grid;
  gap: var(--space-4);
}
.side-card {
  padding: var(--space-4);
}
.side-card h2 {
  margin: 0 0 var(--space-2);
}
.side-card ul {
  margin: 0 0 var(--space-2);
  padding: 0;
  list-style: none;
}
.side-card li,
.side-card p {
  display: grid;
  margin: 0;
  color: var(--text-soft);
  font-size: var(--fs-small);
}
.side-card li strong {
  color: var(--text);
}
.side-link {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  color: var(--accent-deep);
  font-weight: 800;
  text-decoration: none;
}
</style>
