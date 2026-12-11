import type { Messages } from '../i18n/messages'

// Canvas, boards 01 et 08 : une plage « École » se dit « À l'école » ; les autres gardent leur nom.
export function plageTitle(label: string, t: Messages): string {
  const l = t.parent.settings.live
  return l.schoolNames.includes(label.trim().toLocaleLowerCase()) ? l.atSchoolShort : label
}
