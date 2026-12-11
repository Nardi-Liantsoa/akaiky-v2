import { getSchedules } from '../api/schedules'
import type { Messages } from '../i18n/messages'

// Canvas, boards 05 et 19 : « Pas pendant l'école » quand l'enfant a une plage « École » active ; sinon les plages horaires.
export async function hasSchoolPlage(childId: string, t: Messages): Promise<boolean> {
  const list = await getSchedules(childId).catch(() => [])
  const names = t.parent.settings.live.schoolNames
  return list.some((s) => s.enabled && names.includes(s.label.trim().toLocaleLowerCase()))
}
