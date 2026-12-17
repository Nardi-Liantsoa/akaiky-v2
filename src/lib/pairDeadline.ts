// Écran « Connexion du téléphone… » du scanner (NAR-333) : 30 s au plus. Passé ce délai, l'écran
// propose de réessayer ; un résultat arrivé ensuite est encore annoncé (onLate), pour qu'un
// appairage abouti tard ouvre quand même l'accueil.
export const PAIR_DEADLINE_MS = 30_000

export function withDeadline<T>(work: Promise<T>, ms: number, onLate: (value: T) => void): Promise<T | 'slow'> {
  return new Promise((resolve, reject) => {
    let late = false
    const timer = setTimeout(() => { late = true; resolve('slow') }, ms)
    void work.then((value) => {
      if (late) onLate(value)
      else { clearTimeout(timer); resolve(value) }
    }, (e: unknown) => { if (!late) { clearTimeout(timer); reject(e) } })
  })
}
