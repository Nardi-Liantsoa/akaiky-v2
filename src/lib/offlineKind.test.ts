import { describe, expect, it } from 'vitest'
import { offlineKind, retryDelayS } from './offlineKind'

describe('offlineKind', () => {
  it('rien à dire quand la session a pu être vérifiée', () => {
    expect(offlineKind(false, true)).toBe('none')
    expect(offlineKind(false, false)).toBe('none')
  })
  it('téléphone sans réseau : aucune réponse et navigator.onLine faux', () => {
    expect(offlineKind('network', false)).toBe('noNetwork')
  })
  it('une réponse 429/5xx prouve le réseau, même si navigator.onLine dit le contraire', () => {
    expect(offlineKind('server', false)).toBe('serverDown')
  })
  it('réseau présent : le service ne répond pas', () => {
    expect(offlineKind('network', true)).toBe('serverDown')
    expect(offlineKind('server', true)).toBe('serverDown')
  })
})

describe('retryDelayS', () => {
  it('12 s, 30 s, puis 60 s au plus', () => {
    expect([0, 1, 2, 3, 10].map(retryDelayS)).toEqual([12, 30, 60, 60, 60])
  })
  it('un essai négatif ou fractionnaire reste borné', () => {
    expect(retryDelayS(-1)).toBe(12)
    expect(retryDelayS(1.7)).toBe(30)
  })
})
