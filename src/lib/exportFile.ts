import { Capacitor } from '@capacitor/core'

// Export des données de la famille (NAR-178) enregistré sur le téléphone (02/12/2026) : la WebView
// ignore un lien de téléchargement, le fichier est donc écrit dans le cache privé de l'app puis
// confié à la feuille de partage du système (Fichiers, Drive, courriel…). Greffons Filesystem et
// Share : présents dans les coques depuis cette version ; une coque antérieure garde le renvoi
// vers la version web (`canShareExport` faux).

const EXPORT_DIR = 'exports'

export function exportFileName(now: Date = new Date()): string {
  return `akaiky-famille-${now.toISOString().slice(0, 10)}.json`
}

export function canShareExport(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('Filesystem') && Capacitor.isPluginAvailable('Share')
}

// Annulation de la feuille par la personne : pas une erreur (Android « Share canceled »).
function isCancel(e: unknown): boolean {
  return e instanceof Error && /cancel/i.test(e.message)
}

/**
 * Écrit le fichier puis ouvre la feuille de partage. L'export précédent est effacé d'abord : un
 * seul fichier de la famille reste dans le cache privé de l'app (illisible des autres apps, que le
 * système peut vider), jamais une pile d'exports. Le fichier n'est pas effacé à la fermeture de la
 * feuille : l'app choisie peut le lire plus tard (envoi d'un courriel, téléversement).
 * Rend false si la personne a refermé la feuille sans rien choisir.
 */
export async function shareExport(json: string, name: string, dialogTitle: string): Promise<boolean> {
  const [{ Filesystem, Directory, Encoding }, { Share }] = await Promise.all([import('@capacitor/filesystem'), import('@capacitor/share')])
  await Filesystem.rmdir({ path: EXPORT_DIR, directory: Directory.Cache, recursive: true }).catch(() => undefined)
  const { uri } = await Filesystem.writeFile({ path: `${EXPORT_DIR}/${name}`, data: json, directory: Directory.Cache, encoding: Encoding.UTF8, recursive: true })
  try {
    await Share.share({ title: name, files: [uri], dialogTitle })
    return true
  } catch (e) {
    if (isCancel(e)) return false
    throw e
  }
}
