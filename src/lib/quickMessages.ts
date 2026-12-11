// Les 4 messages rapides (NAR-150) : emplacement, couleur de la maquette (écran 4).
// Textes traduits dans i18n (child.quick.texts), modifiables plus tard (NAR-173).
export type QuickSlot = 1 | 2 | 3 | 4
export const QUICK_SLOTS: readonly QuickSlot[] = [1, 2, 3, 4]
export const QUICK_TINT: Record<QuickSlot, string> = {
  1: 'var(--tint-mint)',
  2: 'var(--tint-peach)',
  3: 'var(--tint-butter)',
  4: 'var(--tint-sky)'
}
export const isQuickSlot = (v: unknown): v is QuickSlot => v === 1 || v === 2 || v === 3 || v === 4

// Texte affiché d'un message : texte modifié par un gestionnaire, sinon le texte par
// défaut dans la langue de l'app (NAR-173).
export function quickText(slot: QuickSlot, defaults: readonly string[], custom?: string | null): string {
  return typeof custom === 'string' && custom.trim() ? custom : defaults[slot - 1]
}

// Longueur en caractères (points de code), comme le serveur : un émoji compte pour un.
export const textLength = (v: string) => [...v.replace(/\u0000/g, '').trim()].length
export const QUICK_TEXT_MAX = 40

// Icône et couleur d'un message rapide (NAR-291, maquette « Messages rapides — éditeur fusionné ») : listes fermées,
// les mêmes que le serveur (038_message_styles.sql). Défauts par emplacement : maison, voiture, horloge, sourire ;
// vert, pêche, beurre, ciel.
export const MESSAGE_ICONS = ['home', 'car', 'clock', 'smile', 'heart', 'phone', 'food', 'warning'] as const
export type MessageIcon = (typeof MESSAGE_ICONS)[number]
export const MESSAGE_COLORS = ['mint', 'peach', 'butter', 'sky', 'lilac', 'rose'] as const
export type MessageColor = (typeof MESSAGE_COLORS)[number]
export const DEFAULT_ICON: Record<QuickSlot, MessageIcon> = { 1: 'home', 2: 'car', 3: 'clock', 4: 'smile' }
export const DEFAULT_COLOR: Record<QuickSlot, MessageColor> = { 1: 'mint', 2: 'peach', 3: 'butter', 4: 'sky' }
// Fond, encre (texte et icône) et bord de chaque couleur.
export const COLOR_STYLE: Record<MessageColor, { bg: string, ink: string, ring: string }> = {
  mint: { bg: 'var(--tint-mint)', ink: '#1f6b43', ring: '#2e7d55' },
  peach: { bg: 'var(--tint-peach)', ink: '#9a3d12', ring: '#b5531f' },
  butter: { bg: 'var(--tint-butter)', ink: '#6b4a00', ring: '#8a6a10' },
  sky: { bg: 'var(--tint-sky)', ink: '#1c3f9a', ring: '#2c50b8' },
  lilac: { bg: 'var(--tint-lilac)', ink: '#5b3aa8', ring: '#6c4be0' },
  rose: { bg: '#fbdde6', ink: '#9b1d4a', ring: '#b4325f' }
}
export const isMessageIcon = (v: unknown): v is MessageIcon => (MESSAGE_ICONS as readonly unknown[]).includes(v)
export const isMessageColor = (v: unknown): v is MessageColor => (MESSAGE_COLORS as readonly unknown[]).includes(v)
export const iconOf = (slot: QuickSlot, v?: unknown): MessageIcon => (isMessageIcon(v) ? v : DEFAULT_ICON[slot])
export const colorOf = (slot: QuickSlot, v?: unknown): MessageColor => (isMessageColor(v) ? v : DEFAULT_COLOR[slot])
