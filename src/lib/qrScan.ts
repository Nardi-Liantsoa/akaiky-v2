import { parsePairCode } from './pairCode'

// Lecture du code du parent par la caméra de la WebView (NAR-326, choix utilisateur : pas de
// greffon natif, l'APK ne grossit pas). jsQR (~40 Ko gzip) n'est chargé qu'à l'ouverture du
// scanner. Image réduite à 480 px de large au plus, une lecture toutes les 150 ms : assez pour
// un grand QR affiché sur un écran, supportable par un téléphone d'entrée de gamme.
export type ScanFailure = 'camera' | 'unavailable'
export interface Scanner {
  stop(): void
  torch: ((on: boolean) => Promise<void>) | null   // null : lampe absente ou non pilotable
}

type Decode = (data: Uint8ClampedArray, w: number, h: number, o?: { inversionAttempts?: 'dontInvert' }) => { data: string } | null

// `onText` reçoit tout texte lu (code Akaiky ou non) ; la lecture continue jusqu'à `stop`.
export async function startScanner(video: HTMLVideoElement, onText: (text: string) => void): Promise<Scanner> {
  if (!navigator.mediaDevices?.getUserMedia) throw failure('unavailable')
  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } }, audio: false })
  } catch (e) {
    const name = (e as { name?: string } | null)?.name
    throw failure(name === 'NotAllowedError' || name === 'SecurityError' ? 'camera' : 'unavailable')
  }
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const stop = () => { stopped = true; clearTimeout(timer); stream.getTracks().forEach((t) => t.stop()); video.srcObject = null }
  try {
    const decode: Decode = (await import('jsqr')).default
    video.srcObject = stream
    video.setAttribute('playsinline', '')
    video.muted = true
    await video.play()
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) throw failure('unavailable')
    const tick = () => {
      if (stopped) return
      const w = video.videoWidth, h = video.videoHeight
      if (w && h) {
        const scale = Math.min(1, 480 / w)
        canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale)
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
        const found = decode(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height, { inversionAttempts: 'dontInvert' })
        if (found?.data) onText(found.data)
      }
      if (!stopped) timer = setTimeout(tick, 150)
    }
    tick()
  } catch (e) {
    stop()
    throw isFailure(e) ? e : failure('unavailable')
  }
  const track = stream.getVideoTracks()[0]
  const caps = (track?.getCapabilities?.() ?? {}) as { torch?: boolean }
  const torch = caps.torch
    ? (on: boolean) => track.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] })
    : null
  return { stop, torch }
}

export class ScanError extends Error { constructor(readonly reason: ScanFailure) { super(reason) } }
const failure = (reason: ScanFailure) => new ScanError(reason)
const isFailure = (e: unknown): e is ScanError => e instanceof ScanError

// Verdict d'un texte lu : jeton, ou « pas un code Akaiky ».
export const readPairCode = (text: string): { token: string } | { wrong: true } => {
  const token = parsePairCode(text)
  return token ? { token } : { wrong: true }
}
