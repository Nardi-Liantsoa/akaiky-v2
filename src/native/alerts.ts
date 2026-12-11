import { registerPlugin } from '@capacitor/core'

// Canal Android de l'alerte SOS (NAR-250, android/app/src/parent/…/AlertsPlugin.kt), app parent.
// Absent des coques antérieures : chaque appel est alors refusé, et l'app fait sans
// (le serveur retombe sur le canal par défaut).
export interface SosChannelState {
  exists: boolean
  enabled: boolean
  // « Ne pas déranger » contourné pour ce canal (autorisé par la personne dans le réglage).
  bypassDnd: boolean
  dndOn: boolean
}
export interface AkaikyAlertsPlugin {
  ensureSosChannel(options: { name: string, description: string }): Promise<SosChannelState>
  sosChannelState(): Promise<SosChannelState>
  openSosSettings(): Promise<void>
  // Android (NAR-311) : la coque construit elle-même les notifications (ParentMessagingService) ;
  // coque antérieure : méthode absente (refusée).
  nativeDisplay(): Promise<{ nativeDisplay: boolean }>
  // iOS (NAR-311) : textes des catégories (boutons, écran verrouillé) dans la langue de l'app.
  setNotificationTexts(options: { lock: string, call: string, coming: string, read: string }): Promise<void>
}
export const AkaikyAlerts = registerPlugin<AkaikyAlertsPlugin>('AkaikyAlerts')
