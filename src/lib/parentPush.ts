import { ref, watch } from 'vue'
import { Capacitor } from '@capacitor/core'
import { App } from '@capacitor/app'
import type { RouteLocationRaw, Router } from 'vue-router'
import { api } from '../api/http'
import { locale } from '../composables/useT'
import { MESSAGES } from '../i18n/messages'
import { AkaikyAlerts, type SosChannelState } from '../native/alerts'
import { FirebaseMessaging } from '../native/firebaseMessaging'
import { auth } from '../store/auth'
import { createPushRegistration, type PushState } from './pushRegistration'
import { intentForPush, routeForPush, type PushIntent } from './pushRoute'
import { markRead } from '../api/messages'
import { children, loadChildren } from '../store/children'
import { dial } from './dial'

// Notifications de l'app parent (NAR-179), app native seulement (lancé par main.ts).
// - Jeton envoyé à l'ouverture d'une session si la permission est déjà accordée ; la
//   permission n'est demandée que par la carte « Notifications » de Mon compte, après son
//   explication (enablePush), jamais au premier lancement.
// - Toucher une notification ouvre l'écran prévu (routeForPush, liste fermée), une fois la
//   session restaurée : un toucher qui lance l'app est gardé jusque-là.
// - À chaque reprise de l'app : permission relue (changée dans les réglages du téléphone)
//   et jeton renvoyé s'il manque au serveur.
// - App au premier plan : bannière dans l'app (pushBanner), pas de notification système.
// - Canal Android « alertes » (celui du serveur, server/src/push.js), importance haute ; canal
//   « sos » de l'alerte SOS (NAR-250, greffon AkaikyAlerts) : son d'alarme, « Ne pas déranger »
//   contourné si la personne l'autorise (carte « Notifications »).
export const pushState = ref<PushState | 'off'>('off')
// État du canal SOS ; null : pas Android, ou coque sans le greffon.
export const sosChannel = ref<SosChannelState | null>(null)
const android = () => Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android'
export async function refreshSosChannel(): Promise<void> {
  if (!android()) return
  try { sosChannel.value = await AkaikyAlerts.sosChannelState() } catch { sosChannel.value = null }
}
export async function openSosSettings(): Promise<void> {
  try { await AkaikyAlerts.openSosSettings() } catch { /* réglage introuvable */ }
}
export const pushBanner = ref<{ title: string, body: string, to: RouteLocationRaw, at: number } | null>(null)

// Coque Android qui construit elle-même la notification (NAR-311 : boutons, écran verrouillé
// neutre) : déclaré au serveur avec le jeton. Coque antérieure (méthode absente) : non.
let nativeDisplay: Promise<boolean> | null = null
const hasNativeDisplay = () => (nativeDisplay ??= android()
  ? AkaikyAlerts.nativeDisplay().then((r) => r.nativeDisplay === true, () => false)
  : Promise.resolve(false))

const registration = createPushRegistration({
  messaging: FirebaseMessaging,
  send: async (r) => api.put('/push/token', (await hasNativeDisplay()) ? { ...r, nativeDisplay: true } : r),
  remove: (token) => api.del('/push/token', { token }),
  platform: Capacitor.getPlatform() === 'ios' ? 'ios' : 'android',
  lang: () => locale.value
})

export async function enablePush(): Promise<void> {
  pushState.value = await registration.enable()
}

const dataText = (data: unknown, key: string): string | undefined => {
  const v = data && typeof data === 'object' ? (data as Record<string, unknown>)[key] : undefined
  return typeof v === 'string' && v ? v.slice(0, 200) : undefined
}

// Effet d'un bouton, une fois la session prête : « Marquer comme vu » (le serveur vérifie que le
// message est de la famille, sinon 404 ignoré) ; « Appeler » (numéro relu par l'API).
async function runIntent(intent: PushIntent): Promise<void> {
  if (intent.read) { try { await markRead(intent.read) } catch { /* hors ligne, purgé : le journal le montre */ } }
  if (intent.call) {
    try {
      await loadChildren(true)
      dial(children.items.find((c) => c.id === intent.call)?.phone)
    } catch { /* hors ligne : le journal reste ouvert */ }
  }
}

// iOS (NAR-311) : textes des boutons et de l'écran verrouillé des catégories de notification,
// dans la langue de l'app (AkaikyAlerts de la coque iOS) ; coque antérieure : refusé, ignoré.
function iosCategories(): void {
  if (Capacitor.getPlatform() !== 'ios') return
  const m = MESSAGES[locale.value].push
  void AkaikyAlerts.setNotificationTexts({
    lock: m.lockTitle, call: m.actionCall, coming: m.actionComing, read: m.actionRead
  }).catch(() => {})
}

let started = false
export function startParentPush(router: Router): void {
  if (started || !Capacitor.isNativePlatform()) return
  started = true
  // Canal recréé à chaque changement de langue : Android met alors son nom à jour.
  const channel = () => {
    iosCategories()
    if (Capacitor.getPlatform() !== 'android') return
    void FirebaseMessaging.createChannel({ id: 'alertes', name: MESSAGES[locale.value].push.channel, importance: 4, visibility: 0 }).catch(() => {})
    const m = MESSAGES[locale.value].push
    void AkaikyAlerts.ensureSosChannel({ name: m.sosChannel, description: m.sosChannelHint }).then((s) => { sosChannel.value = s }, () => { sosChannel.value = null })
  }
  channel()
  void FirebaseMessaging.addListener('tokenReceived', ({ token }) => { void registration.tokenChanged(token) }).catch(() => {})
  let pendingTap: PushIntent | null = null
  const openPending = () => {
    if (!pendingTap || !auth.ready || !auth.user) return
    const intent = pendingTap
    pendingTap = null
    void router.push(intent.to)
    void runIntent(intent)
  }
  // Boutons des notifications (NAR-311) : toucher ou bouton, iOS (actionId) comme Android (data.action).
  void FirebaseMessaging.addListener('notificationActionPerformed', ({ actionId, notification }) => {
    pushBanner.value = null
    // Aucune session (expirée) : le toucher n'est pas gardé pour le compte qui se connectera.
    pendingTap = auth.ready && !auth.user ? null : intentForPush(notification.data, actionId)
    openPending()
  }).catch(() => {})
  void FirebaseMessaging.addListener('notificationReceived', ({ notification }) => {
    // Coque Android qui construit la notification (NAR-311) : message « data », textes dans `data`.
    const title = notification.title ?? dataText(notification.data, 'title')
    if (!auth.user || !title) return
    pushBanner.value = { title, body: notification.body ?? dataText(notification.data, 'body') ?? '', to: routeForPush(notification.data), at: Date.now() }
  }).catch(() => {})
  // Résultat d'un start() gardé seulement si la session est toujours la même.
  const refresh = async () => {
    const id = auth.user?.id
    if (!id) return
    const s = await registration.start()
    if (auth.user?.id === id) pushState.value = s
  }
  watch(() => [auth.ready, auth.user?.id] as const, ([ready, id], old) => {
    if (!ready) return
    if (!id) { registration.stop(); pushState.value = 'off'; pushBanner.value = null; pendingTap = null; return }
    if (old?.[1] && old[1] !== id) registration.stop() // autre compte : jeton renvoyé pour sa session
    openPending()
    void refresh()
  }, { immediate: true })
  // Retour des réglages du téléphone : permission et canal SOS relus.
  void App.addListener('appStateChange', ({ isActive }) => { if (isActive) { void refresh(); void refreshSosChannel() } }).catch(() => {})
  watch(locale, () => { channel(); void registration.langChanged() })
}
