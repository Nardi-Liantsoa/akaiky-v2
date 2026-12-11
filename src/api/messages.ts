import { api } from './http'

// Messages rapides de l'enfant (NAR-150) : affichés dans le journal (NAR-152), marqués
// comme vus par le parent qui les voit.
export const markRead = (id: string) => api.post<{ ok: true }>(`/messages/${encodeURIComponent(id)}/read`)

// Messages affichés à ce parent : marqués comme vus (en parallèle) ; renvoie vrai si au
// moins un l'a été (l'appelant relit alors la liste pour « Vu par »).
export async function markShownAsRead(items: { id: string, kind?: string, readByMe?: boolean }[]): Promise<boolean> {
  const unseen = items.filter((m) => (m.kind === undefined || m.kind === 'message') && m.readByMe === false)
  const results = await Promise.all(unseen.map((m) => markRead(m.id).then(() => true, () => false)))
  return results.some(Boolean)
}

// Textes des 4 messages rapides d'un enfant (NAR-173) ; null = texte par défaut traduit.
// icon, color (NAR-291) : choix du parent, null = ceux de l'emplacement (un serveur antérieur ne les rend pas).
export interface MessageTemplate { slot: 1 | 2 | 3 | 4, text: string | null, icon?: string | null, color?: string | null }
export const getTemplates = (childId: string) => api.get<MessageTemplate[]>(`/children/${encodeURIComponent(childId)}/message-templates`)
export const putTemplate = (childId: string, slot: number, body: { text?: string | null, icon?: string | null, color?: string | null }) =>
  api.put<MessageTemplate>(`/children/${encodeURIComponent(childId)}/message-templates/${slot}`, body)
