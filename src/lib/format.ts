import type { Locale, Messages } from '../i18n/messages'

// Seul module de formatage des dates, heures et durées de l'app (NAR-212) : aucun autre
// fichier n'appelle Intl ni toLocale* pour afficher une date (vérifié par format.test.ts).
// Dates à l'heure de Madagascar. Les noms de mois et de jours malgaches sont écrits ici :
// Intl ne les fournit pas partout (WebView anciennes, iOS).
export const TZ = 'Indian/Antananarivo'
const MG_MONTHS = ['Janoary', 'Febroary', 'Martsa', 'Aprily', 'Mey', 'Jona', 'Jolay', 'Aogositra', 'Septambra', 'Oktobra', 'Novambra', 'Desambra']

export function formatDay(iso: string, locale: Locale): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  if (locale === 'mg') {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, day: 'numeric', month: 'numeric' }).formatToParts(date)
    const day = parts.find((p) => p.type === 'day')?.value
    const month = Number(parts.find((p) => p.type === 'month')?.value)
    return `${Number(day)} ${MG_MONTHS[month - 1]}`
  }
  return new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { timeZone: TZ, day: 'numeric', month: 'long' }).format(date)
}

// Jour court (« 2 déc. »), à l'heure de Madagascar ; en malgache, le mois entier (pas d'abréviation d'usage).
export function formatShortDay(iso: string, locale: Locale): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  if (locale === 'mg') return formatDay(iso, locale)
  return new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { timeZone: TZ, day: 'numeric', month: 'short' }).format(date)
}

const MG_DAYS = ['Alahady', 'Alatsinainy', 'Talata', 'Alarobia', 'Alakamisy', 'Zoma', 'Asabotsy']

// Heure de l'écran de l'enfant (« 14:05 »), à l'heure de Madagascar ou du fuseau donné
// (fin d'une plage « école », dans le fuseau de la famille).
export function formatClock(date: Date, timeZone: string = TZ): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date)
}

// Jour et date de l'écran de l'enfant (« mardi 18 novembre », « Talata 18 Novambra »).
export function formatLongDate(date: Date, locale: Locale): string {
  if (Number.isNaN(date.getTime())) return ''
  if (locale === 'mg') {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'numeric' }).formatToParts(date)
    const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.find((p) => p.type === 'weekday')?.value ?? '')
    const day = Number(parts.find((p) => p.type === 'day')?.value)
    const month = Number(parts.find((p) => p.type === 'month')?.value)
    return `${MG_DAYS[weekday]} ${day} ${MG_MONTHS[month - 1]}`
  }
  return new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long' }).format(date)
}

// Date et heure (back-office NAR-144, appareils de « Mon compte »), à l'heure de Madagascar :
// « 15 janv. 2026, 13:00 », « 15 Jan 2026, 13:00 », « 15 Janoary 2026, 13:00 ».
export function formatDateTime(iso: string, locale: Locale): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  if (locale === 'mg') {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, day: 'numeric', month: 'numeric', year: 'numeric' }).formatToParts(date)
    const part = (type: string) => Number(parts.find((p) => p.type === type)?.value)
    return `${part('day')} ${MG_MONTHS[part('month') - 1]} ${part('year')}, ${formatClock(date)}`
  }
  return new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { timeZone: TZ, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date)
}

// Jour (AAAA-MM-JJ) à l'heure de Madagascar, pour regrouper par jour (journal, NAR-152) ;
// formateur créé au premier appel puis gardé (coûteux sur les WebView anciennes). Fuseau
// refusé par la WebView : jour calculé à UTC+3 (Madagascar n'a pas d'heure d'été).
let day: Intl.DateTimeFormat | null | undefined
export function dayKey(date: Date): string {
  if (day === undefined) {
    try { day = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }) } catch { day = null }
  }
  return day ? day.format(date) : new Date(date.getTime() + 3 * 3_600_000).toISOString().slice(0, 10)
}

// Durée écoulée en clair (« il y a 2 minutes », « 2 minitra lasa izay »), NAR-147.
// Français et anglais : Intl.RelativeTimeFormat quand la WebView l'a (Chrome 71+) ;
// malgache, ou Intl absent : textes de messages.ts (`relative`). Moins d'une minute :
// « à l'instant » ; une date dans le futur (horloge du téléphone en avance) aussi.
type Unit = 'minutes' | 'hours' | 'days'
const INTL_UNIT = { minutes: 'minute', hours: 'hour', days: 'day' } as const

// short : « il y a 5 min » (journal, maquette « Journal plus vivant »).
export function relativeTime(iso: string | null, t: Messages, locale: Locale, now: Date = new Date(), intl = globalThis.Intl, short = false): string {
  const at = iso ? Date.parse(iso) : Number.NaN
  if (Number.isNaN(at)) return ''
  const minutes = Math.floor((now.getTime() - at) / 60_000)
  if (minutes < 1) return t.relative.justNow
  const [unit, n]: [Unit, number] = minutes < 60 ? ['minutes', minutes]
    : minutes < 24 * 60 ? ['hours', Math.floor(minutes / 60)] : ['days', Math.floor(minutes / (24 * 60))]
  if (locale !== 'mg' && typeof intl?.RelativeTimeFormat === 'function') {
    try {
      return new intl.RelativeTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { numeric: 'always', style: short ? 'short' : 'long' }).format(-n, INTL_UNIT[unit])
    } catch { /* langue refusée : textes ci-dessous */ }
  }
  return t.relative[unit](n)
}

// Mois et année d'une clé « AAAA-MM » (« Décembre 2026 », « Desambra 2026 ») : carte semaine du journal (NAR-290).
export function formatMonthYear(month: string, locale: Locale): string {
  const [y, m] = month.split('-').map(Number)
  if (!y || !m) return ''
  if (locale === 'mg') return `${MG_MONTHS[m - 1]} ${y}`
  const s = new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(new Date(Date.UTC(y, m - 1, 15)))
  return s.charAt(0).toLocaleUpperCase() + s.slice(1)
}

const MG_SHORT_DAYS = ['Alh', 'Alt', 'Tal', 'Alr', 'Alk', 'Zom', 'Asa']
// Jour court d'une clé « AAAA-MM-JJ » (« LUN », « ALT ») : carte semaine du journal.
export function formatWeekdayShort(key: string, locale: Locale): string {
  const d = new Date(`${key}T12:00:00Z`)
  if (Number.isNaN(d.getTime())) return ''
  if (locale === 'mg') return MG_SHORT_DAYS[d.getUTCDay()]
  return new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { timeZone: 'UTC', weekday: 'short' }).format(d).replace('.', '')
}

// Minute de la journée à l'heure de Madagascar (0 à 1439) : frise des plages horaires (NAR-291).
export function minuteOfDay(date: Date, timeZone: string = TZ): number {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date)
  return (Number(p.find((x) => x.type === 'hour')?.value) % 24) * 60 + Number(p.find((x) => x.type === 'minute')?.value)
}

// Nombre dans la langue de l'app (« 2,5 » en français et en malgache, « 2.5 » en anglais), NAR-313.
export const formatNumber = (n: number, locale: string): string => n.toLocaleString(locale === 'en' ? 'en' : 'fr')
