import { DeviceError, type DeviceSession, type SecretStore } from './deviceSession'
import type { ScheduleRule } from './schedule'
import { validApk, type ApkInfo } from './apkUpdate'

// Configuration du téléphone de l'enfant (NAR-160) : contacts autorisés, version.
// Relevée avec ETag (304 si inchangée) et gardée pour fonctionner hors ligne.
// Décision : le cache va dans le stockage sécurisé (Keystore), comme la session :
// ce sont des données de mineurs (noms et numéros), jamais en localStorage.
// Le cache est lié à l'enfant : celui d'un autre enfant (téléphone réappairé) est ignoré.
// parent : contact lié à un membre owner ou manager, seul montré pendant une plage « école ».
export interface DeviceContact { id: string, name: string, phone: string, position: number, avatarColor: string, parent?: boolean }
// parentCode : hachage « pbkdf2-sha256$<itérations>$<sel>$<clé> » du code parent (NAR-139),
// vérifié hors ligne (NAR-167) ; null tant qu'aucun gestionnaire ne l'a défini. Absent d'une
// config mise en cache avant ce champ : équivaut à null (aucun code n'existait encore, et le
// premier code défini fait avancer la version, donc un relevé complet).
// remoteUnlockUntil : fin d'un déverrouillage demandé par un parent (NAR-168), appliqué une fois.
// relockRequestedAt : reverrouillage demandé par un parent (NAR-216), heure du serveur ; referme
// la sortie ouverte avant elle (lockReport.relockDue).
// messageTexts : textes modifiés des messages rapides, par emplacement (NAR-173).
// schedules, timezone : plages « école » actives et fuseau de la famille (NAR-148). Absents
// d'une config mise en cache avant ces champs : aucune plage (la première plage créée fait
// avancer la version, donc un relevé complet, contacts « parent » compris).
// sosSiren : sirène pendant un SOS (NAR-151), choisie par un parent ; absente = coupée.
// allowedApps : applications autorisées (NAR-143), dans l'ordre du parent ; absente d'une config
// mise en cache avant ce champ : aucune (la première autorisée fait avancer la version).
// apk : dernière version de l'app enfant (NAR-170) ; null ou absente = rien à installer.
export interface AllowedApp { package: string, label: string, position: number }
export interface DeviceConfig {
  version: number, country?: string, parentCode?: string | null, remoteUnlockUntil?: string | null, relockRequestedAt?: string | null,
  messageTexts?: Record<string, string>, messageStyles?: Record<string, { icon: string | null, color: string | null }>, schedules?: ScheduleRule[], timezone?: string, sosSiren?: boolean, allowedApps?: AllowedApp[], apk?: ApkInfo | null, contacts: DeviceContact[]
}
export const CONFIG_KEY = 'device-config'

interface Cached { childId: string, etag: string | null, config: DeviceConfig }

const minute = (v: unknown) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 1439
const validRule = (r: ScheduleRule | null) => typeof r?.label === 'string' && Number.isInteger(r.days) && r.days >= 1 && r.days <= 127
  && minute(r.startMin) && minute(r.endMin) && r.startMin !== r.endMin
// Plages mal formées écartées une à une : une plage abîmée ne bloque jamais le reste de
// la configuration (contacts, code parent). Le fuseau inconnu est remplacé à l'usage.
function clean<T extends Cached>(v: T): T {
  if (Array.isArray(v.config.schedules)) v.config.schedules = v.config.schedules.filter(validRule)
  // Sirène mal formée : coupée (jamais un refus de toute la configuration).
  if (v.config.sosSiren !== undefined && typeof v.config.sosSiren !== 'boolean') delete v.config.sosSiren
  // Version annoncée mal formée : ignorée (jamais un refus de toute la configuration).
  if (v.config.apk !== undefined && v.config.apk !== null && !validApk(v.config.apk)) v.config.apk = null
  // Applications mal formées écartées une à une, comme les plages.
  if (v.config.allowedApps !== undefined) {
    v.config.allowedApps = Array.isArray(v.config.allowedApps)
      ? v.config.allowedApps.filter((a) => typeof a?.package === 'string' && typeof a.label === 'string' && Number.isInteger(a.position))
      : []
  }
  return v
}
const valid = (v: unknown): v is Cached => {
  const c = (v as Cached | null)?.config
  return typeof (v as Cached | null)?.childId === 'string' && !!c && typeof c.version === 'number' && Array.isArray(c.contacts)
    && (c.parentCode === undefined || c.parentCode === null || typeof c.parentCode === 'string')
    && (c.remoteUnlockUntil === undefined || c.remoteUnlockUntil === null || typeof c.remoteUnlockUntil === 'string')
    && (c.relockRequestedAt === undefined || c.relockRequestedAt === null || typeof c.relockRequestedAt === 'string')
    && (c.messageTexts === undefined || (typeof c.messageTexts === 'object' && c.messageTexts !== null && Object.values(c.messageTexts).every((x) => typeof x === 'string')))
    && (c.messageStyles === undefined || (typeof c.messageStyles === 'object' && c.messageStyles !== null))
    && (c.timezone === undefined || typeof c.timezone === 'string')
    && (c.schedules === undefined || Array.isArray(c.schedules))
    && c.contacts.every((x) => typeof x?.id === 'string' && typeof x.name === 'string' && typeof x.phone === 'string')
}

export function createConfigSync({ session, store }: { session: DeviceSession, store: SecretStore }) {
  let cached: Cached | null = null
  let childId: string | null = null
  // Génération : un relevé lancé avant un clear() ou un changement d'enfant n'écrit rien.
  let generation = 0

  return {
    // Dernière configuration connue de CET enfant (validée ; une valeur abîmée ou d'un
    // autre enfant est ignorée).
    async load(forChild: string): Promise<DeviceConfig | null> {
      generation++
      childId = forChild
      try {
        const raw = await store.get(CONFIG_KEY)
        const parsed = typeof raw === 'string' ? JSON.parse(raw) : null
        cached = valid(parsed) && parsed.childId === forChild ? clean(parsed) : null
      } catch {
        cached = null
      }
      return cached?.config ?? null
    },

    // Plus aucune donnée gardée (session perdue ou remplacée, téléphone non appairé).
    async clear(): Promise<void> {
      generation++
      cached = null
      childId = null
      await store.remove(CONFIG_KEY).catch(() => {})
    },

    // Relevé : nouvelle configuration, ou `null` si inchangée. Hors ligne : erreur levée,
    // le cache reste. Téléphone retiré (401) : la session efface le cache (clear).
    async refresh(): Promise<DeviceConfig | null> {
      const gen = generation
      const forChild = childId
      if (!forChild) return null
      const res = await session.getIfChanged<DeviceConfig>('/device/config', cached?.etag ?? null)
      if (!res || gen !== generation) return null
      // L'ETag n'avance que si la liste est bien enregistrée : sinon le relevé suivant
      // la redemande (200) et retente l'écriture, au lieu d'un 304 sur une liste perdue.
      const next = { childId: forChild, etag: res.etag, config: res.data }
      // Même contrôle qu'à la lecture : une réponse mal formée n'écrase pas un cache valable
      // (qui serait ensuite rejeté en entier au démarrage, contacts compris).
      if (!valid(next)) throw new Error('Configuration du téléphone mal formée.')
      clean(next)
      const saved = await store.set(CONFIG_KEY, JSON.stringify(next)).then(() => true, () => false)
      if (gen !== generation) { await store.remove(CONFIG_KEY).catch(() => {}); return null }
      cached = saved ? next : { ...next, etag: null }
      return next.config
    }
  }
}

export type ConfigSyncApi = ReturnType<typeof createConfigSync>
export const isLost = (e: unknown) => e instanceof DeviceError && e.status === 401
