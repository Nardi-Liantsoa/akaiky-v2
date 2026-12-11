<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { contacts } from '../../store/contacts'
import { setSosSiren, type Child } from '../../api/children'
import { afterSave } from '../../composables/useConfigSync'
import { useT } from '../../composables/useT'
import { errorText } from '../../lib/errors'
import { children, upsertChild } from '../../store/children'
import { canManage } from '../../store/family'
import SectionCard from '../ui/SectionCard.vue'
import { accentToken, initial } from '../../lib/avatar'

// Réglages du SOS (NAR-151) : sirène sur le téléphone de l'enfant pendant un SOS.
// Interrupteur anticipé (canvas, animation 6, NAR-310) : la pastille bouge tout de suite (aria-checked
// compris), puis revient si le serveur refuse ; le message d'erreur s'affiche comme avant.
// Un contact (member) ne voit que l'état.
const props = defineProps<{ child: Child }>()
const t = useT()
const busy = ref(false)
const error = ref('')
const optimistic = ref<boolean | null>(null)
const sirenOn = computed(() => optimistic.value ?? props.child.sosSiren)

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
// Maquette « Réglages – version vivante » (page 2, NAR-291) : ordre d'appel en avatars numérotés, SMS en pastilles.
const ordered = computed(() => (list.value ? [...list.value.filter(isParent), ...list.value.filter((c) => !isParent(c))] : []))
const smsTo = computed(() => { const l = list.value ?? []; const p = l.filter(isParent); return p.length ? p : l })
const smsText = computed(() => {
  if (!list.value) return contacts.status === 'error' ? t.value.parent.settings.unavailable : t.value.status.loading
  if (!list.value.length) return t.value.sosSettings.noContacts
  const parents = list.value.filter(isParent).length
  return parents ? t.value.sosSettings.smsParents(parents) : t.value.sosSettings.smsAll(list.value.length)
})
// Autre enfant choisi : erreur effacée, interrupteur libre.
watch(() => props.child.id, () => { busy.value = false; error.value = ''; optimistic.value = null })

async function toggle() {
  if (busy.value || !canManage()) return
  const child = props.child
  busy.value = true
  error.value = ''
  optimistic.value = !child.sosSiren
  try {
    const res = await setSosSiren(child.id, !child.sosSiren)
    const current = children.items.find((c) => c.id === child.id)
    if (current) upsertChild({ ...current, sosSiren: res.sosSiren })
    afterSave(child.id)
  } catch (e) {
    if (child.id === props.child.id) error.value = errorText(e, t.value)
  } finally {
    if (child.id === props.child.id) { busy.value = false; optimistic.value = null }
  }
}
</script>

<template>
  <SectionCard id="sos" class="sos" flat tabindex="-1" :title="t.sosSettings.title" :help="t.sosSettings.whatHappens(child.firstName)">
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <!-- Canvas « Akaiky parent, avant / après », board 04 (NAR-296) : le bouton tel que l'enfant le
         voit, puis les quatre étapes d'un SOS reliées. -->
    <section class="hero">
      <span class="sos-btn" aria-hidden="true"><span class="wave" /><span class="wave late" /><span class="sos-label">SOS</span></span>
      <span class="hero-text">
        <strong>{{ t.sosSettings.hero(child.firstName) }}</strong>
        <span>{{ t.sosSettings.heroSub(child.firstName) }}</span>
      </span>
    </section>
    <ol class="steps" :aria-label="t.sosSettings.stepsLabel(child.firstName)">
      <li class="step">
        <span class="num" aria-hidden="true">1</span>
        <span class="step-body">
          <span class="step-head">
            <strong id="siren-label" class="step-title"><span class="visually-hidden">{{ t.sosSettings.siren }} · </span>{{ t.sosSettings.step1 }}</strong>
            <span class="state visually-hidden" :class="{ off: !sirenOn }">{{ sirenOn ? t.sosSettings.on : t.sosSettings.off }}</span>
            <button
              type="button" role="switch" class="siren-switch" :aria-checked="sirenOn" :aria-label="t.sosSettings.siren" aria-describedby="siren-text"
              :disabled="busy || !canManage()" @click="toggle"
            ><span class="track"><span class="knob" /></span></button>
          </span>
          <span class="sub" aria-hidden="true">{{ t.sosSettings.sirenShort }}</span>
          <span id="siren-text" class="visually-hidden">{{ t.sosSettings.sirenText(child.firstName) }}</span>
        </span>
      </li>
      <li class="step">
        <span class="num" aria-hidden="true">2</span>
        <span class="step-body">
          <strong class="step-title">{{ t.sosSettings.step2 }}</strong>
          <span class="chips"><span class="chip net">{{ t.sosSettings.chipNet }}</span><span class="chip sms">{{ t.sosSettings.chipSms }}</span></span>
          <span class="visually-hidden">{{ list && list.length ? `${list.some(isParent) ? t.sosSettings.smsToParents : t.sosSettings.smsToAll} : ${smsTo.map((c) => c.name).join(', ')}` : smsText }}</span>
        </span>
      </li>
      <li class="step">
        <span class="num" aria-hidden="true">3</span>
        <span class="step-body">
          <strong class="step-title">{{ t.sosSettings.step3(child.firstName) }}</strong>
          <ol v-if="ordered.length" class="chain">
            <li v-for="(c, i) in ordered" :key="c.id">
              <span class="c-av" :style="{ background: accentToken(c.avatarColor) }" :title="c.name">{{ initial(c.name) }}</span>
              <span class="visually-hidden">{{ `${i + 1}. ${c.name}` }}</span>
            </li>
          </ol>
          <span class="sub">{{ ordered.length ? t.sosSettings.step3Sub : orderText }}</span>
        </span>
      </li>
      <li class="step last">
        <span class="num" aria-hidden="true">4</span>
        <span class="step-body">
          <strong class="step-title">{{ t.sosSettings.step4 }}</strong>
          <span class="sub">{{ t.sosSettings.step4Sub(child.firstName) }}</span>
        </span>
      </li>
    </ol>
    <RouterLink class="btn change" :to="{ name: 'reglages-contacts' }">{{ t.sosSettings.changeOrder }}</RouterLink>
  </SectionCard>
</template>

<style scoped>
/* Canvas, board 04 (NAR-296). */
.sos :deep(.section-body),
.sos {
  display: grid;
  gap: 14px;
}
.hero {
  display: flex;
  align-items: center;
  gap: 18px;
  padding: 18px;
  border-radius: 24px;
  background: var(--settings-sos);
  color: #fff;
}
.sos-btn {
  position: relative;
  flex: none;
  display: grid;
  place-items: center;
  width: 64px;
  height: 64px;
  border-radius: 50%;
  background: var(--k-card, #fff);
}
.sos-label {
  position: relative;
  color: var(--settings-sos);
  font-weight: 900;
}
/* Ondes du SOS (canvas « Animations », 7) : deux anneaux décalés, en boucle de 2 s. */
.wave {
  position: absolute;
  inset: 0;
  border-radius: 50%;
  border: 3px solid var(--k-card, #fff);
  animation: sos-wave 2s var(--courbe-entree, ease-out) infinite;
}
.wave.late {
  animation-delay: 1s;
}
@keyframes sos-wave {
  0% { transform: scale(1); opacity: 0.6; }
  100% { transform: scale(1.7); opacity: 0; }
}
.hero-text {
  display: grid;
  gap: 4px;
}
.hero-text strong {
  font-size: 1.1rem;
  font-weight: 900;
  line-height: 1.25;
}
.hero-text span {
  font-size: var(--fs-small);
  font-weight: 700;
  opacity: 0.9;
}
.steps {
  margin: 0;
  padding: 16px;
  list-style: none;
  border-radius: 22px;
  background: var(--surface);
}
.step {
  display: grid;
  grid-template-columns: 34px minmax(0, 1fr);
  gap: 12px;
}
.num {
  position: relative;
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border-radius: 50%;
  background: color-mix(in srgb, var(--settings-sos) 12%, var(--surface));
  color: var(--settings-sos);
  font-weight: 900;
}
/* Trait qui relie une étape à la suivante. */
.step:not(.last) .num::after {
  content: '';
  position: absolute;
  top: 38px;
  left: 15px;
  width: 3px;
  height: calc(100% + 40px);
  background: color-mix(in srgb, var(--settings-sos) 25%, var(--surface));
}
.step:not(.last) {
  padding-bottom: 16px;
}
.num.strong {
  background: var(--settings-sos);
  color: #fff;
}
.step-body {
  display: grid;
  gap: 6px;
  min-width: 0;
}
.step-head {
  display: flex;
  align-items: center;
  gap: 8px;
}
.step-title {
  flex: 1 1 auto;
  font-weight: 900;
  line-height: 1.3;
}
.sub {
  color: var(--text-soft);
  font-size: var(--fs-small);
  font-weight: 700;
  line-height: 1.4;
}
.state {
  color: var(--settings-sos);
  font-size: var(--fs-small);
  font-weight: 900;
}
.state.off {
  color: var(--text-soft);
}
.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.chip {
  padding: 4px 10px;
  border-radius: var(--radius-pill);
  font-size: 0.8rem;
  font-weight: 900;
}
.chip.net {
  background: var(--accent-soft);
  color: var(--accent);
}
.chip.sms {
  background: color-mix(in srgb, #e0a526 22%, var(--surface));
  color: #7a5500;
}
.chain {
  display: flex;
  align-items: center;
  margin: 0;
  padding: 0;
  list-style: none;
}
.chain li {
  display: flex;
  align-items: center;
}
.chain li + li::before {
  content: '';
  width: 12px;
  height: 2px;
  background: var(--border-strong);
}
.c-av {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  color: #fff;
  font-size: 0.85rem;
  font-weight: 900;
}
.change {
  width: 100%;
  background: var(--surface-muted);
  color: var(--text);
}
.siren-switch {
  display: grid;
  flex: none;
  place-items: center;
  width: 64px;
  height: 48px;
  padding: 0;
  border: none;
  background: none;
  cursor: pointer;
}
.track {
  position: relative;
  display: block;
  width: 52px;
  height: 32px;
  border-radius: var(--radius-pill);
  background: var(--border-strong);
}
.siren-switch[aria-checked='true'] .track {
  background: var(--settings-sos);
}
.knob {
  position: absolute;
  top: 4px;
  left: 4px;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: var(--k-card, #fff);
  transition: transform var(--duree-tap, 100ms) var(--courbe-entree, ease-out);
}
.siren-switch[aria-checked='true'] .knob {
  transform: translateX(20px);
}
.siren-switch:disabled {
  cursor: default;
  opacity: 0.6;
}
.siren-switch:focus-visible {
  outline: var(--focus-ring);
  outline-offset: 2px;
}
.error {
  margin: 0;
}
</style>
