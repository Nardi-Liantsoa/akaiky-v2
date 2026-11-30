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
}
export const AkaikyAlerts = registerPlugin<AkaikyAlertsPlugin>('AkaikyAlerts')
