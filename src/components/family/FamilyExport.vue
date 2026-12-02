<script setup lang="ts">
import AppIcon from '../ui/AppIcon.vue'
import { ref } from 'vue'
import { Capacitor } from '@capacitor/core'
import { canShareExport, exportFileName, shareExport } from '../../lib/exportFile'
import { exportFamily } from '../../api/families'
import { ApiError } from '../../api/http'
import { useT } from '../../composables/useT'
import { errorText } from '../../lib/errors'
import { loadFamily } from '../../store/family'
import AppButton from '../ui/AppButton.vue'

// Export des données de la famille (NAR-178, droit d'accès), sur l'écran Famille (NAR-209) :
// monté pour owner et manager seulement, le serveur refuse les autres.
// Fichier construit par le serveur. Web : lien de téléchargement temporaire. App native : la
// WebView ignore ce téléchargement, le fichier passe par la feuille de partage du téléphone
// (`lib/exportFile.ts`, greffons Filesystem et Share, 02/12/2026) ; une coque antérieure, sans
// ces greffons, renvoie vers la version web.
const t = useT()
const root = ref<HTMLElement | null>(null)
const nativeShare = canShareExport()
const oldShell = Capacitor.isNativePlatform() && !nativeShare
const exporting = ref(false)
const exportError = ref('')

async function downloadExport() {
  if (oldShell || exporting.value) return
  exporting.value = true
  exportError.value = ''
  try {
    const data = await exportFamily()
    const json = JSON.stringify(data, null, 2)
    if (nativeShare) {
      await shareExport(json, exportFileName(), t.value.dataExport.shareTitle)
      return
    }
    const blob = new Blob([json], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = exportFileName()
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
  } catch (e) {
    exportError.value = e instanceof ApiError && e.status === 429 ? t.value.dataExport.tooMany : errorText(e, t.value)
    // Section refermée pendant l'export : rouverte, l'erreur n'est jamais cachée.
    const section = root.value?.closest('details')
    if (section) section.open = true
    if (e instanceof ApiError && e.code === 'family_role') void loadFamily(true)
  } finally {
    exporting.value = false
  }
}
</script>

<template>
  <!-- Rangé dans la section repliable « Données de la famille » (NAR-228) : texte à gauche,
       « Exporter » à droite. -->
  <div ref="root" class="export-bare">
    <p class="help">{{ t.dataExport.lead }}</p>
    <p v-if="oldShell" class="help">{{ t.dataExport.nativeHint }}</p>
    <template v-else>
      <p v-if="exportError" class="error" role="alert">{{ exportError }}</p>
      <AppButton variant="ghost" small :disabled="exporting" @click="downloadExport"><AppIcon name="download" :size="18" />{{ exporting ? t.dataExport.busy : t.dataExport.action }}</AppButton>
    </template>
  </div>
</template>

<style scoped>
/* Dans la page Famille (NAR-228) : texte à gauche, « Exporter » à droite ; l'un sous l'autre
 * si la place manque. */
.export-bare {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
}
.export-bare .help {
  flex: 1 1 220px;
  margin: 0;
}
.export-bare .error {
  flex: 1 0 100%;
  order: 3;
  margin: 0;
}
</style>
