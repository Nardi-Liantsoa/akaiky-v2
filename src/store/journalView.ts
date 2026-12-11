import { reactive } from 'vue'
import type { JournalFilter } from '../api/journal'

// État de l'écran Journal gardé entre deux visites (retour utilisateur du 11/12/2026) : un SOS ouvert depuis le journal
// ramène au journal avec le même filtre, le même jour et la même position. En mémoire seulement (jamais stocké) :
// un rechargement repart d'aujourd'hui, filtre « Tout ».
export const journalView = reactive<{ filter: JournalFilter, day: string | null, scroll: number }>({ filter: 'all', day: null, scroll: 0 })
export const resetJournalView = () => { Object.assign(journalView, { filter: 'all', day: null, scroll: 0 }) }
