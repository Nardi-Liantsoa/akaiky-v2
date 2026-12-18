import { DeviceError } from './deviceSession'
import type { Fix } from '../native/akaikyLocation'

// SOS en ligne, côté téléphone de l'enfant (NAR-248). Lancé avec le SOS hors ligne (NAR-151,
// service natif : SMS, cascade, sirène), jamais avant lui ni à sa place : rien ici ne retarde
// l'appui de 3 s. Ouvre l'alerte sur le serveur (retentée sans réseau, même clientId : une
// seule alerte), envoie la position tout de suite puis toutes les 30 s, pendant 15 min au plus
// ou jusqu'à ce que le serveur dise l'alerte terminée (prise en charge, annulée, échue).
// Au premier plan : la WebView peut être ralentie quand le composeur est devant (cascade).
// État relu toutes les 5 s (NAR-254) : pris en charge par un parent → onHandled (le service natif
// arrête la cascade d'appels sans couper l'appel en cours) ; annulée ou échue → fini.
export const SOS_ONLINE_MS = 15 * 60_000
export const POSITION_EVERY_MS = 30_000
export const OPEN_RETRY_MS = 5_000
// « Annuler » compte s'il est touché dans les 10 s qui suivent l'appui (comme le serveur ; boutons
// actifs à 5 s, NAR-341) ; une
// annulation touchée plus tard, ou qui n'a pu partir, laisse l'alerte aux parents.
export const CANCEL_WINDOW_MS = 10_000
export const CANCEL_RETRY_MS = 1_000
export const CANCEL_RETRY_FOR_MS = 10_000
export const STATUS_EVERY_MS = 5_000

const readComing = (c: unknown): { name: string | null } | null => {
  if (!c || typeof c !== 'object') return null
  const name = (c as { name?: unknown }).name
  return { name: typeof name === 'string' && name.trim() ? name.trim().slice(0, 40) : null }
}

export function createSosOnline({ post, get, fix, cancelFix, uuid, onHandled, onOpened, onComing, onReleased }: {
  post(path: string, body?: unknown): Promise<unknown>
  get(path: string): Promise<unknown>
  onHandled(): void
  // Alerte ouverte (identifiant) : confiée au service natif, qui la relit pendant la cascade.
  onOpened?(id: string): void
  // Qui arrive (« Papa arrive », revue « SOS pris en charge ») : nom de son contact, null = un parent sans contact lié ;
  // null pour l'objet = personne. Serveur antérieur : jamais appelé.
  onComing?(coming: { name: string | null } | null): void
  // « Je ne peux plus y aller » (revue du 18/12/2026) : vrai quand un parent avait pris en charge ou dit « J'arrive »
  // et que plus personne n'est en route (l'alerte est redevenue « en cours ») ; faux dès qu'un parent est en route.
  // Le service natif garde la cascade arrêtée (CLAUDE.md) : l'écran ne dit plus « Un parent s'en occupe ».
  // Serveur antérieur (sans `coming`) : jamais appelé.
  onReleased?(released: boolean): void
  fix(): Promise<Fix>
  cancelFix(): Promise<unknown>
  uuid(): string
}) {
  let generation = 0
  let running = false
  let id: string | null = null
  let opening: Promise<string | null> | null = null
  let wantCancel = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let startedAt = 0
  let endAt = 0
  let cancelAt = 0

  const sleep = (ms: number, gen: number) => new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(gen === generation), ms)
  })
  // Attente de 5 s pendant un relevé de position (fixWatching) : effacée et réveillée par finish().
  let fixTimer: ReturnType<typeof setTimeout> | undefined
  let fixWake: (() => void) | undefined
  const finish = () => {
    generation++
    running = false
    clearTimeout(timer)
    clearTimeout(fixTimer)
    fixWake?.()
    void cancelFix().catch(() => {})
  }
  // Alerte finie pour le serveur (prise en charge, annulée, échue, inconnue) ou session perdue ;
  // un relevé refusé seul (`stale_position`) ne l'est pas.
  const closed = (e: unknown) => e instanceof DeviceError
    && (e.status === 401 || e.status === 404 || (e.status === 409 && (e.code === 'sos_closed' || e.code === 'sos_not_found')))

  async function open(clientId: string, gen: number): Promise<string | null> {
    while (gen === generation && Date.now() < endAt) {
      try {
        const res = await post('/device/sos', { clientId }) as { id?: unknown }
        if (typeof res?.id === 'string') return res.id
      } catch (e) {
        // Session perdue, téléphone retiré : rien ne passera.
        if (closed(e)) return null
      }
      if (!(await sleep(OPEN_RETRY_MS, gen))) return null
    }
    return null
  }

  // Vrai si l'alerte est finie pour le serveur (prise en charge : onHandled d'abord, une fois). Prise en
  // charge et encore suivie (`tracking`, revue « SOS pris en charge ») : la position continue jusqu'à
  // « en sécurité » (`resolved`) ou la fin des 15 min. Réseau en échec : faux, relue au tour suivant.
  let handledSent = false
  // Un parent a été en route (J'arrive ou prise en charge) pendant cette alerte.
  let taken = false
  async function check(gen: number): Promise<boolean> {
    try {
      const res = await get(`/device/sos/${id}`) as { status?: unknown, tracking?: unknown, resolved?: unknown, coming?: unknown }
      if (gen !== generation) return true
      if (res && 'coming' in res) {
        const coming = readComing(res.coming)
        onComing?.(coming)
        if (coming || res.status === 'handled') taken = true
        if (taken) onReleased?.(!coming && res.status === 'active')
      } else if (taken && res?.resolved === true) {
        // « En sécurité » (réponse sans `coming`) : plus « personne en route ».
        onReleased?.(false)
      }
      if (res?.status === 'active') return false
      if (res?.status === 'handled') {
        if (!handledSent) { handledSent = true; onHandled() }
        if (res.tracking === true && res.resolved !== true) return false
      }
      finish()
      return true
    } catch (e) {
      if (!closed(e) || gen !== generation) return gen !== generation
      finish()
      return true
    }
  }
  // Attente jusqu'au prochain relevé, l'état relu toutes les 5 s ; vrai : continuer.
  async function wait(gen: number): Promise<boolean> {
    for (let t = 0; t < POSITION_EVERY_MS; t += STATUS_EVERY_MS) {
      if (!(await sleep(STATUS_EVERY_MS, gen))) return false
      if (await check(gen)) return false
    }
    return true
  }

  // Relevé de position (jusqu'à 20 s) : l'état est relu toutes les 5 s pendant qu'il cherche, pour qu'un retrait
  // ou une prise en charge se voie aussi vite qu'entre deux relevés. 'stop' : l'alerte est finie.
  async function fixWatching(gen: number): Promise<Fix | null | 'stop'> {
    let done = false
    let reading: Fix | null = null
    const pending = fix().then((f) => { reading = f }, () => { /* relevé impossible : ce tour n'envoie rien */ }).finally(() => { done = true })
    while (!done) {
      await Promise.race([pending, new Promise<void>((resolve) => { fixWake = resolve; fixTimer = setTimeout(resolve, STATUS_EVERY_MS) })])
      clearTimeout(fixTimer)
      fixWake = undefined
      if (gen !== generation) return 'stop'
      if (!done && await check(gen)) return 'stop'
    }
    return reading
  }

  let closedSeen = false
  async function run(gen: number) {
    const clientId = uuid()
    opening = open(clientId, gen)
    const opened = await opening
    opening = null
    if (gen !== generation) return
    if (!opened) { finish(); return }
    id = opened
    onOpened?.(opened)
    // Annulé par l'enfant dans les 10 s, avant que l'alerte soit ouverte (réseau lent ou absent) :
    // annulée dès son ouverture. Touché plus tard : l'alerte reste aux parents.
    if (wantCancel && cancelAt - startedAt <= CANCEL_WINDOW_MS && !(await sendCancel(gen))) return
    while (gen === generation && Date.now() < endAt) {
      let reading: Fix | null = null
      // Position refusée (alerte close) : plus de relevé, l'état seul est relu jusqu'à le connaître.
      if (!closedSeen) {
        const got = await fixWatching(gen)
        if (got === 'stop') return
        reading = got
      }
      if (gen !== generation) return
      if (reading) {
        try { await post(`/device/sos/${id}/positions`, reading) } catch (e) {
          // Alerte terminée (prise en charge, annulée, échue) : plus rien à envoyer ; son état dit
          // si un parent l'a prise en charge.
          // Réseau en échec à cette lecture : relue toutes les 5 s, jamais un arrêt muet.
          if (closed(e)) { closedSeen = true; if (await check(gen)) return }
        }
      }
      if (!(await wait(gen))) return
    }
    if (gen === generation) finish()
  }

  // Vrai si l'alerte reste ouverte. Refus du serveur (trop tard) : elle reste aux parents ;
  // échec du réseau : renvoyée chaque seconde pendant 10 s (le serveur juge le délai).
  async function sendCancel(gen: number): Promise<boolean> {
    const until = Date.now() + CANCEL_RETRY_FOR_MS
    while (gen === generation) {
      try {
        await post(`/device/sos/${id}/cancel`)
        if (gen === generation) finish()
        return false
      } catch (e) {
        if (e instanceof DeviceError && e.status === 409) return gen === generation
        if (closed(e)) { if (gen === generation) finish(); return false }
      }
      if (Date.now() >= until || !(await sleep(CANCEL_RETRY_MS, gen))) return gen === generation
    }
    return false
  }

  return {
    start() {
      if (running) return
      running = true
      wantCancel = false
      closedSeen = false
      taken = false
      handledSent = false
      id = null
      startedAt = Date.now()
      endAt = startedAt + SOS_ONLINE_MS
      void run(++generation)
    },
    // « Annuler » de l'enfant.
    async cancel() {
      if (!running || wantCancel) return
      wantCancel = true
      cancelAt = Date.now()
      if (cancelAt - startedAt > CANCEL_WINDOW_MS) return
      // Pas encore ouverte : annulée par run() dès son ouverture (jamais attendue ici).
      if (opening) return
      if (id) await sendCancel(generation)
    },
    // Session perdue, écran démonté : tout s'arrête, rien n'est annulé chez les parents.
    stop() { if (running) finish() },
    active: () => running
  }
}
