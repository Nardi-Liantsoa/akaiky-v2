import { describe, expect, it } from 'vitest'
import { ESCAPE_PUSH_KINDS, intentForPush, pushActionOf, routeForPush, sosScreenAction } from './pushRoute'
import { ESCAPE_KINDS } from '../api/devices'

const SOS = '6f1c2b1e-0000-4000-8000-0000000005a1'
const MSG = '6f1c2b1e-0000-4000-8000-0000000000aa'
const KID = '6f1c2b1e-0000-4000-8000-0000000000bb'

describe('boutons des notifications (NAR-311)', () => {
  it('SOS : « Appeler » et « J’arrive » ouvrent l’alerte avec ?action= (iOS : actionId ; Android : data.action)', () => {
    expect(intentForPush({ type: 'sos', id: SOS }, 'call')).toEqual({ to: { name: 'sos', params: { id: SOS }, query: { action: 'call' } } })
    expect(intentForPush({ type: 'sos', id: SOS, action: 'coming' }, 'tap')).toEqual({ to: { name: 'sos', params: { id: SOS }, query: { action: 'coming' } } })
    // Simple toucher : l'alerte, sans action.
    expect(intentForPush({ type: 'sos', id: SOS }, 'tap')).toEqual({ to: { name: 'sos', params: { id: SOS } } })
    expect(intentForPush({ type: 'sos_resolved', id: SOS }, 'tap')).toEqual({ to: { name: 'sos', params: { id: SOS } } })
    // Bouton d'un autre type, inconnu ou mal formé : ignoré.
    for (const a of ['read', 'delete', 'https://evil.example', '__proto__', '']) {
      expect(intentForPush({ type: 'sos', id: SOS }, a)).toEqual({ to: { name: 'sos', params: { id: SOS } } })
    }
    // Identifiant mal formé : l'accueil, même avec un bouton.
    expect(intentForPush({ type: 'sos', id: '../journal' }, 'call')).toEqual({ to: { name: 'espace' } })
  })

  it('message : « Marquer comme vu » vise le message, « Appeler » l’enfant ; le journal s’ouvre', () => {
    expect(intentForPush({ type: 'message', id: MSG, child: KID }, 'read')).toEqual({ to: { name: 'journal' }, read: MSG })
    expect(intentForPush({ type: 'message', id: MSG, child: KID, action: 'call' })).toEqual({ to: { name: 'journal' }, call: KID })
    expect(intentForPush({ type: 'message', id: MSG.toUpperCase() }, 'read')).toEqual({ to: { name: 'journal' }, read: MSG })
    // Sans enfant valable ou sans message valable : le journal, rien d'autre.
    expect(intentForPush({ type: 'message', id: MSG, child: 'tel:+261340000000' }, 'call')).toEqual({ to: { name: 'journal' } })
    expect(intentForPush({ type: 'message', id: 'x' }, 'read')).toEqual({ to: { name: 'journal' } })
    expect(intentForPush({ type: 'message', id: MSG, child: KID }, 'coming')).toEqual({ to: { name: 'journal' } })
  })

  it('aucun bouton pour les autres types', () => {
    expect(pushActionOf({ type: 'battery_low', id: KID }, 'call')).toBeNull()
    expect(intentForPush({ type: 'battery_low', id: KID, action: 'call' })).toEqual({ to: { name: 'espace' } })
    expect(pushActionOf(null, 'call')).toBeNull()
    expect(pushActionOf({ type: 'toString' }, 'call')).toBeNull()
  })

  it('?action= de l’écran de l’alerte : liste fermée', () => {
    expect(sosScreenAction('call')).toBe('call')
    expect(sosScreenAction(['coming'])).toBe('coming')
    for (const bad of ['read', 'handle', undefined, null, ['x']]) expect(sosScreenAction(bad)).toBeNull()
  })
})

describe('mode simple : injoignable et contournements (NAR-318)', () => {
  const types = ['unreachable', 'unreachable_battery', ...ESCAPE_KINDS.map((k) => `escape_${k}`)]
  it('ouvrent « Son téléphone » de l\'enfant de la notification', () => {
    for (const type of types) expect(routeForPush({ type, id: KID }), type).toEqual({ name: 'telephone', params: { id: KID } })
  })
  it('identifiant absent ou mal formé : accueil, jamais une URL', () => {
    for (const type of types) {
      expect(routeForPush({ type }), type).toEqual({ name: 'espace' })
      expect(routeForPush({ type, id: '../../admin' }), type).toEqual({ name: 'espace' })
    }
  })
  it('liste fermée : un type voisin inconnu va à l\'accueil', () => {
    expect(routeForPush({ type: 'escape_jailbreak', id: KID })).toEqual({ name: 'espace' })
    expect(routeForPush({ type: 'escape_', id: KID })).toEqual({ name: 'espace' })
  })
  it('aucun bouton pour ces types', () => {
    expect(pushActionOf({ type: 'escape_unpinned', id: KID }, 'call')).toBeNull()
  })
  it('même liste que l\'API (ESCAPE_KINDS)', () => {
    expect([...ESCAPE_PUSH_KINDS]).toEqual([...ESCAPE_KINDS])
  })
})
