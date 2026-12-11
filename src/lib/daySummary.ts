import type { JournalToday } from '../api/journal'
import type { Messages } from '../i18n/messages'

// Phrase-résumé du jour (canvas, board 02, NAR-294), construite à partir des nombres du serveur :
// « Une matinée calme, un appel inconnu bloqué », « Une journée avec un SOS », « Une journée animée ».
// part : 'morning' pour aujourd'hui avant midi (heure de Madagascar), sinon 'day'.
export function daySummary(c: JournalToday, part: 'morning' | 'day', t: Messages): string {
  const s = t.parent.log.story
  const exchanges = c.calls + c.messages + c.unlocks
  const lead = c.sos > 0 ? s.withSos(part, c.sos) : exchanges === 0 && c.blocked === 0 ? s.quiet(part) : exchanges <= 3 ? s.calm(part) : s.busy(part)
  return c.blocked > 0 && c.sos === 0 ? `${lead}${s.andBlocked(c.blocked)}` : lead
}
