import type { SosDetails, SosRunStep } from '../api/sos'
import type { Messages } from '../i18n/messages'

// Texte d'une étape du SOS natif (NAR-255) : contacts nommés par la liste actuelle, jamais de numéro ni de position.
export function runStepText(st: SosRunStep, childName: string, t: Messages): string {
  const s = t.sosAlert
  const who = st.contact || s.runRemoved
  if (st.kind === 'sms') return st.result === 'sent' ? s.runSmsSent(who) : st.result === 'pending' ? s.runSmsPending(who) : s.runSmsFailed(who)
  if (st.kind === 'call') return st.result === 'answered' ? s.runAnswered(who) : st.result === 'noAnswer' ? s.runNoAnswer(who) : s.runCallFailed(who)
  if (st.kind === 'emergency') return s.runEmergency
  if (st.kind === 'incoming') return s.runIncoming(childName)
  if (st.kind === 'cancelled') return s.runCancelled(childName)
  return s.runHandled
}

export interface StoryLine { key: string, at: number, text: string, strong: boolean }

// « Ce qui s'est passé » (revue « SOS pris en charge », 12/12/2026) : une seule frise, dans l'ordre des heures, du
// déclenchement, du déroulé sur le téléphone et des gestes des membres (« J'arrive », prise en charge ; jamais « a vu »).
// La prise en charge vue par le téléphone n'a pas de seconde ligne : celle du membre la dit, avec « appels arrêtés ».
export function sosStory(a: Pick<SosDetails, 'startedAt' | 'events' | 'runs'>, childName: string, t: Messages): StoryLine[] {
  const s = t.sosAlert
  const lines: StoryLine[] = [{ key: 'start', at: Date.parse(a.startedAt), text: s.storyStart, strong: false }]
  for (const [r, run] of (a.runs ?? []).entries()) {
    const start = Date.parse(run.startedAt)
    run.steps.forEach((st, i) => {
      if (st.kind !== 'handled') lines.push({ key: `run-${r}-${i}`, at: start + st.atS * 1000, text: runStepText(st, childName, t), strong: false })
    })
  }
  for (const [i, e] of a.events.entries()) {
    if (e.kind === 'seen') continue
    const who = e.name || s.someone
    const text = e.kind === 'released' ? (e.isMe ? s.releasedMe : s.released(who)) : e.kind === 'handled' ? (e.isMe ? s.storyHandledMe : s.storyHandled(who)) : (e.isMe ? s.storyComingMe : s.storyComing(who))
    lines.push({ key: `ev-${i}`, at: Date.parse(e.at), text, strong: e.kind === 'handled' })
  }
  return lines.filter((l) => Number.isFinite(l.at)).sort((x, y) => x.at - y.at)
}
