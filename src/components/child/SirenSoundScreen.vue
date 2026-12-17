<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useT } from '../../composables/useT'
import { pushSheet } from '../../composables/useSheetStack'
import { AkaikySos, type SirenSoundItem, type SirenSoundState } from '../../native/akaikySos'
import AppButton from '../ui/AppButton.vue'
import AppIcon from '../ui/AppIcon.vue'

// Écran « Son de la sirène SOS » (NAR-336, maquette page 6), téléphone ouvert seulement : la sirène
// Akaiky puis les sons d'alarme du téléphone, à boutons radio ; ▶ fait écouter 3 s (volume de l'alarme
// au maximum, comme un SOS), toucher la ligne choisit le son. Le natif ne rend jamais l'adresse d'un son,
// seulement un identifiant opaque et son nom. Coque NAR-331 (sans `sirenSounds`) : l'ancien parcours
// (sélecteur d'Android, écouter, revenir à la sirène Akaiky).
defineProps<{ sirenOn: boolean | null }>()
const emit = defineEmits<{ close: [] }>()
const t = useT()

const state = ref<SirenSoundState | null>(null)
const sounds = ref<SirenSoundItem[]>([])
const legacy = ref(false)
const loading = ref(true)
const busy = ref(false)
const playing = ref<string | null>(null)
const error = ref('')
let playTimer: ReturnType<typeof setTimeout> | undefined

interface Row { id: string, title: string, sub?: string, selected: boolean, pickable: boolean }
const rows = computed<Row[]>(() => {
  const s = state.value
  if (!s) return []
  const out: Row[] = [{ id: 'akaiky', title: t.value.child.sirenSound.akaikyShort, sub: t.value.child.sirenSound.byDefault, selected: !s.custom, pickable: true }]
  const inList = !!s.id && sounds.value.some((x) => x.id === s.id)
  // Son choisi absent de la liste (choisi par le sélecteur d'une coque antérieure, ou retiré du
  // téléphone) : il reste joué (copie privée), montré sous son nom.
  if (s.custom && !inList) out.push({ id: 'chosen', title: s.title || t.value.child.sirenSound.chosen, selected: true, pickable: false })
  for (const x of sounds.value) out.push({ id: x.id, title: x.title, selected: !!s.custom && s.id === x.id, pickable: true })
  return out
})

function failed(e: unknown) {
  if ((e as { code?: string })?.code === 'locked') { emit('close'); return }
  error.value = t.value.child.sirenSound.failed
}

async function load() {
  loading.value = true
  try {
    const res = await AkaikySos.sirenSounds()
    sounds.value = res.sounds ?? []
    state.value = { custom: res.custom, title: res.title, id: res.id }
  } catch (e) {
    if ((e as { code?: string })?.code === 'locked') { emit('close'); return }
    // Coque NAR-331 : méthode inconnue, ancien parcours.
    legacy.value = true
    state.value = await AkaikySos.sirenSound().catch(() => null)
  } finally {
    loading.value = false
  }
}

async function choose(row: Row) {
  if (busy.value || !row.pickable || row.selected) return
  busy.value = true
  error.value = ''
  try {
    const res = await AkaikySos.selectSirenSound({ id: row.id })
    state.value = { custom: res.custom, title: res.title, id: res.id }
    if (res.rejected) error.value = t.value.child.sirenSound.rejected
  } catch (e) { failed(e) } finally { busy.value = false }
}

let playToken = 0
async function togglePlay(row: Row) {
  error.value = ''
  clearTimeout(playTimer)
  const token = ++playToken
  if (playing.value === row.id) {
    playing.value = null
    await AkaikySos.stopSirenPreview().catch(() => undefined)
    return
  }
  playing.value = row.id
  try {
    const res = await AkaikySos.previewSirenSound({ id: row.id })
    // Une écoute plus récente a pris la main : sa minuterie seule compte.
    if (token !== playToken) return
    // Son du téléphone illisible : le natif a joué la sirène Akaiky à la place, on le dit.
    if (row.id !== 'akaiky' && res?.source === 'synth') error.value = t.value.child.sirenSound.unplayable
    playTimer = setTimeout(() => { if (token === playToken) playing.value = null }, 3_000)
  } catch (e) {
    if (token !== playToken) return
    playing.value = null
    failed(e)
  }
}

// Ancien parcours (coque NAR-331).
async function legacyRun(action: () => Promise<SirenSoundState & { rejected?: boolean }>) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    const res = await action()
    state.value = res
    if (res.rejected) error.value = t.value.child.sirenSound.rejected
  } catch (e) { failed(e) } finally { busy.value = false }
}
async function legacyListen() {
  error.value = ''
  await AkaikySos.previewSiren().catch(failed)
}

let pop: (() => void) | undefined
onMounted(() => {
  pop = pushSheet(() => emit('close'))
  void load()
})
onBeforeUnmount(() => {
  pop?.()
  clearTimeout(playTimer)
  if (playing.value) void AkaikySos.stopSirenPreview().catch(() => undefined)
})
</script>

<template>
  <Teleport to="body">
    <div class="siren-screen" role="dialog" aria-modal="true" aria-labelledby="siren-title" data-testid="siren-screen">
      <header class="head">
        <button type="button" class="back" :aria-label="t.child.sirenSound.back" @click="emit('close')">
          <span class="back-ring" aria-hidden="true"><AppIcon name="chevron-left" :size="22" /></span>
        </button>
        <h2 id="siren-title">{{ t.child.sirenSound.title }}</h2>
      </header>

      <p v-if="sirenOn === false" class="off-note"><AppIcon name="volume-off" :size="22" /><span>{{ t.child.sirenSound.offNote }}</span></p>
      <p v-if="error" class="error" role="alert">{{ error }}</p>

      <p v-if="loading" class="loading" role="status">{{ t.child.sirenSound.loading }}</p>

      <section v-else-if="state && !legacy" class="card">
        <h3>{{ t.child.sirenSound.choose }}</h3>
        <p class="hint">{{ t.child.sirenSound.chooseHint }}</p>
        <ul class="list" role="radiogroup" :aria-label="t.child.sirenSound.choose">
          <li v-for="row in rows" :key="row.id" class="row">
            <button
              type="button" role="radio" class="pick" :aria-checked="row.selected" :disabled="busy && !row.selected"
              @click="choose(row)"
            >
              <span class="radio" :class="{ on: row.selected }" aria-hidden="true" />
              <span class="label">
                <strong>{{ row.title }}</strong>
                <span v-if="row.selected && row.id !== 'akaiky'" class="tag">{{ t.child.sirenSound.chosenTag }}</span>
                <span v-else-if="row.sub" class="sub">{{ row.sub }}</span>
              </span>
            </button>
            <button
              type="button" class="play" :class="{ active: playing === row.id }"
              :aria-label="playing === row.id ? t.child.sirenSound.stop(row.title) : t.child.sirenSound.play(row.title)"
              @click="togglePlay(row)"
            >
              <AppIcon :name="playing === row.id ? 'player-stop' : 'play'" :size="20" />
            </button>
          </li>
        </ul>
        <p v-if="!sounds.length" class="hint">{{ t.child.sirenSound.empty }}</p>
      </section>

      <section v-else-if="state" class="card">
        <p class="legacy-current"><strong>{{ state.custom ? state.title || t.child.sirenSound.chosen : t.child.sirenSound.akaiky }}</strong></p>
        <div class="actions">
          <AppButton variant="ghost" :disabled="busy" @click="legacyListen">{{ t.child.sirenSound.listen }}</AppButton>
          <AppButton :disabled="busy" @click="legacyRun(() => AkaikySos.pickSirenSound())">{{ t.child.sirenSound.change }}</AppButton>
        </div>
        <AppButton v-if="state.custom" variant="ghost" block :disabled="busy" @click="legacyRun(() => AkaikySos.resetSirenSound())">{{ t.child.sirenSound.reset }}</AppButton>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.siren-screen {
  position: fixed;
  inset: 0;
  z-index: 50;
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: calc(var(--safe-top) + 12px) calc(var(--gutter) + var(--safe-right)) calc(var(--safe-bottom) + 20px) calc(var(--gutter) + var(--safe-left));
  background: var(--bg-child);
  color: var(--text);
  overflow-y: auto;
}
.siren-screen > * {
  flex-shrink: 0;
}
.head {
  display: flex;
  align-items: center;
  gap: 10px;
}
h2 {
  margin: 0;
  font-size: 1.4rem;
  font-weight: 900;
}
.back {
  display: grid;
  place-items: center;
  width: var(--tap-child);
  height: var(--tap-child);
  margin-left: -10px;
  padding: 0;
  border: 0;
  background: none;
  color: var(--text);
}
.back-ring {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border: 1.5px solid var(--border);
  border-radius: 50%;
  background: var(--surface);
}
.off-note {
  display: flex;
  gap: 10px;
  align-items: flex-start;
  margin: 0;
  padding: 14px 16px;
  border-radius: var(--radius-sm);
  background: var(--tint-peach);
  color: var(--warning-ink);
  font-weight: 700;
}
.off-note :deep(svg) {
  flex: none;
  color: var(--accent-orange-deep);
}
.error {
  margin: 0;
  color: var(--sos);
  font-weight: 800;
}
.loading {
  margin: 0;
  color: var(--text-soft);
  font-weight: 700;
}
.card {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 16px 12px 8px 16px;
  border-radius: var(--radius);
  background: var(--surface);
}
h3 {
  margin: 0;
  font-size: 1.15rem;
  font-weight: 900;
}
.hint {
  margin: 0 0 6px;
  color: var(--text-soft);
  font-weight: 600;
}
.list {
  margin: 0;
  padding: 0;
  list-style: none;
}
.row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 68px;
}
.row + .row {
  border-top: 1px solid var(--border);
}
.pick {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 14px;
  min-width: 0;
  min-height: var(--tap-child);
  padding: 6px 0;
  border: 0;
  background: none;
  color: var(--text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.pick:focus-visible,
.play:focus-visible,
.back:focus-visible {
  outline: var(--focus-ring);
  outline-offset: var(--focus-offset);
}
.radio {
  flex: none;
  width: 26px;
  height: 26px;
  box-sizing: border-box;
  border: 2.5px solid var(--text-soft);
  border-radius: 50%;
}
.radio.on {
  border-color: var(--call);
  background: radial-gradient(circle, var(--call) 0 6px, transparent 7px);
}
.label {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.label strong {
  font-size: 1.1rem;
  font-weight: 900;
  overflow-wrap: anywhere;
}
.sub {
  color: var(--text-soft);
  font-weight: 700;
}
.tag {
  color: var(--call);
  font-weight: 800;
}
.play {
  display: grid;
  flex: none;
  place-items: center;
  width: 52px;
  height: 52px;
  border: 0;
  border-radius: 50%;
  background: var(--tint-mint);
  color: var(--call);
  cursor: pointer;
}
.play.active {
  background: var(--call);
  color: var(--on-color);
}
.legacy-current {
  margin: 0 0 8px;
  font-size: 1.1rem;
}
.actions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
  margin-bottom: 8px;
}
</style>
