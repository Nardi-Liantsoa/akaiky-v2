<script setup lang="ts">
import { ref, watch } from 'vue'
import AppButton from '../ui/AppButton.vue'
import AppIcon from '../ui/AppIcon.vue'
import { useT } from '../../composables/useT'
import { formatPairCode } from '../../lib/pairCode'

// Maquette NAR-326, écrans 2 et 3 : relier sans réinitialisation. Étape « installer » : QR de
// l'adresse publique de l'APK (l'appareil photo ouvre le téléchargement) et l'autorisation
// qu'Android demande. Étape « code » : le code de 8 signes que l'enfant tape (deux groupes de quatre,
// en grand), compte à rebours, attente du téléphone, « Nouveau code » ; en second, le QR d'appairage
// « akaiky-pair:1:<jeton> » (jamais une URL) de la même ligne. Serveur antérieur (pas de code) : QR seul.
// Les images sont faites par la vue.
const props = defineProps<{
  step: 'install' | 'code', name: string, apkQr: string, apkUrl: string, qr: string, code: string, left: string | null,
  expired: boolean, busy: boolean, error: string
}>()
const showQr = ref(false)
// Nouveau code (ou code retiré) : on revient au code à taper.
watch(() => props.code, () => { showQr.value = false })
const emit = defineEmits<{ installed: [], renew: [], retry: [] }>()
const t = useT()
// Adresse raccourcie sous le QR (hôte … /chemin), pour reconnaître le bon fichier.
const shortUrl = (u: string) => {
  try { const x = new URL(u); return `${x.host.split('.')[0]} … ${x.pathname}` } catch { return '' }
}
</script>

<template>
  <ol class="segs" :aria-label="t.pairing.progress(step === 'install' ? 1 : 3, 3)">
    <li v-for="(l, i) in t.pairing.simple.steps" :key="i" :class="{ done: step === 'code' || i === 0 }" :aria-current="(step === 'install' ? 0 : 2) === i ? 'step' : undefined">
      <span class="seg-bar" aria-hidden="true" />{{ `${i + 1} · ${l}` }}
    </li>
  </ol>
  <p v-if="error" class="error" role="alert">{{ error }}</p>
  <template v-if="step === 'install'">
    <section class="card block">
      <h2 class="title">{{ t.pairing.simple.installTitle }}</h2>
      <p class="sub">{{ t.pairing.simple.installLead(name) }}</p>
      <template v-if="apkQr">
        <img class="qr small" :src="apkQr" width="180" height="180" :alt="t.pairing.simple.apkLabel" />
        <p class="url">{{ shortUrl(apkUrl) }}</p>
      </template>
      <p v-else-if="busy" class="sub" role="status">{{ t.pairing.waiting }}</p>
      <AppButton v-else block variant="ghost" class="renew" @click="emit('retry')"><AppIcon name="refresh" :size="20" />{{ t.pairing.simple.retry }}</AppButton>
    </section>
    <section class="card block">
      <h3 class="title small-title">{{ t.pairing.simple.allowTitle }}</h3>
      <ol class="tips">
        <li v-for="(tip, i) in t.pairing.simple.allow" :key="i"><span class="n" aria-hidden="true">{{ i + 1 }}</span>{{ tip }}</li>
      </ol>
    </section>
    <AppButton block class="next" :disabled="busy" @click="emit('installed')">{{ t.pairing.simple.installed }}</AppButton>
  </template>
  <template v-else>
    <section class="card block center">
      <h2 class="title">{{ t.pairing.simple.onPhone(name) }}</h2>
      <p v-if="code && !showQr" class="howto"><AppIcon name="smartphone" :size="22" class="howto-ic" /><span>{{ t.pairing.simple.typeBefore }}<strong>{{ t.pairing.simple.typeButton }}</strong>{{ t.pairing.simple.typeAfter }}</span></p>
      <p v-else class="howto"><AppIcon name="qr" :size="22" class="howto-ic" /><span>{{ t.pairing.simple.openBefore }}<strong>{{ t.pairing.simple.openButton }}</strong>{{ t.pairing.simple.openAfter }}</span></p>
      <template v-if="qr">
        <p v-if="code && !showQr" class="code" role="img" :aria-label="t.pairing.simple.typedLabel(code.split('').join(' '))">{{ formatPairCode(code) }}</p>
        <img v-else class="qr" :src="qr" width="240" height="240" :alt="t.pairing.simple.codeLabel" />
        <p class="left" aria-live="off"><AppIcon name="clock" :size="18" />{{ left ? t.pairing.remaining(left) : '' }}</p>
        <p class="once">{{ t.pairing.simple.once(name) }}</p>
        <button v-if="code" type="button" class="switch" @click="showQr = !showQr">
          <AppIcon :name="showQr ? 'smartphone' : 'qr'" :size="18" />{{ showQr ? t.pairing.simple.showCode : t.pairing.simple.showQr }}
        </button>
      </template>
      <p v-else-if="expired" class="once" role="status">{{ t.pairing.expired }}</p>
    </section>
    <p v-if="qr" class="wait" role="status"><span class="dot" aria-hidden="true" />{{ t.pairing.simple.waiting(name) }}</p>
    <AppButton block variant="ghost" class="renew" :disabled="busy" @click="emit('renew')"><AppIcon name="refresh" :size="20" />{{ t.pairing.simple.renew }}</AppButton>
  </template>
</template>

<style scoped>
.segs {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
  margin: 0 0 14px;
  padding: 0;
  list-style: none;
  color: var(--text-soft);
  font-size: 12px;
  font-weight: 800;
}
.segs li {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.seg-bar {
  height: 6px;
  border-radius: 999px;
  background: var(--border, #e0dbd1);
}
.segs li.done {
  color: var(--k-green-ink, #206b4a);
}
.segs li.done .seg-bar {
  background: var(--call);
}
.block {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-bottom: 14px;
  padding: 18px;
  border-radius: 24px;
}
.center {
  align-items: center;
  text-align: center;
}
.title {
  margin: 0;
  font-size: 18px;
  font-weight: 900;
}
.small-title {
  font-size: 15px;
}
.sub {
  margin: 0;
  color: var(--k-soft, #464a55);
  font-size: 14px;
  line-height: 1.4;
}
.qr {
  align-self: center;
  border: 1px solid var(--border, #e0dbd1);
  border-radius: 16px;
  background: #fff;
}
.code {
  margin: 6px 0 0;
  padding: 18px 22px;
  border: 2px solid var(--border, #e0dbd1);
  border-radius: 20px;
  background: var(--surface, #fff);
  color: var(--ink);
  font-family: ui-monospace, 'SFMono-Regular', Menlo, monospace;
  font-size: clamp(32px, 11vw, 44px);
  font-weight: 800;
  letter-spacing: 0.14em;
  white-space: pre;
  user-select: all;
}
.switch {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 44px;
  border: 0;
  background: none;
  color: var(--k-green-ink, #206b4a);
  font: inherit;
  font-weight: 800;
  text-decoration: underline;
}
.url {
  margin: 0;
  align-self: center;
  color: var(--text-soft);
  font-size: 12px;
}
.tips {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin: 0;
  padding: 0;
  list-style: none;
  font-size: 14px;
}
.tips li {
  display: flex;
  gap: 10px;
  align-items: flex-start;
}
.n {
  display: grid;
  flex: none;
  place-items: center;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background: var(--surface-muted, #efebe4);
  font-size: 12px;
  font-weight: 900;
}
.howto {
  display: flex;
  gap: 10px;
  align-items: flex-start;
  margin: 0;
  padding: 12px 14px;
  border-radius: 16px;
  background: var(--tint-butter);
  color: var(--warning-ink, #5c3d00);
  font-size: 14px;
  line-height: 1.4;
  text-align: left;
}
.howto-ic {
  flex: none;
}
.left {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  font-weight: 800;
}
.once {
  margin: 0;
  color: var(--text-soft);
  font-size: 13px;
}
.wait {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 0 0 14px;
  padding: 12px 16px;
  border-radius: 999px;
  background: var(--surface-muted, #efebe4);
  font-weight: 800;
}
.dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: var(--warning, #e8762b);
}
.next,
.renew {
  min-height: 54px;
}
.error {
  color: var(--danger, #b3261e);
  font-weight: 700;
}
</style>
