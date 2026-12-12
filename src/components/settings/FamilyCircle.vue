<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { colorToken, type AvatarColor } from '../../lib/avatar'

// Cercle familial animé (maquette « Cercle familial animé », 12/12/2026) : l'enfant au centre, chaque contact sur sa
// place ; plus il est haut dans l'ordre d'appel, plus il est grand. L'enfant « appelle » ses contacts un à un dans cet ordre (un point part du centre, le contact sonne). Places
// libres : cercle en pointillés et « + ». Aucun lien tracé vers le centre (retour du 12/12/2026) ; seul le point d'appel le parcourt. Les autres contacts ne sont jamais estompés pendant un appel. Sans bouton (ni rejouer ni pause) ni texte dessous (décisions utilisateur) ;
// mouvement réduit : image fixe. Purement décoratif : la liste dessous porte l'information.
interface Person { id: string, name: string, color: AvatarColor, parent: boolean }
const props = defineProps<{ childName: string, childColor: AvatarColor, people: Person[], max: number }>()

const C = 300
// Tous les contacts à la même distance, sans cercle tracé (retour du 12/12/2026) ; l'ordre se lit à la taille et au lien.
const ORBIT = 215
const W = [1.18, 1.06, 0.96, 0.88, 0.8, 0.72]
// Regroupés par rôle (retour du 12/12/2026) : les parents en haut, les autres contacts en bas, les places libres sur
// les côtés. Angles en degrés (0 = droite, -90 = haut).
const GAP = 38
const spread = (n: number, center: number) => Array.from({ length: n }, (_, i) => center + (i - (n - 1) / 2) * GAP)
const angles = computed(() => {
  const parents = props.people.filter((p) => p.parent).length
  const used = [...spread(parents, -90), ...spread(props.people.length - parents, 90)]
  const free = [180, 0, 145, 35, 215, -35].filter((a) => used.every((u) => Math.abs((((a - u) % 360) + 540) % 360 - 180) >= 34))
  return [...used, ...free]
})
const START = 3.4
// Calme (retour du 12/12/2026 : « pas de migraine ») : appel lent, une seule onde, pas de secousse.
const PER = 4

const slots = computed(() => Array.from({ length: Math.max(props.max, props.people.length) }, (_, k) => props.people[k] ?? null))
const initial = (n: string) => (n.trim()[0] ?? '?').toLocaleUpperCase()
const fill = (c: AvatarColor) => colorToken(c)

const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

// Éléments animés, mis à jour à chaque image (attributs SVG, sans passer par la réactivité de Vue).
const ctr = ref<SVGGElement | null>(null)
const halo = ref<SVGCircleElement | null>(null)
const cring = ref<SVGCircleElement | null>(null)
const groups = ref<SVGGElement[]>([])
const dots = ref<SVGCircleElement[]>([])
const rip1 = ref<SVGCircleElement[]>([])
const rip2 = ref<SVGCircleElement[]>([])
const rings = ref<SVGCircleElement[]>([])
const pluses = ref<SVGPathElement[]>([])
// Onde qui part du centre, à intervalle régulier (retour du 12/12/2026) : un seul anneau, lent et léger.
const waves = ref<SVGCircleElement[]>([])
const WAVE_S = 5

const ease = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : 1 - (1 - x) ** 3)
const pop = (x: number) => { if (x <= 0) return 0; if (x >= 1) return 1; const c = 1.70158; return 1 + (c + 1) * (x - 1) ** 3 + c * (x - 1) ** 2 }
const set = (e: Element | undefined | null, k: string, v: string | number) => { if (e) e.setAttribute(k, String(v)) }

let raf = 0
let t0 = 0
let last = 0
let rot = 0
function frame(now: number) {
  const dt = now - last
  last = now
  const sec = reduce ? 99 : (now - t0) / 1000
  if (!reduce && sec > 3) rot += dt * 0.0012
  set(ctr.value, 'transform', `translate(${C} ${C}) scale(${pop(sec / 0.7)})`)
  const pulse = (Math.sin(sec * 0.9) + 1) / 2
  set(halo.value, 'r', 112 + pulse * 10)
  set(cring.value, 'stroke-width', 7)
  waves.value.forEach((w, i) => {
    if (reduce || sec < 1) { set(w, 'opacity', 0); return }
    if (i > 0) { set(w, 'opacity', 0); return }
    const q = ((sec - 1) / WAVE_S) % 1
    // Jusqu'au-delà des contacts (retour du 12/12/2026), bord du cadre ; douce, sans à-coup.
    set(w, 'r', 92 + ease(q) * (310 - 92))
    set(w, 'opacity', (1 - q) * 0.22)
    set(w, 'stroke-width', 3)
  })
  const n = props.people.length
  let ck = -1, ph = 0
  if (!reduce && n && sec >= START) { const c = (sec - START) / PER; ck = Math.floor(c) % n; ph = c % 1 }
  slots.value.forEach((p, k) => {
    const R = ORBIT
    const a = (((angles.value[k] ?? k * 60) + rot) * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a)
    const x = C + R * ca, y = C + R * sa
    const w = p ? W[k] : 1
    const st = p ? 1 + k * 0.35 : 2.6 + k * 0.1
    const calling = k === ck
    const hi = 1 + (calling ? 0.05 * Math.sin(Math.min(1, ph / 0.6) * Math.PI) : 0)
    const sc = pop((sec - st) / 0.6)
    const g = groups.value[k]
    set(g, 'transform', `translate(${x} ${y}) scale(${sc * hi * w})`)
    const r0 = 92, r1 = p ? 46 * w : 32, len = R - r0 - r1
    if (p) {
      const dot = dots.value[k]
      if (calling && ph < 0.45) {
        const dd = r0 + len * ease(ph / 0.45)
        set(dot, 'cx', C + dd * ca); set(dot, 'cy', C + dd * sa); set(dot, 'opacity', 1)
      } else set(dot, 'opacity', 0)
      // Une seule onde douce autour du contact appelé.
      const r = rip1.value[k]
      if (calling && ph > 0.4) { const q = Math.min(1, (ph - 0.4) / 0.5); set(r, 'r', 44 + ease(q) * 30); set(r, 'opacity', (1 - q) * 0.35) } else set(r, 'opacity', 0)
      set(rip2.value[k], 'opacity', 0)
    } else {
      // Places libres immobiles.
      set(rings.value[k], 'r', 30)
      set(pluses.value[k], 'opacity', ease((sec - st - 0.4) / 0.5) * 0.6)
    }
  })
  if (!reduce) raf = requestAnimationFrame(frame)
}
function start() {
  cancelAnimationFrame(raf)
  t0 = performance.now()
  last = t0
  rot = 0
  raf = requestAnimationFrame(frame)
}
onMounted(start)
onBeforeUnmount(() => cancelAnimationFrame(raf))
// Contacts changés (ajout, ordre) : l'animation repart, chacun à sa nouvelle place.
watch(() => props.people.map((p) => `${p.id}:${p.name}:${p.color}:${p.parent}`).join('|'), () => { groups.value = []; void Promise.resolve().then(start) })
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
      <g>
        <template v-for="(p, k) in slots" :key="`d${k}`">
          <circle v-if="p" :ref="(e) => { if (e) dots[k] = e as SVGCircleElement }" r="8" :fill="fill(p.color)" opacity="0" />
        </template>
      </g>
      <g>
        <circle v-for="i in 2" :key="`w${i}`" :ref="(e) => { if (e) waves[i - 1] = e as SVGCircleElement }" :cx="C" :cy="C" r="92" fill="none" :stroke="fill(childColor)" stroke-width="4" opacity="0" />
      </g>
      <g ref="ctr" :transform="`translate(${C} ${C}) scale(0)`">
        <circle ref="halo" r="120" fill="url(#family-glow)" />
        <circle ref="cring" r="92" fill="none" stroke="#e9c4a6" stroke-width="7" />
        <circle r="80" :fill="fill(childColor)" />
        <text class="ini big">{{ initial(childName) }}</text>
      </g>
      <g>
        <g v-for="(p, k) in slots" :key="`n${k}-${p?.id ?? 'free'}`" :ref="(e) => { if (e) groups[k] = e as SVGGElement }" transform="scale(0)">
          <template v-if="p">
            <circle :ref="(e) => { if (e) rip1[k] = e as SVGCircleElement }" r="44" fill="none" :stroke="fill(p.color)" stroke-width="4" opacity="0" />
            <circle :ref="(e) => { if (e) rip2[k] = e as SVGCircleElement }" r="44" fill="none" :stroke="fill(p.color)" stroke-width="4" opacity="0" />
            <circle r="44" :fill="fill(p.color)" />
            <text class="ini">{{ initial(p.name) }}</text>
            <text class="lbl" y="72">{{ p.name }}</text>
          </template>
          <template v-else>
            <circle :ref="(e) => { if (e) rings[k] = e as SVGCircleElement }" r="30" fill="var(--surface, #fff)" stroke="var(--k-line, #b9b3a6)" stroke-width="4" stroke-dasharray="8 7" />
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
  width: 100%;
  height: auto;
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
