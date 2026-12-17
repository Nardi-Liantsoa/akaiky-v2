import { registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import type { SosContact } from '../lib/sosCascade'

// SOS hors ligne de l'app enfant (NAR-151), android/app/src/enfant/.../SosPlugin.kt :
// service au premier plan (SMS avec position, cascade d'appels, sirène), qui continue
// écran éteint. Absent d'une coque plus ancienne (« not implemented ») : l'écran garde
// alors l'ancien SOS (premier contact, puis secours).
export type SosSmsStatus = 'pending' | 'sent' | 'failed'
export interface SosState {
  active: boolean
  // starting : position et SMS ; calling : appel `index` de `calls` ; emergency : secours
  // (liste épuisée si index = calls.length, sinon choisis par l'enfant).
  // failed : service impossible (SMS sans position tentés), l'écran passe à l'appel direct.
  // interrupted : SOS arrêté avant sa fin (Android, redémarrage, jamais repris) : rien ne tourne.
  // handled (NAR-254) : un parent a pris en charge l'alerte en ligne, la cascade s'est arrêtée.
  status?: 'starting' | 'calling' | 'answered' | 'cancelled' | 'emergency' | 'handled' | 'failed' | 'interrupted'
  // pending : état provisoire posé par le plugin au lancement, avant celui du service.
  pending?: boolean
  // resumed : SOS repris après l'arrêt de l'app ; interrupted : arrêté par Android avant la fin.
  resumed?: boolean
  interrupted?: boolean
  runId?: string
  startedAt?: number
  index?: number
  redial?: boolean
  inCall?: boolean
  calls?: string[]
  sms?: { id: string, name: string, status: SosSmsStatus }[]
  positionKnown?: boolean
  siren?: boolean
  emergency?: string
  // Prénom du contact qui a répondu, ou « incoming » : un parent a appelé le téléphone.
  answeredBy?: string
}

export interface SirenSoundState { custom: boolean, title?: string | null, id?: string | null }
// Son d'alarme du téléphone (NAR-336) : identifiant opaque et nom, jamais l'adresse du son.
export interface SirenSoundItem { id: string, title: string }

export interface AkaikySosPlugin {
  // smsWith : modèle traduit, prénom posé ; {lat}, {lon}, {acc}, {time} remplis par le natif.
  // `parent` des contacts relu par le natif (liste reçue par setAllowed), jamais celui-ci.
  start(options: {
    contacts: SosContact[], emergency: string, siren: boolean, smsWith: string, smsWithout: string,
    notifyTitle: string, notifyText: string, timezone: string
  }): Promise<{ started: boolean, already?: boolean, failed?: boolean, runId?: string, state?: SosState }>
  // {} : « Annuler » de l'enfant. { runId, fallback: true } : l'écran passe à l'appel direct ;
  // ce SOS est annulé s'il tourne et ne sera jamais lancé s'il n'a pas encore démarré.
  cancel(options?: { runId?: string, fallback?: boolean }): Promise<void>
  // Un parent a pris en charge l'alerte en ligne (NAR-254) : cascade arrêtée sans couper l'appel
  // en cours. Absent d'une coque antérieure (« not implemented ») : la cascade continue.
  handled(options: { runId: string }): Promise<{ handled: boolean }>
  // Alerte en ligne de ce SOS : relue toutes les 5 s par le service avec le jeton « signal de vie »
  // (écran d'appel devant compris) ; prise en charge → cascade arrêtée. apiBase en https seulement.
  watchOnline(options: { runId: string, alertId: string, apiBase: string }): Promise<void>
  // « Appeler les secours » pendant le SOS : cascade arrêtée, composeur ouvert par le service.
  // handled faux : aucun SOS en cours, l'écran ouvre le composeur lui-même.
  emergency(): Promise<{ handled: boolean }>
  state(): Promise<SosState>
  // Déroulés des SOS finis à envoyer (NAR-255) : jamais de numéro ni de position. ageS : secondes
  // depuis le début du SOS. journalSent : envoyé (ou refusé pour de bon), oublié du téléphone.
  journal(): Promise<{ runs: { runId: string, ageS: number, outcome: string, steps: unknown[], alertId?: string }[] }>
  journalSent(options: { runId: string }): Promise<void>
  // Son de la sirène (NAR-331), choisi téléphone ouvert : nom du son seulement, jamais son adresse.
  // Absentes d'une coque antérieure (« not implemented ») : pas de carte.
  sirenSound(): Promise<SirenSoundState>
  // Sélecteur de sons d'Android ; `rejected` : son refusé (fichier, stockage externe), rien n'a changé.
  pickSirenSound(): Promise<SirenSoundState & { rejected?: boolean }>
  resetSirenSound(): Promise<SirenSoundState>
  // 3 s de la sirène comme pendant un SOS ; `source` : son choisi ou sirène Akaiky (repli).
  previewSiren(): Promise<{ source: 'sound' | 'synth' | null }>
  // Liste de l'écran « Son de la sirène SOS » (NAR-336) ; absente d'une coque antérieure : sélecteur d'Android.
  sirenSounds(): Promise<SirenSoundState & { sounds: SirenSoundItem[] }>
  // `akaiky` : sirène d'origine ; sinon un identifiant de la liste. `rejected` : son illisible, rien n'a changé.
  selectSirenSound(options: { id: string }): Promise<SirenSoundState & { rejected?: boolean }>
  // 3 s d'un son de la liste, de la sirène Akaiky (`akaiky`) ou du son déjà choisi (`chosen`).
  previewSirenSound(options: { id: string }): Promise<{ source: 'sound' | 'synth' | null }>
  stopSirenPreview(): Promise<void>
  addListener(event: 'sosUpdate', listener: (state: SosState) => void): Promise<PluginListenerHandle>
}

export const AkaikySos = registerPlugin<AkaikySosPlugin>('AkaikySos')
