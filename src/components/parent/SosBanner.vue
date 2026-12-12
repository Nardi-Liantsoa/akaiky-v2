<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { activeSos, type SosSummary } from '../../api/sos'
import { useT } from '../../composables/useT'
import { dismiss, DISMISS_KEY, parseDismissed, prune, serializeDismissed, visibleAlerts, type Dismissed } from '../../lib/sosDismiss'
import { sweepSosNotifications } from '../../lib/sosNotifications'
import { shortDuration } from '../../lib/sosTime'
import { auth } from '../../store/auth'
import { children, loadChildren } from '../../store/children'
import { family } from '../../store/family'
import { sosAlerts } from '../../store/sosAlerts'
import AppIcon from '../ui/AppIcon.vue'
import ChildAvatar from './ChildAvatar.vue'

// Alertes SOS en cours de la famille (NAR-249), en haut de chaque onglet de l'app parent :
// relues toutes les 5 s (une requête pour tous les enfants), même sans notification (téléphone
// sans services Google, notifications refusées). Sur l'écran d'une alerte : les autres seulement
// (un second enfant en SOS ne passe jamais inaperçu).
// « × » (NAR-251) : masque cette alerte sur ce téléphone, dans son état du moment ; elle revient si
// son état change. Chaque lecture retire aussi du volet les notifications SOS devenues sans objet.
const POLL_MS = 5000
// edge : posé en haut de l'écran plein de l'alerte (sous la barre d'état, avec ses marges).
defineProps<{ edge?: boolean }>()
const t = useT()
const route = useRoute()
const alerts = ref<SosSummary[]>([])
const now = ref(Date.now())
const user = () => auth.user?.id ?? ''
const readDismissed = (): Dismissed[] => { try { return parseDismissed(localStorage.getItem(DISMISS_KEY), user()) } catch { return [] } }
const dismissed = ref<Dismissed[]>(readDismissed())
// Liste vide : la clé est effacée (rien d'écrit par défaut).
watch(dismissed, (d) => {
  try { if (d.length && user()) localStorage.setItem(DISMISS_KEY, serializeDismissed(user(), d)); else localStorage.removeItem(DISMISS_KEY) } catch { /* stockage indisponible */ }
})
watch(user, () => { dismissed.value = readDismissed() })
const shown = computed(() => {
  const list = visibleAlerts(alerts.value, dismissed.value)
  return route.name === 'sos' ? list.filter((a) => a.id !== String(route.params.id)) : list
})
const hide = (a: SosSummary) => { dismissed.value = dismiss(dismissed.value, a) }
const nameOf = (childId: string) => children.items.find((c) => c.id === childId)?.firstName ?? '…'
const childOf = (childId: string) => children.items.find((c) => c.id === childId) ?? null

let timer: ReturnType<typeof setInterval> | undefined
async function read() {
  if (!family.data || document.visibilityState !== 'visible') return
  try {
    const { alerts: list } = await activeSos()
    alerts.value = list
    sosAlerts.items = list
    const kept = prune(dismissed.value, list)
    if (kept.length !== dismissed.value.length) dismissed.value = kept
    void sweepSosNotifications(list)
    // Enfant pas encore dans la liste chargée (ajouté depuis un autre téléphone) : relue.
    if (list.some((a) => !children.items.some((c) => c.id === a.childId))) void loadChildren(true)
  } catch {
    // Hors ligne : les alertes déjà vues restent affichées.
  }
  now.value = Date.now()
}
// Famille rechargée en échec (hors ligne) : les alertes connues restent ; plus de famille : vidées.
watch(() => family.status, (s) => { if (s === 'ready') void read(); else if (s === 'none') { alerts.value = []; sosAlerts.items = [] } })
// Retour au premier plan : relues tout de suite (cible : moins de 3 s entre les apps).
const onVisible = () => { if (document.visibilityState === 'visible') void read() }
onMounted(() => { void read(); timer = setInterval(() => { void read() }, POLL_MS); document.addEventListener('visibilitychange', onVisible) })
// Bandeau démonté (déconnexion, autre compte) : plus personne ne relit, la liste partagée est vidée.
onBeforeUnmount(() => { clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); sosAlerts.items = [] })
</script>

<template>
  <section v-if="shown.length" class="sos-banners" :class="{ edge }" :aria-label="t.sosAlert.bannerLabel">
    <!-- Canvas, board 35 (NAR-307) : l'enfant à sa couleur, le temps qui court, qui s'en occupe, puis deux actions :
         Appeler (le réflexe) et Voir l'alerte ; × en haut à droite (masque cette alerte sur ce téléphone). -->
    <div v-for="a in shown" :key="a.id" class="sos-banner" :class="a.status" role="alert">
      <!-- Canvas (NAR-310, animation 21) : prise en charge = couche verte en fondu (400 ms). -->
      <span class="ok-layer" aria-hidden="true" />
      <div class="b-head">
        <span class="b-av" aria-hidden="true"><span v-if="a.status === 'active'" class="ring" /><span v-if="a.status === 'active'" class="ring late" /><ChildAvatar :name="nameOf(a.childId)" :color="childOf(a.childId)?.avatarColor ?? 'yellow'" :size="40" /></span>
        <span class="b-text">
          <strong class="title">{{ t.sosAlert.title(nameOf(a.childId)) }}</strong>
          <span class="sub">{{ t.sosAlert.agoShort(shortDuration(now - Date.parse(a.startedAt), t)) }} · {{ a.status === 'handled' ? t.sosAlert.handledShort : a.coming ? (a.coming.isMe ? t.sosAlert.meComingShort : t.sosAlert.comingShort(a.coming.name)) : t.sosAlert.nobodyYet }}</span>
        </span>
      </div>
      <div class="b-acts">
        <a v-if="childOf(a.childId)?.phone" class="b-btn call" :href="`tel:${childOf(a.childId)!.phone}`" :aria-label="t.sosAlert.callLabel(nameOf(a.childId))">{{ t.sosAlert.callShort }}</a>
        <RouterLink class="b-btn see" :to="{ name: 'sos', params: { id: a.id } }">{{ t.sosAlert.seeAlert }}</RouterLink>
      </div>
      <button type="button" class="close" :aria-label="t.sosAlert.dismiss(nameOf(a.childId))" @click="hide(a)">
        <AppIcon name="cross" :size="20" />
      </button>
    </div>
  </section>
</template>

<style scoped>
/* Canvas, board 35 (NAR-307). */
.sos-banners .sos-banner {
  flex-direction: column;
  align-items: stretch;
  padding: 16px;
}
.b-head {
  display: flex;
  align-items: center;
  gap: 12px;
  padding-right: 40px;
}
.b-av {
  flex: none;
  border-radius: 50%;
  box-shadow: 0 0 0 3px rgb(255 255 255 / 0.9);
}
.b-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.b-acts {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(0, 1fr));
  gap: 8px;
  margin-top: 12px;
}
.b-btn {
  display: grid;
  place-items: center;
  min-height: 48px;
  border-radius: 14px;
  font-weight: 900;
  text-decoration: none;
}
.b-btn.call {
  background: var(--k-card, #fff);
  color: var(--k-sos-ink, #c7342b);
}
.b-btn.see {
  background: rgb(0 0 0 / 0.16);
  color: #fff;
}
.sos-banners {
  display: grid;
  gap: var(--space-2);
  margin-bottom: var(--space-4);
}
.sos-banners.edge {
  margin: 0;
  padding: calc(var(--space-2) + var(--safe-top)) calc(var(--gutter) + var(--safe-right)) var(--space-2) calc(var(--gutter) + var(--safe-left));
  background: var(--bg);
}
.sos-banner {
  position: relative;
  display: flex;
  min-height: var(--tap);
  border-radius: 20px;
  background: var(--sos);
  color: var(--on-color);
}
.link {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  padding: var(--space-4);
  color: inherit;
  text-decoration: none;
}
.kicker {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding-right: var(--tap);
  font-size: var(--fs-small);
  font-weight: 900;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}
.title {
  font-size: 1.15rem;
  font-weight: 900;
  line-height: 1.25;
}
.sub {
  font-size: var(--fs-small);
  opacity: 0.95;
}
.close {
  position: absolute;
  top: var(--space-1);
  right: var(--space-1);
  display: grid;
  flex-shrink: 0;
  place-items: center;
  width: var(--tap);
  height: var(--tap);
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: inherit;
  cursor: pointer;
}
.close:focus-visible {
  outline: 2px solid currentColor;
  outline-offset: -4px;
}
.sos-banner.handled {
  background: var(--sos-deep);
}
/* Couche verte sous le contenu (isolation) : seule son opacité change. */
.sos-banner {
  isolation: isolate;
}
.ok-layer {
  position: absolute;
  inset: 0;
  z-index: -1;
  border-radius: inherit;
  background: var(--call);
  opacity: 0;
  transition: opacity 400ms var(--courbe-entree);
}
.handled .ok-layer {
  opacity: 1;
}
/* Ondes du SOS (canvas, animation 7) : deux anneaux décalés autour de l'enfant, boucle de 2 s,
   tant que l'alerte est active ; un anneau fixe sous prefers-reduced-motion. */
.b-av {
  position: relative;
  display: inline-grid;
}
.ring {
  position: absolute;
  z-index: -1;
  inset: -3px;
  border: 2px solid currentColor;
  border-radius: 50%;
  opacity: 0.4;
  animation: sos-ring 2s var(--courbe-sortie) infinite;
}
.ring.late {
  animation-delay: -1s;
}
@media (prefers-reduced-motion: reduce) {
  .ring.late {
    display: none;
  }
}
@keyframes sos-ring {
  from { opacity: 0.7; transform: scale(1); }
  to { opacity: 0; transform: scale(1.7); }
}
.open {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-height: var(--tap);
  margin-top: var(--space-2);
  border-radius: var(--radius-pill);
  background: var(--surface);
  color: var(--sos-deep);
  font-weight: 800;
}
</style>
