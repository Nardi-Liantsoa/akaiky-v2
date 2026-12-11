import type { Locale, Messages } from '../i18n/messages'
import { dayKey, formatClock, formatShortDay } from './format'

// Dernier échange avec un contact (canvas, board 05, NAR-297), à la place de son numéro :
// aujourd'hui « A parlé avec Rasoa à 12:12 · 2 min » (ou « Appel manqué à … » sans durée),
// un autre jour « Dernier appel : 9 déc. ».
export function contactExchange(at: string, durationS: number | null, child: string, t: Messages, locale: Locale, now: Date = new Date()): string {
  const when = new Date(at)
  if (dayKey(when) !== dayKey(now)) return t.contacts.lastCallDay(formatShortDay(at, locale))
  const time = formatClock(when)
  if (!durationS) return t.contacts.missedAt(time)
  return t.contacts.talkedAt(child, time, Math.max(1, Math.round(durationS / 60)))
}
