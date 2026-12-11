import { describe, expect, it } from 'vitest'
import { configSync, saveStep } from './configSync'

const phone = { phoneLastSeenAt: '2026-12-11T10:00:00Z' }

describe('configSync', () => {
  it('ne dit rien sans versions, sans téléphone ou avant la première relecture', () => {
    expect(configSync({ ...phone })).toEqual({ state: 'unknown' })
    expect(configSync({ phoneLastSeenAt: null, configVersion: 3, configAppliedVersion: 3 })).toEqual({ state: 'unknown' })
    expect(configSync({ ...phone, configVersion: 3, configAppliedVersion: null })).toEqual({ state: 'unknown' })
  })
  it('à jour dès que la version relue atteint (ou dépasse) celle du serveur', () => {
    expect(configSync({ ...phone, configVersion: 5, configAppliedVersion: 5, configAppliedAt: '2026-12-11T10:26:00Z' })).toEqual({ state: 'synced', appliedAt: '2026-12-11T10:26:00Z' })
    expect(configSync({ ...phone, configVersion: 5, configAppliedVersion: 6 })).toEqual({ state: 'synced', appliedAt: null })
  })
  it('en retard : « en attente », ou « en cours d’envoi » pendant le suivi ; le nombre est celui des enregistrements d’ici', () => {
    const late = { ...phone, configVersion: 9, configAppliedVersion: 5 }
    expect(configSync(late)).toEqual({ state: 'pending', saves: 0 })
    expect(configSync(late, { saves: 1 })).toEqual({ state: 'pending', saves: 1 })
    expect(configSync(late, { watching: true, saves: 2 })).toEqual({ state: 'sending', saves: 2 })
    expect(configSync(late, { saves: -1 })).toEqual({ state: 'pending', saves: 0 })
  })
})

describe('saveStep', () => {
  it('enregistré, puis envoyé quand le réveil est parti, puis appliqué quand le téléphone l’a relue', () => {
    expect(saveStep({ ...phone, configSentVersion: 4, configAppliedVersion: 4 }, 5)).toBe(1)
    expect(saveStep({ ...phone, configSentVersion: 5, configAppliedVersion: 4 }, 5)).toBe(2)
    expect(saveStep({ ...phone, configSentVersion: 4, configAppliedVersion: 5 }, 5)).toBe(3)
    expect(saveStep({ ...phone, configSentVersion: null, configAppliedVersion: null }, 5)).toBe(1)
  })
})
