<script setup lang="ts">
import AppIcon from '../components/ui/AppIcon.vue'
import { computed, onMounted, ref } from 'vue'
import DangerZone from '../components/ui/DangerZone.vue'
import { RouterLink, useRouter } from 'vue-router'
import { api, ApiError } from '../api/http'
import DeleteConfirm from '../components/account/DeleteConfirm.vue'
import { auth, isAdmin, logout } from '../store/auth'
import { notice } from '../store/notice'
import { LOCALE_LIST, useT, locale } from '../composables/useT'
import { errorText } from '../lib/errors'
import { formatDateTime } from '../lib/format'
import { family, isLastOwner, loadFamily } from '../store/family'
import ChildAvatar from '../components/parent/ChildAvatar.vue'
import { colorToken, memberColor } from '../lib/avatar'
import NotificationsCard from '../components/parent/NotificationsCard.vue'
import { pushState } from '../lib/parentPush'
import AppButton from '../components/ui/AppButton.vue'
import PageHeader from '../components/ui/PageHeader.vue'
import { DESKTOP, useMediaQuery } from '../composables/useMediaQuery'

interface Device { id: string, label: string | null, last_used_at?: string, last_seen_at?: string, current: boolean }
interface Security { devices: Device[], mfaEnabled: boolean, recoveryCodesRemaining: number }

const t = useT()
const desktop = useMediaQuery(DESKTOP)
const state = ref<Security | null>(null)
const apps = ref<Device[]>([])
// Mon compte en liste (refonte NAR-270, PDF page 12) : une ligne par réglage, dépliée sur place.
const open = ref<'lang' | 'mfa' | 'devices' | 'apps' | null>(null)
const toggle = (k: 'lang' | 'mfa' | 'devices' | 'apps') => { open.value = open.value === k ? null : k }
async function onLogout() {
  await logout()
  await router.push({ name: 'accueil' })
}
const code = ref('')
const codes = ref<string[]>([])
const busy = ref(false)
const error = ref('')

// Même format que le reste de l'app, mois malgaches compris (NAR-212).
const date = (d?: string) => d ? formatDateTime(d, locale.value) : ''

async function run(task: () => Promise<void>) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try { await task() } catch (e) { error.value = errorText(e, t.value) } finally { busy.value = false }
}

async function fetchAll() {
  ;[state.value, apps.value] = await Promise.all([api.get<Security>('/auth/security'), api.get<Device[]>('/auth/app-sessions')])
}
const load = () => run(fetchAll)
const revokeDevice = (id: string) => run(async () => { await api.del(`/auth/devices/${id}`); await fetchAll() })
const revokeApp = (id: string) => run(async () => { await api.del(`/auth/app-sessions/${id}`); await fetchAll() })
const regenerate = () => run(async () => {
  codes.value = (await api.post<{ recoveryCodes: string[] }>('/auth/mfa/recovery-codes', { code: code.value.trim() })).recoveryCodes
  code.value = ''
})

// Suppression du compte, mot de passe redemandé. Un parent principal doit d'abord
// céder ce rôle ou supprimer la famille (409) : on le lui explique. Le dernier
// administrateur doit en nommer un autre (409 last_admin).
const router = useRouter()
const deleting = ref(false)
const deleteError = ref('')
const mustTransfer = ref(false)
const deleteSheet = ref<{ ask: (v: true, e?: Event) => void } | null>(null)
// Parent principal (NAR-320) : le serveur refuse la suppression du compte (owner_must_transfer_or_delete) ;
// le bouton est grisé et l'encadré dit quoi faire.
// Tout parent principal (pas seulement le seul) : le serveur refuse (routes/auth.js, DELETE /me).
const isOwner = computed(() => family.data?.role === 'owner')
const soleOwner = computed(isLastOwner)
async function removeAccount(password: string) {
  if (deleting.value) return
  deleting.value = true
  deleteError.value = ''
  mustTransfer.value = false
  try {
    await api.del('/auth/me', { password })
  } catch (e) {
    if (e instanceof ApiError && e.code === 'owner_must_transfer_or_delete') mustTransfer.value = true
    else if (e instanceof ApiError && e.code === 'last_admin') deleteError.value = t.value.deletion.lastAdmin
    else deleteError.value = e instanceof ApiError && e.code === 'wrong_password' ? t.value.deletion.wrongPassword : errorText(e, t.value)
    deleting.value = false
    return
  }
  // Compte effacé côté serveur (sessions comprises) : déconnexion locale, même hors ligne.
  notice.value = 'accountDeleted'
  try { await logout() } catch { /* session déjà effacée par le serveur */ }
  deleting.value = false
  await router.replace({ name: 'connexion' })
}
function resetDelete() {
  deleteError.value = ''
  mustTransfer.value = false
}

onMounted(() => { load(); void loadFamily() })
</script>

<template>
  <!-- « Mon compte » (NAR-209) : langue, déconnexion, sécurité et suppression du compte, à un seul
       endroit. Dans la coquille parent (onglet Famille) : son <main> l'enveloppe. Retour vers
       Famille, ou vers l'accueil (création de la famille) quand il n'y en a pas. -->
  <section>
    <PageHeader
      :back="family.status !== 'none' ? { name: 'famille' } : { name: 'espace' }"
      :back-label="family.status !== 'none' ? t.parent.family.backLabel : t.parent.home.backLabel" :title="t.parent.account.title"
    />
    <!-- Ordinateur (refonte web NAR-287, page 5) : identité, Sécurité et Préférences à gauche ; Session et
         suppression du compte à droite. Pas d'« Activer » la double authentification pour un parent
         (décision du 11/12/2026). -->
    <div v-if="desktop" class="acc-cols">
      <div class="acc-main">
        <div v-if="auth.user" class="card identity">
          <ChildAvatar :name="auth.user.name" :color="memberColor(auth.user.id)" :size="52" />
          <span class="id-text"><strong>{{ auth.user.name }}</strong><span>{{ [auth.user.email ?? auth.user.phone, family.data ? t.security.roleIn(t.family.roles[family.data.role], family.data.name) : ''].filter(Boolean).join(' · ') }}</span></span>
        </div>
        <p v-if="error" class="error" role="alert">{{ error }}</p>
        <section v-if="state" class="card block" aria-labelledby="sec-title">
          <h2 id="sec-title" class="block-title">{{ t.security.sectionSecurity }}</h2>
          <div class="item">
            <span class="icon icon-chip soft" aria-hidden="true"><AppIcon name="shield" :size="20" /></span>
            <div class="item-text">
              <p class="title">{{ t.security.mfaRow }} <span v-if="state.mfaEnabled || isAdmin()" class="badge" :class="state.mfaEnabled ? 'on' : 'off'">{{ state.mfaEnabled ? t.security.on : t.security.off }}</span></p>
              <p class="sub">{{ state.mfaEnabled ? t.security.mfaOn : t.security.mfaOff }}<template v-if="isAdmin()">{{ ` ${t.security.mfaHint}` }}</template></p>
              <template v-if="state.mfaEnabled && isAdmin()">
                <p class="sub">{{ t.security.remaining(state.recoveryCodesRemaining) }}</p>
                <form @submit.prevent="regenerate">
                  <p class="help">{{ t.security.regenerateLead }}</p>
                  <div class="row-form">
                    <input v-model="code" class="input" autocomplete="one-time-code" :aria-label="t.mfa.codeLabel" required />
                    <AppButton type="submit" :disabled="busy"><AppIcon name="refresh" :size="20" />{{ t.security.regenerate }}</AppButton>
                  </div>
                </form>
                <template v-if="codes.length">
                  <p class="sub">{{ t.mfa.recoveryLead }}</p>
                  <ul class="codes"><li v-for="c in codes" :key="c">{{ c }}</li></ul>
                </template>
              </template>
            </div>
          </div>
          <div class="item">
            <span class="icon icon-chip soft" aria-hidden="true"><AppIcon name="monitor" :size="20" /></span>
            <div class="item-text">
              <p class="title">{{ t.security.devicesRow }} · {{ state.devices.length }}</p>
              <p class="sub">{{ state.devices.length ? t.security.trustedHint : t.security.none }}</p>
              <ul class="trusted">
                <li v-for="d in state.devices" :key="d.id">
                  <span><strong>{{ d.label }}</strong> <span v-if="d.current" class="badge on">{{ t.security.current }}</span><br /><small>{{ t.security.lastUsed(date(d.last_used_at)) }}</small></span>
                  <AppButton variant="ghost" small :disabled="busy" @click="revokeDevice(d.id)">{{ t.security.revoke }}</AppButton>
                </li>
              </ul>
              <AppButton v-if="state.devices.length > 1" variant="ghost" small :disabled="busy" @click="revokeDevice('all')">{{ t.security.revokeAll }}</AppButton>
            </div>
          </div>
        </section>
        <section class="card block" aria-labelledby="pref-title">
          <h2 id="pref-title" class="block-title">{{ t.security.sectionPrefs }}</h2>
          <div class="item">
            <span class="icon icon-chip soft" aria-hidden="true"><AppIcon name="globe" :size="20" /></span>
            <div class="item-text inline"><p class="title">{{ t.security.langRow }}</p>
              <select v-model="locale" class="input lang-select" :aria-label="t.parent.account.language">
                <option v-for="l in LOCALE_LIST" :key="l" :value="l">{{ t.lang[l] }}</option>
              </select>
            </div>
          </div>
          <div class="item">
            <span class="icon icon-chip soft" aria-hidden="true"><AppIcon name="smartphone" :size="20" /></span>
            <div class="item-text">
              <p class="title">{{ t.security.apps }}</p>
              <p v-if="state && !apps.length" class="sub">{{ t.security.appsNone }}</p>
              <ul v-else class="trusted">
                <li v-for="d in apps" :key="d.id">
                  <span><strong>{{ d.label || '—' }}</strong> <span v-if="d.current" class="badge on">{{ t.security.current }}</span><br /><small>{{ t.security.lastUsed(date(d.last_seen_at)) }}</small></span>
                  <AppButton variant="ghost" small :disabled="busy" @click="revokeApp(d.id)">{{ t.security.revoke }}</AppButton>
                </li>
              </ul>
            </div>
          </div>
          <RouterLink v-if="isAdmin()" class="item admin-link" :to="{ name: 'admin' }">
            <span class="icon icon-chip soft" aria-hidden="true"><AppIcon name="gear" :size="20" /></span>
            <span class="title">{{ t.security.admin }}</span>
          </RouterLink>
        </section>
      </div>
      <aside class="acc-side">
        <section class="card block" aria-labelledby="session-title">
          <h2 id="session-title" class="block-title plain">{{ t.security.session }}</h2>
          <p class="sub">{{ t.security.sessionHint }}</p>
          <AppButton variant="ghost" block @click="onLogout"><AppIcon name="logout" :size="20" />{{ t.security.logout }}</AppButton>
        </section>
        <NotificationsCard v-if="pushState !== 'off'" />
        <DeleteConfirm v-if="state" id="delete-account" quiet :title="t.deletion.accountTitle" :lead="t.deletion.accountLead"
          :items="t.deletion.accountItems" :action="t.deletion.accountAction" :confirm="t.deletion.accountConfirm" :busy="deleting" :error="deleteError"
          @cancel="resetDelete" @confirm="removeAccount">
          <div v-if="mustTransfer" class="error" role="alert">
            <p>{{ t.deletion.ownerMustTransfer }}</p>
            <RouterLink :to="{ name: 'famille' }">{{ t.deletion.toFamily }}</RouterLink>
          </div>
        </DeleteConfirm>
      </aside>
    </div>
    <template v-else>
    <!-- Carte d'identité, puis la liste (PDF page 12). -->
    <!-- Canvas, board 23 (NAR-303) : l'identité, les notifications, la langue en trois boutons, puis les lignes. -->
    <div v-if="auth.user" class="card identity big">
      <span class="id-av" :style="{ '--av': colorToken(memberColor(auth.user.id)) }"><ChildAvatar :name="auth.user.name" :color="memberColor(auth.user.id)" :size="64" /></span>
      <span class="id-text">
        <strong>{{ auth.user.name }}</strong>
        <span>{{ auth.user.email ?? auth.user.phone }}</span>
        <span v-if="family.data" class="id-role">{{ t.security.roleIn(t.family.roles[family.data.role], family.data.name) }}</span>
      </span>
    </div>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <!-- NAR-320 : titres de section hors des cartes (« LANGUE DE L'APP », « SÉCURITÉ ET APPAREILS »), « Se déconnecter »
         en bouton à part, suppression du compte dans la zone de danger. -->
    <h2 id="lang-title" class="m-kicker">{{ t.security.appLang }}</h2>
    <section class="card lang-card" aria-labelledby="lang-title">
      <div class="seg" role="radiogroup" :aria-labelledby="'lang-title'">
        <button v-for="l in LOCALE_LIST" :key="l" type="button" role="radio" class="seg-btn" :aria-checked="locale === l" @click="locale = l">{{ t.lang[l] }}</button>
      </div>
    </section>
    <h2 class="m-kicker">{{ t.security.securitySection }}</h2>
    <ul class="card rows">
      <li v-if="state">
        <button type="button" class="row" :aria-expanded="open === 'mfa'" aria-controls="acc-mfa" @click="toggle('mfa')">
          <span class="icon icon-chip" aria-hidden="true"><AppIcon name="shield" :size="20" /></span>
          <span class="text"><span class="title">{{ t.security.mfaRow }}</span><span v-if="isAdmin()" class="sub">{{ t.security.mfaHint }}</span></span>
          <span v-if="state.mfaEnabled || isAdmin()" class="badge" :class="state.mfaEnabled ? 'on' : 'off'">{{ state.mfaEnabled ? t.security.on : t.security.off }}</span>
          <AppIcon class="chevron" :name="open === 'mfa' ? 'chevron-down' : 'chevron-right'" :size="20" />
        </button>
        <div v-if="open === 'mfa'" id="acc-mfa" class="panel">
          <p>{{ state.mfaEnabled ? t.security.mfaOn : t.security.mfaOff }}</p>
          <template v-if="state.mfaEnabled && isAdmin()">
            <p>{{ t.security.remaining(state.recoveryCodesRemaining) }}</p>
            <form @submit.prevent="regenerate">
              <p class="help">{{ t.security.regenerateLead }}</p>
              <div class="row-form">
                <input v-model="code" class="input" autocomplete="one-time-code" :aria-label="t.mfa.codeLabel" required />
                <AppButton type="submit" :disabled="busy"><AppIcon name="refresh" :size="20" />{{ t.security.regenerate }}</AppButton>
              </div>
            </form>
            <template v-if="codes.length">
              <p>{{ t.mfa.recoveryLead }}</p>
              <ul class="codes"><li v-for="c in codes" :key="c">{{ c }}</li></ul>
            </template>
          </template>
        </div>
      </li>
      <li v-if="state">
        <button type="button" class="row" :aria-expanded="open === 'devices'" aria-controls="acc-devices" @click="toggle('devices')">
          <span class="icon icon-chip" aria-hidden="true"><AppIcon name="monitor" :size="20" /></span>
          <span class="text"><span class="title">{{ t.security.devicesRow }}</span><span class="sub">{{ t.security.trustedCount(state.devices.length) }}</span></span>
          <AppIcon class="chevron" :name="open === 'devices' ? 'chevron-down' : 'chevron-right'" :size="20" />
        </button>
        <div v-if="open === 'devices'" id="acc-devices" class="panel">
          <p v-if="!state.devices.length" class="help">{{ t.security.none }}</p>
          <ul class="devices">
            <li v-for="d in state.devices" :key="d.id">
              <span>{{ d.label }}<em v-if="d.current"> · {{ t.security.current }}</em><br /><small>{{ t.security.lastUsed(date(d.last_used_at)) }}</small></span>
              <AppButton variant="ghost" small :disabled="busy" @click="revokeDevice(d.id)">{{ t.security.revoke }}</AppButton>
            </li>
          </ul>
          <AppButton v-if="state.devices.length > 1" variant="ghost" small :disabled="busy" @click="revokeDevice('all')">{{ t.security.revokeAll }}</AppButton>
        </div>
      </li>
      <li v-if="state">
        <button type="button" class="row" :aria-expanded="open === 'apps'" aria-controls="acc-apps" @click="toggle('apps')">
          <span class="icon icon-chip" aria-hidden="true"><AppIcon name="smartphone" :size="20" /></span>
          <span class="text"><span class="title">{{ t.security.apps }}</span><span class="sub">{{ apps.length ? t.security.appsCount(apps.length) : t.security.appsNone }}</span></span>
          <AppIcon class="chevron" :name="open === 'apps' ? 'chevron-down' : 'chevron-right'" :size="20" />
        </button>
        <div v-if="open === 'apps'" id="acc-apps" class="panel">
          <p v-if="!apps.length" class="help">{{ t.security.none }}</p>
          <ul class="devices">
            <li v-for="d in apps" :key="d.id">
              <span>{{ d.label || '—' }}<em v-if="d.current"> · {{ t.security.current }}</em><br /><small>{{ t.security.lastUsed(date(d.last_seen_at)) }}</small></span>
              <AppButton variant="ghost" small :disabled="busy" @click="revokeApp(d.id)">{{ t.security.revoke }}</AppButton>
            </li>
          </ul>
        </div>
      </li>
      <li v-if="isAdmin()">
        <RouterLink class="row" :to="{ name: 'admin' }">
          <span class="icon icon-chip" aria-hidden="true"><AppIcon name="gear" :size="20" /></span>
          <span class="text"><span class="title">{{ t.security.admin }}</span></span>
          <AppIcon class="chevron" name="chevron-right" :size="20" />
        </RouterLink>
      </li>
    </ul>
    <NotificationsCard v-if="pushState !== 'off'" />
    <button type="button" class="logout-btn" @click="onLogout"><AppIcon name="logout" :size="20" />{{ t.security.logout }}</button>
    <DangerZone v-if="state" :title="t.deletion.zoneAccount">
      <div class="dz-block">
        <p class="dz-text">{{ t.deletion.accountZoneLead }}</p>
        <p v-if="isOwner && family.data" class="dz-warn">{{ soleOwner ? t.deletion.accountSoleOwner(family.data.name) : t.deletion.accountOwner(family.data.name) }}</p>
        <button type="button" class="dz-btn" aria-haspopup="dialog" :disabled="isOwner" @click="deleteSheet?.ask(true, $event)">{{ t.deletion.accountAction }}…</button>
      </div>
    </DangerZone>
    <!-- Page 4 de la maquette NAR-320. -->
    <DeleteConfirm v-if="state" ref="deleteSheet" id="delete-account" sheet-only :title="t.deletion.sheet.accountTitle" :lead="t.deletion.accountLead"
      :items="t.deletion.sheet.accountItems(family.data?.name ?? null)" :items-title="t.deletion.sheet.definitive" :password-label="t.deletion.sheet.passwordLabel"
      :action="t.deletion.accountAction" :confirm="t.deletion.sheet.confirm" :busy="deleting" :error="deleteError"
      @cancel="resetDelete" @confirm="removeAccount">
      <p v-if="family.data" class="note-box">{{ t.deletion.sheet.accountNote }}</p>
      <div v-if="mustTransfer" class="error" role="alert">
        <p>{{ t.deletion.ownerMustTransfer }}</p>
        <RouterLink :to="{ name: 'famille' }">{{ t.deletion.toFamily }}</RouterLink>
      </div>
    </DeleteConfirm>
    </template>
  </section>
</template>

<style scoped>
/* Canvas, board 23 (NAR-303). */
.identity.big {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 16px;
  border-radius: 24px;
}
.id-av {
  flex: none;
  border-radius: 50%;
  /* Anneau pâle de la couleur du compte (NAR-321), jamais un bleu fixe. */
  box-shadow: 0 0 0 4px var(--surface), 0 0 0 7px color-mix(in srgb, var(--av) 30%, var(--surface));
}
.identity.big .id-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.identity.big .id-text strong {
  font-size: 20px;
  font-weight: 900;
}
.id-role {
  color: var(--k-green-ink, #206b4a) !important;
  font-size: 13px;
  font-weight: 800;
}
.lang-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin: 0 0 12px;
  padding: 8px;
  border-radius: 22px;
}
/* NAR-320 : titres de section en capitales, hors des cartes. */
.m-kicker {
  margin: 20px 0 8px 6px;
  color: var(--k-mute, #5b5f6b);
  font-size: 13px;
  font-weight: 900;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}
.logout-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  width: 100%;
  min-height: 56px;
  margin-top: 16px;
  border: 1.5px solid var(--border-strong, var(--border));
  border-radius: 18px;
  background: var(--surface);
  color: var(--text);
  font: inherit;
  font-size: 17px;
  font-weight: 900;
  cursor: pointer;
}
.logout-btn :deep(svg) {
  color: inherit !important;
}
.logout-btn:focus-visible {
  outline: var(--focus-ring);
}
.note-box {
  margin: 4px 0 16px;
  padding: 14px 16px;
  border-radius: 16px;
  background: var(--surface-muted);
  line-height: 1.45;
}
.seg {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
  padding: 4px;
  border-radius: 14px;
  background: var(--k-bg, #f6f3ee);
}
.seg-btn {
  min-height: 44px;
  border: 0;
  border-radius: 10px;
  background: none;
  color: var(--k-soft, #464a55);
  font: inherit;
  font-size: 14px;
  font-weight: 900;
  cursor: pointer;
}
.seg-btn[aria-checked='true'] {
  background: var(--k-card, #fff);
  color: var(--k-green-ink, #206b4a);
  box-shadow: 0 1px 3px rgb(0 0 0 / 0.08);
}
.error p {
  margin: 0 0 8px;
}
.card {
  margin-bottom: 16px;
}
small {
  color: var(--text-mute);
}
.row-form .input {
  flex: 1 1 180px;
  width: auto;
}
.devices {
  padding: 0;
  margin: 0 0 12px;
  list-style: none;
}
.devices li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 0;
  border-bottom: 1px solid var(--border);
}
.codes {
  columns: 2;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}
.identity {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  margin-bottom: var(--space-3);
  padding: var(--space-4);
}
.id-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.id-text strong {
  font-size: 1.15rem;
}
.id-text span {
  color: var(--text-soft);
  font-size: var(--fs-small);
  overflow-wrap: anywhere;
}
.rows {
  margin: 0;
  padding: var(--space-1) var(--space-4);
  list-style: none;
}
.rows > li + li {
  border-top: 1px solid var(--border);
}
.row {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  width: 100%;
  min-height: 64px;
  padding: 0;
  border: 0;
  background: none;
  color: var(--text);
  font: inherit;
  text-align: left;
  text-decoration: none;
  cursor: pointer;
}
.row:focus-visible {
  outline: var(--focus-ring);
  outline-offset: var(--focus-offset);
}
.icon {
  display: grid;
  flex: none;
  place-items: center;
  width: 40px;
  height: 40px;
  border-radius: 12px;
}
.text {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}
.title {
  font-weight: 800;
}
.sub,
.value {
  color: var(--text-soft);
  font-size: var(--fs-small);
}
.badge {
  padding: 2px 10px;
  border-radius: var(--radius-pill);
  font-size: var(--fs-small);
  font-weight: 800;
}
.badge.on {
  background: var(--tint-mint);
  color: var(--call);
}
.badge.off {
  background: var(--warning-bg);
  color: var(--warning-ink);
}
.chevron {
  flex: none;
  color: var(--text-soft);
}
.panel {
  padding: 0 0 var(--space-3) calc(40px + var(--space-3));
}
.row-form {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
.logout {
  margin-top: var(--space-4);
}
/* Espace entre « Se déconnecter » et la suppression du compte (comme Famille). */
.delete {
  margin-top: var(--space-5);
}
.acc-cols {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 340px;
  align-items: start;
  gap: var(--space-4);
}
.acc-main,
.acc-side {
  display: grid;
  gap: var(--space-4);
}
/* Espacement vertical régulier (retour utilisateur du 11/12/2026) : seul l'écart de la grille compte,
   les marges propres aux cartes (identité, sections, suppression) sont neutralisées. */
.acc-main > *,
.acc-side > * {
  margin: 0;
}
.block {
  display: grid;
  gap: var(--space-3);
  padding: var(--space-4);
}
.block-title {
  margin: 0;
  color: var(--text-soft);
  font-size: var(--fs-small);
  font-weight: 900;
  letter-spacing: 0.05em;
  text-transform: uppercase;
}
.block-title.plain {
  color: var(--text);
  font-size: 1.1rem;
  letter-spacing: 0;
  text-transform: none;
}
.block .sub {
  margin: 0;
  color: var(--text-soft);
  font-size: var(--fs-small);
}
.item {
  display: flex;
  align-items: flex-start;
  gap: var(--space-3);
}
.item + .item {
  padding-top: var(--space-3);
  border-top: 1px solid var(--border);
}
.item-text {
  flex: 1;
  min-width: 0;
}
.item-text.inline {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
}
.item .title {
  margin: 0;
  font-weight: 800;
}
.lang-select {
  width: auto;
  min-width: 180px;
}
.trusted {
  display: grid;
  gap: var(--space-2);
  margin: var(--space-2) 0 0;
  padding: 0;
  list-style: none;
}
.trusted li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius-sm);
  background: var(--surface-muted);
}
.admin-link {
  align-items: center;
  color: var(--text);
  text-decoration: none;
}
</style>
