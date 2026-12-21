import { registerPlugin } from '@capacitor/core'

// Greffon local (android/app/src/main/java/.../AkaikyDevicePlugin.kt), dans les deux variantes Android.
// Appelé quand appKind() vaut « enfant », sauf openNetworkSettings (les deux apps, NAR-352).
export interface DeviceInfo {
  model?: string
  osVersion?: string
  appVersion?: string
  webViewPackage?: string
  webViewVersion?: string
  webViewMajor?: number
  deviceOwner: boolean
}

// Relevés détaillés (NAR-313) : clé absente = coque antérieure ; null = indisponible sur ce téléphone.
// Jamais le nom du Wi-Fi, jamais d'usage par application.
export interface DeviceDetails {
  chargingSource?: 'ac' | 'usb' | 'wireless' | null
  batteryFull?: boolean | null
  wifiQuality?: 'good' | 'fair' | 'weak' | null
  carrier?: string | null
  mobileGen?: '2G' | '3G' | '4G' | '5G' | null
  signalBars?: number | null
  ringerMode?: 'normal' | 'vibrate' | 'silent' | null
  airplaneMode?: boolean | null
  storageFreeBytes?: number | null
  storageTotalBytes?: number | null
  powerSaver?: boolean | null
  locationEnabled?: boolean | null
  appVersion?: string | null
  osVersion?: string | null
}
// simState : TelephonyManager.getSimState (NAR-180) ; absent (coque plus ancienne), le signal envoie 'unknown'.
export interface DeviceStatus extends DeviceDetails { battery?: number, charging?: boolean, network: 'wifi' | 'cellular' | 'other' | 'none', simState?: 'ready' | 'absent' | 'locked' | 'unknown' }

export interface AkaikyDevicePlugin {
  getStatus(): Promise<DeviceStatus>
  getProvisioning(): Promise<{ pairingToken?: string }>
  clearProvisioning(): Promise<void>
  getInfo(): Promise<DeviceInfo>
  // NAR-352 : panneau « Connexion Internet » (Android 10+) ou réglages Wi-Fi. Coques antérieures : absente.
  openNetworkSettings(): Promise<void>
}

export const AkaikyDevice = registerPlugin<AkaikyDevicePlugin>('AkaikyDevice')
