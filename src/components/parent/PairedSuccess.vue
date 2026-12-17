<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import type { Child } from '../../api/children'
import { listContacts } from '../../api/contacts'
import { getSchedules } from '../../api/schedules'
import { useT } from '../../composables/useT'
import { colorToken, tintToken } from '../../lib/avatar'
import { selectChild } from '../../store/children'
import AppIcon from '../ui/AppIcon.vue'
import ChildAvatar from './ChildAvatar.vue'

// Téléphone tout juste relié (NAR-311, canvas « Encore plus loin », board G) : un écran à part pour le
// moment fort, puis les trois réglages qui restent en liste à cocher (cochés s'ils sont déjà faits),
// chacun ouvrant sa section de Réglages pour cet enfant ; « Commencer » ouvre le premier qui reste.
// partial (NAR-318, maquette 8) : téléphone relié en protection partielle (mode simple) ; le mode est dit sous le titre
// et « Passer en protection complète » (secondaire, jamais imposé) ouvre la réinitialisation + QR (`fullProtection`).
// simpleNow (NAR-326) : relié par le code scanné, l'assistant reste à faire sur le téléphone avec l'enfant.
const props = defineProps<{ child: Child, partial?: boolean, simpleNow?: boolean }>()
const emit = defineEmits<{ dismiss: [], fullProtection: [] }>()
const t = useT()
const router = useRouter()
const hasContacts = ref<boolean | null>(null)
const hasSchedules = ref<boolean | null>(null)
watch(() => props.child.id, async (id) => {
  hasContacts.value = hasSchedules.value = null
  const [c, s] = await Promise.all([listContacts(id).catch(() => null), getSchedules(id).catch(() => null)])
  if (id !== props.child.id) return
  hasContacts.value = c ? c.contacts.length > 0 : null
  hasSchedules.value = s ? s.length > 0 : null
}, { immediate: true })
const steps = computed(() => [
  { key: 'contacts', label: t.value.homeStates.paired.contacts, route: 'reglages-contacts', done: hasContacts.value === true },
  { key: 'code', label: t.value.homeStates.paired.code, route: 'reglages-code-parent', done: !!props.child.parentCodeSetAt },
  { key: 'schedules', label: t.value.homeStates.paired.schedules, route: 'reglages-plages', done: hasSchedules.value === true }
])
const left = computed(() => steps.value.filter((s) => !s.done).length)
function go(route: string) {
  selectChild(props.child.id)
  void router.push({ name: route })
}
function start() {
  const first = steps.value.find((s) => !s.done)
  if (first) go(first.route)
  else void router.push({ name: 'espace' })
}
</script>

<template>
  <section class="paired" :aria-labelledby="`paired-${child.id}`">
    <div class="hero" :style="{ '--tint': tintToken(child.avatarColor), '--ring': colorToken(child.avatarColor) }">
      <span class="ring" aria-hidden="true">
        <ChildAvatar :name="child.firstName" :color="child.avatarColor" :size="96" />
        <span class="tick"><AppIcon name="check" :size="20" /></span>
      </span>
      <h2 :id="`paired-${child.id}`" class="title" data-fade>{{ t.homeStates.paired.title(child.firstName) }}</h2>
      <p v-if="partial" class="partial" data-testid="partial-badge"><AppIcon name="shield" :size="16" />{{ t.homeStates.paired.partialBadge }}</p>
      <p class="lead">{{ t.homeStates.paired.lead }}</p>
    </div>
    <div class="rest">
      <h3 class="left">{{ t.homeStates.paired.left(left) }}</h3>
      <ul class="steps">
        <li v-for="s in steps" :key="s.key">
          <button type="button" class="step" :class="{ done: s.done }" @click="go(s.route)">
            <span class="box" aria-hidden="true"><AppIcon v-if="s.done" name="check" :size="16" /></span>
            <span class="label">{{ s.label }}</span>
            <span v-if="s.done" class="visually-hidden">{{ ` · ${t.homeStates.paired.done}` }}</span>
            <AppIcon name="chevron-right" :size="18" class="chev" />
          </button>
        </li>
      </ul>
      <section v-if="simpleNow" class="now" :aria-labelledby="`now-${child.id}`">
        <h3 :id="`now-${child.id}`">{{ t.pairing.simple.nowTitle }}</h3>
        <p>{{ t.pairing.simple.now(child.firstName) }}</p>
      </section>
      <button type="button" class="start" @click="start">{{ t.homeStates.paired.start }}</button>
      <button type="button" class="see" @click="emit('dismiss')">{{ t.homeStates.paired.seePhone }}</button>
      <section v-if="partial" class="full" :aria-labelledby="`full-${child.id}`">
        <h3 :id="`full-${child.id}`">{{ t.homeStates.paired.partialTitle }}</h3>
        <p>{{ t.homeStates.paired.partialText }}</p>
        <button type="button" class="full-btn" @click="emit('fullProtection')">{{ t.homeStates.paired.fullButton }}</button>
      </section>
    </div>
  </section>
</template>

<style scoped>
.paired {
  overflow: hidden;
  border-radius: 24px;
  background: var(--surface-page, #f6f3ee);
}
.hero {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
  padding: 40px 20px 28px;
  border-radius: 0 0 32px 32px;
  background: var(--tint);
  text-align: center;
}
.ring {
  position: relative;
  display: inline-flex;
  border-radius: 50%;
  box-shadow: 0 0 0 6px #fff, 0 0 0 12px color-mix(in srgb, var(--ring) 45%, #fff);
}
.tick {
  position: absolute;
  right: -6px;
  bottom: -6px;
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  border-radius: 50%;
  background: #206b4a;
  box-shadow: 0 0 0 4px var(--tint);
  animation: pop var(--duree-feuille, 280ms) var(--courbe-entree, ease-out);
}
.tick :deep(svg) {
  color: #fff !important;
}
@keyframes pop {
  from { transform: scale(0); }
}
.title {
  margin: 0;
  font-size: 25px;
  font-weight: 900;
  line-height: 1.2;
}
.lead {
  margin: 0;
  color: #3c4f7a;
  font-size: 15px;
  font-weight: 700;
}
.rest {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 20px 16px;
}
.left {
  margin: 0;
  font-size: 16px;
  font-weight: 900;
}
.steps {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.step {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  min-height: 52px;
  padding: 12px;
  border: 0;
  border-radius: 16px;
  background: #fff;
  color: #1f2330;
  font: inherit;
  font-size: 15px;
  font-weight: 800;
  text-align: left;
  cursor: pointer;
}
.label {
  flex: 1;
}
.step.done .label {
  color: #5b5f6b;
}
.box {
  display: grid;
  flex: none;
  place-items: center;
  width: 28px;
  height: 28px;
  border: 2px solid #b9b2a6;
  border-radius: 50%;
  box-sizing: border-box;
}
.done .box {
  border-color: #206b4a;
  background: #206b4a;
}
.done .box :deep(svg) {
  color: #fff !important;
}
.chev {
  color: #8f8a80;
}
.start {
  min-height: 54px;
  margin-top: 6px;
  border: 0;
  border-radius: 16px;
  background: #206b4a;
  color: #fff;
  font: inherit;
  font-size: 16px;
  font-weight: 900;
  cursor: pointer;
}
.see {
  align-self: center;
  min-height: 44px;
  padding: 6px 12px;
  border: 0;
  background: none;
  color: #206b4a;
  font: inherit;
  font-size: 14px;
  font-weight: 900;
  cursor: pointer;
}
.partial {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  padding: 4px 12px;
  border-radius: 999px;
  background: var(--k-butter, #fbf1dc);
  color: var(--k-gold-ink, #6b4300);
  font-size: 14px;
  font-weight: 800;
}
.partial :deep(svg) {
  color: inherit !important;
}
.now {
  margin-top: 12px;
  padding: 14px 16px;
  border-radius: 20px;
  background: var(--surface-muted, #efebe4);
}
.now h3 {
  margin: 0 0 4px;
  font-size: 14px;
  font-weight: 900;
}
.now p {
  margin: 0;
  color: var(--k-soft, #464a55);
  font-size: 13px;
  line-height: 1.4;
}
.full {
  display: grid;
  gap: 8px;
  margin-top: 10px;
  padding: 16px;
  border-radius: 20px;
  background: var(--k-card, #fff);
}
.full h3 {
  margin: 0;
  font-size: 16px;
  font-weight: 900;
}
.full p {
  margin: 0;
  color: var(--k-soft, #464a55);
  font-size: 15px;
  line-height: 1.45;
}
.full-btn {
  min-height: 52px;
  margin-top: 4px;
  border: 0;
  border-radius: 999px;
  background: var(--k-soft-fill, #ece6dc);
  color: var(--k-ink, #1f2330);
  font: inherit;
  font-size: 16px;
  font-weight: 900;
  cursor: pointer;
}
.full-btn:focus-visible,
.step:focus-visible,
.start:focus-visible,
.see:focus-visible {
  outline: var(--focus-ring);
  outline-offset: var(--focus-offset);
}
</style>
