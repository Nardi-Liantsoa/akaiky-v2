<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { colorToken, type AvatarColor } from '../../lib/avatar'

// Cercle familial (maquette « Cercle familial animé », retours du 12/12/2026) : l'enfant au centre, ses contacts autour,
// regroupés par rôle (parents en haut, autres en bas), plus grands s'ils sont plus haut dans l'ordre d'appel ; places
// libres : cercle en pointillés et « + ». Seule animation : le chargement (tous sortent de sous le premier, à des vitesses
// différentes). Rien ne tourne ni ne pulse ; ni lien, ni bouton, ni texte. Mouvement réduit : image fixe. Purement décoratif.
interface Person { id: string, name: string, color: AvatarColor, parent: boolean }
// replay : augmenté par la liste après un nouvel ordre enregistré ; l'animation repart alors (retour du 12/12/2026).
const props = defineProps<{ childName: string, childColor: AvatarColor, people: Person[], max: number, replay?: number }>()

const C = 300
// Tous les contacts à la même distance, sans cercle tracé (retour du 12/12/2026) ; l'ordre se lit à la taille et au lien.
const ORBIT = 215
// Taille des bulles (retour du 12/12/2026) : selon la priorité (7 % de moins par rang) et la place libre (plus grandes
// quand il y a peu de contacts). Deux voisines (46° à 215 d'écart) ne se touchent jamais : rayon ≤ 64 sur 168 d'écart.
const sizeOf = (k: number) => {
  const n = props.people.length
  const base = n <= 2 ? 1.45 : n === 3 ? 1.35 : n === 4 ? 1.25 : n === 5 ? 1.12 : 1
  return base * (1 - 0.07 * k)
}
// Regroupés par rôle (retour du 12/12/2026) : les parents en haut, les autres contacts en bas, les places libres sur
// les côtés. Angles en degrés (0 = droite, -90 = haut).
const GAP = 60
const spread = (n: number, center: number) => Array.from({ length: n }, (_, i) => center + (i - (n - 1) / 2) * GAP)
const angles = computed(() => {
  const parents = props.people.filter((p) => p.parent).length
  const used = [...spread(parents, -90), ...spread(props.people.length - parents, 90)]
  const near = (a: number, u: number) => Math.abs((((a - u) % 360) + 540) % 360 - 180)
  const free = [180, 0, 150, 30, 210, -30, 120, 60, 240, -60].filter((a) => used.every((u) => near(a, u) >= 55))
  return [...used, ...free]
})

const slots = computed(() => Array.from({ length: Math.max(props.max, props.people.length) }, (_, k) => props.people[k] ?? null))
const drawOrder = computed(() => slots.value.map((_, k) => k).reverse())
const initial = (n: string) => (n.trim()[0] ?? '?').toLocaleUpperCase()
const fill = (c: AvatarColor) => colorToken(c)

const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

// Éléments animés, mis à jour à chaque image (attributs SVG, sans passer par la réactivité de Vue).
const ctr = ref<SVGGElement | null>(null)
const groups = ref<SVGGElement[]>([])
const link = ref<SVGCircleElement | null>(null)
const pluses = ref<SVGPathElement[]>([])

const ease = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : 1 - (1 - x) ** 3)
const set = (e: Element | undefined | null, k: string, v: string | number) => { if (e) e.setAttribute(k, String(v)) }

let raf = 0
let t0 = 0
// Chargement (retours du 12/12/2026) : le premier contact apparaît, puis tous les autres sortent en même temps de
// sous lui et glissent sur le cercle, dans le sens des aiguilles d'une montre, jusqu'à leur place, chacun à sa vitesse
// (proportionnelle à la distance) ; les places libres ensuite. Doux, sans rebond ; rien ne tourne ; l'animation s'arrête une fois tout en place.
const FIRST = 0.4
const OUT = 0.9
// Même durée pour tous : chacun va d'autant plus vite que sa place est loin ; ils s'éventaillent sans se chevaucher.
const durOf = (_k: number) => 1.1
const smooth = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x))
const endOfPeople = () => OUT + durOf(Math.max(1, props.people.length - 1))
const startOf = (k: number) => (k < props.people.length ? (k === 0 ? FIRST : OUT) : endOfPeople() + (k - props.people.length) * 0.1)
let still = false
function frame(now: number) {
  const sec = reduce || still ? 99 : (now - t0) / 1000
  set(ctr.value, 'transform', `translate(${C} ${C}) scale(${smooth(sec / 0.6)})`)
  set(link.value, 'opacity', ease((sec - 0.3) / 0.6))
  slots.value.forEach((p, k) => {
    const st = startOf(k)
    const target = angles.value[k] ?? k * 60
    let deg = target, grow = smooth((sec - st) / 0.6)
    if (p && k > 0) {
      const from = angles.value[0] ?? target
      // Tous dans le même sens, celui des aiguilles d'une montre (retour du 12/12/2026).
      const delta = (target - from + 360) % 360
      const q = smooth((sec - st) / durOf(k))
      deg = from + delta * q
      grow = sec < st ? 0 : 0.35 + 0.65 * q
    }
    const a = (deg * Math.PI) / 180
    const x = C + ORBIT * Math.cos(a), y = C + ORBIT * Math.sin(a)
    set(groups.value[k], 'transform', `translate(${x} ${y}) scale(${grow * (p ? sizeOf(k) : 1)})`)
    if (!p) set(pluses.value[k], 'opacity', ease((sec - st - 0.2) / 0.4) * 0.6)
  })
  if (!reduce && !still && sec < Math.max(endOfPeople(), startOf(slots.value.length - 1)) + 1) raf = requestAnimationFrame(frame)
}
// Animation déjà jouée avec des contacts : un changement ensuite se pose sans animation.
let played = false
function start() {
  cancelAnimationFrame(raf)
  still = false
  if (props.people.length) played = true
  t0 = performance.now()
  raf = requestAnimationFrame(frame)
}
// Dessin final, sans animation : chacun directement à sa place.
function settle() {
  cancelAnimationFrame(raf)
  still = true
  frame(performance.now())
}
onMounted(start)
onBeforeUnmount(() => cancelAnimationFrame(raf))
// Contacts changés (ajout, ordre) : chacun va à sa nouvelle place sans animation ; elle ne rejoue qu'une fois le
// réglage appliqué sur le téléphone (`replay`, retour du 12/12/2026).
watch(() => props.people.map((p) => `${p.id}:${p.name}:${p.color}:${p.parent}`).join('|'), () => { groups.value = []; void nextTick(played ? settle : start) })
watch(() => props.replay, () => { void nextTick(start) })
</script>

<template>
  <div class="family-circle" aria-hidden="true">
    <svg viewBox="-12 -12 624 624">
      <defs>
        <radialGradient id="family-glow"><stop offset="0" stop-color="#d9875a" stop-opacity=".35" /><stop offset="1" stop-color="#d9875a" stop-opacity="0" /></radialGradient>
      </defs>
      <g>
      </g>
      <g>
      </g>
      <!-- Un cercle plein qui relie tous les contacts (retour du 12/12/2026), sous les bulles. -->
      <circle ref="link" :cx="C" :cy="C" :r="ORBIT" fill="none" stroke="var(--k-line, #e4ddd1)" stroke-width="4" opacity="0" />
      <g ref="ctr" :transform="`translate(${C} ${C}) scale(0)`">
        <circle r="120" fill="url(#family-glow)" />
        <circle r="92" fill="none" stroke="#e9c4a6" stroke-width="7" />
        <circle r="80" :fill="fill(childColor)" />
        <text class="ini big">{{ initial(childName) }}</text>
      </g>
      <g>
        <!-- Dessinés du dernier au premier : les contacts sortent de sous le premier (retour du 12/12/2026). -->
        <g v-for="k in drawOrder" :key="`n${k}-${slots[k]?.id ?? 'free'}`" :ref="(e) => { if (e) groups[k] = e as SVGGElement }" transform="scale(0)">
          <template v-if="slots[k]">
            <circle r="44" :fill="fill(slots[k]!.color)" />
            <text class="ini">{{ initial(slots[k]!.name) }}</text>
            <text class="lbl" y="72">{{ slots[k]!.name }}</text>
          </template>
          <template v-else>
            <circle r="30" fill="var(--surface, #fff)" stroke="var(--k-line, #b9b3a6)" stroke-width="4" stroke-dasharray="8 7" />
            <path :ref="(e) => { if (e) pluses[k] = e as SVGPathElement }" d="M-9 0H9M0-9V9" stroke="var(--k-line, #b9b3a6)" stroke-width="4" stroke-linecap="round" opacity="0" />
          </template>
        </g>
      </g>
    </svg>
  </div>
</template>

<style scoped>
.family-circle {
  margin-bottom: 12px;
  padding: 6px;
  border-radius: 24px;
  background: var(--surface);
}
svg {
  display: block;
  /* Carte plus petite (retour du 12/12/2026). */
  width: min(100%, 250px);
  height: auto;
  margin: 0 auto;
  /* Cadre serré sur le cercle (retour du 12/12/2026) : les ondes d'appel peuvent en déborder un peu. */
  overflow: visible;
}
.ini {
  fill: #fff;
  font: 900 30px var(--font, Nunito), sans-serif;
  text-anchor: middle;
  dominant-baseline: central;
}
.ini.big {
  font-size: 64px;
}
.lbl {
  fill: var(--text);
  font: 800 19px var(--font, Nunito), sans-serif;
  text-anchor: middle;
}
</style>
