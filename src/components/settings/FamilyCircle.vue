<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { colorToken, type AvatarColor } from '../../lib/avatar'
import { useT } from '../../composables/useT'

// Cercle de contacts de l'enfant (maquette « Cercle de contacts de l'enfant », 12/12/2026) : l'enfant au centre, trois
// anneaux = l'ordre d'appel (1er au centre, 2e–3e au milieu, 4e à 6e au bord), un petit numéro pour l'ordre exact. Le
// trait vers l'enfant dit le lien : épais et qui pulse doucement (appelé cette semaine), fin et pâle (pas d'appel depuis
// 7 jours), pointillés + horloge (ne peut pas être appelé pendant les plages). Place libre : rond en pointillés « + ».
// Animation : anneaux, puis chaque contact sort du centre ; rejouée quand un réglage est appliqué (`replay`) ; un
// changement de liste se pose sans animation. Mouvement réduit : rien ne bouge. Décoratif : la liste dessous fait foi.
export interface CirclePerson { id: string, name: string, color: AvatarColor, parent: boolean, sub: string, recent: boolean, restricted: boolean }
// editTo : la fiche d'un contact (gestionnaire), ouverte en touchant sa bulle (retour du 12/12/2026).
const props = defineProps<{ childName: string, childColor: AvatarColor, people: CirclePerson[], max: number, replay?: number, addTo?: object | null, editTo?: ((id: string) => object) | null }>()
const router = useRouter()
const openEdit = (id: string) => { if (props.editTo) void router.push(props.editTo(id) as Parameters<typeof router.push>[0]) }
// Changer l'ordre (retour du 12/12/2026) : appui long sur une bulle, glissée sur une autre, les deux échangent leur
// place ; seulement dans le même groupe (parents ou autres), sinon elle revient. Appui court : la fiche.
const emit = defineEmits<{ swap: [from: string, to: string] }>()
const svgEl = ref<SVGSVGElement | null>(null)
const drag = ref<{ id: string, x: number, y: number, target: string | null } | null>(null)
let press: { id: string, x: number, y: number, timer: ReturnType<typeof setTimeout> | null, moved: boolean } | null = null
const toSvg = (e: PointerEvent) => {
  const m = svgEl.value?.getScreenCTM()
  if (!m) return { x: 0, y: 0 }
  const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse())
  return { x: p.x, y: p.y }
}
const sameGroup = (a: string, b: string) => props.people.find((p) => p.id === a)?.parent === props.people.find((p) => p.id === b)?.parent
function down(e: PointerEvent, id: string) {
  if (!props.editTo) return
  svgEl.value?.setPointerCapture?.(e.pointerId)
  press = { id, x: e.clientX, y: e.clientY, moved: false, timer: null }
  press.timer = setTimeout(() => {
    if (!press || press.moved) return
    const n = nodes.value.find((x) => x.id === id)
    if (n) drag.value = { id, x: n.x, y: n.y, target: null }
  }, 280)
}
function move(e: PointerEvent) {
  if (!press) return
  if (!drag.value) { if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > 8) press.moved = true; return }
  const p = toSvg(e)
  const near = nodes.value.filter((n) => n.id !== drag.value!.id).map((n) => ({ n, d: Math.hypot(n.x - p.x, n.y - p.y) })).sort((a, b) => a.d - b.d)[0]
  drag.value = { ...drag.value, x: p.x, y: p.y, target: near && near.d < 40 && sameGroup(drag.value.id, near.n.id) ? near.n.id : null }
}
function up() {
  if (!press) return
  if (press.timer) clearTimeout(press.timer)
  const d = drag.value
  if (d) { if (d.target) emit('swap', d.id, d.target); drag.value = null } else if (!press.moved) openEdit(press.id)
  press = null
}
function cancel() { if (press?.timer) clearTimeout(press.timer); press = null; drag.value = null }
const drawn = computed(() => (drag.value ? [...nodes.value.filter((n) => n.id !== drag.value!.id), ...nodes.value.filter((n) => n.id === drag.value!.id)] : nodes.value))
const at = (n: { id: string, x: number, y: number }) => (drag.value?.id === n.id ? { x: drag.value.x, y: drag.value.y } : n)
const t = useT()

const CX = 180
const CY = 184
// Place de chaque rang : angle (degrés, 0 = droite, -90 = haut), anneau, taille de la bulle.
const SLOTS = [
  { a: -90, r: 72, s: 54 }, { a: -10, r: 110, s: 48 }, { a: 55, r: 110, s: 48 },
  { a: 125, r: 150, s: 42 }, { a: 195, r: 148, s: 42 }, { a: -48, r: 152, s: 42 }
]
const nodes = computed(() => props.people.slice(0, SLOTS.length).map((p, k) => {
  const sl = SLOTS[k], a = (sl.a * Math.PI) / 180
  const x = CX + sl.r * Math.cos(a), y = CY + sl.r * Math.sin(a)
  return { ...p, k, x, y, size: sl.s, dx: CX - x, dy: CY - y }
}))
const free = computed(() => {
  const k = props.people.length
  if (k >= Math.min(props.max, SLOTS.length)) return null
  const sl = SLOTS[k], a = (sl.a * Math.PI) / 180
  return { x: CX + sl.r * Math.cos(a), y: CY + sl.r * Math.sin(a) }
})
const fill = (c: AvatarColor) => colorToken(c)
const initial = (n: string) => (n.trim()[0] ?? '?').toLocaleUpperCase()
const C = computed(() => t.value.contacts.circle)

// Animation rejouée en remontant le dessin (clé) ; `still` : le même dessin, sans animation.
const run = ref(0)
const still = ref(false)
let played = false
function play() { still.value = false; run.value++; if (props.people.length) played = true }
function settle() { still.value = true; run.value++ }
watch(() => props.people.map((p) => `${p.id}:${p.name}:${p.color}:${p.parent}`).join('|'), () => { void nextTick(played ? settle : play) }, { immediate: true })
watch(() => props.replay, () => { void nextTick(play) })
</script>

<template>
  <div class="family-circle">
    <p class="lead">{{ C.subtitle }}</p>
    <div :key="run" class="stage" :class="{ still }">
      <svg ref="svgEl" viewBox="0 0 360 368" aria-hidden="true" @pointermove="move" @pointerup="up" @pointercancel="cancel">
        <circle class="rg" style="animation-delay: .35s" :cx="CX" :cy="CY" r="150" fill="#FBF6EF" stroke="#E9DFD0" stroke-width="1.5" />
        <circle class="rg" style="animation-delay: .25s" :cx="CX" :cy="CY" r="110" fill="#F8EFE3" stroke="#E5D6C2" stroke-width="1.5" />
        <circle class="rg" style="animation-delay: .15s" :cx="CX" :cy="CY" r="72" fill="#F5E6D4" stroke="#E0CAAE" stroke-width="1.5" />
        <template v-for="n in nodes" :key="`l${n.id}`">
          <line
            :class="n.recent && !n.restricted ? 'pl' : 'ln'" :x1="CX" :y1="CY" :x2="n.x" :y2="n.y" :stroke="fill(n.color)" stroke-linecap="round"
            :stroke-width="n.restricted ? 2.5 : n.recent ? 6 : 3" :stroke-dasharray="n.restricted ? '5 6' : undefined" :opacity="n.restricted ? 0.7 : n.recent ? 1 : 0.5"
          />
          <g v-if="n.restricted" class="ln" :transform="`translate(${(CX + n.x) / 2 - 9} ${(CY + n.y) / 2 - 9})`" :stroke="fill(n.color)" stroke-width="2" fill="#fff" stroke-linecap="round">
            <circle cx="9" cy="9" r="8" /><path d="M9 5v4l2.5 1.5" fill="none" />
          </g>
        </template>
        <text class="ln ring-t" :x="CX" y="250" fill="#9C7F5C">{{ C.ring1 }}</text>
        <text class="ln ring-t" :x="CX" y="282" fill="#A98F70">{{ C.ring23 }}</text>
        <text class="ln ring-t" :x="CX" y="322" fill="#B5A086">{{ C.ring46 }}</text>
        <!-- Enfant -->
        <g :transform="`translate(${CX} ${CY})`">
          <g class="kid">
            <circle r="51" fill="#EAC3A5" /><circle r="48" fill="#fff" /><circle r="42" :fill="fill(childColor)" />
            <text class="ini" font-size="38">{{ initial(childName) }}</text>
          </g>
        </g>
        <!-- Contacts, du centre vers leur place -->
        <g
          v-for="n in drawn" :key="n.id" :transform="`translate(${at(n).x} ${at(n).y})`" :class="{ tap: !!editTo, lifted: drag?.id === n.id, target: drag?.target === n.id }"
          @pointerdown="down($event, n.id)"
        >
          <circle v-if="drag?.target === n.id" :r="n.size / 2 + 10" fill="none" stroke="#2F7356" stroke-width="3" stroke-dasharray="6 5" />
          <g class="ct" :style="{ '--dx': `${n.dx}px`, '--dy': `${n.dy}px`, animationDelay: `${0.55 + n.k * 0.12}s` }">
            <circle :r="n.size / 2 + 4" fill="#fff" />
            <circle :r="n.size / 2" :fill="fill(n.color)" />
            <text class="ini" :font-size="n.size * 0.41">{{ initial(n.name) }}</text>
            <g :transform="`translate(${n.size * 0.55} ${-n.size * 0.4})`">
              <circle :r="n.k === 0 ? 13 : 12" fill="#fff" /><circle :r="n.k === 0 ? 11 : 10" :fill="n.parent ? '#1E1F2B' : '#E9E6DF'" />
              <text class="badge" :fill="n.parent ? '#fff' : '#1E1F2B'">{{ n.k + 1 }}</text>
            </g>
            <text class="name" :y="n.k === 0 ? -n.size / 2 - 22 : n.size / 2 + 17">{{ n.name }}</text>
            <text class="sub" :class="{ restricted: n.restricted, parent: n.parent && n.k === 0 }" :y="n.k === 0 ? -n.size / 2 - 8 : n.size / 2 + 31">{{ n.parent ? C.parentTag(n.sub) : n.sub }}</text>
          </g>
        </g>
      </svg>
      <!-- Place libre -->
      <component
        :is="addTo ? RouterLink : 'span'" v-if="free" :to="addTo ?? undefined" class="free" tabindex="-1" aria-hidden="true" :style="{ left: `${(free.x / 360) * 100}%`, top: `${(free.y / 368) * 100}%` }"
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
      </component>
    </div>
  </div>
</template>

<style scoped>
.family-circle {
  margin-bottom: 12px;
  padding: 10px 0 4px;
  border-radius: 28px;
  background: var(--surface);
}
.lead {
  margin: 0 16px 4px;
  color: var(--text-soft);
  font-size: 14px;
  font-weight: 700;
  text-align: center;
}
.stage {
  position: relative;
  width: min(100%, 360px);
  margin: 0 auto;
}
.stage > svg {
  display: block;
  width: 100%;
  height: auto;
  overflow: visible;
}
.ini {
  fill: #fff;
  font-family: inherit;
  font-weight: 900;
  text-anchor: middle;
  dominant-baseline: central;
}
.badge {
  font-family: inherit;
  font-size: 11px;
  font-weight: 900;
  text-anchor: middle;
  dominant-baseline: central;
}
.name {
  fill: var(--text, #1e1f2b);
  font-family: inherit;
  font-size: 13px;
  font-weight: 900;
  text-anchor: middle;
}
.sub {
  fill: #6b6a66;
  font-family: inherit;
  font-size: 11px;
  font-weight: 700;
  text-anchor: middle;
}
.sub.parent {
  fill: #8a4a22;
  font-weight: 800;
}
.sub.restricted {
  fill: #2f7356;
  font-weight: 800;
}
.ring-t {
  font-family: inherit;
  font-size: 10px;
  font-weight: 800;
  letter-spacing: 1px;
  text-anchor: middle;
}
.tap {
  cursor: pointer;
  touch-action: none;
}
.lifted {
  cursor: grabbing;
  filter: drop-shadow(0 6px 10px rgb(0 0 0 / 0.25));
}
.free {
  position: absolute;
  display: grid;
  place-items: center;
  width: 12.2%;
  aspect-ratio: 1;
  box-sizing: border-box;
  border-radius: 50%;
  background: #eef5f0;
  color: #2f7356;
  transform: translate(-50%, -50%);
}
/* Seul le contour en pointillés tourne ; le « + » reste droit, à sa taille (retour du 12/12/2026). */
.free::before {
  content: '';
  position: absolute;
  inset: 0;
  border: 2px dashed #9fc2ae;
  border-radius: 50%;
  animation: spin 14s linear infinite;
}
.free svg {
  width: 40%;
  height: 40%;
}
/* Maquette : enfant qui apparaît, anneaux qui s'ouvrent, contacts qui sortent du centre, traits ensuite. */
.kid {
  animation: kid 0.6s cubic-bezier(0.3, 1.5, 0.5, 1) both;
}
@keyframes kid {
  from { transform: scale(0); }
}
.rg {
  transform-box: fill-box;
  transform-origin: center;
  animation: rg 0.7s cubic-bezier(0.2, 0.8, 0.2, 1) both;
}
@keyframes rg {
  from { transform: scale(0.2); opacity: 0; }
}
.ct {
  animation: ct 0.6s cubic-bezier(0.25, 1.3, 0.5, 1) both;
}
@keyframes ct {
  from { transform: translate(var(--dx), var(--dy)) scale(0.3); opacity: 0; }
}
.ln {
  animation: ln 0.6s 1.3s both;
}
@keyframes ln {
  from { opacity: 0; }
}
.pl {
  animation: ln 0.6s 1.3s both, pl 2.4s 2s ease-in-out infinite;
}
@keyframes pl {
  50% { stroke-width: 10px; opacity: 0.55; }
}
@keyframes spin {
  to { transform: rotate(360deg); }
}
.still *,
.still .free::before {
  animation: none !important;
}
@media (prefers-reduced-motion: reduce) {
  .stage *,
  .free::before {
    animation: none !important;
  }
}
</style>
