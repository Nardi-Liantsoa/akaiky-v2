<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { useT } from '../../composables/useT'
import { removeProtection } from '../../composables/useKiosk'
import { AUTO_REMOVE, canRemoveAll, canUninstall, removableItems, removeAfterPin, type RemoveItem } from '../../lib/lockGuard'
import { AkaikyKiosk, type ProtectionState, type RemovableId } from '../../native/kiosk'
import AppButton from '../ui/AppButton.vue'
import AppIcon from '../ui/AppIcon.vue'

// Retrait de la protection (NAR-347), au bas de « Protéger ce téléphone » : mode simple, téléphone
// ouvert (sortie du parent ou pas encore protégé). Replié par défaut (aucun retrait par mégarde). Un par
// un : épinglage, administrateur et protection des réglages retirés sans geste ; écran d'accueil,
// autorisations et batterie ouvrent le réglage d'Android. « Tout retirer pour désinstaller » : les trois
// premiers d'un coup, puis « Protection retirée » et la boîte « Désinstaller » d'Android. Chaque retrait
// est confirmé, sa conséquence dite. Le téléphone reste relié à la famille.
const props = defineProps<{ state: ProtectionState | null }>()
const emit = defineEmits<{ changed: [ProtectionState] }>()
const t = useT()

const open = ref(false)
const confirming = ref<RemovableId | null>(null)
const busy = ref(false)
const failed = ref(false)
const done = ref(false)
const box = ref<HTMLElement | null>(null)

const items = computed(() => removableItems(props.state))
const allOk = computed(() => canRemoveAll(props.state))
const afterPin = computed(() => removeAfterPin(props.state))
const uninstallOk = computed(() => canUninstall(props.state))
const isAuto = (id: RemoveItem) => AUTO_REMOVE.includes(id)
const confirmTitle = computed(() => {
  const id = confirming.value
  if (!id) return ''
  return id === 'all' ? t.value.child.protect.remove.confirmAllTitle : t.value.child.protect.remove.confirmTitle(t.value.child.protect.steps[id].title)
})

// Bouton qui a ouvert la confirmation : il reprend le focus à sa fermeture.
let opener: HTMLElement | null = null
function closeConfirm() {
  confirming.value = null
  void nextTick(() => opener?.isConnected && opener.focus())
}

function ask(id: RemovableId) {
  failed.value = false
  opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
  confirming.value = id
  // Focus sur « Annuler », l'action sans effet (jamais un retrait par un Entrée réflexe).
  void nextTick(() => box.value?.querySelector<HTMLElement>('.rp-cancel-btn')?.focus())
}

async function run() {
  const id = confirming.value
  if (!id || busy.value) return
  busy.value = true
  failed.value = false
  try {
    const res = await removeProtection(id)
    if (!res) throw new Error('no plugin')
    emit('changed', res)
    closeConfirm()
    // « Protection retirée » seulement si rien n'empêche plus la désinstallation (épinglage, administrateur).
    if (id === 'all') {
      if (res.armed || res.admin) failed.value = true
      else done.value = true
    }
  } catch {
    failed.value = true
  } finally {
    busy.value = false
  }
}

async function uninstall() {
  if (busy.value) return
  busy.value = true
  failed.value = false
  await AkaikyKiosk.uninstallSelf().catch(() => { failed.value = true })
  busy.value = false
}

async function otherHome() {
  if (busy.value) return
  busy.value = true
  failed.value = false
  try {
    const res = await removeProtection('home')
    if (res) emit('changed', res)
  } catch {
    failed.value = true
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <section v-if="items.length || uninstallOk || done" class="rp">
    <button type="button" class="rp-open" :aria-expanded="open" @click="open = !open">
      <AppIcon name="shield-alert" :size="22" />
      <span class="rp-open-text">
        <strong>{{ t.child.protect.remove.open }}</strong>
        <span>{{ t.child.protect.remove.openHint }}</span>
      </span>
      <AppIcon :name="open ? 'chevron-up' : 'chevron-down'" :size="20" />
    </button>
    <div v-if="open" class="rp-body">
      <p class="rp-sub">{{ t.child.protect.remove.sub }}</p>
      <ul class="rp-list">
        <li v-for="id in items" :key="id" :data-remove="id">
          <span class="rp-text">
            <strong>{{ t.child.protect.steps[id].title }}</strong>
            <span class="rp-tag" :class="{ auto: isAuto(id) }">{{ isAuto(id) ? t.child.protect.remove.auto : t.child.protect.remove.manual }}</span>
            <span>{{ t.child.protect.remove.effects[id] }}</span>
          </span>
          <AppButton small variant="ghost" :disabled="busy" @click="ask(id)">
            {{ isAuto(id) ? t.child.protect.remove.action : t.child.protect.remove.actionOpen }}
          </AppButton>
        </li>
      </ul>
      <p v-if="afterPin" class="rp-hint">{{ t.child.protect.remove.afterPin }}</p>
      <template v-if="allOk">
        <AppButton block variant="danger" class="rp-all" :disabled="busy" @click="ask('all')">
          <AppIcon name="trash" :size="22" />{{ t.child.protect.remove.all }}
        </AppButton>
        <p class="rp-hint">{{ t.child.protect.remove.allHint }}</p>
      </template>
      <AppButton v-else-if="uninstallOk" block variant="danger" class="rp-all" :disabled="busy" @click="uninstall">
        <AppIcon name="trash" :size="22" />{{ t.child.protect.remove.uninstall }}
      </AppButton>
      <p v-if="failed && !confirming && !done" class="rp-error" role="alert">{{ t.child.protect.remove.failed }}</p>
    </div>

    <Teleport to="body">
      <div v-if="confirming" ref="box" class="rp-layer" role="alertdialog" aria-modal="true" aria-labelledby="rp-confirm-title">
        <div class="rp-box">
          <span class="rp-badge" aria-hidden="true"><AppIcon name="warning" :size="24" /></span>
          <h3 id="rp-confirm-title">{{ confirmTitle }}</h3>
          <p>{{ confirming === 'all' ? t.child.protect.remove.confirmAll : t.child.protect.remove.effects[confirming] }}</p>
          <p v-if="failed" class="rp-error" role="alert">{{ t.child.protect.remove.failed }}</p>
          <AppButton block variant="danger" class="rp-confirm-btn" :disabled="busy" @click="run">{{ t.child.protect.remove.confirm }}</AppButton>
          <AppButton block variant="ghost" class="rp-cancel-btn" :disabled="busy" @click="closeConfirm">{{ t.child.protect.remove.cancel }}</AppButton>
        </div>
      </div>
      <div v-else-if="done" class="rp-layer rp-done" role="dialog" aria-modal="true" aria-labelledby="rp-done-title">
        <div class="rp-box">
          <span class="rp-badge ok" aria-hidden="true"><AppIcon name="check" :size="28" /></span>
          <h3 id="rp-done-title">{{ t.child.protect.remove.doneTitle }}</h3>
          <p class="rp-done-sub">{{ t.child.protect.remove.doneSub }}</p>
          <p>{{ t.child.protect.remove.doneText }}</p>
          <AppButton block variant="danger" class="rp-uninstall" :disabled="busy" @click="uninstall">
            <AppIcon name="trash" :size="22" />{{ t.child.protect.remove.uninstall }}
          </AppButton>
          <AppButton v-if="state?.home" block variant="ghost" :disabled="busy" @click="otherHome">{{ t.child.protect.remove.otherHome }}</AppButton>
          <p class="rp-note">{{ t.child.protect.remove.parentNote }}</p>
          <p v-if="failed" class="rp-error" role="alert">{{ t.child.protect.remove.failed }}</p>
          <button type="button" class="rp-close" @click="done = false; open = false">{{ t.child.protect.remove.close }}</button>
        </div>
      </div>
    </Teleport>
  </section>
</template>

<style scoped>
.rp {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 8px;
}
.rp-open {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: var(--tap-child);
  padding: 12px 16px;
  border: 1.5px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--surface);
  color: var(--text);
  font: inherit;
  text-align: left;
}
.rp-open-text {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 2px;
}
.rp-open-text span,
.rp-sub,
.rp-hint,
.rp-note {
  color: var(--text-soft);
  font-size: 0.9rem;
}
.rp-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.rp-sub,
.rp-hint {
  margin: 0;
}
.rp-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.rp-list li {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 14px;
  border-radius: var(--radius-sm);
  background: var(--surface);
}
.rp-text {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 2px;
  font-size: 0.9rem;
  color: var(--text-soft);
}
.rp-text strong {
  color: var(--text);
  font-size: 1rem;
}
.rp-tag {
  align-self: flex-start;
  padding: 1px 8px;
  border-radius: 999px;
  background: var(--surface-muted);
  font-size: 0.8rem;
  font-weight: 700;
}
.rp-tag.auto {
  color: var(--sos);
}
.rp-all {
  min-height: var(--tap-child);
}
.rp-error {
  margin: 0;
  color: var(--sos);
  font-weight: 700;
}
.rp-layer {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: calc(var(--safe-top) + 16px) calc(var(--gutter) + var(--safe-right)) calc(var(--safe-bottom) + 16px) calc(var(--gutter) + var(--safe-left));
  background: rgba(0, 0, 0, 0.45);
}
.rp-done {
  background: var(--bg-child);
}
.rp-box {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 10px;
  width: 100%;
  max-width: 420px;
  padding: 20px;
  border-radius: var(--radius);
  background: var(--surface);
  text-align: center;
}
.rp-box h3 {
  margin: 0;
  font-size: 1.2rem;
}
.rp-box p {
  margin: 0;
}
.rp-badge {
  display: inline-flex;
  align-self: center;
  align-items: center;
  justify-content: center;
  width: 48px;
  height: 48px;
  border-radius: 50%;
  background: color-mix(in srgb, var(--sos) 14%, transparent);
  color: var(--sos);
}
.rp-badge.ok {
  width: 56px;
  height: 56px;
  background: color-mix(in srgb, var(--call) 14%, transparent);
  color: var(--call);
}
.rp-done-sub {
  font-weight: 800;
}
.rp-close {
  min-height: 44px;
  border: 0;
  background: none;
  color: var(--text-soft);
  font: inherit;
  font-weight: 700;
}
.rp-open:focus-visible,
.rp-close:focus-visible {
  outline: var(--focus-ring);
  outline-offset: var(--focus-offset);
}
</style>
