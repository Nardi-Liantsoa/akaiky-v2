<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { locale, useT } from '../../composables/useT'
import { auth } from '../../store/auth'

// Perte et retour du réseau (canvas, animation 23, NAR-310). Hors ligne (navigator.onLine,
// événements online/offline, ou session gardée hors ligne par auth.offline = 'network') :
// « Pas d'Internet · infos de HH:MM » descend (280 ms) sous la zone sûre ; l'heure est celle
// de la dernière fois où l'app était en ligne. Retour : « De nouveau en ligne · à jour » en
// vert 2 s, puis remonte (200 ms). Sans glissement sous prefers-reduced-motion.
const t = useT()
const browserOffline = ref(typeof navigator !== 'undefined' && navigator.onLine === false)
const offline = computed(() => browserOffline.value || auth.offline === 'network')
const lastOnline = ref(new Date())
const back = ref(false)
let backTimer: ReturnType<typeof setTimeout> | undefined

const time = computed(() => new Intl.DateTimeFormat(locale.value, { hour: '2-digit', minute: '2-digit' }).format(lastOnline.value))

watch(offline, (now) => {
  clearTimeout(backTimer)
  back.value = !now
  if (!now) backTimer = setTimeout(() => { back.value = false }, 2000)
})
// Heure des infos affichées : la dernière minute connue en ligne.
const tick = setInterval(() => { if (!offline.value) lastOnline.value = new Date() }, 30_000)
const goOffline = () => { if (!offline.value) lastOnline.value = new Date(); browserOffline.value = true }
const goOnline = () => { browserOffline.value = false }

onMounted(() => {
  window.addEventListener('offline', goOffline)
  window.addEventListener('online', goOnline)
})
onBeforeUnmount(() => {
  window.removeEventListener('offline', goOffline)
  window.removeEventListener('online', goOnline)
  clearTimeout(backTimer)
  clearInterval(tick)
})
</script>

<template>
  <Teleport to="body">
    <Transition name="net">
      <div v-if="offline || back" class="net-banner" :class="offline ? 'off' : 'on'" role="status">{{ offline ? t.motion.offline(time) : t.motion.backOnline }}</div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.net-banner {
  position: fixed;
  z-index: 51;
  top: calc(var(--safe-top) + var(--space-2));
  left: 50%;
  max-width: calc(100% - 2 * var(--space-3) - var(--safe-left) - var(--safe-right));
  padding: var(--space-2) var(--space-4);
  border-radius: var(--radius-pill);
  font-size: 14px;
  font-weight: 800;
  text-align: center;
  transform: translateX(-50%);
}
.off {
  background: #1f2430;
  color: #fff;
}
.on {
  background: #2f9e62;
  color: #fff;
}
.net-enter-active {
  transition: transform var(--duree-feuille) var(--courbe-entree), opacity var(--duree-feuille) var(--courbe-entree);
}
.net-leave-active {
  transition: transform var(--duree-petit) var(--courbe-sortie), opacity var(--duree-petit) var(--courbe-sortie);
}
.net-enter-from,
.net-leave-to {
  transform: translate(-50%, calc(-100% - var(--space-3) - var(--safe-top)));
  opacity: 0;
}
</style>
