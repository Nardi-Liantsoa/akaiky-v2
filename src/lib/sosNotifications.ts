import { Capacitor } from '@capacitor/core'
import { ApiError } from '../api/http'
import { getSos, type SosStatus, type SosSummary } from '../api/sos'
import { FirebaseMessaging, type DeliveredNotification, type FirebaseMessagingPlugin } from '../native/firebaseMessaging'

// Notification SOS retirée du volet du téléphone quand elle n'a plus d'objet (NAR-251) :
// alerte ouverte ou prise en charge sur ce téléphone, prise en charge par un autre, annulée ou
// finie. Jamais celle d'une alerte encore active que ce téléphone n'a pas ouverte : dans le doute
// (hors ligne, alerte inconnue de la liste), le serveur est relu et la notification reste.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const TAG = /^sos-([0-9a-f-]{36})$/i
const SOS_TYPES = new Set(['sos', 'sos_cancelled', 'sos_resolved'])
const NATIVE_MS = 3000

// Alerte d'une notification du volet : étiquette `sos-<id>` (Android), `data` (iOS).
export function sosIdOf(n: DeliveredNotification): string | null {
  const tagged = typeof n.tag === 'string' ? TAG.exec(n.tag)?.[1] : undefined
  if (tagged && UUID.test(tagged)) return tagged.toLowerCase()
  const d = n.data
  if (!d || typeof d !== 'object') return null
  const { type, id } = d as Record<string, unknown>
  return typeof type === 'string' && SOS_TYPES.has(type) && typeof id === 'string' && UUID.test(id) ? id.toLowerCase() : null
}

type Messaging = Pick<FirebaseMessagingPlugin, 'getDeliveredNotifications' | 'removeDeliveredNotifications'>
export interface SosNotificationsDeps {
  messaging: Messaging
  // État de l'alerte relu sur le serveur ; null = introuvable (autre famille, purgée).
  status: (id: string) => Promise<SosStatus | null>
}

// Un appel natif sans réponse (iOS sans configuration Firebase) ne bloque rien.
async function bounded<T>(p: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([p, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), NATIVE_MS) })])
  } finally {
    clearTimeout(timer)
  }
}

export function createSosNotifications({ messaging, status }: SosNotificationsDeps) {
  // Alertes relues sur le serveur et trouvées finies : plus jamais relues.
  const over = new Set<string>()
  let sweeping = false

  async function delivered(): Promise<DeliveredNotification[]> {
    try { return (await bounded(messaging.getDeliveredNotifications())).notifications ?? [] } catch { return [] }
  }
  async function drop(list: DeliveredNotification[]) {
    if (!list.length) return
    try { await bounded(messaging.removeDeliveredNotifications({ notifications: list })) } catch { /* volet inaccessible */ }
  }

  return {
    // Alerte ouverte ou prise en charge sur ce téléphone.
    async remove(id: string): Promise<void> {
      const key = id.toLowerCase()
      await drop((await delivered()).filter((n) => sosIdOf(n) === key))
    },
    // Après chaque lecture des alertes en cours de la famille (bandeau).
    async sweep(active: SosSummary[]): Promise<void> {
      if (sweeping) return
      sweeping = true
      try {
        const stale: DeliveredNotification[] = []
        for (const n of await delivered()) {
          const id = sosIdOf(n)
          if (!id) continue
          const a = active.find((x) => x.id.toLowerCase() === id)
          if (a) { if (a.status !== 'active') stale.push(n); continue }
          if (!over.has(id)) {
            // Absente de la liste : peut-être finie, peut-être arrivée après la lecture.
            let s: SosStatus | null
            try { s = await status(id) } catch { continue }
            if (s === 'active') continue
            over.add(id)
          }
          stale.push(n)
        }
        await drop(stale)
      } finally {
        sweeping = false
      }
    }
  }
}

const native = Capacitor.isNativePlatform()
const real = createSosNotifications({
  messaging: FirebaseMessaging,
  status: async (id) => {
    try { return (await getSos(id)).status } catch (e) {
      if (e instanceof ApiError && e.status === 404) return null
      throw e
    }
  }
})
export const removeSosNotification = (id: string) => (native ? real.remove(id) : Promise.resolve())
export const sweepSosNotifications = (active: SosSummary[]) => (native ? real.sweep(active) : Promise.resolve())
