import type { IconName } from '../components/ui/icons'

// Icônes des plages horaires (maquette « Plages horaires », NAR-291), les mêmes que le serveur
// (039_schedule_icon.sql) ; une plage sans icône (ou d'un serveur antérieur) : le livre.
export const SCHEDULE_ICONS = ['school', 'pencil', 'moon', 'food', 'ball', 'book', 'game', 'heart'] as const
export type ScheduleIcon = (typeof SCHEDULE_ICONS)[number]
export const SCHEDULE_ICON_NAME: Record<ScheduleIcon, IconName> = { school: 'cap', pencil: 'edit', moon: 'moon', food: 'food', ball: 'ball', book: 'book', game: 'gamepad', heart: 'heart' }
export const scheduleIcon = (icon: unknown): IconName => SCHEDULE_ICON_NAME[icon as ScheduleIcon] ?? 'book'

// Icône proposée d'après le nom saisi (mg, fr, en) : « École » → chapeau, « Nuit » → lune… ; null si rien ne correspond.
const KEYWORDS: [ScheduleIcon, RegExp][] = [
  ['school', /(école|ecole|sekoly|school|classe|cours)/i],
  ['pencil', /(devoir|lesona|homework|révision|revision)/i],
  ['moon', /(nuit|alina|night|dodo|sommeil|sleep|coucher)/i],
  ['food', /(repas|sakafo|meal|déjeuner|dejeuner|dîner|diner|goûter|gouter|lunch|dinner)/i],
  ['ball', /(sport|foot|piscine|natation|fanatanjahantena|basket|danse|swim)/i],
  ['book', /(lecture|lire|famakiana|reading|bibliothèque)/i],
  ['game', /(jeu|jeux|lalao|game|récré|recre)/i],
  ['heart', /(famille|fianakaviana|family|grand-?mère|grand-?père|dimanche en famille)/i]
]
export const iconForName = (name: string): ScheduleIcon | null => KEYWORDS.find(([, re]) => re.test(name))?.[0] ?? null
