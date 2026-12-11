<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import type { JournalItem } from '../../api/journal'
import { locale, useT } from '../../composables/useT'
import { formatClock, formatDay } from '../../lib/format'
import { formatPhone, isE164 } from '../../lib/phone'
import { QUICK_TINT, quickText } from '../../lib/quickMessages'
import { children } from '../../store/children'
import { contacts } from '../../store/contacts'
import ChildAvatar from '../parent/ChildAvatar.vue'
import QuickIcon from '../messages/QuickIcon.vue'
import AppIcon from '../ui/AppIcon.vue'

// Une ligne du journal (NAR-152, maquette écran 9). Appel bloqué : « Autoriser » ouvre
// l'ajout d'un contact pré-rempli avec le numéro (gestionnaires seulement, numéro connu).
// SOS (NAR-252) : « SOS » et son issue ; toute la ligne ouvre l'écran de l'alerte. Jamais de position.
// SOS resté hors ligne (NAR-256) : « SOS sans Internet » et son issue ; la ligne ouvre son déroulé.
// timeline : ligne de frise de la carte de l'enfant (maquette « Carte Rasoa », NAR-289) : point, titre, heure ;
// withDate : le jour avant l'heure (dernière activité d'un autre jour).
// rail : chronologie du journal (« Journal plus vivant », NAR-290) : heure, grande pastille reliée aux suivantes par un
// trait, « Pris en charge en N min » sous un SOS résolu.
const props = defineProps<{ item: JournalItem, childId: string, canAllow: boolean, timeline?: boolean, withDate?: boolean, rail?: boolean }>()
const emit = defineEmits<{ allow: [item: JournalItem, event: Event] }>()
// Chronologie racontée (canvas, board 02, NAR-294) : « Maman a appelé Rasoa », avatar du contact à sa couleur,
// message de l'enfant en bulle, appel bloqué avec « Autoriser » dans la ligne.
const childName = computed(() => children.items.find((c) => c.id === props.childId)?.firstName ?? '')
const contactColor = computed(() => {
  const i = props.item
  if (i.kind !== 'call_in' && i.kind !== 'call_out') return 'orange'
  return (contacts.childId === props.childId ? contacts.items.find((c) => c.id === i.contactId)?.avatarColor : null) ?? 'orange'
})
const story = computed(() => {
  const i = props.item
  const s = t.value.parent.log.tale
  if ((i.kind === 'call_in' || i.kind === 'call_out') && !i.emergencyWindow) {
    const who = i.name ?? (i.phone ? formatPhone(i.phone) : t.value.parent.log.unknownContact)
    const title = i.kind === 'call_in' ? s.called(who, childName.value) : s.calledBy(childName.value, who)
    const detail = i.durationS === null ? '' : i.durationS === 0 ? (i.kind === 'call_out' ? s.noAnswer : s.missed) : s.talked(Math.max(1, Math.round(i.durationS / 60)))
    return { kind: 'call' as const, who, title, detail }
  }
  if (i.kind === 'message') return { kind: 'bubble' as const, text: quickText(i.slot, t.value.child.quick.texts, i.text), detail: s.messageFrom(childName.value, i.readBy.map((x) => x.name).join(', ')) }
  if (i.kind === 'call_blocked' && !i.name) return { kind: 'blocked' as const, number: i.phone ? formatPhone(i.phone) : t.value.parent.log.hiddenNumber }
  return null
})
const t = useT()

const time = computed(() => formatClock(new Date(props.item.at)))
// Délai de prise en charge d'un SOS résolu, en minutes (au moins 1), pour la chronologie.
const handledIn = computed(() => {
  const i = props.item
  if (!props.rail || i.kind !== 'sos' || i.offline || i.status !== 'handled' || !i.handledAt) return null
  return Math.max(1, Math.round((Date.parse(i.handledAt) - Date.parse(i.at)) / 60000))
})
// Titres et détails selon la maquette (NAR-262, page 3) : « SOS résolu · Hanta a pris en charge à 16:02 »,
// « « Je suis arrivé » · Message rapide · vu par Maman », « Appel de Maman · Décroché · 2 min 14 s »,
// « Sortie du verrou · Code parent · 10 min ».
const view = computed(() => {
  const i = props.item
  const log = t.value.parent.log
  // Chronologie (maquette « Journal plus vivant ») : « Appel entrant / LIANTSOA · 4 min », « Message reçu / « … » ».
  if (props.rail && (i.kind === 'call_in' || i.kind === 'call_out') && !i.emergencyWindow) {
    const who = i.name ?? (i.phone ? formatPhone(i.phone) : log.unknownContact)
    const len = i.durationS === null ? '' : i.durationS === 0 ? (i.kind === 'call_out' ? log.row.noAnswer : log.row.missed) : log.live.callLen(i.durationS)
    return { tone: 'call', title: i.kind === 'call_in' ? log.live.callIn : log.live.callOut, detail: [who, len].filter(Boolean).join(' · ') }
  }
  if (props.rail && i.kind === 'message') {
    return { tone: 'message', title: log.live.msgIn, detail: log.row.quoted(quickText(i.slot, t.value.child.quick.texts, i.text)) + (i.readBy.length ? ` · ${log.row.seenBy(i.readBy.map((x) => x.name).join(', '))}` : '') }
  }
  const r = log.row
  const call = (s: number | null, outgoing: boolean) => (s === null ? '' : s === 0 ? (outgoing ? r.noAnswer : r.missed) : r.answered(log.duration(Math.floor(s / 60), s % 60)))
  switch (i.kind) {
    case 'call_out': return { tone: 'call', title: log.callOut(i.name ?? (i.phone ? formatPhone(i.phone) : log.unknownContact)), detail: call(i.durationS, true) }
    // Laissé sonner par la fenêtre des secours (NAR-196) : inconnu ou masqué, marqué comme tel.
    case 'call_in': return i.emergencyWindow
      ? { tone: 'call', title: log.callIn(i.name ?? (i.phone ? formatPhone(i.phone) : log.hiddenNumber)), detail: [log.emergencyWindow, call(i.durationS, false)].filter(Boolean).join(' · ') }
      : { tone: 'call', title: log.callIn(i.name ?? (i.phone ? formatPhone(i.phone) : log.unknownContact)), detail: call(i.durationS, false) }
    // Contact connu (nom) : bloqué pendant une plage « école » (NAR-176).
    case 'call_blocked': return i.name
      ? { tone: 'blocked', title: log.blockedContact(i.name), detail: `${log.duringSchedule} · ${log.notRung}` }
      // Numéro à part, jamais coupé (NAR-231) : à 360 px, « n'a pas sonné » passe à la ligne, pas lui.
      : { tone: 'blocked', title: log.blocked, number: i.phone ? formatPhone(i.phone) : '', detail: i.phone ? log.notRung : `${log.hiddenNumber} · ${log.notRung}` }
    case 'sos': {
      const child = children.items.find((c) => c.id === props.childId)?.firstName ?? log.sosChild
      // Resté hors ligne (NAR-256) : issue du SOS natif ; la ligne ouvre son déroulé.
      if (i.offline) {
        const detail = i.outcome === 'answered' ? (i.answeredBy ? log.sosAnsweredBy(i.answeredBy) : log.sosAnswered)
          : i.outcome === 'emergency' ? log.sosEmergency : i.outcome === 'cancelled' ? log.sosCancelled(child)
            : i.outcome === 'handled' ? log.sosRunHandled : log.sosInterrupted
        return { tone: 'sos', title: log.sosOffline, detail: r.bySms(detail), open: log.sosRunOpen(child, formatClock(new Date(i.at))) }
      }
      const at = i.handledAt ? formatClock(new Date(i.handledAt)) : ''
      const title = i.status === 'handled' ? r.sosResolved : i.status === 'cancelled' ? r.sosCancelledTitle : i.status === 'ended' ? r.sosEndedTitle : r.sosActiveTitle
      const detail = i.status === 'handled' ? (i.handledBy ? r.handledAt(i.handledBy, at) : r.handledAnonAt(at))
        : i.status === 'cancelled' ? r.cancelledBy(child) : i.status === 'ended' ? r.ended : r.active
      return { tone: 'sos', title, detail, open: log.sosOpen(child, formatClock(new Date(i.at))) }
    }
    // Sortie encore ouverte (NAR-253) : « en cours, jusqu'à 14:35 ».
    case 'unlock': {
      const how = i.source === 'remote' ? r.remote : r.byCode
      const length = i.ongoing && i.until ? log.unlockOngoing(formatClock(new Date(i.until))) : i.durationS ? log.unlockFor(Math.max(1, Math.round(i.durationS / 60))) : ''
      return { tone: 'unlock', title: r.unlock, detail: [how, length].filter(Boolean).join(' · ') }
    }
    default: return { tone: 'message', title: r.quoted(quickText(i.slot, t.value.child.quick.texts, i.text)), detail: [r.quick, i.readBy.length ? r.seenBy(i.readBy.map((x) => x.name).join(', ')) : ''].filter(Boolean).join(' · ') }
  }
})
// Seul un numéro E.164 complet peut devenir un contact (même règle que le formulaire) ;
// un numéro masqué ou un numéro court, jamais.
// « Autoriser » : pas pour un contact encore dans la liste (bloqué pendant une plage) ; de
// nouveau proposé s'il a été retiré depuis (contactId effacé, nom gardé).
const allowPhone = computed(() => (props.canAllow && props.item.kind === 'call_blocked' && !props.item.contactId && isE164(props.item.phone) ? props.item.phone : null))
</script>

<template>
  <li v-if="timeline" class="tl" :class="view.tone">
    <span class="tl-dot" aria-hidden="true" />
    <span class="tl-body">
      <RouterLink v-if="item.kind === 'sos'" class="tl-title" :to="{ name: item.offline ? 'sos-run' : 'sos', params: { id: item.id } }">{{ view.title }}</RouterLink>
      <span v-else class="tl-title">{{ view.title }}</span>
      <time class="tl-at" :datetime="item.at">{{ withDate ? `${formatDay(item.at, locale)} · ${time}` : time }}</time>
    </span>
  </li>
  <li v-else-if="rail && story" class="story" :class="`is-${story.kind}`">
    <time class="s-at" :datetime="item.at">{{ time }}</time>
    <span v-if="story.kind === 'call'" class="s-card">
      <ChildAvatar :name="story.who" :color="contactColor" :size="34" />
      <span class="s-text"><strong>{{ story.title }}</strong><span v-if="story.detail">{{ story.detail }}</span></span>
    </span>
    <span v-else-if="story.kind === 'bubble'" class="s-msg">
      <span class="bubble">{{ story.text }}</span>
      <span class="s-meta">{{ story.detail }}</span>
    </span>
    <span v-else class="s-card warn">
      <span class="q" aria-hidden="true">?</span>
      <span class="s-text"><strong>{{ t.parent.log.tale.unknownBlocked }}</strong><span data-selectable>{{ story.number }}</span></span>
      <button v-if="allowPhone" type="button" class="s-allow" :aria-label="`${t.parent.log.allowShort} ${story.number}`" @click="emit('allow', item, $event)">{{ t.parent.log.allowShort }}</button>
    </span>
  </li>
  <li v-else class="item" :class="[view.tone, { rail, msg: item.kind === 'message' }]">
    <!-- Heure à gauche (refonte NAR-266, maquette page 3). -->
    <time class="at" :datetime="item.at">{{ time }}</time>
    <span class="icon" :class="{ 'icon-chip soft': item.kind !== 'message' || rail }" aria-hidden="true" :style="item.kind === 'message' && !rail ? { background: QUICK_TINT[item.slot] } : undefined">
      <AppIcon v-if="item.kind === 'message' && rail" name="mail" :size="20" />
      <QuickIcon v-else-if="item.kind === 'message'" :kind="item.slot" :size="20" />
      <AppIcon v-else :size="20" :name="item.kind === 'call_blocked' ? 'blocked' : item.kind === 'unlock' ? 'unlock' : item.kind === 'sos' ? 'warning' : 'phone'" />
    </span>
    <span class="body">
      <!-- SOS : le lien couvre toute la ligne (::after), nommé pour les lecteurs d'écran. -->
      <RouterLink v-if="item.kind === 'sos'" class="title open" :to="{ name: item.offline ? 'sos-run' : 'sos', params: { id: item.id } }" :aria-label="'open' in view ? view.open : undefined">{{ view.title }}</RouterLink>
      <span v-else class="title">{{ view.title }}</span>
      <span v-if="handledIn !== null" class="handled-in">{{ t.parent.log.live.handledIn(handledIn) }}</span>
      <span v-if="view.detail" class="detail" data-selectable><template v-if="'number' in view && view.number"><span class="number">{{ view.number }}</span>{{ ` · ${view.detail}` }}</template><template v-else>{{ view.detail }}</template></span>
    </span>
    <span v-if="item.kind === 'sos'" class="side"><AppIcon name="chevron-right" :size="20" /></span>
    <!-- Appel bloqué : la décision du parent, sur toute la largeur (NAR-175). -->
    <RouterLink v-if="allowPhone" class="btn allow" :to="{ name: 'contact-nouveau', params: { childId }, query: { phone: allowPhone } }">{{ t.parent.log.allowNumber }}</RouterLink>
  </li>
</template>

<style scoped>
/* Canvas, board 02 (NAR-294). */
.story {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 5px 0;
  list-style: none;
  animation: story-in var(--duree-feuille, 280ms) var(--courbe-entree, ease-out);
}
@keyframes story-in {
  from { opacity: 0; transform: translateY(14px) scale(0.98); }
}
.s-at {
  flex: none;
  width: 44px;
  padding-top: 10px;
  color: var(--k-mute, #5b5f6b);
  font-size: 13px;
  font-weight: 900;
}
.s-card {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  gap: 10px;
  min-width: 0;
  padding: 10px 12px;
  border-radius: 16px;
  background: var(--surface);
}
.s-card.warn {
  background: var(--k-peach, #fbe3d2);
}
.s-text {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-width: 0;
}
.s-text strong {
  font-size: 15px;
  font-weight: 900;
}
.s-text span {
  color: var(--k-soft, #464a55);
  font-size: 13px;
  font-weight: 700;
}
.warn .s-text span {
  color: var(--k-peach-ink, #6b4a3a);
  /* NAR-231 : le numéro bloqué tient sur une ligne ; faute de place, « Autoriser » passe dessous. */
  white-space: nowrap;
}
.s-card.warn {
  flex-wrap: wrap;
}
/* Canvas, board 02 : « Autoriser » dans la ligne ; le titre passe sur deux lignes avant que le bouton ne descende. */
.s-card.warn .s-text {
  flex: 1 1 124px;
}
.q {
  display: grid;
  flex: none;
  place-items: center;
  width: 34px;
  height: 34px;
  border-radius: 50%;
  background: var(--k-red, #c2412c);
  color: #fff;
  font-size: 16px;
  font-weight: 900;
}
.s-allow {
  flex: none;
  margin-left: auto;
  /* Cible tactile de 48 px, comme partout (NAR-231). */
  min-height: 48px;
  padding: 0 12px;
  border: 0;
  border-radius: 12px;
  background: var(--k-card, #fff);
  color: var(--k-green-ink, #206b4a);
  font: inherit;
  font-size: 13px;
  font-weight: 900;
  cursor: pointer;
}
.s-msg {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}
.s-msg .bubble {
  align-self: flex-start;
  padding: 10px 14px;
  border-radius: 18px 18px 18px 4px;
  background: var(--k-green, #206b4a);
  color: #fff;
  font-size: 15px;
  font-weight: 900;
}
.s-meta {
  color: var(--k-mute, #5b5f6b);
  font-size: 12px;
  font-weight: 800;
}
.item {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  padding: 10px 0;
  border-bottom: 1px solid var(--border);
}
.icon {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  /* Pastille compacte (maquette page 3). */
  width: 36px;
  height: 36px;
  border-radius: 10px;
  background: var(--tint-sky);
  color: var(--text);
}
.blocked .icon {
  background: color-mix(in srgb, var(--danger) 14%, transparent);
  color: var(--danger);
}
.unlock .icon {
  background: var(--tint-butter);
}
/* SOS (NAR-252) : même langage que l'appel bloqué, à la couleur du SOS ; ligne entière cliquable. */
.sos {
  position: relative;
}
.sos .icon {
  background: color-mix(in srgb, var(--sos) 14%, transparent);
  color: var(--k-sos-ink, var(--sos));
}
.open {
  /* Titre en encre normale (maquette page 3) : la pastille rouge suffit. */
  color: var(--text);
  text-decoration: none;
}
.open::after {
  position: absolute;
  inset: 0;
  content: '';
}
/* Lien étiré sur toute la ligne : jamais déplacé à l'appui (un transform ferait de lui le cadre
   de son ::after, qui ne couvrirait plus la ligne) ; son voile, qui couvre la ligne, s'assombrit. */
.open:active {
  transform: none;
  filter: none;
}
.open:active::after {
  border-radius: inherit;
  background: rgb(0 0 0 / 6%);
}
.open:focus-visible {
  outline: none;
}
.sos:focus-within {
  outline: 3px solid var(--accent);
  outline-offset: 2px;
}
.body {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}
.title {
  font-weight: 800;
  overflow-wrap: anywhere;
}
.detail {
  color: var(--text-soft);
  font-size: 0.92rem;
  font-weight: 600;
}
.number {
  white-space: nowrap;
}
.side {
  display: flex;
  flex: none;
  flex-direction: column;
  align-items: flex-end;
  gap: 4px;
  color: var(--text-soft);
  font-weight: 700;
}
/* Refonte (NAR-266) : lignes simples, la couleur tient à la pastille de l'icône (maquette page 3). */
.allow {
  flex: 1 0 100%;
  margin-top: 4px;
  text-align: center;
  /* Action teintée (maquette 02, NAR-227) : fond --accent-soft, encre --accent-deep (≥ 4.5:1). */
  background: var(--accent-soft);
  color: var(--accent-deep);
  text-decoration: none;
}
.allow:focus-visible {
  outline: 3px solid var(--accent);
  outline-offset: 2px;
}
/* Heure en colonne à gauche (maquette page 3). */
.at {
  flex: none;
  width: 3.1em;
  color: var(--text-soft);
  font-size: var(--fs-small);
  font-weight: 800;
  font-variant-numeric: tabular-nums;
}
.tl {
  position: relative;
  display: flex;
  gap: var(--space-3);
  padding-bottom: var(--space-3);
}
.tl:not(:last-child)::before {
  position: absolute;
  top: 14px;
  left: 5px;
  bottom: 0;
  width: 2px;
  background: var(--border);
  content: '';
}
.tl-dot {
  flex: none;
  width: 12px;
  height: 12px;
  margin-top: 4px;
  border: 2px solid var(--text-mute);
  border-radius: 50%;
  background: var(--surface);
}
.tl-body {
  display: grid;
}
.tl-title {
  color: var(--text);
  font-weight: 800;
  text-decoration: none;
}
.tl-at {
  color: var(--text-soft);
  font-size: var(--fs-small);
}
/* Chronologie (« Journal plus vivant », NAR-290) : heure en haut, pastille centrée sur la ligne et reliée aux
   autres par un trait continu (de la première à la dernière pastille). */
.rail {
  position: relative;
  flex-wrap: nowrap;
  align-items: center;
  gap: 14px;
  padding: 12px 0;
  border-bottom: none;
}
.rail .at {
  align-self: flex-start;
  width: 46px;
  padding-top: 2px;
  color: var(--text);
  font-size: 0.9rem;
}
.rail .icon {
  position: relative;
  z-index: 1;
  width: 40px;
  height: 40px;
  border-radius: 12px;
}
.rail.call .icon { background: var(--tint-sky); color: var(--accent-blue, #2f6fd6); }
.rail.msg .icon { background: var(--tint-mint); color: var(--journal-green); }
.rail.unlock .icon { background: color-mix(in srgb, var(--accent-orange-deep) 14%, transparent); color: var(--accent-orange-deep); }
.rail.sos .icon { color: var(--journal-red); }
.rail .title {
  font-family: var(--font-display, inherit);
  font-size: 1rem;
  font-weight: 900;
}
.rail .detail {
  order: 2;
  font-size: 0.88rem;
}
.rail::before {
  position: absolute;
  top: 0;
  bottom: 0;
  left: calc(46px + 14px + 19px);
  width: 2px;
  background: var(--border);
  content: '';
}
.rail:first-child::before {
  top: 50%;
}
.rail:last-child::before {
  bottom: 50%;
}
.rail:only-child::before {
  display: none;
}
.rail .side {
  align-self: center;
}
.handled-in {
  order: 3;
  align-self: flex-start;
  margin-top: 6px;
  padding: 2px 10px;
  border-radius: var(--radius-pill);
  background: var(--accent-soft);
  color: var(--journal-green);
  font-size: 0.82rem;
  font-weight: 800;
}
</style>
