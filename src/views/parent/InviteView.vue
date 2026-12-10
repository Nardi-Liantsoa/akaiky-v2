<script setup lang="ts">
import { onMounted, watch } from 'vue'
import { useRouter } from 'vue-router'
import InviteForm from '../../components/family/InviteForm.vue'
import LoadError from '../../components/family/LoadError.vue'
import PageHeader from '../../components/ui/PageHeader.vue'
import StatusBlock from '../../components/ui/StatusBlock.vue'
import { useT } from '../../composables/useT'
import { canManage, family, loadFamily } from '../../store/family'
import { flash } from '../../store/flash'

// « Inviter un proche » en page (refonte NAR-268, PDF page 31), réservée aux gestionnaires (le serveur
// le vérifie aussi). Invitation partie : retour à Famille, qui l'annonce et la montre en attente.
const t = useT()
const router = useRouter()
onMounted(() => { void loadFamily() })
watch(() => [family.status, family.data?.role] as const, ([s]) => { if (s === 'ready' && !canManage()) void router.replace({ name: 'famille' }) }, { immediate: true })
async function sent(email: string) {
  flash.value = t.value.family.invited(email)
  await router.push({ name: 'famille' })
}
</script>

<template>
  <section>
    <PageHeader :back="{ name: 'famille' }" :back-label="t.family.backLabel" :title="t.family.inviteTitle" :subtitle="family.data?.name" />
    <LoadError v-if="family.status === 'error'" />
    <StatusBlock v-else-if="family.status !== 'ready'" state="loading" fill />
    <InviteForm v-else @sent="sent" />
  </section>
</template>
