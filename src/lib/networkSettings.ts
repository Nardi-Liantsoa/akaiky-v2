import { Capacitor } from '@capacitor/core'
import { AkaikyDevice } from '../native/akaikyDevice'

// « Réglages Wi-Fi » de la carte « Pas d'Internet » (NAR-352) : seulement sur une coque Android qui a
// `openNetworkSettings` (en-têtes des greffons publiés par le pont natif). Coque antérieure ou web : absent.
type Header = { name: string, methods?: { name: string }[] }

export function canOpenNetworkSettings(): boolean {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') return false
  const headers = (Capacitor as unknown as { PluginHeaders?: Header[] }).PluginHeaders
  return !!headers?.find((h) => h.name === 'AkaikyDevice')?.methods?.some((m) => m.name === 'openNetworkSettings')
}

export async function openNetworkSettings(): Promise<boolean> {
  try {
    await AkaikyDevice.openNetworkSettings()
    return true
  } catch {
    return false
  }
}
