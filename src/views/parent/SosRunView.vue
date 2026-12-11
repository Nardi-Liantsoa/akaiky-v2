<script setup lang="ts">
import { onBeforeRouteLeave } from 'vue-router'
import { resetJournalView } from '../../store/journalView'
import { computed, onMounted, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { ApiError } from '../../api/http'
import { getSosRun, type SosRunDetails } from '../../api/sos'
import SosRunSteps from '../../components/sos/SosRunSteps.vue'
import AppIcon from '../../components/ui/AppIcon.vue'
import PageHeader from '../../components/ui/PageHeader.vue'
import StatusBlock from '../../components/ui/StatusBlock.vue'
import { locale, useT } from '../../composables/useT'
import { errorText } from '../../lib/errors'
import { formatDateTime } from '../../lib/format'
import { children, loadChildren } from '../../store/children'

// SOS resté hors ligne (NAR-256) : le déroulé du SOS natif reçu au retour du réseau (SMS, appels,
// secours), ouvert depuis le journal. Lecture seule, sans position ni numéro ; tout membre. Un
// déroulé rattaché depuis à une alerte en ligne renvoie vers elle.
const t = useT()
const route = useRoute()
const id = computed(() => String(route.params.id ?? ''))
const run = ref<SosRunDetails | null>(null)
const status = ref<'loading' | 'ready' | 'error' | 'missing'>('loading')
const loadError = ref('')

const name = computed(() => children.items.find((c) => c.id === run.value?.childId)?.firstName ?? '…')
// Celui qui a décroché (dernier appel décroché) et quand, pour la carte de l'issue (board 36).
const answerer = computed(() => {
  const r = run.value
  if (!r || r.outcome !== 'answered') return null
  const last = [...r.steps].reverse().find((st) => st.kind === 'call' && st.result === 'answered')
  return last?.contact ? { who: last.contact, atS: last.atS } : null
})
const okOutcome = computed(() => run.value?.outcome === 'answered' || run.value?.outcome === 'handled')
const outcome = computed(() => {
  const r = run.value
  if (!r) return ''
  const s = t.value.sosRun
  // Contact qui a décroché en dernier : celui que le SOS a joint ; un appel reçu ensuite (incoming) a
  // mis fin à la cascade : personne de nommé (même règle que le serveur, answeredContactId).
  const last = [...r.steps].reverse().find((st) => st.kind === 'incoming' || (st.kind === 'call' && st.result === 'answered'))
  const who = last?.kind === 'call' ? last.contact : null
  return r.outcome === 'answered' ? (who ? s.answeredBy(who) : s.answered)
    : r.outcome === 'emergency' ? s.emergency : r.outcome === 'cancelled' ? s.cancelled(name.value)
      : r.outcome === 'handled' ? s.handled : s.interrupted
})

let issued = 0
async function load() {
  const current = id.value
  const n = ++issued
  try {
    const r = await getSosRun(current)
    if (n !== issued) return
    run.value = r
    status.value = 'ready'
  } catch (e) {
    if (n !== issued) return
    status.value = e instanceof ApiError && e.status === 404 ? 'missing' : 'error'
    loadError.value = errorText(e, t.value)
  }
}
watch(id, () => { run.value = null; status.value = 'loading'; void load() })
onMounted(() => { void loadChildren(); void load() })
// Quitté pour un autre écran que le journal : l'état gardé du journal est oublié.
onBeforeRouteLeave((to) => { if (to.name !== 'journal') resetJournalView() })
</script>

<template>
  <section class="sos-run">
    <!-- Refonte (NAR-270, PDF page 29) : « ‹ SOS de Fy » daté, carte de l'issue, « Ce qui s'est passé », note. -->
    <PageHeader :back="{ name: 'journal' }" :back-label="t.sosRun.back" :title="run ? t.sosRun.heading(name) : t.sosAlert.label" :subtitle="run ? formatDateTime(run.startedAt, locale) : undefined" />
    <StatusBlock v-if="status === 'loading'" state="loading" />
    <template v-else-if="status === 'missing' || status === 'error'">
      <StatusBlock :state="status === 'missing' ? 'empty' : 'error'" card :text="status === 'missing' ? t.sosRun.notFound : loadError" @retry="load" />
    </template>
    <template v-else-if="run">
      <!-- Canvas, board 36 (NAR-307) : l'issue d'abord, avec celui qui a répondu et le délai ; la frise en secondes ;
           l'explication « sans Internet » en encadré jaune. -->
      <header class="outcome-card" :class="okOutcome ? 'good' : 'plain'">
        <span v-if="answerer" class="oc-av" aria-hidden="true">{{ answerer.who.charAt(0).toLocaleUpperCase() }}</span>
        <span class="oc-text">
          <strong class="outcome" role="status">{{ outcome }}</strong>
          <span v-if="answerer">{{ t.sosRun.afterPress(answerer.atS < 60 ? `${answerer.atS} s` : `${Math.round(answerer.atS / 60)} min`, name) }}</span>
          <span v-else class="oc-kind">{{ run.alertId ? t.sosRun.titleOnline : t.sosRun.title }}</span>
        </span>
      </header>
      <section class="card" aria-labelledby="sos-run-steps">
        <h2 id="sos-run-steps" class="steps-title">{{ t.sosRun.whatHappened }}</h2>
        <SosRunSteps v-if="run.steps.length" story :runs="[run]" :child-name="name" />
        <p v-else class="empty">{{ t.sosRun.noSteps }}</p>
      </section>
      <p v-if="!run.alertId" class="note yellow"><AppIcon name="info" :size="18" />{{ t.sosRun.noInternet(name) }}</p>
      <p v-else class="note"><AppIcon name="info" :size="18" />{{ t.sosRun.offlineNote }}</p>
      <RouterLink v-if="run.alertId" class="btn" :to="{ name: 'sos', params: { id: run.alertId } }">{{ t.sosRun.openAlert }}</RouterLink>
    </template>
  </section>
</template>

<style scoped>
/* Canvas, board 36 (NAR-307). */
.outcome-card {
  display: flex;
  align-items: center;
  gap: 14px;
  margin-bottom: 12px;
  padding: 16px;
  border-radius: 22px;
  background: var(--surface);
}
.outcome-card.good {
  background: var(--k-green-soft, #e3f2e8);
}
.oc-av {
  display: grid;
  flex: none;
  place-items: center;
  width: 48px;
  height: 48px;
  border-radius: 50%;
  background: #2e6fd1;
  color: #fff;
  font-size: 20px;
  font-weight: 900;
}
.oc-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.oc-text .outcome {
  margin: 0;
  font-size: 18px;
  font-weight: 900;
}
.good .oc-text .outcome {
  color: var(--k-green-ink, #206b4a);
}
.oc-text > span {
  color: var(--k-soft, #464a55);
  font-size: 13px;
  font-weight: 700;
}
.note.yellow {
  padding: 12px 14px;
  border-radius: 16px;
  background: var(--k-butter, #fff1d6);
  color: #5c4300;
}
.sos-run {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.head {
  padding: var(--space-4);
  border-radius: var(--radius);
  background: color-mix(in srgb, var(--sos) 12%, var(--surface));
}
.kicker {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 0 var(--space-1);
  color: var(--sos-deep);
  font-weight: 800;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}
.head h1 {
  margin: 0;
}
.meta {
  margin: var(--space-1) 0 0;
  color: var(--text-soft);
  font-weight: 700;
}
.outcome {
  margin: 0;
  font-size: 1.3rem;
  font-weight: 900;
}
.card {
  padding: var(--space-3) var(--space-4);
  border-radius: var(--radius-sm);
  background: var(--surface);
  box-shadow: 0 2px 10px rgb(0 0 0 / 8%);
}
.steps-title {
  margin: 0 0 var(--space-3);
  color: var(--text-soft);
  font-size: var(--fs-small);
  font-weight: 900;
  letter-spacing: 0.05em;
  text-transform: uppercase;
}
.empty,
.note {
  margin: 0;
  color: var(--text-soft);
  font-size: var(--fs-small);
  font-weight: 600;
}
.note {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  padding: var(--space-3);
  border-radius: var(--radius-sm);
  background: var(--surface-muted);
}
.btn {
  text-align: center;
  text-decoration: none;
}
</style>
