import type { RouteLocationRaw } from 'vue-router'

// Écran ouvert au toucher d'une notification (NAR-179, ampy-push « Côté app ») : `data.type`
// lu dans une liste fermée, jamais une URL reçue. Type inconnu, absent ou mal formé : accueil.
// Le contenu se recharge par l'API avec la session (la notification ne porte que { type, id }).
const ROUTES: Record<string, RouteLocationRaw> = {
  // Message rapide de l'enfant : le journal (NAR-152).
  message: { name: 'journal' },
  // État du téléphone de l'enfant (NAR-147) : la carte de l'enfant, sur l'accueil.
  battery_low: { name: 'espace' },
  sim_absent: { name: 'espace' },
  silent: { name: 'espace' },
  // « Me prévenir quand il revient » (NAR-311) : le téléphone répond à nouveau ; sa carte sur l'accueil.
  back_online: { name: 'espace' },
  test: { name: 'espace' }
}
const HOME: RouteLocationRaw = { name: 'espace' }

// SOS (NAR-249) : écran de l'alerte, identifiant vérifié (uuid) ; sinon l'accueil, qui montre
// le bandeau des alertes en cours.
const SOS_TYPES = new Set(['sos', 'sos_cancelled', 'sos_resolved'])
// Mode simple (NAR-318, maquette D) : téléphone injoignable et chaque contournement ouvrent « Son téléphone » de
// l'enfant (`id` = l'enfant, uuid vérifié ; liste fermée, même liste que server/src/device-status.js ESCAPE_KINDS).
// Un contact (sans accès à cet écran) est renvoyé sur l'accueil par l'écran lui-même.
export const ESCAPE_PUSH_KINDS = ['unpinned', 'launcher_changed', 'guard_off', 'admin_off', 'power_menu', 'safe_mode_attempt',
  'shutdown', 'unseen_boot', 'permission_lost', 'role_lost'] as const
const PHONE_TYPES = new Set<string>(['unreachable', 'unreachable_battery', ...ESCAPE_PUSH_KINDS.map((k) => `escape_${k}`)])
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Boutons des notifications (NAR-311), liste fermée par type (server/src/push-texts.js, ACTIONS).
// iOS : `actionId` de la catégorie ; Android : la coque parent ouvre l'app avec `data.action`
// (son toucher arrive toujours en `actionId` « tap »).
export type PushAction = 'call' | 'coming' | 'read'
const ACTIONS: Record<string, readonly PushAction[]> = { sos: ['call', 'coming'], message: ['read', 'call'] }

export interface PushIntent {
  to: RouteLocationRaw
  // « Marquer comme vu » : message à marquer (POST /api/messages/:id/read), puis le journal.
  read?: string
  // « Appeler » d'un message : enfant à appeler (numéro relu par l'API, jamais dans la notification).
  call?: string
}

const field = (data: unknown, key: string): unknown => (data && typeof data === 'object' ? (data as Record<string, unknown>)[key] : undefined)
const uuid = (v: unknown): string | null => (typeof v === 'string' && UUID.test(v) ? v.toLowerCase() : null)

// Bouton touché, s'il est permis pour ce type ; sinon null (simple toucher).
export function pushActionOf(data: unknown, actionId: unknown = 'tap'): PushAction | null {
  const type = field(data, 'type')
  if (typeof type !== 'string' || !Object.hasOwn(ACTIONS, type)) return null
  const raw = typeof actionId === 'string' && actionId !== 'tap' ? actionId : field(data, 'action')
  return ACTIONS[type].find((a) => a === raw) ?? null
}

export function intentForPush(data: unknown, actionId: unknown = 'tap'): PushIntent {
  if (!data || typeof data !== 'object') return { to: HOME }
  const type = field(data, 'type')
  const id = uuid(field(data, 'id'))
  const action = pushActionOf(data, actionId)
  if (typeof type === 'string' && SOS_TYPES.has(type)) {
    if (!id) return { to: HOME }
    // L'écran de l'alerte appelle l'enfant ou envoie « J'arrive » à son ouverture (?action=).
    return { to: action ? { name: 'sos', params: { id }, query: { action } } : { name: 'sos', params: { id } } }
  }
  if (typeof type === 'string' && PHONE_TYPES.has(type)) return { to: id ? { name: 'telephone', params: { id } } : HOME }
  if (type === 'message' && action === 'read' && id) return { to: ROUTES.message, read: id }
  if (type === 'message' && action === 'call') {
    const child = uuid(field(data, 'child'))
    if (child) return { to: ROUTES.message, call: child }
  }
  return { to: typeof type === 'string' && Object.hasOwn(ROUTES, type) ? ROUTES[type] : HOME }
}

export const routeForPush = (data: unknown): RouteLocationRaw => intentForPush(data).to

// `?action=` de l'écran de l'alerte SOS : liste fermée, sinon null.
export function sosScreenAction(query: unknown): 'call' | 'coming' | null {
  const v = Array.isArray(query) ? query[0] : query
  return v === 'call' || v === 'coming' ? v : null
}

// Type d'une notification, ou null : sert aux réveils silencieux de l'app enfant.
export function pushType(data: unknown): string | null {
  const type = data && typeof data === 'object' ? (data as { type?: unknown }).type : undefined
  return typeof type === 'string' ? type : null
}
