import { reactive, watch } from 'vue'
import { auth } from './auth'
import { listContacts } from '../api/contacts'
import { getJournal, type JournalItem } from '../api/journal'
import { isE164 } from '../lib/phone'
import { children } from './children'
import { canManage } from './family'

// « À traiter » de l'accueil et pastille de l'onglet Journal (refonte NAR-262, maquette page 1) :
// pour un gestionnaire, les appels bloqués d'aujourd'hui dont le numéro complet n'est toujours pas
// un contact de l'enfant (le dernier par numéro), comme la section « À traiter » du journal.
// Relu à l'arrivée sur l'accueil, au retour au premier plan et toutes les 2 minutes ; une lecture
// en échec garde la liste précédente.
export type Pending = Extract<JournalItem, { kind: 'call_out' | 'call_in' | 'call_blocked' }> & { childId: string, childName: string }
export const toHandle = reactive<{ items: Pending[] }>({ items: [] })

let generation = 0
// Changement de compte (déconnexion, autre connexion) : la liste du précédent disparaît aussitôt,
// et une lecture en cours pour lui n'écrit plus rien.
watch(() => auth.user?.id, () => { generation++; toHandle.items = [] }, { flush: 'sync' })
export async function loadToHandle(): Promise<void> {
  const mine = ++generation
  if (!canManage()) { toHandle.items = []; return }
  const kids = children.items.filter((c) => c.phoneLastSeenAt)
  try {
    const lists = await Promise.all(kids.map(async (c) => {
      const [page, contacts] = await Promise.all([getJournal(c.id, { kind: 'blocked', day: 'today', limit: 50 }), listContacts(c.id)])
      const known = new Set(contacts.contacts.map((x) => x.phone))
      const seen = new Set<string>()
      const out: Pending[] = []
      for (const i of page.items) {
        if (i.kind !== 'call_blocked' || i.contactId || !i.phone || !isE164(i.phone) || known.has(i.phone) || seen.has(i.phone)) continue
        seen.add(i.phone)
        out.push({ ...i, childId: c.id, childName: c.firstName })
      }
      return out
    }))
    if (mine !== generation) return
    toHandle.items = lists.flat().sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
  } catch {
    // Lecture en échec : la liste précédente reste.
  }
}
/** Un numéro autorisé depuis le journal : sa ligne part tout de suite. */
export function forgetPending(childId: string, phone: string) {
  toHandle.items = toHandle.items.filter((i) => !(i.childId === childId && i.phone === phone))
}
