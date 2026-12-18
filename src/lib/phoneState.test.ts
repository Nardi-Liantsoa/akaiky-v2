import { describe, expect, it } from 'vitest'
import { airplaneState, batteryState, escapeTone, eventTone, formatBytes, netTile, splitTiles, storageLevel, storageUsed, toFix, verdictTile } from './phoneState'
import type { PhoneEvent } from '../api/devices'

const ev = (kind: PhoneEvent['kind']): PhoneEvent => ({ kind, at: '2026-12-11T10:00:00Z', pct: null, minutes: null, carrier: null, source: null })

describe('phoneState (NAR-313)', () => {
  it('batterie : pleine, en charge, normale, faible ; inconnue sans relevé', () => {
    expect(batteryState({ batteryPct: 100, charging: true, batteryFull: true })).toBe('full')
    expect(batteryState({ batteryPct: 100, charging: true, batteryFull: null })).toBe('full')
    expect(batteryState({ batteryPct: 55, charging: true, batteryFull: false })).toBe('charging')
    expect(batteryState({ batteryPct: 11, charging: true })).toBe('charging')
    expect(batteryState({ batteryPct: 70, charging: false })).toBe('normal')
    expect(batteryState({ batteryPct: 15, charging: null })).toBe('normal')
    expect(batteryState({ batteryPct: 11, charging: false })).toBe('low')
    expect(batteryState({ batteryPct: null, charging: true })).toBe('unknown')
    expect(batteryState(null)).toBe('unknown')
  })

  it('stockage : seuils de 1 Go et 300 Mo ; inconnu → null', () => {
    expect(storageLevel(3e9, 32e9)).toBe('ok')
    expect(storageLevel(1e9, 32e9)).toBe('ok')
    expect(storageLevel(9e8, 32e9)).toBe('almost')
    expect(storageLevel(3e8, 32e9)).toBe('almost')
    expect(storageLevel(1.2e8, 32e9)).toBe('full')
    expect(storageLevel(null, 32e9)).toBeNull()
    expect(storageLevel(1, 0)).toBeNull()
    expect(storageUsed(8e9, 32e9)).toBeCloseTo(0.75)
    expect(storageUsed(40e9, 32e9)).toBe(0)
  })

  it('octets en Go ou Mo (décimal), à la langue', () => {
    const u = { gb: 'Go', mb: 'Mo' }
    expect(formatBytes(3e9, u, 'fr')).toBe('3 Go')
    expect(formatBytes(2.54e9, u, 'fr')).toBe('2,5 Go')
    expect(formatBytes(18.4e9, u, 'fr')).toBe('18 Go')
    expect(formatBytes(9e8, u, 'fr')).toBe('900 Mo')
    expect(formatBytes(1.24e8, u, 'fr')).toBe('120 Mo')
    expect(formatBytes(2.5e9, { gb: 'GB', mb: 'MB' }, 'en')).toBe('2.5 GB')
  })

  it('mode avion : coupé, actif, actif avec Wi-Fi ; inconnu → null', () => {
    expect(airplaneState({ airplaneMode: false, network: 'wifi' })).toBe('off')
    expect(airplaneState({ airplaneMode: true, network: 'none' })).toBe('on')
    expect(airplaneState({ airplaneMode: true, network: 'wifi' })).toBe('onWifi')
    expect(airplaneState({ airplaneMode: null, network: 'wifi' })).toBeNull()
    expect(airplaneState({ network: 'wifi' })).toBeNull()
  })

  it('tuile réseau : « Wi-Fi coupé » seulement si le dernier mouvement du Wi-Fi est une perte', () => {
    expect(netTile('wifi', [])).toBe('wifi')
    expect(netTile('mobile', [])).toBe('mobile')
    expect(netTile('mobile', [ev('wifi_lost')])).toBe('wifiCut')
    expect(netTile('mobile', [ev('wifi_back'), ev('wifi_lost')])).toBe('mobile')
    expect(netTile('none', [ev('wifi_lost')])).toBe('none')
    expect(netTile('unknown', [])).toBe('unknown')
    expect(netTile(null, [])).toBe('unknown')
  })

  it('couleur des événements et réglages à faire', () => {
    expect(eventTone('battery_low')).toBe('bad')
    expect(eventTone('plugged')).toBe('good')
    expect(eventTone('gap')).toBe('warn')
    expect(eventTone('unplugged')).toBe('neutral')
    expect(toFix({ powerSaver: true, locationEnabled: false })).toEqual(['powerSaver', 'location'])
    expect(toFix({ powerSaver: false, locationEnabled: true })).toEqual([])
    expect(toFix({ powerSaver: null, locationEnabled: null })).toEqual([])
  })
})

describe('contournements (NAR-318)', () => {
  it('rouge une sortie réelle, orange une tentative refermée', () => {
    expect(escapeTone('unpinned')).toBe('bad')
    expect(escapeTone('safe_mode_attempt')).toBe('bad')
    expect(escapeTone('power_menu')).toBe('warn')
  })
})

describe('tuiles anormales en tête (NAR-329)', () => {
  const t = (key: string, tone: 'plain' | 'warn' | 'bad') => ({ key, tone })
  const keys = (xs: { key: string }[]) => xs.map((x) => x.key)

  it('rouge puis ambre en tête, chacun dans son ordre ; le normal à part', () => {
    const r = splitTiles([t('battery', 'plain'), t('ringer', 'warn'), t('net', 'bad'), t('airplane', 'plain'), t('storage', 'warn'), t('sim', 'bad')])
    expect(keys(r.alerts)).toEqual(['net', 'sim', 'ringer', 'storage'])
    expect(keys(r.calm)).toEqual(['battery', 'airplane'])
  })

  it('tout normal : aucune tuile en tête', () => {
    const r = splitTiles([t('battery', 'plain'), t('net', 'plain'), t('sim', 'plain')])
    expect(r.alerts).toEqual([])
    expect(keys(r.calm)).toEqual(['battery', 'net', 'sim'])
  })

  it('tout anormal : rien de calme', () => {
    const r = splitTiles([t('ringer', 'warn'), t('airplane', 'bad')])
    expect(keys(r.alerts)).toEqual(['airplane', 'ringer'])
    expect(r.calm).toEqual([])
  })

  it('liste vide', () => {
    expect(splitTiles([])).toEqual({ alerts: [], calm: [] })
  })
})

describe('verdictTile (NAR-350)', () => {
  const t = (key: string, tone: 'plain' | 'warn' | 'bad', icon = 'x') => ({ key, tone, icon })
  it('la première rouge, jamais une ambre', () => {
    expect(verdictTile([t('ringer', 'warn'), t('battery', 'bad'), t('sim', 'bad')])?.key).toBe('battery')
    expect(verdictTile([t('ringer', 'warn'), t('storage', 'warn')])).toBeNull()
  })
  it('ni mode avion, ni stockage plein, ni Wi-Fi coupé', () => {
    expect(verdictTile([t('airplane', 'bad'), t('storage', 'bad'), t('net', 'bad', 'wifi-off')])).toBeNull()
    expect(verdictTile([t('net', 'bad', 'signal-off')])?.key).toBe('net')
  })
})
