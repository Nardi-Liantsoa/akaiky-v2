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
import { accentToken, initial } from '../../lib/avatar'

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
    <!-- Carte rouge de la sirène : interrupteur, texte, trois tuiles. -->
    <section class="siren" :class="{ off: !child.sosSiren }">
      <span class="deco" aria-hidden="true" />
      <div class="siren-head">
        <span class="siren-icon" aria-hidden="true"><AppIcon name="siren" :size="26" /></span>
        <span class="siren-titles">
          <strong id="siren-label">{{ t.sosSettings.siren }}</strong>
          <span>{{ child.sosSiren ? t.sosSettings.on : t.sosSettings.off }}</span>
        </span>
        <button
          type="button" role="switch" class="siren-switch" :aria-checked="child.sosSiren" aria-labelledby="siren-label" aria-describedby="siren-text"
          :disabled="busy || !canManage()" @click="toggle"
        ><span class="track"><span class="knob" /></span></button>
      </div>
      <p id="siren-text" class="siren-text">{{ t.sosSettings.sirenText(child.firstName) }}</p>
      <ul class="tiles">
        <li><AppIcon name="volume" :size="20" />{{ t.sosSettings.loud }}</li>
        <li><AppIcon name="smartphone" :size="20" />{{ t.sosSettings.silent }}</li>
        <li><AppIcon name="clock" :size="20" />{{ t.sosSettings.max2 }}</li>
      </ul>
    </section>
    <!-- Ordre d'appel : avatars numérotés reliés, la page des contacts au toucher. -->
    <RouterLink class="card block link" :to="{ name: 'reglages-contacts' }">
      <span class="block-head">
        <span class="icon lilac" aria-hidden="true"><AppIcon name="users" :size="22" /></span>
        <strong class="block-title">{{ t.sosSettings.order }}</strong>
        <AppIcon class="chevron" name="chevron-right" :size="20" />
      </span>
      <ol v-if="ordered.length" class="order">
        <li v-for="(c, i) in ordered" :key="c.id">
          <span class="o-av" :style="{ background: accentToken(c.avatarColor) }" aria-hidden="true">{{ initial(c.name) }}<span class="o-n">{{ i + 1 }}</span></span>
          <span class="o-name">{{ c.name }}</span>
        </li>
      </ol>
      <span v-else class="sub">{{ orderText }}</span>
    </RouterLink>
    <!-- Sans Internet : SMS aux parents (sinon à tous), en pastilles. -->
    <section class="card block row-block">
      <span class="icon mint" aria-hidden="true"><AppIcon name="chat" :size="22" /></span>
      <span class="block-text">
        <strong class="block-title">{{ t.sosSettings.offline }}</strong>
        <span class="sub">{{ list && list.length ? (list.some(isParent) ? t.sosSettings.smsToParents : t.sosSettings.smsToAll) : smsText }}</span>
        <span v-if="smsTo.length" class="chips"><span v-for="c in smsTo" :key="c.id" class="chip">{{ c.name }}</span></span>
      </span>
    </section>
    <!-- Position : fond de carte, puis en direct ou dans le SMS. -->
    <section class="card block">
      <span class="block-head">
        <span class="icon lilac" aria-hidden="true"><AppIcon name="pin" :size="22" /></span>
        <strong class="block-title">{{ t.sosSettings.position }}</strong>
      </span>
      <!-- Fond de carte de la maquette : îlots, routes, point violet et son halo. -->
      <svg class="map" viewBox="0 0 320 96" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
        <rect width="320" height="96" fill="#e9efe6" />
        <rect x="30" y="8" width="60" height="26" rx="6" fill="#cfe2c8" />
        <rect x="248" y="56" width="56" height="30" rx="6" fill="#d4e3f6" />
        <path d="M0 60 L320 40" stroke="#fff" stroke-width="10" />
        <path d="M236 0 L212 96" stroke="#fff" stroke-width="10" />
        <circle cx="170" cy="48" r="20" fill="rgb(108 75 224 / 16%)" />
        <circle cx="170" cy="48" r="8" fill="#6c4be0" stroke="#fff" stroke-width="3" />
      </svg>
      <div class="pos-tiles">
        <p><strong><span class="d green" aria-hidden="true" />{{ t.sosSettings.live }}</strong><span>{{ t.sosSettings.liveSub }}</span></p>
        <p><strong><span class="d amber" aria-hidden="true" />{{ t.sosSettings.inSms }}</strong><span>{{ t.sosSettings.inSmsSub }}</span></p>
      </div>
    </section>
  </SectionCard>
</template>

<style scoped>
/* Maquette « Réglages – version vivante », page 2 (NAR-291). */
.sos :deep(.section-body),
.sos {
  display: grid;
  gap: 14px;
}
.siren {
  position: relative;
  overflow: hidden;
  display: grid;
  gap: 12px;
  padding: 18px;
  border-radius: 22px;
  background: var(--settings-sos);
  color: #fff;
}
.siren.off {
  background: #8c7b78;
}
.deco {
  position: absolute;
  top: -70px;
  left: -60px;
  width: 180px;
  height: 180px;
  border-radius: 50%;
  background: rgb(255 255 255 / 8%);
}
.siren-head {
  position: relative;
  display: flex;
  align-items: center;
  gap: 14px;
}
.siren-icon {
  display: grid;
  flex: none;
  place-items: center;
  width: 54px;
  height: 54px;
  border-radius: 14px;
  background: #fff;
  color: var(--settings-sos);
  box-shadow: 0 0 0 4px rgb(255 255 255 / 22%);
}
.siren-icon :deep(svg),
.tiles :deep(svg) {
  color: inherit;
}
.siren-titles {
  display: grid;
  flex: 1;
  min-width: 0;
}
.siren-titles strong {
  font-size: 1.2rem;
  font-weight: 900;
  line-height: 1.2;
}
.siren-titles span {
  font-size: 0.88rem;
  font-weight: 700;
  opacity: 0.9;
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
  width: 60px;
  height: 34px;
  border-radius: 17px;
  background: rgb(255 255 255 / 30%);
}
.siren-switch[aria-checked='true'] .track {
  background: #fff;
}
.knob {
  position: absolute;
  top: 4px;
  left: 4px;
  width: 26px;
  height: 26px;
  border-radius: 50%;
  background: #fff;
  transition: transform 0.2s;
}
.siren-switch[aria-checked='true'] .knob {
  transform: translateX(26px);
  background: var(--settings-sos);
}
@media (prefers-reduced-motion: reduce) {
  .knob { transition: none; }
}
.siren-switch:disabled {
  cursor: default;
}
.siren-switch:focus-visible {
  outline: 3px solid #fff;
  outline-offset: 3px;
}
.siren-text {
  position: relative;
  margin: 0;
  font-size: 0.95rem;
  font-weight: 600;
  line-height: 1.45;
}
.tiles {
  position: relative;
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.tiles li {
  display: grid;
  justify-items: center;
  align-content: center;
  gap: 4px;
  padding: 10px 6px;
  border-radius: 14px;
  background: rgb(255 255 255 / 15%);
  font-size: 0.8rem;
  font-weight: 800;
  text-align: center;
}
.block {
  display: grid;
  gap: 14px;
  padding: 16px;
  border-radius: 20px;
  color: var(--text);
  text-decoration: none;
}
.link:focus-visible {
  outline: var(--focus-ring);
  outline-offset: var(--focus-offset);
}
.block-head {
  display: flex;
  align-items: center;
  gap: 14px;
}
.row-block {
  display: flex;
  align-items: flex-start;
  gap: 14px;
}
.block-text {
  display: grid;
  gap: 6px;
}
.block-title {
  flex: 1;
  font-size: 1.05rem;
  font-weight: 900;
  line-height: 1.25;
}
.icon {
  display: grid;
  flex: none;
  place-items: center;
  width: 48px;
  height: 48px;
  border-radius: 14px;
}
.icon :deep(svg) {
  color: inherit;
}
.icon.lilac { background: var(--tint-lilac); color: var(--accent-violet); }
.icon.mint { background: var(--tint-mint); color: var(--journal-green); }
.chevron {
  flex: none;
  color: var(--text-mute);
}
.order {
  position: relative;
  display: flex;
  flex-wrap: wrap;
  row-gap: 12px;
  justify-content: space-around;
  margin: 0;
  padding: 0;
  list-style: none;
}
/* Trait qui relie les avatars. */
.order::before {
  position: absolute;
  top: 20px;
  left: 12%;
  right: 12%;
  height: 3px;
  border-radius: 2px;
  background: var(--border);
  content: '';
}
.order li {
  position: relative;
  display: grid;
  justify-items: center;
  gap: 6px;
}
.o-av {
  position: relative;
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  border-radius: 50%;
  color: #fff;
  font-weight: 900;
}
.o-n {
  position: absolute;
  top: -6px;
  right: -8px;
  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
  border: 2px solid var(--surface);
  border-radius: 50%;
  background: var(--accent-violet);
  font-size: 0.7rem;
}
.o-name {
  max-width: 72px;
  overflow: hidden;
  font-size: 0.88rem;
  font-weight: 800;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.sub {
  color: var(--text-soft);
  font-size: 0.88rem;
  font-weight: 600;
}
.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.chip {
  padding: 3px 10px;
  border-radius: 8px;
  background: var(--tint-mint);
  color: var(--journal-green);
  font-size: 0.8rem;
  font-weight: 800;
}
.map {
  overflow: hidden;
  height: 96px;
  border-radius: 14px;
}
.map {
  width: 100%;
}
.pos-tiles {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.pos-tiles p {
  display: grid;
  gap: 2px;
  margin: 0;
  padding: 10px 12px;
  border-radius: 14px;
  background: var(--surface-muted);
  color: var(--text-soft);
  font-size: 0.78rem;
  font-weight: 600;
}
.pos-tiles strong {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--text);
  font-size: 0.88rem;
  font-weight: 900;
}
.d {
  width: 8px;
  height: 8px;
  border-radius: 50%;
}
.d.green { background: var(--journal-online); }
.d.amber { background: #e3a230; }
.error {
  color: var(--danger);
  font-weight: 700;
}
</style>
