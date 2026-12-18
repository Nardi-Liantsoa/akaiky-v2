import type { IconName } from '../ui/icons'
import type { BatteryState, TileTone } from '../../lib/phoneState'

// Une tuile de « Son téléphone » : pleine taille (titre, sous-titre) et, normale, sa valeur courte de la
// ligne compacte « Tout va bien » (NAR-329).
export interface PhoneTileData {
  key: string
  icon: IconName
  iconClass?: string
  title: string
  sub: string
  short: string
  tone: TileTone
  bar?: number
  // Relevé inconnu (coque antérieure, rien reçu) : jamais compté comme « normal ».
  unknown?: boolean
  battery?: { state: BatteryState, pct: number | null }
}
