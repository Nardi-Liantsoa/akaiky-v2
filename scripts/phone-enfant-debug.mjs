// App enfant de debug sur un vrai téléphone (ou un émulateur) par USB, en PROTECTION PARTIELLE
// seulement (NAR-324, décision du 17/12/2026) : jamais de Device Owner, donc aucune réinitialisation.
//
//   npm run phone:enfant                 construit, installe, règle, appaire, lance
//   npm run phone:enfant -- --no-build   réinstalle l'APK déjà construit
//   npm run phone:enfant -- --uninstall  retire rôles, garde et app (administrateur : voir plus bas)
//   npm run phone:enfant -- --tunnel     app compilée pour le tunnel https (câble facultatif ensuite)
//   npm run phone:enfant -- --child=Fy   enfant à relier (sinon : liste au terminal)
//
// Prérequis : débogage USB accepté sur le téléphone, API locale lancée (`npm run dev:db`,
// `npm run dev:api`), compte de démo (`npm run dev:seed`), `DEVICE_APK_URL` et
// `DEVICE_APK_SIGNATURE_SHA256` dans `server/.env.dev` (l'appairage répond 503 sans eux ; leurs
// valeurs ne servent pas ici, aucun QR n'est scanné). Plusieurs téléphones : `ANDROID_SERIAL`.
//
// Par défaut, le téléphone joint l'API du Mac par `adb reverse` sur http://127.0.0.1:<port> (seule la
// coque debug accepte cette adresse en clair, src/debug/res/xml/network_security_config.xml) : il doit
// rester branché. Avec --tunnel, l'app vise l'adresse https du tunnel (origine de DEVICE_APK_URL de
// server/.env.dev, ou --tunnel=https://…) : elle marche branchée ou non. L'adresse est compilée dans
// l'app, qui ne bascule pas seule de l'une à l'autre : changer de mode = reconstruire.
// Aucune dépendance : node:child_process, node:fs, fetch.
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const PKG = 'mg.nosytech.akaiky.enfant'
const CLS = 'mg.nosytech.akaiky'
const ADMIN = `${PKG}/${CLS}.AkaikyDeviceAdminReceiver`
const GUARD = `${PKG}/${CLS}.AkaikyGuardService`
const MAIN = `${PKG}/${CLS}.MainActivity`
const APK = join(ROOT, 'android/app/build/outputs/apk/enfant/debug/app-enfant-debug.apk')
const PORT = process.env.API_PORT || '8787'
const API = `http://127.0.0.1:${PORT}`
// Comptes et code de démo (server/bin/dev-seed.js) : valeurs de développement, jamais réelles.
const EMAIL = process.env.DEMO_EMAIL || 'alice@local.test'
const PASSWORD = process.env.DEMO_PASSWORD || 'alice-local-mot-de-passe'
const PARENT_CODE = process.env.DEMO_PARENT_CODE || '482915'
const NATIVE = 'https://localhost' // origine de la WebView Android, attendue dans NATIVE_ORIGINS

const args = new Set()
let tunnelArg = null
let childArg = null

// Une erreur levée, jamais process.exit : les `finally` (déconnexion du compte de démo) s'exécutent.
class Fatal extends Error {}
function fail(msg) { throw new Fatal(msg) }
process.on('uncaughtException', (e) => { console.error(`\n✖ ${e instanceof Fatal ? e.message : e.stack}`); process.exit(1) })
const step = (msg) => console.log(`\n▸ ${msg}`)
const ok = (msg) => console.log(`  ✓ ${msg}`)
const warn = (msg) => console.log(`  ! ${msg}`)

for (const a of process.argv.slice(2)) {
  if (a === '--no-build' || a === '--uninstall' || a === '--tunnel') args.add(a)
  else if (a.startsWith('--tunnel=')) { args.add('--tunnel'); tunnelArg = a.slice(9) }
  else if (a.startsWith('--child=') && a.slice(8).trim()) childArg = a.slice(8).trim()
  else fail(`option inconnue : ${a}`)
}

// Adresse de l'API compilée dans l'app : le tunnel (https) ou 127.0.0.1 par adb reverse.
function tunnelOrigin() {
  let raw = tunnelArg
  if (!raw) {
    const env = join(ROOT, 'server/.env.dev')
    const line = existsSync(env) ? readFileSync(env, 'utf8').split('\n').find((l) => l.startsWith('DEVICE_APK_URL=')) : null
    raw = line?.slice('DEVICE_APK_URL='.length).trim().replace(/^["']|["']$/g, '')
    if (!raw) fail('--tunnel : aucune adresse (--tunnel=https://… ou DEVICE_APK_URL dans server/.env.dev)')
  }
  let url
  try { url = new URL(raw) } catch { fail(`--tunnel : adresse invalide (${raw})`) }
  if (url.protocol !== 'https:') fail(`--tunnel : https exigé (${url.origin})`)
  return url.origin
}
const TUNNEL = args.has('--tunnel')
const APP_API = TUNNEL && !args.has('--uninstall') ? tunnelOrigin() : API
// Adresse notée à côté de l'APK, avec sa taille et sa date : --no-build refuse un APK compilé pour une
// autre adresse, ou reconstruit depuis par une autre commande (fiche alors périmée).
const APK_API = `${APK}.api-origin`
const apkStamp = () => { const st = statSync(APK); return `${st.size}:${Math.trunc(st.mtimeMs)}` }

const sdkDir = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || join(homedir(), 'Library/Android/sdk')
const ADB = existsSync(join(sdkDir, 'platform-tools/adb')) ? join(sdkDir, 'platform-tools/adb') : 'adb'

function adb(...a) {
  const r = spawnSync(ADB, a, { encoding: 'utf8' })
  if (r.error) fail(`adb introuvable (${r.error.message}) : installer les platform-tools du SDK Android`)
  return { code: r.status, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() }
}
const sh = (cmd) => adb('shell', cmd)
// Valeur passée telle quelle au shell du téléphone (« $ » des classes internes, `pkg/.A$B`).
const quote = (v) => `'${v.replaceAll("'", "'\\''")}'`
// Une commande dont l'échec ne bloque pas la suite : signalée, jamais tue.
function trySh(cmd, label) {
  const r = sh(cmd)
  const text = `${r.out} ${r.err}`
  if (r.code !== 0 || /Exception|Error|Unknown|not found|Failure/i.test(text)) { warn(`${label} : ${text.trim() || `code ${r.code}`}`); return false }
  ok(label)
  return true
}

// 1. Un seul téléphone, autorisé.
step('Téléphone')
const devices = adb('devices').out.split('\n').slice(1).map((l) => l.trim().split(/\s+/)).filter((d) => d[0])
const serial = process.env.ANDROID_SERIAL
const chosen = serial ? devices.filter((d) => d[0] === serial) : devices
if (chosen.length === 0) fail(serial ? `ANDROID_SERIAL=${serial} n'est pas branché` : 'aucun téléphone : brancher en USB et activer le débogage USB')
if (chosen.length > 1) fail(`plusieurs téléphones (${chosen.map((d) => d[0]).join(', ')}) : choisir avec ANDROID_SERIAL=<numéro>`)
if (chosen[0][1] !== 'device') fail(`téléphone ${chosen[0][0]} « ${chosen[0][1]} » : accepter la clé de l'ordinateur sur le téléphone`)
process.env.ANDROID_SERIAL = chosen[0][0]
const sdk = Number(sh('getprop ro.build.version.sdk').out)
ok(`${sh('getprop ro.product.manufacturer').out} ${sh('getprop ro.product.model').out}, Android ${sh('getprop ro.build.version.release').out} (API ${sdk})`)
// Protection complète déjà en place : ce script ne la touche pas (elle exige une réinitialisation).
if (sh('dpm list-owners').out.includes(PKG)) fail('Akaiky est Device Owner sur ce téléphone (protection complète) : ce script ne gère que la protection partielle')

if (args.has('--uninstall')) uninstall()
else await install()

function uninstall() {
  step('Désinstallation')
  // Administrateur d'abord : s'il reste, rien d'autre n'est touché (téléphone jamais à moitié défait).
  // Android ne laisse adb retirer qu'un administrateur d'app « testOnly » : sinon « Libérer ».
  if (sh('dumpsys device_policy').out.includes(ADMIN) && !trySh(`dpm remove-active-admin ${ADMIN}`, 'administrateur retiré')) {
    fail('administrateur d\'appareil encore actif, rien n\'a été changé. Au choix : côté parent « Retirer ce téléphone », puis sur le téléphone code parent et « Libérer ce téléphone » ; ou, téléphone non épinglé, Réglages › Sécurité et confidentialité › Plus de paramètres de sécurité › Applis d\'administration › Akaiky Enfant › Désactiver, puis OK. Puis relancer --uninstall.')
  }
  if (sdk >= 29) for (const role of ['HOME', 'CALL_SCREENING', 'CALL_REDIRECTION']) trySh(`cmd role remove-role-holder android.app.role.${role} ${PKG}`, `rôle ${role} rendu`)
  const services = sh('settings get secure enabled_accessibility_services').out
  const kept = services === 'null' ? [] : services.split(':').filter((s) => s && s !== GUARD)
  trySh(kept.length ? `settings put secure enabled_accessibility_services ${quote(kept.join(':'))}` : 'settings delete secure enabled_accessibility_services', 'garde coupée')
  const r = adb('uninstall', PKG)
  if (r.out.includes('Success')) ok('app désinstallée')
  else warn(`désinstallation : ${r.out || r.err}`)
  adb('reverse', '--remove', `tcp:${PORT}`)
  console.log('\nTerminé. Côté parent, retirer le téléphone de la fiche de l\'enfant (« Retirer ce téléphone »).')
}

async function install() {
  // 2. API locale joignable (avant de construire : inutile d'attendre Gradle pour rien).
  step('API locale')
  const health = await fetch(`${API}/health`).catch(() => null)
  if (!health?.ok) fail(`API injoignable sur ${API} : lancer npm run dev:db puis npm run dev:api`)
  ok(API)
  if (TUNNEL) {
    // Interrogé comme la WebView (agent de navigateur) : une page HTML (avertissement, connexion) au
    // lieu du JSON de l'API, l'app ne la passerait pas non plus.
    const viaTunnel = await fetch(`${APP_API}/health`, {
      redirect: 'manual',
      headers: { 'user-agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/140 Mobile Safari/537.36', accept: 'application/json' }
    }).catch(() => null)
    // Tunnel privé (VS Code, devtunnels) : toute redirection mène à une connexion que l'app ne fera jamais.
    if (viaTunnel && viaTunnel.status >= 300 && viaTunnel.status < 400) fail(`tunnel privé (${APP_API} demande une connexion) : le rendre public, VS Code › Ports › port ${PORT} › Visibilité du port › Public (ou devtunnel port update -p ${PORT} --allow-anonymous). Toute personne qui a l'adresse joint alors l'API de développement.`)
    if (!viaTunnel?.ok) fail(`tunnel injoignable : ${APP_API}/health → ${viaTunnel ? viaTunnel.status : 'pas de réponse'} (tunnel lancé sur le port ${PORT} ?)`)
    if (!/json/.test(viaTunnel.headers.get('content-type') || '')) fail(`tunnel ${APP_API} : page HTML au lieu de l'API (avertissement du tunnel ?)`)
    ok(`tunnel ${APP_API}`)
  }

  // 3. Build debug visant l'API par adb reverse.
  if (!args.has('--no-build')) {
    step(`Build de l'app enfant (debug, API ${TUNNEL ? 'par le tunnel' : 'locale'})`)
    const env = { ...process.env, VITE_API_ORIGIN: APP_API }
    // Gradle doit tourner sur un JDK 21 (« invalid source release: 21 » sinon) : JAVA_HOME s'il en
    // est un, sinon celui d'Android Studio s'il en est un.
    const jdk21 = (home) => {
      try { return /^JAVA_VERSION="21[".]/m.test(readFileSync(join(home, 'release'), 'utf8')) } catch { return false }
    }
    const jbr = '/Applications/Android Studio.app/Contents/jbr/Contents/Home'
    if (!(env.JAVA_HOME && jdk21(env.JAVA_HOME))) {
      if (jdk21(jbr)) env.JAVA_HOME = jbr
      else warn('aucun JDK 21 trouvé (JAVA_HOME ni Android Studio) : Gradle risque d\'échouer')
    }
    // Sans android/local.properties (clone neuf) : le SDK trouvé plus haut.
    if (!env.ANDROID_HOME && existsSync(sdkDir)) env.ANDROID_HOME = sdkDir
    const run = (cmd, a, cwd = ROOT) => {
      const r = spawnSync(cmd, a, { cwd, env, stdio: 'inherit' })
      if (r.status !== 0) fail(`échec : ${cmd} ${a.join(' ')}`)
    }
    run(join(ROOT, 'node_modules/.bin/vite'), ['build', '--mode', 'development'])
    run(join(ROOT, 'node_modules/.bin/cap'), ['sync', 'android'])
    run('./gradlew', ['-q', 'assembleEnfantDebug'], join(ROOT, 'android'))
    writeFileSync(APK_API, `${APP_API}\n${apkStamp()}\n`)
    ok('APK construit')
  }
  if (!existsSync(APK)) fail(`APK absent (${APK}) : relancer sans --no-build`)
  const [built, stamp] = existsSync(APK_API) ? readFileSync(APK_API, 'utf8').trim().split('\n') : []
  if (stamp !== apkStamp()) fail('APK construit par une autre commande (adresse de l\'API inconnue) : relancer sans --no-build')
  if (built !== APP_API) fail(`l'APK vise ${built}, pas ${APP_API} : relancer sans --no-build`)

  // 4. Installation (mise à jour gardant les données ; -g : permissions d'exécution accordées).
  step('Installation')
  const inst = adb('install', '-r', '-g', APK)
  if (!inst.out.includes('Success')) fail(`installation refusée : ${inst.out || inst.err}${/SIGNATURES/.test(inst.out + inst.err) ? ' (app signée par une autre clé déjà installée : --uninstall d\'abord)' : ''}`)
  ok('app installée')
  if (TUNNEL) ok(`l'app joint ${APP_API} (câble facultatif)`)
  else {
    const rev = adb('reverse', `tcp:${PORT}`, `tcp:${PORT}`)
    if (rev.code !== 0) fail(`adb reverse : ${rev.err}`)
    ok(`le téléphone joint ${API} (par le câble)`)
  }

  // 5. Étapes de « Protéger ce téléphone », sans toucher l'écran.
  step('Protection partielle')
  const perms = ['CALL_PHONE', 'READ_PHONE_STATE', 'ANSWER_PHONE_CALLS', 'READ_CALL_LOG', 'SEND_SMS', 'ACCESS_FINE_LOCATION', 'ACCESS_COARSE_LOCATION']
  if (sdk >= 29) perms.push('ACCESS_BACKGROUND_LOCATION')
  if (sdk >= 33) perms.push('POST_NOTIFICATIONS')
  if (sdk < 29) perms.push('PROCESS_OUTGOING_CALLS')
  const missed = perms.filter((p) => sh(`pm grant ${PKG} android.permission.${p}`).code !== 0)
  if (missed.length) warn(`permissions non accordées : ${missed.join(', ')}`)
  else ok('permissions (appels, SMS, position toujours, notifications)')
  if (sdk >= 33) trySh(`cmd appops set ${PKG} ACCESS_RESTRICTED_SETTINGS allow`, 'paramètres restreints levés')
  if (sh('dumpsys device_policy').out.includes(ADMIN)) ok('administrateur d\'appareil déjà actif')
  else trySh(`dpm set-active-admin ${ADMIN}`, 'administrateur d\'appareil activé')
  if (sdk >= 29) {
    trySh(`cmd role add-role-holder android.app.role.HOME ${PKG}`, 'accueil par défaut')
    trySh(`cmd role add-role-holder android.app.role.CALL_SCREENING ${PKG}`, 'filtrage des appels entrants')
    trySh(`cmd role add-role-holder android.app.role.CALL_REDIRECTION ${PKG}`, 'filtrage des appels sortants')
  } else {
    trySh(`cmd package set-home-activity ${MAIN}`, 'accueil par défaut')
  }
  trySh(`dumpsys deviceidle whitelist +${PKG}`, 'hors optimisation de la batterie')
  trySh('settings put secure lock_to_app_enabled 1', 'épinglage d\'écran autorisé')

  // 6. Compte de démo, famille, enfant, code parent, jeton d'appairage.
  step(`Appairage à ${EMAIL}`)
  const headers = { origin: NATIVE, 'content-type': 'application/json' }
  const api = async (method, path, body, token) => {
    const res = await fetch(`${API}/api${path}`, {
      method, headers: { ...headers, ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body)
    })
    const json = await res.json().catch(() => null)
    return { status: res.status, json }
  }
  const login = await api('POST', '/auth/native/login', { email: EMAIL, password: PASSWORD, device: 'phone-enfant-debug' })
  if (login.status === 403 && /origine/i.test(login.json?.error || login.json?.message || '')) fail(`NATIVE_ORIGINS de server/.env.dev doit contenir ${NATIVE}`)
  if (login.status !== 200) fail(`connexion de ${EMAIL} refusée (${login.status}) : lancer npm run dev:seed`)
  const { accessToken, refreshToken } = login.json
  let childName = ''
  let linked = true
  try {
    let fam = await api('GET', '/families/me', undefined, accessToken)
    if (fam.status === 404) fam = await api('POST', '/families', { name: 'Famille test' }, accessToken)
    if (fam.status >= 300) fail(`famille : ${fam.status}`)
    const kids = await api('GET', '/children', undefined, accessToken)
    if (!Array.isArray(kids.json)) fail(`enfants : ${kids.status}`)
    // Enfant choisi dans la liste (deux prénoms identiques : le bon), ou un prénom donné.
    const choice = await chooseChild(kids.json)
    const child = choice.firstName
    let kid = choice.id ? choice : kids.json.find((c) => c.firstName === child)
    if (!kid) {
      const made = await api('POST', '/children', { firstName: child, parentalConsent: true }, accessToken)
      if (made.status !== 201) fail(`création de l'enfant « ${child} » : ${made.status}`)
      kid = made.json
      ok(`enfant « ${child} » créé`)
    } else ok(`enfant « ${child} »`)
    childName = child
    // Jamais un code déjà choisi : seulement s'il n'y en a pas (enfant neuf).
    if (kid.parentCodeSetAt) ok('code parent déjà défini (gardé)')
    else {
      const code = await api('PUT', `/children/${kid.id}/parent-code`, { code: PARENT_CODE }, accessToken)
      if (code.status >= 300) fail(`code parent refusé (${code.status}) : DEMO_PARENT_CODE invalide ?`)
      ok(`code parent défini : ${PARENT_CODE}`)
    }
    const listDevices = async () => {
      const r = await api('GET', `/children/${kid.id}/devices`, undefined, accessToken)
      const list = Array.isArray(r.json) ? r.json : (r.json?.devices ?? [])
      return list.filter((d) => !d.revokedAt)
    }
    const before = new Set((await listDevices()).map((d) => d.id))
    const pairing = await api('POST', `/children/${kid.id}/pairing`, {}, accessToken)
    if (pairing.status === 503) fail('appairage indisponible : poser DEVICE_APK_URL et DEVICE_APK_SIGNATURE_SHA256 dans server/.env.dev (docs/MOBILE.md, « App enfant de debug sur un vrai téléphone »), relancer l\'API')
    const token = pairing.json?.provisioning?.['android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE']?.['akaiky.pairing']
    if (pairing.status >= 300 || !/^[A-Za-z0-9_-]{43}$/.test(token || '')) fail(`jeton d'appairage : ${pairing.status}`)

    // Jeton donné à l'app comme le ferait le QR (préférences privées, lues au lancement sans session
    // valable), par l'entrée standard de run-as : aucun fichier intermédiaire à droits à régler.
    adb('shell', 'am', 'force-stop', PKG)
    const xml = `<?xml version="1.0" encoding="utf-8"?><map><string name="pairing">${token}</string></map>`
    const copy = spawnSync(ADB, ['shell', `run-as ${PKG} sh -c 'mkdir -p shared_prefs && cat > shared_prefs/akaiky.provisioning.xml'`], { input: xml, encoding: 'utf8' })
    if (copy.status !== 0) fail(`jeton non remis à l'app : ${copy.stderr || copy.stdout}`)
    ok('jeton d\'appairage remis à l\'app (15 min)')

    // 7. Garde (après l'arrêt forcé de l'app), puis lancement.
    step('Garde et lancement')
    await enableGuard()
    const launchedAt = Date.now()
    trySh(`am start -n ${MAIN}`, 'app ouverte')

    // Relance d'une app déjà reliée : elle garde sa session et ignore le jeton. Laissé dans ses
    // préférences, il la relierait en silence après un « Retirer ce téléphone » : il est effacé.
    let paired = false
    for (let i = 0; i < 20 && !paired; i++) {
      await new Promise((r) => setTimeout(r, 1500))
      paired = (await listDevices()).some((d) => !before.has(d.id))
    }
    if (paired) ok('téléphone relié')
    else {
      sh(`run-as ${PKG} rm -f shared_prefs/akaiky.provisioning.xml`)
      // L'app garde sa session : chez cet enfant, rien à faire ; chez un autre, elle y reste.
      // Téléphone du même modèle vu à l'instant chez un autre enfant : sans doute celui-ci (deux
      // téléphones identiques en même temps restent possibles, d'où « sans doute »).
      const model = sh('getprop ro.product.model').out
      const elsewhere = []
      for (const other of kids.json.filter((c) => c.id !== kid.id)) {
        const r = await api('GET', `/children/${other.id}/devices`, undefined, accessToken)
        const list = Array.isArray(r.json) ? r.json : (r.json?.devices ?? [])
        if (list.some((d) => !d.revokedAt && d.model === model && Date.parse(d.lastSeenAt) >= launchedAt - 120000)) elsewhere.push(other.firstName)
      }
      if (elsewhere.length) {
        childName = elsewhere[0]
        warn(`l'app est sans doute déjà reliée à « ${elsewhere[0]} » et le reste (jeton pour « ${kid.firstName} » effacé). Pour changer d'enfant : npm run phone:enfant -- --uninstall (après « Libérer »), puis relancer avec --child=${kid.firstName}`)
      } else if (before.size) ok('téléphone déjà relié (session gardée, jeton inutilisé effacé)')
      else {
        linked = false
        warn('le téléphone ne s\'est pas relié en 30 s : voir l\'écran de l\'app, puis relancer')
      }
    }
  } finally {
    await api('POST', '/auth/native/logout', { refreshToken }).catch(() => {})
  }

  if (!linked) fail('téléphone non relié')
  console.log(`
Terminé. Sur le téléphone : l'écran de l'enfant « ${childName} » s'affiche (relié au compte ${EMAIL}).
Protéger ce téléphone → toutes les étapes sont faites → « Épingler » (un appui).
Code parent : celui de l'enfant (démo : ${PARENT_CODE}) pour la sortie du verrou et « Libérer ».
${TUNNEL ? `Câble facultatif : l'app passe par le tunnel ${APP_API}, qui doit rester lancé.` : 'Le téléphone doit rester branché : l\'API passe par adb reverse (sans câble : --tunnel).'}`)
}

// Garde : ajoutée aux services existants, jamais à leur place. Coupée puis remise : après une
// réinstallation, un service réactivé d'un coup peut rester lié sans accès aux fenêtres (HANDOFF).
// Toujours APRÈS le dernier `am force-stop` : Android retire des services d'accessibilité activés
// ceux d'une app arrêtée de force.
async function enableGuard() {
  const services = sh('settings get secure enabled_accessibility_services').out
  const others = services === 'null' ? [] : services.split(':').filter((s) => s && s !== GUARD)
  sh(others.length ? `settings put secure enabled_accessibility_services ${quote(others.join(':'))}` : 'settings delete secure enabled_accessibility_services')
  await new Promise((r) => setTimeout(r, 1000))
  sh(`settings put secure enabled_accessibility_services ${quote([...others, GUARD].join(':'))}`)
  sh('settings put secure accessibility_enabled 1')
  await new Promise((r) => setTimeout(r, 1000))
  if (sh('settings get secure enabled_accessibility_services').out.split(':').includes(GUARD)) ok('garde d\'accessibilité activée')
  else warn('garde d\'accessibilité non activée : Réglages › Accessibilité › Akaiky')
}

// Enfant à relier : --child, sinon DEMO_CHILD, sinon au terminal la liste de la famille (ou un
// nouveau prénom), sinon « Test » (hors terminal, comme avant).
async function chooseChild(kids) {
  const given = childArg || process.env.DEMO_CHILD
  if (given) return { firstName: given }
  if (!process.stdin.isTTY) return { firstName: 'Test' }
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  // Fin de saisie (Ctrl+D) : arrêt propre, la déconnexion du compte de démo passe quand même.
  const closed = new Promise((_, reject) => rl.once('close', () => reject(new Fatal('choix de l\'enfant annulé'))))
  closed.catch(() => {})
  const ask = (q) => Promise.race([rl.question(q), closed])
  try {
    console.log('  Enfant à relier :')
    kids.forEach((c, i) => console.log(`    ${i + 1}. ${c.firstName}`))
    console.log(`    ${kids.length + 1}. nouvel enfant`)
    for (;;) {
      const n = Number((await ask(`  Numéro (1-${kids.length + 1}) : `)).trim())
      if (Number.isInteger(n) && n >= 1 && n <= kids.length) return kids[n - 1]
      if (n === kids.length + 1) {
        const name = (await ask('  Prénom : ')).trim()
        if (name && name.length <= 40) return { firstName: name }
      }
    }
  } finally {
    rl.close()
  }
}
