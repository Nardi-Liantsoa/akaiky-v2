# Akaiky (akaiky-v2)

Relier les parents à leurs enfants : un téléphone Android verrouillé pour l'enfant
(appeler ses parents, être joint par eux seuls, SOS) et une application parent
Android/iOS pour appeler, recevoir les alertes et tout régler à distance.

- Cahier des charges : v0.1 du 16/11/2026 (Deploy4000, 1 mois), brouillon à valider.
- Maquettes : `docs/DESIGN.md` (jetons, 10 écrans, écarts avec le CdC). Toute interface
  suit ces jetons ; un écran sans maquette reprend leur langage.
- Critères de recette : `recette/criteres.md`.
- Nouveau départ, distinct de `~/labo2026/akaiky` (premier projet, laissé intact) :
  rien n'est copié de lui sans décision explicite.

Starter `app-propre-mobile` de create-nosy-app (@ 995f746) : Vue 3 + TypeScript,
Capacitor 8, Fastify 5 + PostgreSQL (JavaScript ESM, code repris de Deploy4000),
une image, une origine. Conventions : skills `ampy-auth` (back-end propre),
`ampy-api`, `ampy-vue`, `ampy-capacitor`, `ampy-push`, `ampy-carte`, `ampy-ship`,
`ampy-recette`.

## Contraintes

- **Rien ne sort sans ordre explicite** : repo GitHub, push, tag, déploiement, store,
  client NosyHost, projet Firebase/APNs attendent le « vas-y » de l'utilisateur.
- Données de mineurs et de géolocalisation : les plus sensibles qui soient. Aucun
  service tiers de stockage ni de cartographie qui verrait les positions ; hébergement
  en Europe (NosyHost).
- **Une migration publiée ne se modifie jamais** (NAR-198) : tout fichier de `server/src/migrations/`
  présent sur `main` est figé ; une correction s'écrit dans une **nouvelle** migration numérotée,
  additive. Le runner ne rejoue une migration que par son nom : un fichier édité après coup ne passe
  jamais sur une base existante (023 et `device_apps.browser`, 19/11/2026). Garde-fous : empreinte
  SHA-256 par migration dans `schema_migrations.checksum` (migrate et `DB_MIGRATIONS=verify` refusent
  un fichier qui diffère), et job CI `migrations-frozen` (`scripts/check-migrations-frozen.mjs`).

## Décisions (cadrage du 17/11/2026)

- **Architecture : back-end propre** (API Fastify + PostgreSQL chez NosyHost, Europe).
  Pourquoi : données de mineurs et positions (une seule de ces réponses ferme la porte
  au BaaS), règles « gestionnaire ou contact » par famille (NosyBase n'a pas de OU),
  SOS, cascade et alertes à orchestrer côté serveur. NosyBase seul est exclu (CdC §7.1).
- **Deux applications, une base de code** :
  - Parent : `mg.nosytech.akaiky` (même identifiant que le premier projet, qu'il
    remplace pour la publication ; les deux builds ne cohabitent pas sur un téléphone),
    Android 8+ et iOS 16+, publiée sur les stores.
  - Enfant : `mg.nosytech.akaiky.enfant`, Android 8+ seulement, installée par le QR de
    provisionnement (Device Owner) qui télécharge l'APK depuis le serveur du projet,
    hors Play Store. Variante Android `enfant` posée par NAR-137 (`android/app/build.gradle`,
    `src/lib/appKind.ts`) ; l'appairage (NAR-138) s'appuie dessus.
  - Identifiants définitifs une fois publiés.
- **Module natif Android (Kotlin)** côté enfant : mode appareil dédié (Device Owner,
  lock task, lanceur par défaut, redémarrage dans l'app), filtrage des appels entrants
  (`CallScreeningService`), appels sortants, SMS, position. Chaque ajout natif =
  nouvelle coque (`ampy-capacitor`).
- **Authentification** : modèle Deploy4000 du starter (ne pas réécrire). Cookie pour
  le web, Bearer tourné pour les apps natives, refresh token dans le Keychain/Keystore
  via `@aparajita/capacitor-secure-storage` (maintenu au 17/11/2026).
- **Inscription** : ouverte au public (parent principal), par e-mail **ou** numéro de
  téléphone avec mot de passe (CdC §5.1).
- **Connexion par téléphone (NAR-136, tranche 1, 20/11/2026)** : `users.phone` (E.164 normalisé par
  `server/src/phone.js`, unique, jamais modifiable par l'app : aucun `UPDATE (phone)`), `phone_verified_at` ;
  `email` devenu facultatif, contrainte « adresse ou numéro » (`027_phone_auth.sql`). Un compte a l'un OU l'autre
  en v1 (pas d'ajout d'un numéro à un compte à adresse). Routes (`server/src/phone-auth.js`) :
  `POST /api/auth/phone/register` `{ phone, name, password, consent, lang? }` (202 identique numéro neuf ou pris ;
  un numéro pris, confirmé ou non, n'est jamais repris : son titulaire reçoit « vous avez déjà un compte »),
  `POST /api/auth/phone/confirm` `{ phone, code }` (pas de session ouverte), `POST /api/auth/phone/resend`
  `{ phone, lang? }` (202 générique) ; connexion par `POST /api/auth/login` et `/native/login` avec `phone` à la
  place d'`email` (l'un ou l'autre, jamais les deux), même garde (verrou et délai par identifiant), « Numéro ou
  mot de passe incorrect. », numéro non confirmé → 403 `phone_unverified` après le mot de passe. Code : 6 chiffres
  `crypto.randomInt`, HMAC-SHA256 (clé HKDF de `DATA_ENCRYPTION_KEY`), 5 min, 5 essais puis supprimé, consommé par
  `DELETE … RETURNING`. Limites : 3 SMS par numéro et par heure et 60 s entre deux (en base, `phone_send_limits`,
  comptés que le numéro ait un compte ou non), 10 par IP (/64) et par heure (mémoire), 100 par heure au total
  (`security_quotas` « sms », alerte `sms_quota`). Lecture du compte et envoi dans la file asynchrone, réponse
  après une durée plancher (900 ms inscription, 500 ms renvoi). Jamais le code dans une réponse ni un journal.
  `server/src/sms.js` : `SMS_PROVIDER` = `fake` (défaut hors production, mémoire + `SMS_OUTBOX`) ou `none`
  (défaut en production : inscription, renvoi et réinitialisation par numéro → 503 `sms_unavailable`) ; `fake` et `SMS_OUTBOX`
  refusés en production. Textes MG/FR/EN, GSM 7 bits ≤ 160, ni nom ni numéro. Compte sans adresse : aucun
  courriel (avis de suppression de famille compris), invitations par adresse inaccessibles, admin et MFA
  administrateur impossibles (`make-admin` par adresse) ; l'équipe ne voit jamais le numéro (`sms_account`).
  **Réinitialisation par code SMS (NAR-201, tranche 2, 20/11/2026)** : `POST /api/auth/phone/forgot` `{ phone, lang? }`
  (202 générique « Si ce numéro correspond à un compte… », même budget d'envoi que l'inscription et le renvoi, pris
  avant la lecture du compte ; compte lu et code `reset` envoyé dans la file ; plancher 500 ms ; audité
  `reset_requested`) puis `POST /api/auth/phone/reset` `{ phone, code, password, lang? }` (mot de passe vérifié
  d'abord par `phonePasswordProblem`, numéro interdit dedans, sans décompter d'essai ; scrypt toujours calculé avant le code, deux au plus à la fois par source comme la connexion ;
  code consommé hors transaction, essais comptés atomiquement ; tout échec → 400 `invalid_code` identique,
  plancher 900 ms). Succès : mot de passe remplacé, `phone_verified_at` posé s'il manquait (**le code prouve la
  possession du numéro : un numéro inscrit par un tiers et jamais confirmé est repris par son titulaire**), toutes les
  sessions (cookie et Bearer) et défis MFA effacés, appareils de confiance révoqués, codes du numéro effacés, MFA gardée,
  aucune session ouverte, audité `password_reset` `{ channel: 'sms', reclaimed }`, SMS « mot de passe modifié » par la
  file. Compte désactivé par l'équipe (NAR-199) : rien ne le distingue (même 202, même 200, mêmes durées), le mot de
  passe est changé comme par `/reset-password`, aucune session n'est ouverte et la connexion reste le 401 générique
  jusqu'à la réactivation. Aucune migration (droits de 001 et 027). Tests : `server/test/phone-reset.test.js`.
  **Écran (NAR-202, tranche 3, 23/11/2026)** : `AuthView` propose « Email / Téléphone » (`LoginMethodSwitch`, choix de la
  personne retenu sous `akaiky-v2.login-method`, seulement « phone ») à la connexion, à l'inscription et au mot de passe
  oublié ; numéro `autocomplete="tel"`, code `autocomplete="one-time-code"` (chiffres seuls envoyés). Inscription → écran
  du code (`phoneCode`, renvoi) → connexion par numéro ; oubli → code + nouveau mot de passe (`phoneReset`). Refus
  traduits par code (`src/lib/authErrors.ts` : `phone_unverified`, `sms_unavailable`, `sms_rate_limited`,
  `invalid_code`, `invalid_phone`) ; `phone_unverified` propose « Recevoir un code » (renvoi, puis saisie) ; un renvoi
  refusé par `sms_rate_limited` ouvre quand même la saisie. Mot de passe contenant le numéro refusé avant l'envoi
  (`src/lib/phonePassword.ts`). Inscription en attente (email ou numéro) reprise au rechargement sur `?mode=register`
  seulement, effacée en revenant à la connexion ou à l'inscription. Limites : l'écran `phoneReset` n'est pas repris
  au rechargement ; les autres refus de mot de passe du serveur (trivial, trop long) n'ont pas de code et restent en
  français. Tests : `tests/e2e/phone-auth.spec.ts`. Fournisseur SMS réel : ticket à part (en production, `none` :
  l'inscription par numéro répond « SMS indisponibles, utilisez une adresse email »). **Choix « Téléphone » masqué (décision
  utilisateur du 03/12/2026)** tant qu'aucun fournisseur SMS n'est branché : affiché seulement avec `VITE_PHONE_AUTH=1` au build
  (`src/lib/features.ts`) ; sinon l'écran ne propose que l'adresse email (choix retenu et inscription par numéro en attente
  ignorés). Les tests e2e construisent avec le drapeau. Routes du serveur inchangées.
- **Organisations : plusieurs** — chaque **famille** est une organisation (modèle
  « Plusieurs organisations » d'`ampy-auth`, posé AVANT la première table métier).
  Rôles : parent principal = `owner`, gestionnaire = `manager`, contact = `member`
  (appelle l'enfant et reçoit les SOS, ne modifie rien). Plusieurs enfants par famille.
- **Téléphone de l'enfant** : pas un compte utilisateur. Identifiant d'appareil émis à
  l'appairage (QR 15 min, usage unique), lié à une famille et à un enfant, révocable
  par un gestionnaire ou l'admin.
- **Administrateurs** (`users.is_admin`, posé par `server/bin/make-admin.js`, MFA
  obligatoire) : back-office web **sans accès aux positions ni aux journaux d'appels**.
  Tranche 1 (NAR-144, 20/11/2026), lecture seule, `server/src/routes/admin.js` : `GET /api/admin/families`
  (identifiant, nombres de membres, d'enfants et de téléphones actifs, date ; **jamais le nom de la famille** :
  texte libre en clair choisi par la famille, qui peut porter le prénom d'un enfant, et qu'aucune ligne du tableau
  n'ouvre à l'équipe), `GET /api/admin/devices` (modèle, versions, dernière requête, dernier signal, état
  `active`/`silent`/`revoked` calculé sur `child_devices` seul : seuil de l'alerte « silence », jamais
  `device_alerts`), `GET /api/admin/stats` (nombres seuls ; SOS : alertes en ligne non annulées du mois depuis NAR-248 (`sosTracked: true`) ; un SOS resté
  hors ligne n'est pas compté). Pages de 50, `limit` ≤ 100, curseur `before` (date UTC à la microseconde + id) ; paramètre inconnu ou mal formé → 400. Colonnes
  nommées une à une : ni `*_enc`, ni hachage, ni jeton, ni relevé de batterie ; inspection de toute réponse admin
  dans `server/test/admin.test.js`. Tranche 2 (NAR-199, 20/11/2026) : `POST /api/admin/users/:id/disable` et
  `/enable` (`users.disabled_at`, `028_account_disable.sql`, `UPDATE (disabled_at)` seul accordé) : `SESSION_RULE` exige
  `disabled_at IS NULL` (cookie, Bearer, renouvellement natif, envoi push) ; à la désactivation, sessions (jetons push par
  cascade) et défis MFA effacés ; connexion par adresse ou numéro, web et natif : le 401 d'un mauvais mot de passe (même
  compteur de garde), avant toute autre réponse. Refus : son propre compte (409 `self_disable`), le dernier administrateur
  actif (409 `last_admin`, verrou consultatif partagé avec la suppression du compte, `server/src/admins.js`, qui ne compte
  plus que les administrateurs actifs). `POST /api/admin/devices/:id/revoke` : `revokeDevice` de `routes/devices.js`, la
  même fonction que la famille (audit `device_revoked`, détail `{ by: 'admin' }`). Aucun champ ni paramètre accepté (400) ;
  réponse `{ ok: true }` ; audit `account_disabled`/`account_enabled` (rien si déjà dans l'état). Tests :
  `server/test/admin-actions.test.js`. Tranche 3 (NAR-200, 23/11/2026) : demande d'un nouveau code parent après la
  vérification d'identité de `HANDOFF.md`. `GET /api/admin/families/:id/children` (identifiant, date, `codeSet`,
  `newCodeRequestedAt` ; ni prénom, ni numéro, ni hachage ; inconnue → 404 `family_not_found`) et
  `POST /api/admin/children/:id/parent-code/reset` (aucun champ ni paramètre ; inconnu → 404 `child_not_found`, sans code
  → 409 `no_parent_code`, aucun `owner`/`manager` actif avec une adresse confirmée → 409 `no_written_channel` ; déjà demandée : rien d'écrit ni d'audité ; audit `parent_code_reset_requested`) :
  `children.parent_code_reset_requested_at` (`029_parent_code_reset.sql`, `UPDATE` de cette seule colonne accordé), hors du
  déclencheur de `config_version` : hachage et configuration du téléphone inchangés, l'ancien code et le déverrouillage
  à distance restent valables. Rendue aux membres (`parentCodeResetRequestedAt`), bandeau pour les gestionnaires dans la
  carte Code parent, effacée par `PUT /api/children/:id/parent-code`. Tests : `server/test/parent-code-reset.test.js`.
- **Argent** : aucun en v1 (CdC §9).
- **Langues** : `mg`, `fr`, `en`, malgache par défaut ; catalogues typés (`ampy-vue`). Les trois catalogues sont vérifiés par `src/i18n/messages.test.ts` (même forme, aucun texte vide) et les textes en dur refusés par `vue/no-bare-strings-in-template` (NAR-210). Courriels dans la langue du compte destinataire (`users.lang`, NAR-211 ; invitation : langue de l'invitant), tenue à jour par l'app (`src/lib/accountLang.ts`) ; SMS et push dans la langue de la requête ou du jeton.
- **APK enfant (NAR-165, 18/11/2026)** : signé par un keystore hors dépôt
  (`~/.config/akaiky-v2/`), embarqué dans l'image et servi à `/downloads/akaiky-enfant.apk`.
  Somme du certificat : `Gg-Buz0ZeueZt6lby12Z4DwwXw43F_xwO0XBWYshbyU` (`NOSYHOST.md` § 6).
- **Mise à jour de l'APK enfant (NAR-170, 19/11/2026)** : `/api/device/config` annonce `apk: { versionCode, url, sha256 }`
  (`DEVICE_APK_VERSION_CODE`, exigé en production avec `DEVICE_APK_URL` ; SHA-256 calculé au démarrage sur l'APK
  embarqué, sinon `DEVICE_APK_SHA256` ; rien d'annoncé si l'empreinte de certificat, la version écrite par la
  release ou l'empreinte configurée ne concordent pas ; dans l'ETag). L'écran (`src/lib/apkUpdate.ts`) essaie quand la
  version est plus récente, sans SOS, une fois par 6 h, tout réseau ; le natif (`ApkUpdate.kt`, règles pures
  `ApkUpdatePolicy.kt`) refuse pendant un appel, vérifie SHA-256, paquet, version annoncée et strictement supérieure,
  certificat identique à l'installé, puis installe par `PackageInstaller` (Device Owner, sans confirmation).
  `DISALLOW_INSTALL_APPS` levée seulement de la création de session au résultat (fenêtre persistée, reposée par le
  résultat, une alarme de 5 min, tout démarrage du processus, `Kiosk.enforce`, redémarrage, remplacement du paquet) ;
  `DISALLOW_INSTALL_UNKNOWN_SOURCES` jamais levée. App rouverte après remplacement (lock task à la reprise).
  Limites : `HANDOFF.md`. Nouvelle coque enfant.
- **WebView minimal (NAR-161, 18/11/2026)** : 64, la cible Chrome du bundle (`import()`,
  `import.meta`). En dessous, écran de repli statique en trois langues
  (`public/webview.html`) qui demande la mise à jour d'« Android System WebView ».
  Pas de bundle pour Chrome 58–63 (Android 8.x jamais mis à jour) : il faudrait les
  chunks SystemJS que la CSP bloque.
- **Mode appareil dédié (NAR-167, 18/11/2026)** : armé par l'écran de l'enfant une fois
  appairé et le code parent connu ; levé seulement par le parent (code, puis « Libérer »). Lock task avec le composeur système et Telecom
  (sans eux, ni écran d'appel ni composeur d'urgence) ; sortie par le code parent, vérifié
  hors ligne, 15 minutes au plus, refermée par alarme et par redémarrage. Limites et
  sortie de secours : `HANDOFF.md`. **Portes fermées (NAR-215, tranche 1, 10/12/2026)** : restrictions selon l'état
  (`KioskPolicy.restrictions`) : verrouillé, réglages du téléphone interdits (Wi-Fi, réseau, Bluetooth, comptes, langue,
  fond d'écran…) ; sortie du parent, réglages rendus, réinitialisation, installation, date et position (Android 11+) gardées ; libéré,
  tout levé ; jamais SMS, appels, volume, micro, partage de position ni itinérance des données. Écran verrouillé sans caméra, widgets ni raccourcis
  (`disable-keyguard-features` dans `device_admin.xml`), claviers et accessibilité du système seulement, position rallumée
  (Android 11+). Composeur, assistant, liens : NAR-261. Nouvelle coque enfant.
  **Garde du verrou (NAR-261, 10/12/2026, décision utilisateur)** : le lock task laisse une app autorisée ouvrir l'écran d'un
  autre paquet dans sa propre tâche (composeur → Réglages → Appels → transfert d'appel, numéros bloqués). Service
  d'accessibilité `AkaikyGuardService` (règle `GuardPolicy`) : pendant le verrou, referme tout écran des Réglages et les écrans
  de réglages de `com.android.phone`, de Telecom, de Samsung et du composeur, par retour arrière jusqu'au composeur ; jamais
  l'écran d'appel ni l'urgence (noms exacts), ni messagerie ni choix de la carte SIM ;
  rien pendant la sortie ni libéré ; ne lit que paquet et classe de la fenêtre. Activé une fois par le parent (le Device
  Owner ne peut pas) : bouton « Activer la protection des réglages » de l'écran de l'enfant, téléphone ouvert ; pastille
  sinon (`guardEnabled` de `AkaikyKiosk.status`, `src/lib/lockGuard.ts`). Seul service d'accessibilité permis hors système.
  Limites : `HANDOFF.md`. Nouvelle coque enfant.
- **Filtrage des appels entrants (NAR-145, 18/11/2026)** : `CallScreeningService` (Android 10+),
  rôle `ROLE_CALL_SCREENING` confirmé une fois sur le téléphone (le Device Owner ne peut
  pas se l'accorder ; proposé avant le verrou ou pendant une sortie). Numéro reçu converti
  en E.164 et comparé exactement à la liste (jamais la comparaison souple d'Android, qui
  confond deux numéros aux 7 derniers chiffres égaux). Android 8–9 : NAR-172.
- **Appels sortants (NAR-169, 19/11/2026)** : tout appel composé sur le téléphone (composeur, « Ajouter
  un appel », autre app, SOS, `AkaikyCall.call`) passe par `CallPolicy.screenOutgoing` : filtrage inactif
  (pas appairé, libéré) → tout passe ; urgence → toujours, jamais bloquée ni retardée ; sinon seul un
  numéro de `IncomingCalls.reachable` (parents seuls pendant une plage), lu en E.164 au pays du réseau
  (Android 10+ : celui du compte qui appelle, `createForPhoneAccountHandle`) et comparé exactement.
  Urgence : saisie sans espaces/tirets/parenthèses faite de chiffres seuls (un « + » initial, « +112 », n'en
  est pas une : décision normale) dans la liste de l'app, ou `TelephonyManager.isEmergencyNumber` ; un `*` ou `#` n'est jamais une urgence.
  Android 10+ : `CallRedirectionService`, rôle `ROLE_CALL_REDIRECTION` (le Device Owner ne peut pas se
  l'accorder ; demandé par le même bouton que le filtrage des appels entrants) ; urgence et `voicemail:`
  (boîte de l'enfant) composés aussitôt, sans lecture ; sinon décision synchrone dans `onPlaceCall`
  (préférences en mémoire, lectures de `TelephonyManager` avec repli), une seule réponse, toujours pour
  l'appel en cours ; toute erreur annule l'appel. `sip:` refusé pendant le filtrage. Android 8–9 : récepteur `NEW_OUTGOING_CALL` (priorité 999 ; refus : `resultData` vidé et
  `abortBroadcast`), `PROCESS_OUTGOING_CALLS` accordée en Device Owner (`setAllowed`, `Kiosk.enforce`) ;
  récepteur désactivé à partir d'Android 10 (`values-v29/bools.xml`). Trou connu sur 8–9 :
  `NEW_OUTGOING_CALL` ne voit que les appels `tel:` ; un appel `sip:` (compte SIP configuré dans les
  réglages du composeur) n'est pas filtré, et aucune restriction `UserManager` du Device Owner n'interdit
  de configurer un compte SIP (seul `DISALLOW_OUTGOING_CALLS`, qui couperait tout). Documenté seulement. Bandeau de l'écran enfant : état
  réel lu par `screeningRole().outgoingActive` (rôle détenu sur 10+, récepteur actif et permission
  accordée sur 8–9). Refus : ligne de log sans numéro, rien au journal.
- **Sortie du verrou suivie et révocable (NAR-216, 26/11/2026)** : le téléphone rapporte l'état réel de son verrou
  (`PUT /api/device/lock` `{ remainingS, openedAgoS?, source? }`, durées en secondes mesurées sur le téléphone, 15 min au
  plus, jamais son heure ; 30 par 5 min ; rend `unlockStartedAt` à l'heure du serveur) à chaque ouverture, fermeture
  (bouton, alarme, ordre du parent), reprise et tour d'une minute s'il a échoué (`src/lib/lockReport.ts`). Les membres le
  voient (`phoneUnlock` `{ until, source, startedAt }` de `GET /api/children`, carte Code parent relue toutes les 30 s ; après « Reverrouiller maintenant », bouton grisé « En attente du téléphone… », échéance affichée et relecture toutes les 5 s pendant 2 min, une relecture à la fois).
  `DELETE /api/children/:id/unlock` (`owner`/`manager`, 20 par heure) pose `relock_requested_at`, efface la demande à
  distance, avance `config_version` (déclencheur, `032_lock_state.sql`), réveille chaque téléphone actif (`config`), audité
  `remote_relock` ; rien d'ouvert : ni écriture ni audit. Le téléphone referme la sortie si `relockRequestedAt` (config) est
  postérieur à `unlockStartedAt` (deux heures du serveur, `relockDue`) ; hors ligne, elle se referme à son échéance.
  Verrouillé après une sortie à distance : la demande appliquée (posée avant l’ouverture, à 10 s près, quelle que soit l’origine rapportée) est effacée,
  une demande plus récente reste. **Réveil natif (NAR-257, tranche 1 de NAR-220)** : le push `config` est aussi traité
  par le natif (`EnfantMessagingService.kt`, qui remplace le service du greffon dans la variante `enfant` et le prolonge ;
  `ConfigWake.kt`), WebView endormie ou écran éteint : ordre de reverrouillage lu (`GET /api/device/lock?openedAgoS=`, âge de la
  sortie ouverte en ce moment sur le téléphone, horloge monotone : dû si demandé après CETTE ouverture), sortie refermée comme à l'échéance (app ramenée
  devant), puis « verrouillé » rapporté ; configuration relue et appliquée au natif comme le fait l'écran (filtre des appels
  s'il est actif, applications autorisées si le verrou est armé). Jeton « signal de vie ». Nouvelle coque enfant. Journal : la sortie part à sa fermeture avec sa durée réelle (au plus la durée
  accordée) ; d'ici là, `GET /api/children/:id/journal` la montre « en cours » dès son rapport (NAR-253 : `ongoing: true`,
  `until`, identifiant = le téléphone, heure d'ouverture du serveur, filtres `all`/`unlocks`, comptée dans `unlocks` du jour),
  effacée dès qu'une ligne de sortie de ce téléphone est reçue après l'ouverture (jamais de doublon), à l'échéance ou au verrouillage. Limite : réveil `config` reçu au premier plan seulement (NAR-179), levée par le réveil natif (NAR-257, nouvelle coque). OTA parent et enfant, pas de coque.
- **Plages « école » (NAR-148, 18/11/2026)** : calculées sur le téléphone, hors ligne, dans le
  fuseau de la famille (`families.timezone`, Madagascar par défaut, pas encore modifiable par
  l'API) ; pendant une plage, l'écran ne montre que les contacts liés à un `owner`/`manager`,
  le SOS (qui n'appelle alors que ces parents, sinon les secours) ; les secours depuis l'écran du SOS.
- **Accueil enfant allégé (NAR-237, 25/11/2026)** : maquette `docs/maquettes/2026-11-enfant/`. **Plus de bouton
  « Secours · 117 » sur l'accueil** (décision utilisateur) : le numéro d'urgence reste appelable depuis l'écran du SOS
  en cours (« Appeler les secours », après l'appui de 3 s, qui prévient aussi les parents), l'alerte envoyée et les
  écrans d'attente ou d'erreur (verrouillés compris). Code parent : cadenas en haut à droite, en-tête collant.
- **Doigt levé après le SOS (NAR-341, 18/12/2026, décisions utilisateur)** : l'écran « Alerte en cours » (`SosSentView.vue`)
  s'ouvre sous le doigt qui tient SOS ; au lever, Android cliquait à cet endroit, où était « Annuler l'alerte » : l'alerte
  s'annulait. **Nouvelle maquette** : « • Alerte en cours », « On prévient ta famille », juste dessous le grand bouton blanc
  « Appeler les secours · 117 » (icône téléphone), la carte des étapes (SMS, contact appelé à la couleur de son avatar,
  suivants), et tout en bas, centré, le lien souligné « Annuler l'alerte » avec « Maintiens appuyé 2 s pour annuler ».
  **« Annuler » se tient 2 s** (barre qui se remplit) d'un doigt posé sur le lien, clavier compris (Entrée ou Espace tenus) ;
  une tape n'annule pas ; le doigt resté posé depuis le bouton SOS ne le touche jamais (capturé par ce bouton). Autres
  boutons (secours, fin) : un clic de pointeur ne compte que si SON doigt (`pointerId`) s'est posé sur l'écran une fois armé,
  1 s après l'apparition (en paysage, les secours peuvent être sous le SOS rond ; contre l'appui réflexe, sans faire attendre
  les secours) ; clavier et lecteur d'écran : l'armement seul ; `aria-disabled` pendant cette seconde, sans atténuation.
  Écran de fin : secours sous le titre. **Fenêtre d'annulation en ligne portée à 10 s** (`CANCEL_WINDOW_MS` de
  `sosOnline.ts`, `CANCEL_WINDOW_S` de `routes/sos.js`, heure du serveur) ; au-delà, 409 `sos_too_late`, la cascade s'arrête
  sur le téléphone et l'alerte reste aux parents. Tests : vrai toucher par CDP dans `tests/e2e/child-home.spec.ts`
  (verrouillé, mode simple, libéré, paysage), `server/test/sos.test.js`, `src/lib/sosOnline.test.ts`. Serveur d'abord, puis
  OTA enfant.
- **Appels pendant une plage (NAR-176, 19/11/2026)** : le natif (`SchoolSchedule.kt`, même règle
  que `src/lib/schedule.ts`, cas partagés `tests/fixtures/schedule-cases.json`) ne laisse sonner
  et n'appelle que les parents, écran éteint compris ; un contact non parent refusé est noté
  `call_blocked` avec son nom (« pendant une plage horaire »). Pas d'exception pour un numéro
  d'urgence présenté (falsifiable). Plages et parents reçus par `setAllowed` ; une modification
  faite par un parent n'arrive au téléphone qu'à sa prochaine reprise, comme les contacts.
- **SOS hors ligne (NAR-151, tranche 1, 19/11/2026)** : service natif au premier plan (`SosService.kt`,
  notification « SOS en cours », types `phoneCall|location`, Android 14 : `FOREGROUND_SERVICE_PHONE_CALL`/`_LOCATION`,
  `MANAGE_OWN_CALLS` prérequis du type `phoneCall`), lancé par `AkaikySos.start` (écran maintenu 3 s) ; écran éteint compris.
  `START_REDELIVER_INTENT` : processus tué, le SOS reprend où il en était, avancement gardé dans les préférences
  privées (étapes, état des SMS et de la cascade, heure de l'appel en cours ; **jamais de numéro ni de position**).
  Règle pure partagée `src/lib/sosCascade.ts` / `SosCascade.kt`, cas communs `tests/fixtures/sos-cascade-cases.json`.
  SMS (SmsManager multipart, sans données) aux contacts `parent` de la liste native, sinon à tous, plage « école »
  comprise (un SMS ne fait sonner personne) ; texte traduit par l'écran (≤ 160 caractères GSM 7 bits : « ~ » et
  apostrophe droite, jamais « ± » ni « ’ ») ; position = dernière connue (GPS/réseau, < 2 min et ≤ 100 m) sinon relevé
  de 10 s au plus, `geo:lat,lon` à 5 décimales ; **la position ne part que dans le SMS, jamais vers le serveur ni dans
  les journaux** (ni numéro). Résultat d'envoi suivi par contact (`PendingIntent`). Cascade : parents puis autres dans
  l'ordre, pendant une plage les seuls parents, puis composeur des secours prérempli (Android interdit l'appel direct
  d'un numéro d'urgence : l'enfant appuie sur « Appeler ») ; arrêt au premier décroché, à « Annuler », quand un contact
  appelle le téléphone, ou sur « Appeler les secours » (appel en cours coupé). Appel entrant pendant le SOS : il ne
  prend le relais que si le numéro est joignable (`IncomingCalls.reachable`, ou laissé sonner par le filtre dans les
  15 s) ; un inconnu est ignoré, la cascade continue. Numéros appelés revérifiés contre la même liste native.
  Sirène (`children.sos_siren`) : ton synthétisé (aucun fichier), flux alarme au maximum (volume rendu ensuite), en
  pause pendant tout appel, arrêtée au décroché, à l'annulation ou à 2 min (maintenue sur le composeur des secours).
  **Sirène et appels (NAR-340)** : règle pure `SirenGate` (seul point de pause et de reprise, `syncSiren()` de `SosService`) :
  muette pendant qu'un appel sonne (entrant compris), est en ligne, se compose, attend une ligne libre ou un appel repris ;
  entre deux appels de la cascade, reprise seulement après 8 s sans appel ; plus d'appel prévu (composeur des secours) :
  2 s. Sirène créée muette, la règle décide ensuite. Appel qu'on n'a pas pu couper, état des appels illisible : muette jusqu'à son
  entrée au journal. Volume de l'alarme d'avant le SOS lu et gardé (`sirenVolume`, par `runId`, `commit`) avant d'être
  poussé au maximum, rendu une seule fois : à l'arrêt de la sirène, à une reprise qui ne la relance pas, à un SOS
  interrompu ou au redémarrage. Limite : état des appels illisible (sans `READ_PHONE_STATE`), un appel composé par
  l'enfant depuis le composeur des secours ne coupe pas la sirène (rien ne le signale).
  **Son de la sirène (NAR-331, 17/12/2026, décision utilisateur)** : choisi sur le téléphone de l'enfant, téléphone ouvert
  (pas encore verrouillé ou sortie du parent), carte « Son de la sirène SOS » (`SirenSoundCard.vue`) : « Changer » ouvre le
  sélecteur de sons d'alarme d'Android (`TYPE_ALARM` seul : celui de Google plante sur un masque de types), « Écouter » (3 s,
  comme pendant un SOS), « Revenir à la sirène Akaiky ». Le son choisi est **copié** dans le stockage privé de l'app
  (`SirenSound.kt` : médiathèque audio, réglage du système ou ressource seulement, 3 Mo au plus ; le sélecteur de Google
  télécharge ses sons dans le stockage partagé) : un SOS ne dépend jamais d'une adresse. Joué par `MediaPlayer` en boucle, mêmes
  flux, volume et règles ; illisible → sirène synthétisée aussitôt. Verrouillé : `pickSirenSound`, `resetSirenSound` et
  `previewSiren` refusés (`locked`), pas de carte ; coque antérieure : pas de carte. Rien côté serveur : un réappairage garde le
  son, une réinstallation le perd. Sirène coupée par les parents (`sosSiren` faux) : rien ne sonne, la carte le dit.
  **Liste des sons (NAR-336, maquette « Tout configurer en un bouton », pages 5-6)** : carte compacte « Son de la sirène :
  Argon » (« Coupée par les parents · pas de son en SOS ») qui ouvre l'écran « Son de la sirène SOS » (`SirenSoundScreen.vue`) :
  « Akaiky · Par défaut » puis les sons d'alarme du téléphone à boutons radio, ▶ pour écouter 3 s, toucher la ligne choisit.
  Natif : `sirenSounds()` (`TYPE_ALARM`, 40 au plus, adresses acceptées seulement, **identifiant opaque** = 16 premiers chiffres
  hexadécimaux du SHA-256 de l'adresse, jamais l'adresse vers l'écran), `selectSirenSound({ id })` (copie comme ci-dessus ;
  `akaiky` : sirène d'origine), `previewSirenSound({ id })` (`akaiky`, `chosen` ou un son de la liste lu directement, repli
  synthétisé), `stopSirenPreview()` ; tous refusés verrouillé. Son choisi absent de la liste (choisi par le sélecteur, ou
  retiré du téléphone) : montré sous son nom, toujours joué. Coque NAR-331 (sans `sirenSounds`) : l'écran garde l'ancien
  parcours (sélecteur d'Android). Nouvelle coque enfant, puis OTA enfant.
  Permissions d'exécution (SMS, position, état du téléphone, journal d'appels, `ANSWER_PHONE_CALLS`, notifications)
  accordées d'office en Device Owner (`setPermissionGrantState`) ; `SEND_SMS` et `READ_CALL_LOG` sont des permissions
  « restreintes » (accordées sur l'émulateur installé par adb) : **à vérifier sur un téléphone provisionné par QR**.
  **Limite de détection du décroché** : sans être l'app téléphone par défaut, Android ne signale pour un appel sortant
  que « en ligne » (dès la composition) puis « raccroché » (`READ_PRECISE_PHONE_STATE` est réservée au système). Donc :
  appel coupé après 25 s en ligne (`TelecomManager.endCall`, Android 9+ ; sur Android 8 l'appel finit par le réseau),
  décroché = au moins 8 s connectées d'après le journal d'appels lu après la fin ; **journal illisible ou muet : appel
  non décroché**, la cascade continue (contact suivant, puis secours ; aucune estimation par le temps « en ligne » ; après la mort du processus, journal muet : le même contact est rappelé).
  Décroché (journal) puis coupé par nous = le même contact rappelé une fois sans coupure. Une messagerie qui décroche
  plus de 8 s compte comme « décroché ».
  **Jamais un appel lancé tant qu'un autre peut être en ligne** (`SosCascade.lineFree`) : `isInCall` lisible et vrai,
  attente sans limite (relancée à `CALL_STATE_IDLE`) ; illisible (jamais pris pour « libre »), un appel que `endCall`
  n'a pas coupé n'est fini qu'à l'apparition de son entrée au journal d'appels (sortant, même numéro, après son
  lancement), 30 min au plus ; sirène en pause pendant cette attente. **Jamais deux SOS à la fois** : `start` refuse
  (`already`) un SOS en cours, un lancement non confirmé (marqué avant `startForegroundService`, 5 s au plus) ou un SOS
  gardé à reprendre ; le service refuse un autre `runId` pendant un SOS en cours (jamais redistribué). Repli de l'écran
  après 5 s sans confirmation : `cancel({ runId, fallback: true })` attendu 1,5 s au plus, puis l'appel direct ; le
  service ne lance jamais ce `runId`, ni un lancement reçu plus de 4 s après la demande (`requestedAt`). SOS gardé sans
  service ni signe de vie depuis 2 min (écrit toutes les 30 s), ou au redémarrage (`BOOT_COMPLETED`) : effacé, jamais
  rejoué, état `interrupted` (« SOS interrompu », à relancer), jamais montré en cours ; l'écran relit l'état toutes les 15 s.
  **Arrêt sur prise en charge (NAR-254, tranche 1 de NAR-181, 30/11/2026)** : pendant le SOS, l'écran relit l'état de l'alerte
  en ligne toutes les 5 s (`GET /api/device/sos/:id`, le téléphone de l'alerte seulement, `{ status }` sans nom ni position,
  30 par minute ; aussi au refus `sos_closed` d'une position) ; `handled` → `AkaikySos.handled({ runId })` : statut terminal
  `HANDLED` (règle partagée `SosCascade`/`sosCascade.ts`, cas communs) : plus d'appel ni de composeur des secours, **l'appel
  en cours n'est jamais coupé** (le service se termine, sa coupure à 25 s comprise), sirène arrêtée, SMS déjà partis ou en
  cours envoyés quand même ; l'écran dit « Un parent s'en occupe ». **Secours choisis par l'enfant : jamais interrompus**
  (prise en charge ignorée). Le service lit aussi l'état lui-même (`SosOnlineWatch.kt`, toutes les 5 s, jeton « signal de
  vie », `AkaikySos.watchOnline({ runId, alertId, apiBase })`) : la WebView est suspendue derrière l'écran d'appel. Prise
  en charge vue avant le service : gardée (`handledRunId`) et appliquée à son départ. Coque antérieure : la cascade continue. Journal du SOS
  natif envoyé au serveur : NAR-255. Nouvelle coque enfant.
  **Déroulé envoyé au serveur (NAR-255, tranche 2 de NAR-181, 30/11/2026)** : le service note chaque étape (`SosJournal.kt` :
  SMS envoyé ou en échec, appel décroché, sans réponse ou impossible, composeur des secours, contact qui appelle, annulation,
  prise en charge), contact désigné par son identifiant de la liste, **jamais un numéro ni une position**, heure en secondes
  depuis le début ; gardé dans les préférences du SOS à chaque étape, rangé à la fin (« interrompu » si le SOS l'a été), 10
  SOS au plus en attente. L'écran l'envoie (`AkaikySos.journal()`, `src/lib/sosJournalSync.ts`) au retour au premier plan,
  chaque minute et à la fin d'un SOS : `PUT /api/device/sos-runs/:id` (identifiant du SOS sur le téléphone, idempotent, 30
  par heure ; début = heure du serveur moins l'âge mesuré), puis `journalSent` ; refus définitif oublié, réseau en échec
  réessayé. Rattaché à l'alerte en ligne du même téléphone (`alertId` confié par `watchOnline`). Parent : « Sur le téléphone
  de Fy » sur l'écran de l'alerte (`runs` de `GET /api/sos/:id`, contacts nommés par la liste actuelle).
  **SOS resté hors ligne au journal (NAR-256, 01/12/2026)** : un déroulé sans alerte en ligne (`alert_id` nul) est une ligne
  « SOS sans Internet » de `GET /api/children/:id/journal` (`kind: 'sos'`, `offline: true`, `outcome`, `answeredBy` = contact
  qui a décroché en dernier, nom de la liste actuelle), à son heure de début, rendue seulement avec `offline=1` (un bundle
  antérieur ne sait pas l'afficher ; paramètre à part : un serveur antérieur lit toujours `include=sos`) et alors comptée dans
  `sos` du jour sauf annulée ; jamais un déroulé dont l'alerte a été purgée (commencé depuis plus de 90 jours moins une heure) ; contact qui a appelé l'enfant ensuite : personne de nommé ; un déroulé rattaché ne fait jamais
  de seconde ligne (l'alerte a la sienne). La ligne ouvre `/espace/journal/sos/:id` (`SosRunView.vue`) : `GET /api/sos-runs/:id`
  (tout membre, autre famille ou inconnu 404, `{ id, childId, alertId, startedAt, outcome, steps }`, contacts nommés,
  jamais de position ni de numéro). OTA parent après le serveur.
- **SOS en ligne, tranche 1 (NAR-248, 26/11/2026)** : à l'appui de 3 s, l'écran de l'enfant lance d'abord `sosOnline.start()`
  (`src/lib/sosOnline.ts`, sans attente), puis le SOS hors ligne natif (NAR-151), jamais retardé. `POST /api/device/sos`
  `{ clientId }` (uuid choisi par le téléphone, unique par téléphone : renvoi = même alerte, 201 puis 200 ; 5 par 10 min)
  ouvre une alerte de 15 min (5 alertes non annulées par 10 min et par téléphone) et met en file une notification `sos` (« SOS : Fy a besoin d'aide », prénom seul,
  `data` = `{ type, id: alerte }`) pour chaque membre, `member` compris, sous un plafond horaire à part
  (`user:<id>:sos`). Ouverture retentée toutes les 5 s sans réseau (même `clientId`). Position tout de suite puis toutes
  les 30 s (`AkaikyLocation`, premier plan, au mieux pendant la cascade), `POST /api/device/sos/:id/positions` (6/min ;
  409 `sos_closed` dès que l'alerte est annulée, prise en charge ou échue). « Annuler » de l'enfant :
  `POST /api/device/sos/:id/cancel` dans les 10 s (NAR-341 ; heure du serveur ; hors ligne, une annulation touchée dans les 10 s part à l’ouverture de l’alerte, renvoyée 10 s sans réseau), notification `sos_cancelled`, et une notification `sos` encore en file n’est plus envoyée ; après, 409
  `sos_too_late`, l'alerte reste aux parents (un enfant forcé d'annuler ne la ferme pas). Membres : `GET /api/sos/:id`,
  `GET /api/children/:id/sos` (dernière alerte, 24 h), `POST /api/sos/:id/seen|coming|handle` (la première prise en charge
  gagne, 409 `sos_already_handled`). Notification prioritaire : NAR-250 (ci-dessous).
  **Écran parent (NAR-249)** : `/espace/sos/:id` (`SosAlertView.vue`, plein écran sans onglets, relu toutes les 3 s,
  « vu » envoyé à l'ouverture), ouvert au toucher d'une notification `sos`/`sos_cancelled` (`pushRoute.ts`, identifiant
  vérifié) ou depuis le bandeau des alertes en cours (`SosBanner.vue`, en tête de chaque onglet, `GET /api/families/me/sos`
  relu toutes les 5 s : alertes ni annulées ni échues de la famille, sans position ni nom). Position en texte tant que la
  carte n'est pas là (NAR-205). Recette C10 (moins de 10 s jusqu'à l'alerte avec sa position chez deux parents) et C13
  (`tests/recette/sos.spec.mjs`). **Fermer l'alerte (NAR-251)** : « × » du bandeau (48 px, « Masquer l'alerte de Fy ») masque
  cette alerte sur ce téléphone seulement, dans son état du moment (`akaiky-v2.sos-dismissed`, `{ id, status }` par alerte, 20 au plus,
  validé à la lecture, oublié quand le serveur ne la renvoie plus, `src/lib/sosDismiss.ts`) : un changement d'état (prise en
  charge par un autre) la refait apparaître, une nouvelle alerte apparaît toujours ; rien côté serveur. Notification du volet
  retirée par l'app (`src/lib/sosNotifications.ts`, greffon déjà dans les coques) à l'ouverture de l'écran et à chaque
  changement d'état, et par le bandeau pour une alerte prise en charge, annulée ou finie (absente de la liste : relue sur le
  serveur, gardée si active ou serveur injoignable). Android ne rend pas `data` dans le volet : le serveur étiquette les
  notifications `sos`/`sos_cancelled` (`android.notification.tag` et `apns-collapse-id` = `sos-<alerte>`, l'annulation remplace l'alerte) ; iOS
  lit `data.id`. Masquages stockés avec le compte (`{ user, alerts }`) : un autre compte du téléphone part de zéro. Purge à 90 jours
  (`033_sos.sql`). Limite : un SOS lancé puis l'app tuée n'est pas repris en ligne (le natif continue). Tests :
  `server/test/sos.test.js`, `src/lib/sosOnline.test.ts`. OTA enfant, pas de coque.
- **SOS pris en charge et « en sécurité » (revue du 12/12/2026, `044_sos_resolved.sql`)** : celui qui prend en charge
  (ou dit « J'arrive ») voit « Vous allez vers Rasoa », la position sur la carte (« Dernière position » et « Le téléphone ne
  répond plus » après 2 min sans relevé) et une seule frise « Ce qui s'est passé ». **La position continue après la prise en
  charge** (15 min au plus) : `POST /api/device/sos/:id/positions` accepté si `handled` dans la fenêtre ; `GET /api/device/sos/:id`
  rend `{ status: 'handled', tracking }` (une coque antérieure s'arrête comme avant). « Rasoa est en sécurité » :
  `POST /api/sos/:id/resolve` (tout membre, annulée → 409 `sos_cancelled`, déjà terminée : rendue telle quelle) pose
  `resolved_at`/`resolved_by` (état `resolved`), notification `sos_resolved` à la famille (même étiquette que l'alerte),
  position refusée, alerte hors du bandeau ; le téléphone lit `{ status: 'handled', resolved: true }`. « Un mot pour les
  autres » : `PUT /api/sos/:id/note` `{ text }` (son auteur seul, 140 caractères, chiffré `sos_alerts:note:<id>`, null
  l'efface). « Rouvrir » : `POST /api/sos/:id/reopen` (son auteur, 10 min, mot effacé). Journal : lu « pris en charge ».
  Pas de bouton « Itinéraire » (aucune app de cartes tierce ne voit la position) ni de position du parent (décisions
  utilisateur). Types que la coque parent Android construit : `NATIVE_EVENTS` de `push-texts.js` = `VISIBLE` de
  `ParentNotification.kt` (test) ; les autres (`back_online`, `sos_resolved`) partent en notification ordinaire.
  « Je ne peux plus y aller » (`045_sos_released.sql`) : `POST /api/sos/:id/release` (celui qui arrivait ou s'en
  occupait, sinon 409 `sos_not_coming` ; alerte finie 409 `sos_closed`) lève sa prise en charge (l'alerte redevient
  « en cours », le bandeau revient), événement `released`, notification `sos_released` à la famille ; un nouveau geste
  après un retrait remet son heure (`UPDATE (at)` de `sos_events`). La cascade déjà arrêtée sur le téléphone ne repart
  pas ; la position continue. **« Papa arrive » sur l'écran de l'enfant** (décision utilisateur du 12/12/2026) :
  `GET /api/device/sos/:id` rend `coming` = `{ name }` du premier membre actuel encore en route (J'arrive ou prise en
  charge sans retrait après), nommé par SON contact lié dans la liste de l'enfant, `name: null` sans contact lié
  (« Un parent arrive »), null si personne ; jamais le nom du compte, d'adresse, de numéro ni de position. **Parent retiré
  côté enfant (NAR-338, 18/12/2026)** : un parent avait été en route et plus personne ne l'est (`status: 'active'`,
  `coming: null`) → `onReleased(true)` de `sosOnline.ts` ; l'écran (`SosSentView.vue`) remplace « Un parent s'en
  occupe » par « Personne n'est en route pour l'instant » (secours visibles) ; un autre en route → `false`. État relu
  toutes les 5 s aussi pendant un relevé de position. La cascade native (`HANDLED`) ne repart pas. OTA enfant.
  Serveur, puis OTA parent et enfant.
  **Localisation coupée (NAR-332, 18/12/2026)** : `GET /api/sos/:id` (et `GET /api/children/:id/sos`) rend `locationOff`
  (`true` si le téléphone de l'alerte a `location_enabled = false` à son dernier relevé, `false` allumée, `null` inconnue :
  coque antérieure ; rien d'autre du téléphone). Sans position, alerte en cours ou prise en charge : « Localisation coupée sur
  son téléphone · Sa position ne peut pas être envoyée. Appelez Fy. » et un grand bouton d'appel, au lieu de « en attente » ;
  une position reçue rend l'affichage normal ; coupée après quelques positions : la carte « ne répond plus » (2 min) le dit à la place. Serveur puis OTA parent.
  **La carte suit l'enfant (NAR-339, 18/12/2026)** : `MapView` `follow` (écran SOS seulement) : à chaque nouvelle position, la
  pastille et le cercle glissent (1 s, `src/lib/mapFollow.ts` ; aucun glissement avec « Réduire les animations ») et la carte
  reste centrée sur elle, sans être recréée. Un geste de la personne (glisser, pincer, molette : événement avec
  `originalEvent`, flèches du clavier comprises) arrête le suivi ; « Recentrer » (haut gauche, 44 px, « Recentrer la carte sur Fy ») le relance. Sans
  `follow` (« Où est … ? ») : comme avant, recentrée seulement si la pastille sort de la vue. OTA parent.
- **Notification SOS prioritaire (NAR-250, 30/11/2026)** : `sos` part sur le canal Android `sos` (`SOS_CHANNEL` de
  `server/src/push-texts.js`), créé par la coque parent (`AlertsPlugin.kt`, variante parent : importance haute, sonnerie
  d'alarme réglée du téléphone sinon celle des notifications, jouée sur le flux alarme, vibration longue ; son et vibration
  figés à la création, nom et description traduits par `parentPush.ts`). Contenu masqué sur l'écran verrouillé par la
  notification elle-même (`android.notification.visibility: PRIVATE`, toute notification ; la visibilité d'un canal créé par
  l'app est ignorée par Android). Coque sans ce canal : canal par défaut `alertes`. « Ne pas déranger » : une app ne peut pas
  s'accorder le contournement ; la carte « Notifications » dit l'état du canal (coupé ; « Ne pas déranger » actif sans
  contournement : un SOS ne sonnerait pas ; contournement autorisé) et ouvre son réglage, relu au retour. iOS :
  `interruption-level: time-sensitive` (capacité « Time Sensitive Notifications » de `App.entitlements`, à activer sur
  l'identifiant d'app du compte Apple du client avant tout build signé, `docs/MOBILE.md`) ; **jamais `critical`** tant
  qu'Apple n'a pas accordé l'entitlement « Critical Alerts » (demande au nom du client, sur ordre). `sos_cancelled` reste
  ordinaire (canal `alertes`, sans niveau). Nouvelle coque parent.
- **Notifications utiles (NAR-311, 11/12/2026)** : board « E · Notifications utiles ». Contenu toujours générique (prénom seul,
  jamais le texte d'un message, un numéro ni une position). **Écran verrouillé neutre** : notification privée gardée, version
  publique « Alerte importante / Déverrouillez pour voir » (`LOCK_TEXTS` de `push-texts.js`, MG/FR/EN). **Boutons** (liste fermée
  `ACTIONS`) : SOS « Appeler Rasoa » et « J'arrive », message « Marquer comme vu » et « Appeler » ; ils **ouvrent l'app**, jamais
  d'appel ni d'écriture en arrière-plan (le jeton d'accès natif ne vit que dans l'app ; un renouvellement natif croisé avec
  celui de l'écran ferait voir un rejeu au serveur, cf. NAR-180) ; aucun numéro dans la notification, l'app le relit par l'API.
  SOS : `/espace/sos/:id?action=call` (composeur ouvert dès le numéro de l'enfant connu) ou `?action=coming`
  (`POST /api/sos/:id/coming` à l'ouverture si l'alerte est en cours et sans « J'arrive » ni prise en charge de ce membre) ;
  paramètre retiré ensuite (rechargement : rien de rejoué). Message : `markRead` (`POST /api/messages/:id/read`, `data.id` =
  le message) ou appel de l'enfant (`data.child`, ajouté aux notifications `message`), puis le journal. Écran : `intentForPush`
  (`src/lib/pushRoute.ts`, iOS `actionId`, Android `data.action`), `src/lib/dial.ts` (E.164 seulement). **Android** : Android
  affiche seul une notification FCM ordinaire (ni boutons ni version publique) ; la coque parent remplace le service du
  greffon (`ParentMessagingService.kt`, manifeste `src/parent`, comme `EnfantMessagingService`) et construit la notification
  (`ParentNotification.kt`, règle pure testée sur la JVM : type, uuid, canal, boutons du type seulement), app au premier plan :
  bannière de l'écran comme avant. Elle le déclare (`AkaikyAlerts.nativeDisplay`) avec son jeton : `nativeDisplay: true` de
  `PUT /api/push/token` (compte seulement ; refusé par la route du téléphone), `push_tokens.native_display`
  (`041_push_native_display.sql`, Android seulement) ; ce jeton reçoit un message « data » de priorité haute (textes traduits,
  canal, étiquette `sos-<id>`, `lock_title`/`lock_body`, `a_<bouton>`) ; coque antérieure : notification ordinaire. Bouton
  touché : intent vers `MainActivity` avec `action` (greffon Firebase → `notificationActionPerformed`), notification retirée par
  `AlertsPlugin.handleOnNewIntent`. **iOS** : `aps.category` (`AKAIKY_SOS`, `AKAIKY_MESSAGE`, `AKAIKY_ALERT`), catégories
  enregistrées au lancement (`NotificationCategories`, `AppDelegate.swift`) avec `hiddenPreviewsBodyPlaceholder` « Alerte
  importante », boutons `.foreground` à libellés fixes (« Appeler », iOS n'accepte pas un prénom par notification), textes dans
  la langue de l'app (`AkaikyAlerts.setNotificationTexts`, greffon iOS enregistré par `AppViewController`) ; Swift non compilé
  sur ce poste (Xcode 15.3 < 16.3 exigé par Firebase), à vérifier au premier build iOS. Batterie : « Batterie faible chez Rasoa ».
  Tests : `server/test/push.test.js`, `src/lib/pushRoute.test.ts`, `ParentNotificationTest.kt`, `tests/e2e/sos-alert.spec.ts`.
  Nouvelle coque parent (Android et iOS) ; serveur avant l'OTA parent.
- **SOS au journal (NAR-252, 30/11/2026)** : `GET /api/children/:id/journal` rend chaque alerte `sos_alerts` de l'enfant
  (`kind: 'sos'`, heure de début, `status`, `handledBy` = nom du membre actuel qui l'a prise en charge, `handledAt`), filtre
  `kind=sos` (et `all`), nombre du jour `sos` (alertes non annulées, jour de Madagascar). **Aucune position.** Ligne « SOS » et
  son issue (pris en charge par…, annulé par l'enfant, sans prise en charge), toute la ligne ouvre `/espace/sos/:id` ; « SOS »
  en tête des choix du filtre ; « Aujourd'hui · 1 SOS, … » sur la carte de l'enfant dès un SOS. OTA parent.
  **Filtre du journal (02/12/2026)** : les tuiles (NAR-175) sont retirées. Sous le titre, deux boutons à parts égales :
  le jour (calendrier natif, sans flèches précédent / suivant) et le filtre, qui ouvre une feuille du bas (Tout, SOS, Appels,
  Bloqués, Messages, Sorties du verrou, avec le nombre du jour affiché ; « Tout » : le total ; bloqués et SOS en rouge dès 1,
  et un point rouge sur le bouton). OTA parent.
  **Journal plus vivant (NAR-290, 11/12/2026)** : maquette « Journal plus vivant » (PDF, 4 pages). Haut fixe au défilement (date,
  titre, enfant avec l'état du téléphone, carte semaine 7 jours + feuille « Choisir une date ») ; bandeau « N SOS ce jour-là »
  et « Activité de la journée » (barres par heure, 6 h–21 h, part des SOS en rouge) qui défilent ; « Chronologie » et « Filtrer »
  calés sous la semaine ; lignes par moment (nuit, matin, après-midi, soir dès 17 h). Feuille « Tous les filtres » (recherche,
  trois groupes). Journée vide : « Journée calme », état du téléphone, « Dernière journée active ». Serveur :
  `GET /api/children/:id/journal/days?from&to` (tout membre, 62 jours au plus, jours avec activité et `sos`, aucun détail ; autre
  famille 404) et `hours` (par heure de Madagascar, toutes pages) dans la réponse `counts=1` du journal. Écart : filtre « Batterie
  faible » absent (les alertes du téléphone ne sont pas au journal). OTA parent après le serveur.
  **Comptes d'usage (NAR-299, 11/12/2026)** : `GET /api/children/:id/usage` (`server/src/routes/journal.js`, tout membre, autre
  famille ou inconnu 404, aucun paramètre sinon 400) : sur 7 jours glissants, messages par emplacement et appels (passés et reçus)
  par contact de la liste de l'enfant avec l'heure du dernier ; sur 12 jours de Madagascar, les jours où le téléphone s'est
  manifesté (appel, appel bloqué, sortie du verrou, message, SOS). Nombres et identifiants de contact seulement : ni nom, ni
  numéro, ni texte, ni position ; aucune table ni migration (journal déjà gardé 90 jours). Écrans : « Cette semaine » (messages
  rapides), « N appels / 7 j » (fiche contact). Tests : `server/test/journal.test.js`. Serveur puis OTA parent.
- **Applications autorisées (NAR-143, 19/11/2026)** : inventaire envoyé par le téléphone (`PUT /api/device/apps`,
  paquet, nom, icône PNG 48 px ≤ 4 Ko ; aucune donnée d'usage ; envoyé quand son empreinte change), 4 applications au
  plus choisies par un `owner`/`manager` parmi l'inventaire de l'enfant, reçues dans `allowedApps` de `/api/device/config`.
  **Liste protégée unique** `server/src/protected-apps.json` (comparée par `AppsPolicyTest.kt` à `AppsPolicy.kt`) : l'app
  elle-même (`mg.nosytech.akaiky*`), `neverHide` (appels, Telecom, SMS du SOS, contacts, interface système, réglages ouverts
  pendant une sortie, lanceurs, claviers, installation, services Google, WebView, Bien-être numérique : les
  Réglages lisent son fournisseur au démarrage, caché ils plantent et l'accueil boucle, NAR-246) et `browsers` (**navigateurs bloqués en
  v1**, Google Search compris) ; le natif y ajoute à l'exécution composeur et SMS par défaut, claviers activés, fournisseur
  WebView (Chrome sur Android 8/9 : jamais caché), lanceurs et tout ce qui ouvre un lien http(s), applications cachées ou
  désactivées comprises ; tout navigateur vu un jour est gardé (préférences du verrou) et part marqué `browser: true` dans
  l'inventaire : le serveur ne le montre pas et refuse de l'autoriser (`protected_app`) s'il est marqué par un téléphone non
  révoqué de l'enfant. Protégé = jamais montré au parent ni autorisable. **Cache** (`setApplicationHidden`, Device Owner, téléphone armé seulement) : toute application
  lançable non autorisée hors `neverHide` (navigateurs compris), découvertes au choix d'une liste et à l'armement ; les
  applications cachées restent listées (le parent peut les autoriser) ; toutes rendues à la libération (`disarm`, sur un fil
  à part). Cacher et tout rendre sous un même verrou, « armé » relu avant chaque application cachée. Une recherche de
  protection en échec (composeur, SMS, claviers, lanceur, WebView) : rien n'est caché à ce passage, noté au journal.
  Session perdue ou remplacée : liste native vidée (`applyAllowedApps([])`, liste autorisée oubliée aussi tout de suite
  au `disarm`, avant la file de libération). Lock task = liste de base ∪ autorisées, **base seule pendant une plage
  « école »** (app et composeur toujours ; relu par `enforce` à la reprise, aux plages reçues par `setAllowed`, à chaque
  `launchApp` refusé et `bringToFront`, et par `refresh()` au début et à la fin de plage vus par l'écran) (Réglages et
  SMS jamais dedans : `neverHide` ≠ lock task) ; `launchApp` n'ouvre qu'une application autorisée, et aucune pendant une
  plage ; pendant la plage, tant que l'app n'est pas devant, l'écran demande `bringToFront()` à chaque tour de son
  minuteur de 60 s jusqu'à `brought: true` (natif : armé, verrouillé, plage active, pas d'appel en cours ;
  `src/lib/schoolFront.ts`). Ce minuteur n'est pas arrêté en arrière-plan, mais il vit dans la WebView : Android peut
  la ralentir ou la suspendre, aucun tour n'est garanti avant la reprise. Liste, cacher et armement sur le fil propre
  d'`AllowedApps` (jamais le fil partagé des plugins : SOS, appels). Autorisée devenue protégée : `blocked: true` dans
  `GET /api/children/:id/apps`, « bloquée » sur la carte, retirable ; refus nommant le paquet (`package`), écartée de la
  rangée de l'écran. Limites : `HANDOFF.md`. Nouvelle coque enfant.
- **OTA, une app un canal (NAR-162, 20/11/2026)** : bundle web commun, publié une fois par app avec sa
  cible `target: { app, channel, minNativeBuild }` ; canaux `parent`/`parent-*` et `enfant`/`enfant-*` ;
  coque minimale comparée au `versionCode` de l'app visée (échelles indépendantes). L'app se reconnaît par sa
  coque, jamais par le bundle : `OtaIdentityTask` (`android/app/build.gradle`) écrit dans les assets de chaque
  variante `CapacitorUpdater.appId` = `applicationId`, `defaultChannel` = variante, canal et identifiant non
  modifiables par le JavaScript ; iOS (parent) par `capacitor.config.ts`. Statistiques Capgo coupées
  (`statsUrl: ''`). Écran : `otaVerdict` (`src/lib/otaTarget.ts`) refuse toute cible d'une autre app, d'un
  autre canal, mal formée ou au-dessus de la coque ; le serveur OTA (pas encore construit, ni Capgo Cloud)
  fera le même tri (`tests/fixtures/ota-target-cases.json`, aussi lu par `OtaIdentityTest.kt`).
  Procédure : `docs/MOBILE.md`. Nouvelle coque parent et enfant.
- **Serveur OTA auto-hébergé (NAR-189, 20/11/2026)** : dans l'API, au format du greffon 8.54 :
  `POST /api/ota/latest` (`updateUrl`), `PUT /api/ota/channel` (`channelUrl`, toujours un canal de l'app de
  `app_id`), `GET /api/ota/bundles/:id` (zip). Publiques, lecture seule, hors session et hors CSRF (appel natif
  sans origine). Corps du greffon validé champ par champ, inconnu → 400 (pas de mise à jour) : la liste suit la
  version du greffon, donc la coque. Même règle que `otaVerdict` (`server/src/ota.js`, testée sur les cas
  partagés). Zips en `bytea` dans `ota_bundles` (10 Mo au plus, ~270 Ko aujourd'hui) plutôt que sur disque :
  l'image ne garde aucun état et une publication ne redéploie rien. Publication par `server/bin/ota-publish.js`
  (compte propriétaire, à la main). Limites `OTA_RATE_LIMIT`, `OTA_DOWNLOAD_RATE_LIMIT`. Visé par les coques
  depuis NAR-190 (ci-dessous) ; pas de signature de bundle (SHA-256 + https).
- **Coques sur le serveur OTA Akaiky (NAR-190, 24/11/2026)** : `capacitor.config.ts` calcule `updateUrl` =
  `<origine>/api/ota/latest` et `channelUrl` = `<origine>/api/ota/channel` depuis la même origine que l'API du bundle
  (`VITE_API_ORIGIN`, variable d'environnement puis `.env.production.local`, `.env.production`, `.env.local`, `.env`,
  sinon l'adresse provisoire) ; `allowModifyUrl`, `persistModifyUrl`, `allowPreview`, `allowHttpsToHttpRedirect` à
  false, `statsUrl` vide, `httpsOnly` en https. `OtaIdentityTask` (Android) les réécrit et fait échouer le build si les
  deux adresses n'ont pas la même origine ni les chemins du serveur, visent Capgo, ou si cette origine n'est pas l'API
  compilée dans le bundle embarqué ; release : https, et avant l'empaquetage (`otaReleaseGuard<Variante>`) jamais
  l'adresse provisoire `.invalid` ni un nom réservé (**une release exige donc le domaine de production** ; les tests JVM release passent
  sans) ; debug : https ou `http://127.0.0.1:<port>` (essai par `adb reverse`). Origine canonique exigée (minuscules,
  sans port par défaut ni « / »). `vite build`
  refuse un bundle dont l'API diffère de l'origine des coques. iOS : valeurs de `capacitor.config.ts`, sans contrôle au
  build Xcode. Runtime : aucune requête vers un hôte `.invalid`. Tests : `OtaIdentityTest.kt`, `otaUpdate.test.ts`,
  chemins partagés `tests/fixtures/ota-target-cases.json` (`server`). Nouvelle coque parent et enfant.
- **Fond de carte (NAR-205, 26/11/2026)** : **auto-hébergé**, décision utilisateur (option OpenStreetMap). Extrait PMTiles
  de Madagascar (Protomaps, zoom 14, 291 Mo mesurés ; 13 : 147 Mo, 15 : 607 Mo) sur un volume, `MAP_TILES_FILE`, servi par
  `GET /api/map/tiles.pmtiles` (un intervalle `Range` par requête, 206/416, ETag fort taille + empreinte des 16 premiers Kio (le même sur chaque instance), un seul descripteur par requête, `private, no-cache` : chaque morceau gardé revalidé, 304 sans contenu, Range compris ; un fichier remplacé n'est jamais mélangé avec l'ancien, NAR-346 ; polices `private, max-age=86400` ; CORS natif
  avec `range`), polices `GET /api/map/fonts/<dossier>/<plage>.pbf` (`server/map/fonts`, Noto Sans latines, OFL ; noms sans
  espace, réécrits par l'app) ; publiques, hors limite globale de l'API (1200/min par IP). App : MapLibre GL JS **6.18.0**
  (la 5.x a un avis critique non corrigé ; la 6 exige WebGL2), `pmtiles` 4.5.0, `@protomaps/basemaps` 5.7.2 (style clair,
  sans sprite), chargés par import dynamique (`src/lib/mapEngine.ts`, ~300 Ko gzip + worker ~150 Ko, servi en `.js` par
  notre origine : CSP inchangée). `MapView.vue` : pastille de l'enfant, cercle de précision, attribution « © OpenStreetMap »
  toujours visible ; sans WebGL2, fichier absent ou délai de 15 s : `unavailable`, position en texte. Écrans : alerte SOS
  (NAR-249) et « Où est … ? » (`LocateView.vue`, `/espace/enfant/:id/position`, tout membre, entrée du menu « ⋯ » de la
  carte de l’enfant, une demande par ouverture, jamais renouvelée seule — « Redemander » sinon —, relue toutes les 3 s). Procédure : `docs/CARTE.md`, NOSYHOST.md § 8.
- **Arrivé sur son téléphone (NAR-311, canvas « Encore plus loin », board B, 11/12/2026)** : `GET /api/device/config` (session
  d'appareil ou jeton « signal de vie », réponse complète ou 304) note sur la ligne du téléphone la version servie,
  `child_devices.config_applied_version` et `config_applied_at` (`040_config_applied.sql`, seulement quand elle avance, une
  écriture manquée ne fait jamais échouer la lecture). « Relue » vaut « appliquée » : l'app enfant applique ce qu'elle relit.
  Seule la relecture de l'écran (session d'appareil) compte, jamais celle du natif (jeton « signal de vie », NAR-328) :
  écran éteint, le parent voit « en attente » jusqu'au rallumage.
  `GET /api/children` rend `configVersion`, `configSentVersion` (réveil parti, NAR-218), `configAppliedVersion` et
  `configAppliedAt` (téléphone actif ; null sans téléphone ou avant sa première relecture). App parent : `src/lib/configSync.ts`
  (règle pure), `src/composables/useConfigSync.ts` (`afterSave(childId, row?)` après chaque enregistrement de contacts,
  messages, plages, applications, code parent, sirène : `GET /api/children` relu toutes les 2 s, 30 s au plus, jusqu'à
  `configAppliedVersion ≥` la version relue juste après l'enregistrement). Pastille « Enregistré · Envoyé · Appliqué »
  (`SyncSteps.vue`, dans la coquille parent, suit l'enregistrement d'écran en écran) ; en tête de Réglages « Tout est à jour
  sur son téléphone · Dernier réglage appliqué à 13:26 », « Envoi au téléphone de … » ou « N changement(s) en attente · il
  s'appliquera dès qu'il se rallume » (N = enregistrements faits sur cet appareil : l'écart des versions compte des lignes, pas
  des changements) ; rien sans téléphone ni version relue. Contact modifié : liseré vert et « Nom modifié à l'instant » 2 min.
  Aucune coque : l'app enfant relit déjà sa configuration. OTA parent après le serveur.
  **Contact enregistré sans Internet (NAR-354, canvas « Akaiky · Pas d'Internet », pages 4-5)** : ajout ou modification
  de la fiche contact en échec réseau (statut 0) gardé **en mémoire seulement** (`src/composables/usePendingWrite.ts`,
  jamais localStorage : nom et numéro d'un contact de mineur), un seul à la fois (un second montre l'erreur habituelle) ;
  pastille « Pas enregistré · pas d'Internet » (`SyncSteps.vue`, première étape « En attente », « Réessayer », « Annuler le
  changement ») ; renvoyé seul à l'événement `online` (aussi s'il revient pendant un essai), toutes les 30 s et au retour au
  premier plan (serveur injoignable sans changement de réseau), et avant tout autre enregistrement de contact du même enfant ;
  oublié au changement de compte ; ajout refusé « numéro déjà pris » au renvoi mais présent dans la liste relue (réponse
  perdue) : compté comme parti ; puis suivi jusqu'à « Appliqué »
  avec « Contact « Papa » envoyé au retour du réseau » ; refus du serveur au renvoi : pastille « … : pas enregistré » et son
  message, rien de rejoué ; app fermée avant le retour du réseau : perdu (la pastille le dit). Ordre et retrait d'un contact :
  erreur habituelle.
- **La semaine de … (NAR-311, board F, 11/12/2026)** : `GET /api/children/:id/week?end=AAAA-MM-JJ` (tout membre, autre famille
  ou inconnu 404, tout autre paramètre ou jour invalide 400 `invalid_week`) : semaine du lundi au dimanche (jour de Madagascar)
  contenant `end`, sans lui celle qui finit le dimanche le plus récent (aujourd'hui si dimanche). Rend des nombres seulement :
  `days` (7, activité = appels, bloqués, sorties du verrou, messages, SOS non annulés ; `sos` à part), `totals` (`calls`,
  `messages`, `sos`, `sosHandled` : alerte prise en charge ou SOS hors ligne `answered`/`handled`, `blocked`, `unlocks`),
  `sosDays`, `busiestDay` (le premier à égalité), `favouriteSlot` (le plus petit à égalité), `unlockMinutes` (sorties
  terminées). Ni position, ni numéro, ni nom, ni texte ; rien de nouveau collecté. App : carte « La semaine de Fy » en tête de
  l'accueil le dimanche dès 18:00 et le lundi jusqu'à midi (heure de Madagascar, `src/lib/weekSummary.ts`), sept barres et une
  phrase ; jamais de notification. Toucher : « Sa semaine » (`/espace/enfant/:id/semaine?end=`, `WeekView.vue`) : tuiles,
  jour le plus actif, bouton préféré (texte du modèle actuel), sorties du verrou, « Voir le journal du jeudi » (dernier jour
  d'un SOS, sinon le jour le plus actif ; journal ouvert sur ce jour par `journalView`). OTA parent après le serveur.
- **Hors connexion** : appels et SOS par SMS sans Internet (natif enfant). L'app
  parent démarre hors ligne et le dit, sans déconnecter. **Connexion sans session vérifiable (NAR-352,
  canvas « Akaiky · Pas d'Internet », 21/12/2026)** : `OfflineCard.vue` sur `AuthView` à la place de la note grise ;
  `offlineKind` (`src/lib/offlineKind.ts`) sépare téléphone sans réseau (`navigator.onLine` faux : carte sombre « Pas
  d'Internet », « Réglages Wi-Fi », « Réessayer », nouvel essai dès l'événement `online`, « Toujours pas de réseau. »
  après un essai manqué) et service muet (statut 0 en ligne, ou 429/5xx quel que soit `onLine` : carte jaune « Akaiky ne
  répond pas », nouvel essai seul après 12 s, 30 s, puis toutes les 60 s, en pause pendant un essai, compte remis à zéro
  par « Réessayer maintenant ») ; carte gardée pendant l'essai ; essais hors du formulaire (son erreur reste, jamais
  pendant un envoi). Même règle sur `InviteView`. Jetons `--dark-card*` (carte et bandeau réseau). « Réglages Wi-Fi » : `AkaikyDevice.openNetworkSettings`
  (panneau « Connexion Internet » sur Android 10+, ouvert pour un résultat : sans appelant il se referme, sinon
  réglages Wi-Fi ; vérifié sur l'émulateur Android 14), affiché seulement si la coque publie la
  méthode (`Capacitor.PluginHeaders`, `src/lib/networkSettings.ts`) : nouvelle coque, absent sur web et iOS.
- **Notifications** : FCM (Android) et APNs (iOS), comptes au nom du client. Alertes
  critiques iOS : autorisation Apple à demander dès le début (délai incertain).
- **Rétention (NAR-153, 19/11/2026)** : fonction `purge_expired()` (`server/src/migrations/016_retention.sql`,
  SECURITY DEFINER, durées fixées dans la base) lancée par `server/src/jobs.js` au démarrage puis
  toutes les heures ; un tour au plus toutes les 20 h, une seule instance (verrou + `job_runs`).
  Journal du téléphone (compté depuis sa réception par le serveur) et messages rapides 90 jours ;
  audit 1 an, IP effacée à 90 jours ; sessions 30 jours après la fin de tout renouvellement (rejeu
  détecté), jetons dès leur expiration. Client dédié (délai de 10 min) ; l'arrêt attend le tour
  en cours. Le rôle applicatif ne fait que l'exécuter (aucun DELETE sur les journaux). Positions 30 jours après réception, demandes de position un jour après leur fin (`030_positions.sql`, NAR-203, C20). Suppression du compte
  et de la famille : immédiate, NAR-177 (C21). Chiffrement des données sensibles en base.
- **Export et consentement (NAR-178, 19/11/2026)** : `GET /api/families/me/export` (`server/src/routes/export.js`),
  `owner`/`manager`, 5 par heure et par compte, audité `family_exported` ; JSON construit champ par champ,
  champs chiffrés ouverts, jamais de hachage, jeton, index aveugle, identifiant de compte, audit ni IP ;
  adresse du seul demandeur. App native (02/12/2026) : fichier écrit dans le cache privé de l'app (`@capacitor/filesystem` 8.1.5, un seul export gardé, le précédent effacé) puis feuille de partage du système (`@capacitor/share` 8.0.3, `src/lib/exportFile.ts`) ; coque antérieure sans ces greffons : renvoi vers la version web. Nouvelle coque parent (greffons aussi dans la coque enfant, inutilisés). Consentement exigé à l'inscription (`consent`) et à l'ajout d'un enfant
  (`parentalConsent`), dates gardées (`018_consent.sql`, comptes antérieurs à NULL). Politique de
  confidentialité : brouillon `docs/confidentialite.md`, à valider avec le client.
- **Notifications push, serveur (NAR-141, 19/11/2026)** : FCM HTTP v1 en direct (Android, et iOS par la
  clé APNs `.p8` déposée dans Firebase), sans intermédiaire ni dépendance (`server/src/push.js` : JWT RS256
  du compte de service signé par `node:crypto`). Comptes Firebase et Apple **au nom du client** ; leur
  création attend l'ordre de l'utilisateur. La clé API Firebase des configurations client
  (`google-services.json`, `GoogleService-Info.plist`) est à **restreindre dans la console Google Cloud**
  (action de l'utilisateur, à faire ou ordonner). `PUSH_PROVIDER` = `fcm`, `none` ou `fake` (défaut hors
  production, refusé en production ; choix explicite exigé en production). Événements : `message` (« Fy a
  envoyé un message », prénom seul), `test`, état du téléphone (NAR-147) ; `config` silencieux (réveil du téléphone : écran au premier plan, et natif depuis NAR-257) ; `locate` silencieux (demande de position, NAR-203).
  **Synchro immédiate (NAR-218, 10/12/2026)** : toute avance de `children.config_version` (déclencheurs : contacts, plages,
  messages rapides, applications, code parent, déverrouillage, sirène, reverrouillage, rôle d'un membre lié, fuseau) met **un**
  réveil `config` (`{ type, id: enfant }`) en file pour chaque téléphone actif de l'enfant : `runConfigWake`
  (`server/src/config-wake.js`), version notifiée gardée dans `children.config_notified_version` (`036_config_wake.sql`,
  initialisée à la version actuelle : le déploiement ne réveille personne), un enfant par transaction courte (ligne
  verrouillée sans attente : deux instances ne réveillent jamais deux fois), un réveil `config` en file, pas encore pris
  par l'envoi et dû sous 30 s suffit, version toujours notée (téléphone au plafond `device:<id>:config`, 30 par heure : ce
  réveil manqué, rattrapé au prochain changement ou à la reprise de l'app, jamais de boucle), un enfant en échec n'arrête
  jamais les suivants ; reverrouillage à distance sur son propre plafond `device:<id>:relock`. Ordre d'un tour : file
  envoyée d'abord (un SOS n'attend jamais les réveils), puis réveils `config`, envoyés aussitôt. Un enfant verrouillé par
  une autre requête au moment du tour attend le tour de 10 s.
  **Envoi sans attendre le tour de 10 s** : déclencheurs `NOTIFY akaiky_push` (ligne mise en file, version avancée), écoutés
  par chaque instance (`listenPush` de `jobs.js`, client dédié hors du pool, keepalive, `SELECT 1` toutes les 60 s ;
  reconnexion après 5 s puis un tour) : réveils `config` puis
  envoi de la file aussitôt (moins de 500 ms mesurés en local, `config` et `message` ; 1,5 s toléré en CI) ; un NOTIFY pendant un tour en
  relance un juste après, jamais deux en parallèle ; le tour de 10 s reste le filet.
  Textes MG/FR/EN côté serveur (`server/src/push-texts.js`), `data` = `{ type, id }`, canal Android `alertes`.
  File `push_outbox` (worker de `jobs.js` toutes les 10 s, tentatives en base, 30 s × 2^n, abandon à 5),
  30 par heure et par compte (tous ses jetons confondus, sous verrou consultatif par compte), 30 par heure
  et par téléphone d'enfant, et 30 de plus pour chacun de ses réveils `locate` (NAR-203), `status`, `config` et `relock`
  (NAR-218). Jeton supprimé seulement sur `UNREGISTERED` ou `INVALID_ARGUMENT` qui nomme
  le jeton ; `SENDER_ID_MISMATCH`, 404 sans `UNREGISTERED`, 401/403 = configuration (nouvelle tentative,
  alarme dans les journaux). `last_seen_at` du jeton rafraîchi par l'activité de sa session (au plus une
  fois par heure).
- **Notifications push, apps (NAR-179, 25/11/2026)** : greffon natif `@capacitor-firebase/messaging` 8.6.0 (jeton FCM
  sur Android et iOS), appelé par son nom (`src/native/firebaseMessaging.ts`, `registerPlugin`) : ni son JavaScript ni le
  SDK web Firebase n'entrent dans le bundle. Sans `google-services.json` / `GoogleService-Info.plist`, les coques démarrent
  et la carte « Notifications » dit « indisponibles » (vérifié sur émulateur Android 16). Jeton envoyé par
  `src/lib/pushRegistration.ts` à la route de la session (parent `PUT /api/push/token`, enfant `PUT /api/device/push/token`),
  renvoyé au rafraîchissement FCM et au changement de langue ; jamais de permission demandée au lancement : carte
  « Notifications » de Mon compte (`NotificationsCard.vue`), explication puis geste, refus = l'app marche sans, texte pour
  réactiver dans les réglages du téléphone, notification de test. Toucher : `src/lib/pushRoute.ts`, liste fermée (`message` →
  journal, état du téléphone et `test` → accueil, tout le reste → accueil, jamais une URL). Premier plan : bannière de
  l'app (`PushBanner.vue`), `presentationOptions: []`. Canal Android `alertes` (importance haute) créé par l'app parent,
  canal par défaut dans le manifeste. iOS : `App.entitlements` (`aps-environment`), jeton APNs transmis par l'AppDelegate ; `GoogleService-Info.plist`
  copié par une étape de build seulement s'il est là (jamais référencé par le projet : un poste sans lui construit
  quand même en Debug), tout autre build iOS et toute archive refusés sans lui.
  App enfant : réveils `locate` et `config` reçus **au premier plan seulement** (un message « data » seul ne réveille pas
  le JavaScript d'une app fermée ; réveil natif écran éteint : ticket à part). Un seul `google-services.json` pour les deux
  variantes (`mg.nosytech.akaiky` et `mg.nosytech.akaiky.enfant` déclarées dans le même projet Firebase). **Comptes
  Firebase et Apple au nom du client** ; leur création attend l'ordre de l'utilisateur ; la clé API des fichiers de
  configuration est à restreindre dans la console Google Cloud (Android : empreinte SHA du keystore et nom de paquet ;
  iOS : identifiant de bundle). Poids : APK de debug parent +1,9 Mo, enfant +2,3 Mo. iOS : Firebase iOS SDK 12 exige
  Xcode 16.3 ou plus (Swift tools 6.1). Nouvelle coque parent et enfant.
- **État du téléphone (NAR-147, 19/11/2026)** : seuils batterie 15 % (ouverture, hors charge) et 20 %
  (fermeture ; la charge seule ne ferme pas), pas de nouvelle alerte batterie moins de 60 min après la
  fermeture de la précédente sur le même téléphone ; silence après 60 min sans signal (veille toutes les
  5 min ; jamais pour un téléphone qui n'a encore rien envoyé), signal toutes les 15 min au premier plan,
  envoyé même si le relevé natif échoue (batterie et charge `null`, réseau et carte SIM `unknown`).
  Push `battery_low`, `sim_absent`, `silent` (prénom seul, `data` = `{ type, id: enfant }`) à l'ouverture
  seulement, jamais à la fermeture. Batterie restée basse pendant la pause de 60 min (NAR-260) : à sa fin, la tâche de
  `jobs.js` (toutes les 5 min, `runBatteryWatch`) ouvre l'alerte d'après le dernier relevé (< 15 %, hors charge, reçu depuis
  moins de 20 min : au-delà, le téléphone a pu être branché sans rien envoyer), sans attendre un nouveau signal. **Alerte « silence » inactive tant que NAR-180 n'est pas livré** :
  seuls les téléphones dont un signal a porté `background: true` (`child_devices.background_status`, qui ne
  repasse jamais à faux par un signal ; seul un réappairage, nouvelle ligne, repart à faux) sont surveillés ; l'app JS au premier plan ne l'envoie pas (faux), pour éviter une fausse alerte à
  chaque fois que l'enfant quitte l'app. Elle s'active quand le signal natif en arrière-plan de NAR-180
  envoie `background: true`. Surveillance en arrière-plan et état réel de la carte SIM : natif, NAR-180
  (nouvelle coque), livrés.
- **État du téléphone demandé par un parent (02/12/2026)** : « Actualiser » sur la ligne d'état de la carte de l'enfant
  (`PhoneStatus.vue`). `POST /api/children/:id/status/refresh` (tout membre, aucun champ, autre famille 404, 6 par 10 min par
  membre et par enfant, non audité) met en file un réveil silencieux `status` (`data` = `{ type, id: enfant }`, plafond propre
  `device:<id>:status`, abandonné après 2 min, pas de second réveil d'un téléphone en moins de 20 s ; `035_status_wake.sql`)
  pour chaque téléphone actif, et rend `requestedAt` (heure du serveur). Le téléphone envoie aussitôt son signal : écran au
  premier plan (`heartbeat.tick(…, { force: true })`) ou natif quand l'app n'est pas au premier plan (`BackgroundStatus.requestNow` :
  tâche immédiate, jeton « signal de vie », jamais d'envoi sur le fil du push ; nouvelle coque enfant). Un réveil récent
  réutilisé rend son heure (`requestedAt`) ; `pending` 0 (aucun téléphone joignable) : « ne peut pas être joint » sans attendre. Le parent relit l'état toutes les 3 s, 30 s au plus,
  jusqu'à un relevé postérieur à `requestedAt`, sinon « le téléphone n'a pas répondu ». Signal : 10 par 5 min (au lieu de 5).
- **États et réussites (NAR-311, 11/12/2026, canvas « Encore plus loin », boards A et G)** : parent sans Internet
  (`src/lib/netOnline.ts`, `navigator.onLine`) : la carte de l'enfant garde ses infos, grisées et datées (« En ligne à 13:20 ·
  non vérifié depuis », plage « prévue jusqu'à », « Sa journée · en attente »), « Appeler » reste vert et dit que l'appel passe
  sans Internet, « Où est … ? » masqué ; le bandeau « Pas d'Internet » est celui de la coquille (autre branche). Téléphone muet
  (alerte `silent`) : avatar gris, « Muet depuis 1 h · vu à 12:15 », encadré « Ce qu'on savait à 12:15 » (batterie, réseau),
  « Appeler » et « Dernière position », et **« Me prévenir quand il revient »** : `PUT|DELETE /api/children/:id/back-online`
  (tout membre, aucun champ ni paramètre, autre famille 404, 20 par heure par membre et par enfant, 429
  `back_online_rate_limited`, non audité), demande à usage unique de CE membre (`back_online_watches`,
  `042_back_online.sql`), lue dans `backOnlineWatch` de `GET /api/children/:id/status` ; le signal suivant d'un téléphone actif
  de l'enfant (`applyHeartbeat`, jeton « signal de vie » compris) consomme toutes les demandes de l'enfant et met en file une
  notification `back_online` (« Le téléphone de Fy répond à nouveau », prénom seul, `data` = `{ type, id: enfant }`, ouvre
  l'accueil) pour chaque demandeur encore membre, lui seul (`notifyMember`, plafond de son compte) ; demande de plus de 7 jours
  effacée sans notification. Chargement de l'accueil (téléphone) : formes grises à la taille des cartes (`HomeSkeleton.vue`).
  Téléphone tout juste relié : écran de réussite (`PairedSuccess.vue`, « Encore N choses » : contacts, code parent, horaires,
  cochés si faits, « Commencer » ouvre le premier qui reste). Pages vides : contacts (« Commencez par la famille » : membres et
  rôle, « Ajouter » préremplit nom et membre lié par `?name=&member=`, le numéro reste à saisir ; « Ou un autre numéro »),
  plages (« L'école commence à quelle heure ? » 07:00 / 07:30 / 08:00 → plage École lun–ven jusqu'à 16:00 préremplie),
  applications (trois suggestions de l'inventaire). Accueil ordinateur (`DesktopHome`) inchangé. OTA parent après le serveur.
- **État détaillé du téléphone (NAR-313, 11/12/2026, décisions utilisateur)** : « Son téléphone » (`LinkedPhone.vue`,
  `PhoneTiles.vue`, `PhoneToday.vue`, règles `src/lib/phoneState.ts`). Le signal (`POST /api/device/heartbeat`) accepte en plus,
  tous facultatifs (absent = coque antérieure, la valeur gardée ne change pas ; null = indisponible, effacée ; versions jamais
  effacées) : `chargingSource` (`ac`/`usb`/`wireless`), `batteryFull`, `wifiQuality` (`good` ≥ -60 dBm, `fair` ≥ -70, `weak`),
  `carrier` (nom de l'opérateur, nettoyé, 40 caractères), `mobileGen` (2G–5G), `signalBars` (0–4), `ringerMode`
  (`normal`/`vibrate`/`silent`), `airplaneMode`, `storageFreeBytes`/`storageTotalBytes` (stockage interne, ≤ 2^50, libre ≤ total),
  `powerSaver`, `locationEnabled`, `appVersion`, `osVersion` ; tout autre champ → 400. **Jamais le nom du Wi-Fi** (aucune
  permission de localisation demandée : RSSI par `NetworkCapabilities.signalStrength`, Android 8–9 par `WifiInfo.rssi` avec
  `ACCESS_WIFI_STATE`) ; **jamais de taille par application** (stockage libre et total seulement, aucune donnée d'usage).
  Natif (`DeviceSignals.details`, règles pures `PhoneDetailsPolicy.kt`) pour l'écran (`AkaikyDevice.getStatus`) et le signal en
  arrière-plan. **Envoi immédiat à chaque changement** (sonnerie, mode avion, Wi-Fi connecté ou non, chargeur, économie de
  batterie, localisation) : récepteurs à l'exécution sur le contexte de l'application (`RINGER_MODE_CHANGED`,
  `AIRPLANE_MODE`, `POWER_CONNECTED`/`DISCONNECTED`, `POWER_SAVE_MODE_CHANGED`, `PROVIDERS_CHANGED`, `MODE_CHANGED`) et réseau
  par défaut gagné ou perdu (`registerDefaultNetworkCallback`), règle `BackgroundStatusPolicy.stateEvent` (inconnu jamais
  comparé ; même changement, même sens, en moins de 2 min : pas de nouvel envoi immédiat) ; l'écran fait de même à son tour
  d'une minute (`heartbeatDue`). Qualité du Wi-Fi, barres, stockage, opérateur : avec le relevé, sans envoi immédiat. Signal :
  20 par 5 min (au lieu de 10). Serveur (`043_phone_state.sql`) : colonnes de `child_devices`, `airplane_since` (heure du
  serveur où le mode avion est vu actif, effacée à sa sortie) ; événements `device_status_events` déduits en comparant le signal
  au précédent (ligne verrouillée ; valeur inconnue jamais un changement) : `plugged` (source), `unplugged`, `battery_low` (passage
  sous 15 % hors charge, pourcentage), `wifi_lost`/`wifi_back` (durée de la coupure si perdu dans les 24 h), `sim_removed`/`sim_back`
  (opérateur), `airplane_on`/`off`, `silent_on`/`off`, `gap` (plus de 20 min depuis le signal précédent, téléphone surveillé en
  arrière-plan seulement), et un repère `seen` par téléphone et par jour de Madagascar. Routes (tout membre, autre famille 404) :
  `GET /api/children/:id/status` (relevés détaillés par téléphone, `airplaneSince`, versions), `GET /api/children/:id/phone-events`
  (`day` = `today` ou AAAA-MM-JJ des 30 derniers jours, sinon 400 ; jour de Madagascar, plus récents d'abord, 50 au plus, jamais
  `seen`), `GET /api/children/:id/phone-days` (aucun paramètre ; 12 jours : `none` aucun téléphone relié ce jour-là ou jour antérieur au premier repère `seen` gardé de l'enfant (pas d'historique, jamais « muet »), `silent` relié sans aucun signal ce jour-là, `gaps` signal avec au moins un `gap` ou une alerte « silence », sinon `reachable` ; revue du 12/12/2026). Purge à 30 jours. Écran :
  six tuiles (batterie pleine / en charge / normale / faible ; Wi-Fi et qualité, « Wi-Fi coupé · Données mobiles » si le dernier
  mouvement du jour est une perte, aucun réseau ; opérateur, génération et barres, « SIM retirée · Depuis » ; sonnerie ; mode
  avion, « Avion + Wi-Fi » ; stockage : « Presque plein » sous 1 Go, « Stockage plein » sous 300 Mo, avec barre), carte du haut
  « Mode avion depuis … » (rouge) ou « En ligne, mode avion » (ambre), « À régler sur son téléphone » (économie de batterie,
  localisation coupée), carte « Stockage plein » (sans applications), « Aujourd'hui », « Toujours joignable ? » sur trois niveaux,
  pied « App v… · Android … · mis à jour il y a … ». **Tuiles anormales en tête (NAR-329)** : rouges puis
  ambres en pleine taille (une ou deux : toute la largeur), le reste sur une ligne compacte « Rien à signaler » (« Le reste va bien »
  s'il y a une anomalie ; « Dernier relevé », neutre, si le téléphone ne répond pas, SOS, parent hors ligne ou relevés tous
  inconnus : valeurs courtes, « Voir le détail » rend les tuiles, état non gardé ; `splitTiles` de `phoneState.ts`),
  mêmes règles en protection complète et partielle. Coque antérieure : trois tuiles comme avant ; serveur antérieur : jours actifs
  comme avant. Limite : en mode avion sans Wi-Fi, le signal ne part qu'au retour d'un réseau (le relevé le plus récent remplace
  l'attente) : « Mode avion depuis » n'apparaît que si un signal est parti en mode avion. Livraison : **serveur d'abord**,
  **nouvelle coque enfant** (récepteurs, `ACCESS_WIFI_STATE`), OTA parent et enfant.
- **Mode simple, serveur (NAR-316, tranche B de NAR-314, 16/12/2026)** : téléphone protégé sans Device Owner.
  `child_devices.protection` (`full` par défaut, `partial` envoyé par le relevé `protection`) et `presence_at` (heure du
  serveur du dernier signe de vie, ne recule jamais). `POST /api/device/ping` (aucun corps, session d'appareil ou jeton
  « signal de vie », 4 par minute, 204) : **aucune écriture en base**, ni « vu à » ni verrou de ligne ; table en mémoire
  écrite par lots toutes les 60 s en une requête (`server/src/presence.js`), qui ferme aussi les alertes « injoignable »
  ouvertes avant le ping (lot immédiat pour un téléphone que l'instance a alerté) et déclenche « Me prévenir quand il
  revient ». Tout relevé complet est aussi un signe de vie et ferme l'alerte. Veille `runPresenceWatch` (jobs.js, toutes
  les 30 s, verrou consultatif) : téléphone `partial` actif muet depuis 2 min → alerte `unreachable` de `device_alerts`,
  notification `unreachable` (« ne répond plus · Aucun signal depuis 2 minutes ») ou `unreachable_battery` (batterie ≤ 3 %
  au dernier relevé : « Batterie vide probable », jamais de pourcentage) ; jamais un téléphone `full` ; aucune alerte avant
  un lot complet après le démarrage. `POST /api/device/escape` `{ kind }` (liste fermée de 10 types, 30 par heure) :
  noté dans `device_escape_events`, notification `escape_<kind>` aussitôt (< 500 ms en file), une par type et par
  téléphone en 5 min. Notifications ordinaires (canal `alertes`, privées sur l'écran verrouillé), **hors de
  `NATIVE_EVENTS`** : une coque parent installée qui ne connaît pas ces types les jetterait ; prénom seul, plafond
  horaire à part (`:escape`). Présence datée à l'horloge de la base (âge du ping), veille prête un lot complet après le
  lancement des tâches (pas après la construction de l'app). Écarts avec le ticket : pas de `presence_alerted_at`
  (l'alerte ouverte de `device_alerts` en tient lieu) ; pas d'ajout à `NATIVE_EVENTS`/`VISIBLE`. Limite multi-instances : `HANDOFF.md`. Serveur d'abord, puis
  coque enfant (NAR-319) et OTA parent (NAR-318).
- **Mode simple, parent (NAR-318, tranche E de NAR-314, 16/12/2026)** : canvas boards 5, 6, 7, 8 et D. Serveur :
  `GET /api/children/:id/status` rend par téléphone `protection` (`full`/`partial`) et `escapesToday` (sorties du jour de
  Madagascar : contournements hors `power_menu`, tentative que la garde referme) ; `GET /api/children/:id/phone-events` rend en plus `escapes` (`[{ kind, at }]`, même jour, plus
  récents d'abord, 50 au plus, type et heure seuls ; tableau à part pour qu'un écran antérieur les ignore ; tout membre,
  autre famille 404). Aucune migration. App : bande ambre « Protection partielle » (+ « N sorties » s'il y en a) sur la
  carte de l'accueil et l'accueil ordinateur (`PhoneStatus.vue`, lien vers « Son téléphone » pour les gestionnaires,
  texte seul pour un contact), pastille « Protection partielle · mode simple » dans la carte du haut de « Son téléphone »
  (`LinkedPhone.vue`) et sur l'écran de réussite (`PairedSuccess.vue`) ; jamais pour un téléphone `full` ni d'un serveur
  antérieur (champ absent). « Ce que ce mode ne bloque pas » (applications cachées, réglages, mode sans échec,
  désinstallation) et « Passer en protection complète » (« Réinitialise le téléphone · environ 15 min ») qui ouvre le
  parcours existant réinitialisation + QR à l'étape 1 ; sur l'écran de réussite, encadré secondaire « Pour tout bloquer ».
  « Aujourd'hui » (`PhoneToday.vue`) mêle les contournements aux événements à leur heure, rouge une sortie, orange le
  menu d'arrêt (`escapeTone`), et le nombre de sorties (rouges) en tête. Alerte `unreachable` = « ne répond plus » partout
  (`hasSilentAlert` : pastille, ordre des cartes, `phoneState`, bandeau de `PhoneStatus` ; `phone-days` : « quelques
  coupures » comme `silent`). Toucher `unreachable`,
  `unreachable_battery` ou `escape_<type>` (liste fermée `ESCAPE_PUSH_KINDS` de `src/lib/pushRoute.ts`, = `ESCAPE_KINDS`)
  ouvre « Son téléphone » de l'enfant (`id` uuid, sinon l'accueil ; un contact y est renvoyé à l'accueil). Écarts : pas de
  durée des sorties (« 3 sorties · 9 min ») ni de « réépinglée à » (le téléphone n'envoie pas le retour), pas de tuile
  « Épinglée depuis », pas de boutons sur ces notifications (hors `NATIVE_EVENTS`, NAR-316). Tests :
  `server/test/escape.test.js`, `src/lib/pushRoute.test.ts`, `tests/e2e/simple-mode.spec.ts`. Serveur puis OTA parent.
- **Mode simple, téléphone (NAR-317, tranche C de NAR-314, 16/12/2026)** : verrou sans Device Owner, règles de l'essai
  NAR-315 (`docs/MODE-SIMPLE.md`). `KioskPolicy.Mode` : `FULL` (Device Owner, règles inchangées) ou `PARTIAL` ; écran :
  `mode` de `AkaikyKiosk.status`. **Épinglage** : `startLockTask()` sans liste ni restriction `UserManager` ; la garde touche
  elle-même « OK » de la boîte « Épingler l'application ? » (`com.android.systemui:id/screen_pinning_ok_button`, repli sur
  le texte dans une boîte qui parle d'épinglage, seulement dans les 5 s qui suivent un épinglage demandé par l'app ;
  `canRetrieveWindowContent` et `flagRetrieveInteractiveWindows`). Règle pure `KioskPolicy.partialPin` : sortie du parent,
  appel (sonnerie comprise) ou sortie pour appel → désépinglée ; SOS en cours → rien d'imposé ni de ré-épinglage ; sinon,
  verrou voulu → épinglée. Relue toutes les 200 ms par la garde (essais espacés de 4 s : chaque essai recrée la boîte de confirmation), à chaque reprise de l'app et à
  chaque changement d'état des appels (`KioskPlugin`, sans la garde). **Appels** : jamais `ACTION_CALL` épinglée ;
  `Kiosk.exitForCall` note une sortie (`CALL` 30 s, `EMERGENCY` 2 min, horloge monotone et démarrage ; un appel vu en
  cours consomme la sortie `CALL`, celle des secours tient ses 2 min), désépingle par l'activité (un service n'a pas `stopLockTask`, `SosService` passe par elle), puis
  appel par `TelecomManager.placeCall` (filtre des sorties compris) ou composeur des secours 300 ms après. **Garde**
  (`GuardPolicy.partialAction`) : jamais l'app, l'écran d'appel, le composeur d'urgence ni le rappel d'urgence (noms
  exacts) ; referme (retour arrière) menu d'arrêt (classe « globalactions »), « mode sans échec » (`android.app.AlertDialog`
  du paquet `android`, 5 s après un menu d'arrêt ou par son texte), Réglages, Play Store, installateurs et désinstallation,
  réglages d'appel ; désépinglée, tout autre écran ramène l'app (accueil d'un autre lanceur, composeur ordinaire,
  « Ajouter un appel ») sauf le composeur pendant la sortie des secours et, pendant un appel, toute fenêtre du composeur
  qui n'est pas une activité (sonnerie en surimpression) ; interface système, Android et téléphonie laissés. Boîte
  d'épinglage trouvée en parcourant l'arbre de la fenêtre (`findAccessibilityNodeInfosBy*` n'y trouve rien sur Android 14).
  Vérifié sur l'émulateur Android 14 sans Device Owner : épinglé en ~3 s sans toucher, réépinglé ~1,3 s après une sortie,
  menu d'arrêt refermé, appel sortant et entrant désépinglés puis réépinglés après raccrochage. Rien pendant la sortie du parent (15 min, code parent, refermée par l'alarme et la règle). **Administrateur
  d'appareil** (ancien mode, même receveur) : activé par l'assistant, désinstallation directe refusée,
  `onDisableRequested` avertit. **Assistant « Protéger ce téléphone »** (`ProtectPhone.vue`, `src/lib/lockGuard.ts`,
  maquette 02) : accueil par défaut (rôle `HOME` sur 10+), accessibilité, administrateur, permissions (appels, SMS, position
  « toujours », notifications), « Paramètres restreints » (13+, juste après la garde, proposé après un essai de la garde resté sans effet :
  Android ne montre ce choix qu'après cet essai), batterie, rôles d'appel ; liste toujours affichée, « Comment faire ? » par
  étape (ouvert d'office pour la prochaine) ; « position toujours » demandée directement (Android 10+ : page Position de
  l'app ; refus répété sans rien montrer : page de l'app) ;
  chaque étape relue sur le téléphone (`AkaikyKiosk.protection`) et ouverte par `openProtectionStep`, téléphone ouvert
  seulement ; épinglage en un appui (`AkaikyKiosk.pin`, armé seulement s'il tient dans les 10 s ; exige le seul code
  parent connu, étapes manquantes signalées sans bloquer (décision utilisateur du 17/12/2026) ; en mode simple le verrou ne s'arme jamais seul, `arm` n'y fait rien ; depuis la
  sortie du parent, il la referme ; « OK » touché après les 10 s : défait par la garde ; « Libérer » retire aussi
  l'administrateur d'appareil) ; épinglage coupé ou en échec :
  message, `openPinningSettings`, guide manuel. Accueil : badge « Protection partielle », carte « Protection en pause »
  pendant la sortie (maquettes 03, 04). Pas d'applications autorisées en mode simple. Contournements (`unpinned`,
  `guard_off`, `admin_off`, `power_menu`, `safe_mode_attempt`) passés à `ProtectionEvents.report` (journal, et envoi au
  serveur par NAR-319 via `ProtectionEvents.listener`). Limites : `HANDOFF.md`. Nouvelle coque enfant.
  **Assistant refait (NAR-330, 17/12/2026, maquette « Protéger ce téléphone »)** : anneau « N/7 », une étape mise en avant
  (la prochaine, ou celle touchée : « Étape 5 sur 7 », « Déjà active ») avec son aide numérotée et son bouton, « Ensuite »
  (les autres à faire) et « Déjà actives » repliable. Étapes (`protectionSteps`) : accueil, protection des réglages,
  paramètres restreints (**Android 13+ seulement** : 7 étapes ; 12 et avant : 6), administrateur, permissions (rôles d'appel
  compris), **épinglage** (fait = verrou armé ; proposé en dernier, refusé sans code parent), batterie. Android 13+ : garde et
  paramètres restreints = une carte « 3 temps » (`guardPhases` : essayer, autoriser, activer, cochés d'après l'état relu ;
  l'essai est retenu par l'écran). Permissions ligne par ligne (`perms` de `AkaikyKiosk.protection` : `calls`, `sms`,
  `location` avec « toujours », `notifications` sur 13+ ; `openProtectionStep({ step: 'permissions', group })` ne demande que ce
  groupe ; coque antérieure : « Tout autoriser » seul), plus « Filtrage des appels » (rôles, 10+). Aide de la position selon la
  version (8–9, 10, 11+) et de la batterie (12+ « Non restreinte », 11 et avant « Ne pas optimiser »). Accueil : badge
  « Protégé » (vert) quand tout est fait et le téléphone épinglé, sinon « Protection partielle » ; pendant la sortie du parent,
  carte compacte (NAR-334, maquettes « Version compacte ») : toute la carte ouvre l'assistant ; « Téléphone protégé · Tout
  est actif » (vert, anneau plein « 7/7 ») ou « Protection réduite · N protections coupées » (orange, anneau « 5/7 ») ; total
  6 sur Android 12 et avant (carte « Garde des réglages en pause » retirée, NAR-342 : la barre « Mode parent » le dit déjà ; cartes du téléphone ouvert espacées de 8 px). Nouvelle coque enfant (permissions par groupe), le reste en OTA.
  **« Tout configurer » (NAR-335, 17/12/2026, maquette « Tout configurer en un bouton »)** : vue par défaut de l'assistant
  d'une coque qui le sait (`configureAll: true` de `AkaikyKiosk.protection`, mode simple ; coque antérieure : assistant
  NAR-330 seul). Carte « 1. Protection des réglages » (faite à la main, sinon bouton vers l'étape), puis « Tout le reste,
  d'un coup » : liste des fenêtres qui vont s'ouvrir et du bouton à toucher dans chacune (accueil, administrateur, appels/SMS/
  notifications, position « toujours », filtrage des appels sur 10+, batterie ; réglages faits omis). `AkaikyKiosk.configureAll
  ({ items? })` les ouvre l'une après l'autre depuis le natif (règle pure `ProtectionQueue.kt` : ordre, faits sautés, chaque
  fenêtre une fois par passage, un refus passe au suivant ; position puis « toujours » seulement si accordée), événement
  `protectionProgress` (bandeau « Étape 4 sur 6 · Position », « Touchez … », segments), rend le bilan relu (`items`) et le
  nombre de fenêtres ; refusé verrou posé ; `cancelConfigureAll` à la fermeture. Tout fait et code parent connu : épinglage
  aussitôt, écran « Téléphone protégé » (« 7/7 », durée et touchers estimés par le natif : deux par rôle, une boîte par groupe de permissions, deux pour « toujours » sur 11+, plus le bouton) gardé ouvert par l'accueil
  (`hold`) jusqu'à « Terminer ». Sinon bilan : une carte par réglage (fait, ou refusé en orange avec sa conséquence),
  « Refaire « … » » (ce réglage seul), « Épingler quand même ». **« Épingler maintenant » proposé dès que le code parent est
  connu** (`pinOffer`), dans les deux vues. « Régler étape par étape » : l'assistant NAR-330. **Écran d'accueil accordé alors que
  l'app tourne comme une app ordinaire** : Android en lance une seconde instance dans la tâche d'accueil (vu sur l'émulateur
  Android 14) ; la nouvelle ferme l'ancienne (`KioskPlugin.load`, jamais deux écrans de l'app) et reprend le passage, gardé
  dans les préférences `akaiky.configure` (réglages, touchers, heure de départ ; 10 min au plus ; `configureRun` de
  `protection`, `configureAll({ resume: true })`, assistant rouvert par l'accueil). Nouvelle coque enfant, puis OTA enfant.
  **Correctifs de revue (NAR-337, 17/12/2026)** : « Tout configurer », l'épinglage d'office et « Téléphone protégé » exigent
  la protection des réglages (`guardReady` : garde active, paramètres restreints levés sur 13+ ; bouton grisé, natif refuse
  `guard`) ; « Épingler maintenant » reste au seul code parent. Seconde instance au chargement (`ProtectionQueue.onLoad`) :
  pendant un SOS, la nouvelle se ferme (l'ancienne porte le SOS) ; sinon l'ancienne n'est fermée que pour l'écran d'accueil
  (marqueur posé juste avant sa fenêtre, gardé 10 s après son retour s'il est accordé, ou lancement HOME) ; tout autre lancement
  (toucher de notification) : la nouvelle se ferme. Le marqueur est lu une fois au chargement ; seul lui propose la reprise
  (`configureRun`), sinon `configureAll({ resume })` est refusé (`no_resume`), jamais un passage neuf. La reprise garde les
  fenêtres revenues (`asked`, noté au retour de chacune). L'écoute `sosUpdate` n'est retirée que par l'instance qui l'a posée
  (`SosRun.detach`) et reprise à chaque retour devant. « Refaire » garde heure de départ et touchers (`configureAll({ items,
  startedAt, touches })`). Filtrage listé d'après `filterRoles` (même `isRoleAvailable` que la file). Bandeau selon la
  fenêtre réelle (`touchButtons` : position sur 10, liste des lanceurs avant 10, page de liste de la batterie, `variant`).
  **« Débloquer Android » (NAR-344, 18/12/2026, décision utilisateur)** : la manip en 3 temps (essayer, autoriser, activer)
  est remplacée par un bouton. App installée depuis un fichier (`packageSource` 3) : opération `access_restricted_settings`
  refusée (`deny` sur 14, `default` sur 16), garde et, sur 15+, SEND_SMS refusés ; un seul déblocage lève les deux (vu sur 16).
  Étape `unlock` d'`openProtectionStep` : boîte « Paramètre restreint » ouverte directement
  (`android.settings.SHOW_RESTRICTED_SETTING_DIALOG`, activité exportée de Réglages, extras paquet et uid ; son seul affichage
  fait proposer le menu ; absente : liste Accessibilité, sans marque), puis au retour Infos de l'appli ouverte d'elle-même ; il reste ⋮ ›
  « Autoriser les paramètres restreints » › code du téléphone. **L'app ne peut pas lire cette opération** (`SecurityException`,
  MANAGE_APPOPS, vu sur 14) : `restrictedState` de `AkaikyKiosk.protection` vient de ses marques (`akaiky.unlock`, valables pour
  l'installation en cours : une mise à jour remet l'opération à zéro) : `blocked`, `seen` (boîte montrée), `visited` (page de
  l'app ouverte ensuite), `allowed` (garde active). Règle pure `RestrictedUnlock.kt`. Coque NAR-344 (`queueGuard`) : la garde
  est le premier réglage de « Tout configurer » (`configureAll({ guard: true })`, toujours permis : une app installée sans
  restriction n'a rien à débloquer ; « Akaiky : protection des réglages › interrupteur › Autoriser », « OK » avant 12) ; Android 12 et avant aussi, sans étape `unlock`. Garde
  refusée au bilan (menu pas touché) : « Refaire » rouvre Infos de l'appli puis l'accessibilité. Étape par étape : `unlock`
  (faite seulement garde active ; `visited` garde son bouton) puis `guard` ordinaire (7 étapes sur 13+). Vérifié sur l'émulateur Android 14, APK installé depuis Fichiers : bouton, OK,
  page ouverte seule, ⋮, menu, retour (5 gestes, plus le code sur un vrai téléphone), puis la garde s'active sans boîte et
  « Tout configurer » va jusqu'à « Téléphone protégé ». Coque antérieure : 3 temps inchangés. Nouvelle coque enfant, puis OTA enfant.
  **Retrait de la protection (NAR-347, 18/12/2026, décision utilisateur)** : au bas de « Protéger ce téléphone » (les deux
  vues), carte repliée « Retirer la protection » (`RemoveProtection.vue`), mode simple seulement, téléphone ouvert (sortie du
  parent ou pas encore protégé ; `canRemove`, coque `removable`). Un par un, chaque protection active avec sa conséquence et une
  confirmation (focus sur « Annuler ») : sans geste, épinglage (`Kiosk.unarmPartial` : désarmé, désépinglé, administrateur
  gardé), puis seulement une fois l'épinglage retiré (sinon un téléphone reverrouillé ne serait plus ni ré-épinglé ni surveillé)
  administrateur d'appareil (`removeActiveAdmin`) et protection des réglages (`AkaikyGuardService.disable`, `disableSelf`), relus
  jusqu'à leur retrait effectif (3 s au plus) ; dans Android, écran
  d'accueil (`ACTION_HOME_SETTINGS`), autorisations (page de l'app), batterie (liste des optimisations). « Tout retirer pour
  désinstaller » : épinglage, administrateur et garde d'un coup (`Kiosk.disarm` + garde), puis « Protection retirée · Tu peux
  désinstaller Akaiky » : « Désinstaller Akaiky » (`uninstallSelf`, `ACTION_DELETE`, `REQUEST_DELETE_PACKAGES` ; refusé verrou
  posé ou administrateur actif) et « Choisir un autre écran d'accueil » (« Protection retirée » seulement si épinglage et administrateur sont bien levés ; « Désinstaller
  Akaiky » aussi sous la liste quand ils l'ont été un par un). Le reste (accueil, autorisations, rôles d'appel,
  batterie, service « protège ce téléphone ») part avec la désinstallation. Natif : `AkaikyKiosk.removeProtection({ item })`
  refusé verrou posé (`locked`) ou hors mode simple ; relevé des pertes d'`EscapeReporter` refait aussitôt : **aucune alerte de
  contournement** ni maintenant ni au reverrouillage. **Le téléphone reste relié à la famille** (il garde appels et SOS tant
  qu'il est installé ; le retirer reste un geste du parent dans son app, « Son téléphone ») : après la désinstallation, la
  veille de présence (NAR-316) dira « ne répond plus » tant qu'il n'est pas retiré, ce que l'écran annonce. Mode complet :
  « Libérer » (inchangé). Coque antérieure : carte absente. Nouvelle coque enfant, puis OTA enfant.
  **Écrans refaits (NAR-348, 18/12/2026, maquettes S1 à S3 validées par l'utilisateur)** : la carte ouvre un écran plein
  « Retirer la protection · Sur le téléphone de Fy » (retour, barre « N sur M retirées » : épinglage, administrateur, garde,
  chaque groupe de permissions, écran d'accueil, batterie ; `removalView` de `lockGuard.ts`). Étape 1 l'épinglage, étape 2
  « Après l'étape 1 » administrateur et protection des réglages (boutons grisés tant que l'épinglage tient) ; « À tout moment,
  dans Android » : permissions groupe par groupe (« 3 sur 4 actives · mises à jour au retour », coque sans `perms` : une ligne),
  écran d'accueil et batterie s'ils sont actifs, « Ouvrir ↗ » sans confirmation (une page d'Android, rien n'est retiré par
  l'app), état relu au retour ; « Déjà retiré : … » pour l'accueil et la batterie. Confirmations en feuille du bas (focus sur
  « Annuler ») : « Tout retirer ? » dit ce qui change maintenant (seulement ce qui est encore actif), ce qui continue (appels et
  SOS, pas d'alerte) et ce qui est rendu à la désinstallation. Fin : « Encore deux gestes » (1. Désinstaller Akaiky, 2. Retirer le
  téléphone de Fy dans l'app parent), « Choisir un autre écran d'accueil », « Garder Akaiky sans protection ». Écran, feuille et
  fin dans `useSheetStack` (retour d'Android, Échap). OTA enfant (aucun natif).
- **Mode simple, téléphone : alertes et ping (NAR-319, tranche D de NAR-314, 16/12/2026)** : mode de protection
  `Protection.mode` = `full` en Device Owner, `partial` sinon ; envoyé dans chaque relevé complet (`protection` du natif,
  `BackgroundStatusPolicy.payload`, et de l'écran par `AkaikyBackground.status().protection`, `heartbeat.ts`), un
  changement part tout de suite ; coque antérieure : absent. **Protection partielle seulement** (en Device Owner, rien ne
  change : ni service ni ping) : service au premier plan `ProtectionService` (type `specialUse`, notification fixe
  « Akaiky protège ce téléphone · Appels à tes parents et SOS toujours disponibles. », canal « protection » importance
  basse, textes MG/FR/EN donnés par l'écran `AkaikyBackground.setProtectionNotice`, malgache par défaut ; ni prénom, ni
  numéro, ni position ; touchée : ouvre l'app ; balayée (Android 14+) : remise), lancé avec la surveillance
  (`BackgroundStatus.start`, `BOOT_COMPLETED`, `MY_PACKAGE_REPLACED`, ouverture de l'app), arrêté avec elle,
  `START_STICKY`, verrou de veille partiel. Toutes les 30 s (`BackgroundStatusPolicy.pingEveryMs`), réseau présent :
  `POST /api/device/ping` (corps `{}`, jeton « signal de vie », une requête, aucune file ; connexion TLS réutilisée).
  **Alertes de contournement** (`EscapeReporter.kt`, règles pures `EscapePolicy`, cœur `EscapeCore`) :
  `POST /api/device/escape` `{ kind }` aussitôt sur un fil à part (jamais celui de l'appelant), délais de 4 s ; seulement
  si surveillé, protection partielle, verrou armé et aucune sortie ouverte par le parent ; même type pas renvoyé moins de
  5 min après un envoi accepté ; échec réseau : repris au ping suivant, 10 min au plus ; 4xx (dont 429) abandonné.
  Déclencheurs : garde coupée (`onUnbind`), administrateur retiré (`onDisableRequested`, `onDisabled`), `ACTION_SHUTDOWN`
  (récepteur à l'exécution du service, envoi attendu 4 s ; jamais sur batterie vide, ≤ 3 % hors charge), **démarrage non vu** (`Settings.Global.BOOT_COUNT` noté à
  chaque démarrage vu, `BOOT_COMPLETED` et création du service ; un trou = `unseen_boot`, retour du mode sans échec),
  et au tour de 30 s, ce qui a été perdu depuis le relevé précédent : permission d'exécution (`permission_lost`), rôle
  d'appel (`role_lost`), écran d'accueil (`launcher_changed`), garde (réglage d'accessibilité seul, jamais la liaison, absente au démarrage), administrateur ; relevé oublié à l'arrêt de la surveillance ; inconnu jamais comparé, un gain
  jamais signalé. Désépinglage, garde coupée, administrateur retiré, menu d'arrêt, boîte du mode sans échec : vus par la
  garde et le receveur de NAR-317 (`ProtectionEvents.report`), envoyés par l'abonné par défaut
  `ProtectionEvents.listener` → `EscapeReporter.report` (posé au chargement de l'objet, tout processus) ; mode lu sur
  `Kiosk.mode` (NAR-317). Mesuré sur
  l'émulateur API 27 sans Device Owner, serveur local : `guard_off` en file 0,07 s, `admin_off` 0,9 s (toucher compris),
  `shutdown` 0,2 s après le début de l'arrêt, « injoignable » 140 s après le dernier ping, `unseen_boot` au retour d'un
  vrai mode sans échec ; émulateur Android 14 épinglé : `unpinned` accepté 0,35 s après la sortie, `power_menu` 1,6 s
  après le début de l'appui long, `guard_off` 0,2 s. Tests : `EscapeReporterTest.kt`, `BackgroundStatusPolicyTest.kt`,
  `src/lib/heartbeat.test.ts`. Limites : `HANDOFF.md`. **Nouvelle coque enfant**, après le serveur (NAR-316).
- **Relier sans réinitialisation (NAR-326, 17/12/2026)** : « Relier le téléphone » commence par le choix du chemin
  (`PairingChoice.vue`, maquettes `docs/maquettes/2026-12-relier-qr/`) : **sans réinitialisation** (protection partielle,
  proposé d'emblée) ou **avec** (parcours en quatre étapes de NAR-327, inchangé ; « Passer en protection complète » y mène
  directement). Sans réinitialisation (`PairingSimple.vue`) : 1) QR de l'adresse publique de l'APK (`DEVICE_APK_URL`, lue
  dans la réponse de `POST /api/children/:id/pairing`) que l'appareil photo ouvre, et l'autorisation qu'Android demande ;
  2) QR d'appairage **`akaiky-pair:1:<jeton>`** (`src/lib/pairCode.ts` : jeton seul, 43 caractères base64url, **jamais
  une URL**, aucun lecteur de QR ordinaire n'ouvre rien), généré localement, compte à rebours, « Nouveau code ». Le jeton
  obtenu pour l'adresse de l'APK est resservi au code s'il vaut encore 10 min. **Serveur inchangé** : même jeton (15 min,
  usage unique, un seul valable par enfant), même échange `POST /api/device/pair`. App enfant : bouton « Scanner le code du
  parent » sur les écrans d'attente, d'expiration et de retrait (`ChildHomeView.vue`), scanner plein écran (`PairScan.vue`)
  : **caméra de la WebView et décodeur jsQR 1.4.0** chargé au seul scan (décision utilisateur : pas de greffon natif, l'APK
  ne grossit pas), lampe si le téléphone la pilote ; code lu validé, puis `pairScanned` (`childStartup.ts`, même échange
  que le jeton de provisionnement ; jamais gardé ni journalisé). Refus : pas un code Akaiky, expiré ou déjà servi, pas
  d'Internet, caméra bloquée (page de l'app dans les réglages, étape `restricted`), caméra indisponible. Relié : « Salut
  Fy ! » puis « Protéger ce téléphone » (assistant NAR-317) ; côté parent, écran de réussite avec « Protection partielle »
  et « Sur son téléphone, maintenant ». Permission `CAMERA` (variante `enfant` seulement, `uses-feature` non requise).
  **Jamais d'attente sans fin (NAR-333)** : `POST /api/device/pair` abandonné à 20 s comme toute requête du téléphone
  (« Pas d'Internet ») ; écran « Connexion du téléphone… » limité à 30 s (`src/lib/pairDeadline.ts`, « Ça prend trop de temps »,
  « Réessayer »), un appairage abouti ensuite ouvre quand même « Salut Fy ! » ; vidéo cachée tant que la caméra ne filme pas
  (affiche « lecture » de la WebView). Limite : abandonné après que le serveur a reçu l'échange, le jeton est consommé, il faut un nouveau code.
  Tests : `src/lib/pairCode.test.ts`, `src/lib/childStartup.test.ts`, `tests/e2e/pairing-simple.spec.ts` (QR décodés). `tests/e2e/pair-scan.spec.ts` (NAR-333).
  **Nouvelle coque enfant** (permission caméra), puis OTA parent et enfant.
  **Code tapé au lieu du QR (NAR-345, 18/12/2026, décision utilisateur)** : à l'étape 3, le parent montre en grand un
  **code de 8 signes** (alphabet de 31 : chiffres 2 à 9, lettres sans I, L ni O ; 31^8 ≈ 8,5 × 10^11, 39,6 bits ; deux
  groupes de quatre), compte à rebours et « Nouveau code » ; le QR `akaiky-pair:1:` de la même ligne reste proposé
  (« Montrer un QR code plutôt »). Serveur antérieur (pas de `code`) : QR seul. `POST /api/children/:id/pairing`
  `{ code: true }` (mode simple seulement ; avec réinitialisation, aucun code n'existe ; champ inconnu 400) rend `code` ; seul son HMAC-SHA256 est gardé (`pairing_tokens.code_hash`, clé HKDF de `DATA_ENCRYPTION_KEY`, info
  `akaiky:pairing-codes`, `server/src/pair-code.js`, `047_pairing_code.sql`, index unique des codes non utilisés,
  collision tirée de nouveau), **même ligne que le jeton** : 15 min, usage unique, un seul valable par enfant, l'un consomme
  l'autre. Échange : `POST /api/device/pair` `{ code }` à la place de `{ token }` (l'un ou l'autre, sinon 400), casse,
  espaces et tirets ignorés, consommation atomique, même réponse ; faux, expiré, rejoué ou mal formé : le 401
  `pairing_invalid` du jeton. Limites du code seul, en base (`security_quotas`, toutes instances) : **seuls les
  échecs comptent** (essai pris d'avance, rendu si l'appairage réussit : NAT d'opérateur partagé), 10 par réseau et par
  15 min (IPv4, ou **/48** en IPv6 ; réseau haché, jamais l'IP en clair) et 3000 par heure pour le serveur (« pair_code »,
  alerte `pair_code_quota`) → 429 `pair_code_rate_limited` (tout 429 d'un code tapé : « Trop d'essais »). Au quota global,
  chance de tomber sur un code en 15 min ≈ 750 / 8,5 × 10^11 ≈ 9 × 10^-10 par code ouvert. **Aucun blocage par code** : un code faux ne désigne
  aucune ligne, le compter par code dirait lequel existe. Jamais le code dans un journal, ni gardé sur le téléphone.
  Enfant : « Taper le code du parent » (`PairCodeEntry.vue`, grands caractères, `autocapitalize` ; champ jamais
  réécrit pendant la frappe (claviers Android qui composent), code extrait à l'envoi par `pairCodeFrom` : « Code : K7MQ-2XPA »
  collé donne K7MQ2XPA) sur les
  écrans d'attente, d'expiration et de retrait, « Scanner un QR code plutôt » en second ; mêmes 20 s et 30 s que
  NAR-333 ; erreurs « Ce code ne marche pas », « Trop d'essais », « Pas d'Internet ». Tests :
  `server/test/pair-code.test.js`, `src/lib/pairCode.test.ts`, `tests/e2e/pair-scan.spec.ts`,
  `tests/e2e/pairing-simple.spec.ts`. Serveur, puis OTA parent et enfant ensemble, **et l'APK servi à
  `/downloads/akaiky-enfant.apk` reconstruit avec ce bundle** (l'étape 1 installe l'APK, qui démarre sur son bundle embarqué :
  un APK antérieur n'a que « Scanner le code du parent »).
- **Signal en arrière-plan (NAR-180, 19/11/2026)** : natif (`BackgroundStatus.kt`), écran éteint et WebView
  endormie : WorkManager périodique de 15 min (minimum Android, réseau exigé, survit au redémarrage) ; tâche
  unique immédiate quand la batterie passe sous 15 % ou que la carte SIM change (règles de
  `src/lib/heartbeat.ts`, `BackgroundStatusPolicy.kt` ; marge de 2 min sur la période, envoi dû dès
  13 min ; carte SIM « unknown » jamais comparée ; même changement de carte SIM répété en moins de
  2 min sans envoi immédiat) ; cœur testable sur la JVM (`StatusRunner.kt` : envoi sous verrou,
  `isEnabled` relu avant l'envoi et avant d'en noter le succès, arrêt qui attend l'envoi en cours) ; hors ligne, une seule place en attente, le dernier
  relevé (`StatusQueue.kt`). `BATTERY_LOW`/`BATTERY_CHANGED` et `SIM_STATE_CHANGED` ne sont pas exemptées
  des restrictions d'Android 8 : écoutées à l'exécution sur le contexte de l'application (le processus du
  lanceur en lock task vit) ; manifeste : `BOOT_COMPLETED`, `MY_PACKAGE_REPLACED`, `CARRIER_CONFIG_CHANGED`
  (exemptées). Carte SIM : `TelephonyManager.getSimState`, aussi dans `AkaikyDevice.getStatus` (signal de
  premier plan). Lancé par l'écran à chaque état « appairé » (`src/lib/backgroundStatus.ts` →
  `AkaikyBackground.startBackgroundStatus({ apiBase, token })`, adresse `API_BASE`, https seulement),
  arrêté à l'état sans session (attente, expiré, retiré) et à la libération ; un jeton refusé (401)
  l'arrête aussi. Pas de GPS.
- **Authentification du natif (NAR-180, revue du 19/11/2026)** : **jeton « signal de vie » dédié**, jamais la
  session d'appareil. Partager le jeton de renouvellement entre l'écran et le natif (verrou, rotation) a été
  écarté : deux renouvellements croisés font voir un rejeu au serveur, qui ferme la session, ou font
  oublier à l'écran une session valable. `child_devices.heartbeat_token_hash` (SHA-256, 256 bits, un par
  téléphone, `021_heartbeat_tokens.sql`) ; `POST /api/device/heartbeat-token` (session d'appareil, 10 par
  heure et par téléphone, audité `device_heartbeat_token`) en émet un nouveau, rendu une fois, qui remplace
  le précédent. Il n'ouvre **que** `POST /api/device/heartbeat` et, en lecture seule depuis NAR-254 (décision
  utilisateur du 30/11/2026), `GET /api/device/sos/:id` (statut de l'alerte de CE téléphone, relu par le service
  du SOS pendant la cascade), et depuis NAR-257 (décision utilisateur du 01/12/2026) `GET /api/device/config`,
  `GET /api/device/lock?openedAgoS=` (`{ relockDue }` de CE téléphone, pour la sortie ouverte chez lui depuis `openedAgoS` s) et `PUT /api/device/lock` **« verrouillé » seulement**
  (`remainingS: 0` ; une ouverture → 403), puis depuis NAR-258 (même décision) `GET /api/device/locate` (`{ pending }` seul) et
  `POST /api/device/positions` (mêmes refus : sans demande ouverte d'un membre actuel → 409) (`Authorization: Heartbeat <jeton>`, routes marquées `config.heartbeat`, téléphone
  non révoqué, accepté sans origine car envoyé hors WebView, jamais avec une origine non native) ; refusé
  partout ailleurs, y compris en `Bearer`. Révocation : `revoked_at`
  suffit, l'empreinte est aussi effacée. Natif : jeton chiffré au repos par une clé Keystore AES-GCM propre
  (alias `akaiky-heartbeat-token`, `HeartbeatToken.kt`), aucune dépendance de plus. 401 → arrêt et
  `needsToken` ; jeton absent ou illisible → rien n'est envoyé, nouvel essai à la période suivante,
  `needsToken` ; l'écran en émet un autre une fois par lancement ou quand `status()` le demande.
- **Position à la demande, serveur (NAR-203, tranche 1 de NAR-146, 24/11/2026)** : jamais de suivi. Un membre (tout
  rôle) demande (`POST /api/children/:id/locate`, aucun champ, 10 par 10 min par membre et par enfant, audité
  `position_requested` sans détail) : sa ligne `location_requests` est ouverte ou prolongée pour 2 min (consultation) et un
  réveil silencieux `locate` (`data` = `{ type, id: enfant }`, aucune position ni prénom) part vers chaque téléphone actif de
  l'enfant (reçu par l'app avec NAR-179). Le téléphone lit `GET /api/device/locate` (`pending` : une demande plus récente que
  sa dernière position ; `watchers` : noms affichés seulement, contact lié sinon nom du compte, pour « ton parent regarde ») et
  envoie un relevé unique `POST /api/device/positions` `{ lat, lng, accuracyM, ageS }` (6 par minute) : **refusé
  (409 `no_request`) sans demande ouverte d'un membre actuel**, âge mesuré par le téléphone (`ageS` ≤ 120, horloge monotone,
  jamais son heure ; pris avant la plus ancienne demande ouverte → 409 `stale_position`), enfant lu sur la session. Une
  demande encore ouverte et sans réponse est prolongée sans changer d'heure ; un téléphone déjà réveillé pour la demande
  (réveil en attente ou parti) ne l'est pas deux fois ; `locate` retenté pendant 2 min seulement ; plafond push propre
  `device:<id>:locate` (30 par heure, en plus des 30 des autres événements du téléphone). `source` `sos` et `sos_id` : réservés,
  aucune route ne les écrit ; envoyer des positions de SOS au serveur sera décidé avec NAR-149 (le SOS hors ligne, NAR-151, n'en envoie aucune). Lecture `GET /api/children/:id/position` (tout membre) : dernière
  position relevée. **Précision stockée** : coordonnées au millionième de degré, chiffrées (AES-256-GCM, `positions:lat:<id>` et `positions:lng:<id>`),
  précision du relevé en mètres en clair ; **montrée** : exacte, aux seuls membres de la famille de l'enfant (le métier est de
  retrouver l'enfant) ; jamais dans une URL, un journal, l'audit ou une notification ; aucune route admin ; export
  `owner`/`manager` (1000 dernières par enfant). Carte : NAR-205. Tests : `server/test/location.test.js`.
- **Position à la demande, téléphone (NAR-204, 24/11/2026)** : au premier plan seulement, l'écran de l'enfant lit
  `GET /api/device/locate` toutes les 15 s (`src/lib/locateWatch.ts`) ; si un relevé est dû, le greffon `AkaikyLocation`
  (`LocationPlugin.kt`, règles pures `LocationFix.kt`) prend **un** relevé GPS/réseau/fused pris après l'appel (horloge
  monotone ; jamais la « dernière position connue »), arrête au premier ≤ 25 m, sinon garde le plus précis à 20 s (jamais un relevé sans
  précision connue ; après un échec, trois tours sans relevé), puis l'écran l'envoie (`POST /api/device/positions`, âge en
  secondes entières, sans le trajet réseau). Permission de position accordée d'office en Device Owner. Indicateur
  « Papa regarde où tu es » (`WatchingBadge.vue`) dès la lecture de la demande, effacé à la fin de la consultation
  (`watchingForMs` du serveur décompté par un minuteur, jamais l'heure du téléphone). `AkaikyLocation.cancel` rend le GPS
  au passage en arrière-plan ; la destruction du greffon aussi. Écran éteint ou app en arrière-plan
  (NAR-258, tranche 2 de NAR-220) : le push `locate` démarre en natif un service court au premier plan (`LocateService.kt`,
  type `location`, notification neutre « Position demandée par tes parents » traduite par l'écran, 30 s au plus ; app devant écran
  allumé : l'écran fait son relevé et le natif ne relit qu'après 10 s ; un push reçu pendant un tour en relance un) : demande relue
  (`GET /api/device/locate`, jeton « signal de vie », `pending` seul), un relevé avec la même règle (`OneFix.kt`, partagé avec
  le greffon ; `ACCESS_BACKGROUND_LOCATION` accordée d'office en Device Owner, à vérifier sur un téléphone provisionné par QR),
  envoi (`POST /api/device/positions`), fin ; verrou non armé : rien. Aucune position gardée sur le téléphone ni écrite dans les journaux.
  Nouvelle coque enfant.
- **Domaine** : inconnu. Provisoire `akaiky.a-definir.invalid` (`.env.example`,
  `NOSYHOST.md`, `server/src/config.js`, `src/api/transport-native.ts`, `docs/MOBILE.md`).
- **Noms techniques** : image, paquet npm et client NosyHost s'appellent `akaiky-v2` /
  `akaiky_v2` ; le nom affiché est « Akaiky ».

## Ressources : propriétaire et règle par opération

| Table | Propriétaire | Lecture | Création | Modification | Suppression |
|---|---|---|---|---|---|
| `families` | `memberships` (rôle relu en base à chaque requête) | membres (`GET /api/families/me`) ; export complet `owner`/`manager` (`GET /api/families/me/export`, NAR-178) | toute session sans famille, qui devient `owner` (une famille par compte en v1) | `owner`, `manager` (nom) | `owner` seul (`DELETE /api/families/me`, mot de passe redemandé par la garde de connexion, rôle vérifié avant le corps ; NAR-177) : cascade vers adhésions, invitations, enfants et tout ce qui en dépend, téléphones déconnectés ; autres membres prévenus par e-mail ; le compte de l'owner reste ; `DELETE` accordé au rôle applicatif (017) |
| `users` (adresse OU numéro E.164, NAR-136 ; langue `lang`, malgache par défaut, `031_user_lang.sql`) | le compte lui-même | lui-même (`/api/auth/me`, `email` et `phone`) ; nom pour les membres de sa famille ; équipe : jamais le numéro (`sms_account`, `verified`) | inscription publique par adresse ou par numéro (`consent: true` exigé, vérifié avant la branche « adresse / numéro déjà pris » : 400 `consent_required` identique ; `consent_at` gardé, NAR-178) | lui-même (nom, mot de passe ; langue `lang` des courriels, `mg`/`fr`/`en`, posée à l'inscription et par `PUT /api/auth/me/lang` `{ lang }`, NAR-211) ; mot de passe et `phone_verified_at` par le code SMS de réinitialisation (`/api/auth/phone/reset`, NAR-201 : reprend aussi un numéro jamais confirmé) ; `phone_verified_at` par le code SMS de confirmation ; numéro jamais modifié (aucun `UPDATE (phone)`) ; `disabled_at` par l'équipe seule (`/api/admin/users/:id/disable`, `/enable`, NAR-199) | lui-même (`DELETE /api/auth/me`, NAR-177) |
| `phone_codes` (code SMS haché HMAC, usage `confirm`/`reset`, 5 min, 5 essais ; NAR-136) | le numéro (aucun compte nommé par le client) | jamais relu par une route (comparé dans `consume` seulement) | `/api/auth/phone/register` (numéro neuf), `/phone/resend` (numéro en attente de confirmation), `/phone/forgot` (usage `reset`, tout numéro qui a un compte, NAR-201) : un par numéro et par usage, le nouveau remplace l'ancien | essais (`UPDATE (code_hash, attempts, expires_at, created_at)` seul) | consommé (`DELETE … RETURNING`), 5e essai faux ; tous les codes du numéro à sa réinitialisation ; purge 1 jour après échéance (`purge_expired()`, 027) |
| `phone_send_limits` (envois par numéro : nombre dans l'heure, dernier envoi ; NAR-136) | le numéro | `sendBudget` seulement | premier envoi vers un numéro, qu'il ait un compte ou non | upsert atomique sous condition (`UPDATE (sends, window_expires_at, last_sent_at)` seul) | purge 1 jour après la fenêtre (`purge_expired()`) ; aucun DELETE accordé |
| `memberships` | `family_id` | membres de la même famille (nom et rôle, sans adresse) | création de famille (`owner`) ; acceptation d'une invitation (rôle de l'invitation) | `owner` : tout rôle ; `manager` : entre `manager` et `member`, jamais un `owner` ; dernier `owner` jamais rétrogradé (`UPDATE (role)` seul accordé) | chacun peut partir ; `owner` retire tout membre, `manager` un `manager`/`member` ; dernier `owner` protégé ; cascade depuis `families` et `users` (suppression de son compte, `DELETE /api/auth/me`, mot de passe redemandé ; refusée à un `owner`, 409 `owner_must_transfer_or_delete`, et au dernier administrateur, 409 `last_admin` ; invitations reçues à son adresse toutes effacées ; `DELETE` sur `users` accordé, 017) |
| `children` (prénom chiffré AES-256-GCM, `DATA_ENCRYPTION_KEY`, données associées `children:first_name:<id>` ; numéro de l'enfant `phone_enc` facultatif, E.164 chiffré, données associées `children:phone:<id>`, sans index aveugle, NAR-194) | `family_id` (adhésion de la session ; chaque requête filtre `id` **et** `family_id`) | membres (numéro compris : un contact appelle aussi l'enfant, bouton « Antsoy » de l'accueil ; jamais envoyé au téléphone de l'enfant) ; export | `owner`, `manager` (20 par famille, sous verrou ; `parentalConsent: true` exigé, sinon 400 `consent_required` ; `consent_at` et `consent_by` gardés, NAR-178) | `owner`, `manager` (prénom, couleur, numéro `phone` par `PATCH /api/children/:id` ou à l'ajout : normalisé comme un contact, 400 `invalid_phone`, `null` l'efface, validé après le rôle (member 403 quel que soit le numéro), autre famille 404, `UPDATE (phone_enc)` seul accordé, `025_child_phone.sql` ; sirène du SOS `sos_siren` par `PUT /api/children/:id/sos-siren` `{ enabled }`, member 403 quel que soit le corps, autre famille 404, audité `sos_siren_set`, valeur inchangée sans écriture ni audit, `config_version` avancée par déclencheur, lue par le téléphone dans `sosSiren` de `/api/device/config`, NAR-151 ; `config_notified_version` par le seul tour de réveil `config` (NAR-218, `UPDATE (config_notified_version)` accordé) ; code parent par `PUT /api/children/:id/parent-code` (efface la demande de nouveau code) ; demande de nouveau code `parent_code_reset_requested_at` par l'équipe seule (`POST /api/admin/children/:id/parent-code/reset`, NAR-200 : ni hachage ni `config_version` touchés) ; déverrouillage à distance de 15 min par `POST /api/children/:id/unlock`, audité, refusé sans code ; reverrouillage `relock_requested_at` par `DELETE /api/children/:id/unlock` (NAR-216 : member 403, autre famille 404, rien d'ouvert = rien d'écrit, audité `remote_relock`, `UPDATE (relock_requested_at)` seul accordé, `032_lock_state.sql`) ; jamais la famille) | `owner`, `manager` ; cascade depuis `families` |
| `allowed_contacts` (nom et numéro E.164 chiffrés, index aveugle HMAC du numéro ; 6 par enfant, ordonnés ; **les parents d'abord** (décision du 12/12/2026) : un contact lié à un `owner`/`manager` passe toujours avant les autres, chaque groupe gardant son ordre, positions recomptées par `parentsFirst` de `routes/contacts.js` à l'ajout, au lien changé, à la suppression, au réordonnancement, au rôle changé et au départ d'un membre) | `family_id` + `child_id` (clé étrangère composite vers l'enfant de la même famille ; membre lié aussi de la même famille) | membres | `owner`, `manager` (enfant verrouillé : plafond et ordre justes ; numéro unique par enfant) | `owner`, `manager` (nom, numéro, couleur, membre lié, ordre ; jamais l'enfant ni la famille) | `owner`, `manager` (positions recomptées) ; cascade depuis l'enfant ; lien au membre effacé s'il quitte la famille |
| `invitations` (jeton haché, adresse invitée, rôle `manager`/`member`, 7 jours) | `family_id` (lu sur l'adhésion de la session) | `owner`, `manager` (en attente et encore acceptables, avec adresse) ; aperçu (`POST /api/invitations/preview`) : nom de la famille, rôle et **nom de l'invitant** (NAR-230), au seul compte connecté dont l'adresse est celle invitée et pour une invitation encore acceptable ; autre compte → `{ forThisAccount: false }`, jeton faux, expiré ou utilisé → 400 sans aucun nom ; jamais dans le courriel | `owner`, `manager` (10 en attente par famille ; une par adresse : la nouvelle remplace l'ancienne une fois son courriel parti ; enregistrée, puis envoyée hors transaction, supprimée si l'envoi échoue) | acceptation par le seul compte de l'adresse invitée, invitant encore gestionnaire, jeton consommé une fois (`UPDATE (used_at)` seul) | `owner`, `manager` (annulation) ; invitations d'un gestionnaire retiré ou rétrogradé ; cascade depuis `families` |
| `pairing_tokens` (jeton d'appairage haché, 15 min, usage unique ; porté par le QR ; `code_hash` : HMAC du code à taper du mode simple, même ligne, NAR-345) | `family_id` + `child_id` (clé étrangère composite vers l'enfant ; famille lue sur l'adhésion de la session) | — (jamais relu par l'API, sinon pour l'échange) | `owner`, `manager` (un seul valable par enfant : le nouveau remplace les précédents) | échange par le téléphone, par le jeton ou par le code (`POST /api/device/pair`, code : 10 échecs par réseau et par 15 min, 3000 par heure en tout) : `used_at` posé atomiquement, une seule fois (`UPDATE (used_at)` seul) | remplacement par un nouveau QR ; cascade depuis l'enfant |
| `child_devices` (téléphone appairé : modèle, versions ; un seul actif par enfant (11/12/2026 : l'appairage d'un nouveau téléphone retire les précédents, audit `device_revoked` `{ by: 'replace' }`) ; derniers relevés batterie, réseau, carte SIM, NAR-147 ; relevés détaillés NAR-313 : source de charge, batterie pleine, qualité du Wi-Fi (jamais son nom), opérateur, génération et barres, sonnerie, mode avion et `airplane_since`, stockage libre et total, économie de batterie, localisation) | `family_id` + `child_id` (clé étrangère composite) | membres (`GET /api/children/:id/devices` ; relevés par `GET /api/children/:id/status`) ; le téléphone lui-même (`/api/device/me`) | échange d'un jeton d'appairage valable (`POST /api/device/pair`, enfant verrouillé) | `owner`, `manager` : révocation (`revoked_at`, sessions et jetons push effacés, alertes fermées) ; le téléphone : `last_seen_at` (toute requête, au plus une fois par minute) et ses relevés `battery_pct`, `charging`, `network`, `sim_state`, `background_status` (signal natif en arrière-plan, NAR-180), `status_at` (dernier signal, `POST /api/device/heartbeat`, 20 par 5 min depuis NAR-313 ; NULL tant qu'aucun signal ; NAR-147), relevés détaillés, `app_version`, `os_version` (NAR-313, `043_phone_state.sql`, `UPDATE` de ces colonnes accordé) ; `heartbeat_token_hash` (jeton « signal de vie » du natif, NAR-180 : émis et remplacé par `POST /api/device/heartbeat-token`, session d'appareil, 10/h ; n'ouvre que le signal, l'état de l'alerte SOS (NAR-254), la configuration réduite et l'ordre de reverrouillage (NAR-257) ; effacé à la révocation ; `UPDATE (heartbeat_token_hash)` seul) ; version de la configuration relue `config_applied_version`, `config_applied_at` (NAR-311 : posées par `GET /api/device/config` quand la version avance ; lues par les membres dans `GET /api/children`, téléphone actif ; jamais l'admin ; `UPDATE (config_applied_version, config_applied_at)` seul) ; état du verrou `unlocked_until`, `unlock_source`, `unlock_started_at`, `lock_reported_at` (NAR-216 : `PUT /api/device/lock`, le téléphone pour lui-même ; lu par les membres, sortie en cours seulement, dans `phoneUnlock` de `GET /api/children` et au journal (NAR-253) ; jamais l'admin) | cascade depuis l'enfant ; aucun DELETE accordé au rôle applicatif |
| `device_alerts` (alertes du téléphone : `battery_low`, `sim_absent`, `silent` ; ouverte puis fermée, une seule ouverte par téléphone et par type ; NAR-147) | `family_id` + `child_id` (clé étrangère composite) + `device_id` (lus sur la session d'appareil ou la ligne du téléphone) | membres, alertes ouvertes des téléphones actifs (`GET /api/children/:id/status`, autre famille → 404) ; jamais l'admin | le signal du téléphone (batterie < 15 % hors charge, carte SIM absente) ; la veille « silence » de `jobs.js` (signal vieux de 60 min d'un téléphone surveillé en arrière-plan, `background_status`, sous verrou consultatif) ; la veille batterie de `jobs.js` (NAR-260 : dernier relevé < 15 % hors charge de moins de 20 min, pause de 60 min finie, sous verrou consultatif) ; famille prévenue une fois, à l'ouverture (`notifyFamily`) | fermeture seule (`UPDATE (closed_at)`) : batterie ≥ 20 % (la charge seule ne ferme pas ; pas de réouverture batterie dans les 60 min), carte SIM prête, tout signal (silence) ; révocation du téléphone | purge 90 jours après la fermeture (`purge_expired()`, 020 ; aucun DELETE accordé) ; cascade depuis le téléphone et l'enfant |
| `device_status_events` (ce qui a changé sur le téléphone, déduit par le serveur : branché, débranché, batterie faible, Wi-Fi perdu ou revenu, carte SIM retirée ou remise, mode avion, silencieux, trou de signal `gap`, repère `seen` par jour de Madagascar ; détails typés `pct`, `minutes`, `source`, `carrier` (seul texte venu du téléphone, 40 caractères) ; NAR-313, `043_phone_state.sql`) | `family_id` + `child_id` (lus sur la session d'appareil) + `device_id` | membres (`GET /api/children/:id/phone-events`, jour de Madagascar, 50 au plus, sans `seen` ; `GET /api/children/:id/phone-days`, état par jour seulement ; autre famille 404) ; jamais l'admin ni l'export | le signal du téléphone (`applyHeartbeat`, comparaison avec le relevé précédent sous verrou) | — (ajout seul : aucun UPDATE accordé) | purge 30 jours après leur heure (`purge_expired()`) ; cascade depuis le téléphone et l'enfant ; aucun DELETE accordé |
| `device_escape_events` (contournements vus par le téléphone en mode simple : désépinglage, écran d'accueil changé, garde coupée, administrateur d'appareil retiré, menu d'arrêt, mode sans échec, arrêt, démarrage non vu, permission ou rôle perdu ; heure du serveur ; `notified` ; NAR-316, `046_simple_mode.sql`) | `family_id` + `child_id` + `device_id` (lus sur la session d'appareil ou le jeton « signal de vie ») | membres (`escapes` de `GET /api/children/:id/phone-events`, `escapesToday` de `GET /api/children/:id/status`, NAR-318 ; autre famille 404) ; jamais l'admin ni l'export | le téléphone pour lui-même (`POST /api/device/escape` `{ kind }`, liste fermée, 30 par heure ; famille notifiée aussitôt, une fois par type et par téléphone en 5 min, plafond push `user:<id>:escape`) | — (ajout seul : aucun UPDATE accordé) | purge 30 jours après leur heure (`purge_expired()`) ; cascade depuis le téléphone et l'enfant ; aucun DELETE accordé |
| `device_sessions` (sessions du téléphone : accès court, renouvellement tourné, rejeu détecté) | `device_id` | le hook de session des seules routes `/api/device/*` | appairage | renouvellement (`/api/device/refresh`), jamais l'appareil d'une session | révocation de l'appareil ; rejeu ; cascade ; purge 30 jours après la fin du renouvellement (`purge_expired()`, NAR-153) |
| `device_events` (journal du téléphone : appels sortants et reçus, nom et numéro du contact chiffrés, durée ; appels bloqués, numéro d'un tiers chiffré et index aveugle, absent si masqué, ou contact non parent pendant une plage « école » avec son nom, si le numéro est bien le sien (NAR-176) ; déverrouillages, origine `code` ou `remote` et durée ; 90 jours, purge NAR-153) | `family_id` + `child_id` (lus sur la session d'appareil, jamais envoyés par le téléphone) | membres (`GET /api/children/:id/calls`, pages de 50 par curseur ; journal parent, NAR-152 ; nombres seuls par semaine, `GET /api/children/:id/week`, NAR-311) ; jamais l'admin | le téléphone (`POST /api/device/events`, 60 lots/min) : contact d'un autre enfant refusé, contact retiré accepté avec l'instantané (nom, numéro composé), identifiant choisi par le téléphone (idempotence) | — (ajout seul : aucun UPDATE accordé) | purge à 90 jours (`purge_expired()`, NAR-153 ; aucun DELETE accordé) ; cascade depuis l'enfant ; contact retiré → `contact_id` effacé, instantané gardé |
| `quick_messages` (message rapide de l'enfant : emplacement 1 à 4, date ; texte chiffré du modèle en vigueur à la réception, null = défaut ; aucun texte libre venu du téléphone ; 90 jours) | `family_id` + `child_id` (lus sur la session d'appareil, jamais envoyés par le téléphone) | membres (`GET /api/children/:id/messages`) ; le téléphone, ses messages des dernières 24 h (`GET /api/device/messages`) | le téléphone (`POST /api/device/messages`, 30/min, identifiant choisi par le téléphone : idempotence ; identifiant d'un autre enfant → 409) | — (ajout seul) | purge à 90 jours (`purge_expired()`, NAR-153) ; cascade depuis l'enfant |
| `quick_message_reads` (« vu par ») | `user_id` + message de sa famille | membres (noms affichés : contact lié s'il existe, sinon nom du compte ; jamais d'identifiant ni d'adresse vers le téléphone) | membre de la famille du message (`POST /api/messages/:id/read`, idempotent ; autre famille → 404) | — | cascade depuis le message et le compte |
| `quick_message_templates` (texte des 4 messages rapides d'un enfant, chiffré, données associées `quick_message_templates:text:<enfant>:<emplacement>` ; ligne absente = texte par défaut traduit ; NAR-173) | `family_id` + `child_id` (clé étrangère composite) | membres (`GET /api/children/:id/message-templates`) ; le téléphone de cet enfant (`messageTexts` de `/api/device/config`) | `owner`, `manager` (`PUT …/message-templates/:slot`, 1 à 40 caractères ; droits vérifiés avant le contenu ; enfant verrouillé) | idem (texte inchangé : ni écriture ni audit) ; toute écriture fait avancer `config_version` | `owner`, `manager` (texte `null` = défaut) ; cascade depuis l'enfant |
| `schedules` (plages « école » : nom chiffré, données associées `schedules:label:<id>` ; jours en masque lundi = bit 0, début et fin en minutes, fin ≤ début = traverse minuit ; 10 par enfant ; NAR-148) | `family_id` + `child_id` (clé étrangère composite ; chaque requête filtre aussi l'enfant) | membres (`GET /api/children/:id/schedules`) ; le téléphone de cet enfant, plages actives seulement, avec le fuseau `families.timezone` et l'indicateur `parent` des contacts (`/api/device/config`) | `owner`, `manager` (droits avant le contenu ; enfant verrouillé) | `owner`, `manager` (remplacement complet, `enabled` exigé) ; ordre d'affichage `position` par `PUT /api/children/:id/schedules/order` `{ ids }` (liste complète, sinon 409 `order_mismatch`, audité `schedules_reordered`, `037_schedule_position.sql`, `UPDATE (position)` accordé ; n'avance pas `config_version`, le téléphone n'en a pas besoin, NAR-291) ; toute autre écriture, un changement de rôle d'un membre lié à un contact et un changement de fuseau font avancer `config_version` | `owner`, `manager` ; cascade depuis l'enfant |
| `device_apps` (inventaire d'un téléphone : paquet, nom chiffré, données associées `device_apps:label:<téléphone>:<paquet>`, icône PNG ≤ 4 Ko ; `browser` (navigateur vu par le téléphone) ; 150 au plus ; aucune donnée d'usage ; NAR-143) | `device_id` + `family_id` (lus sur la session d'appareil) | membres, téléphones non révoqués de l'enfant, sans doublon, paquet protégé ni marqué `browser` (`GET /api/children/:id/apps`, autre famille → 404) ; jamais exporté | le téléphone pour lui-même (`PUT /api/device/apps`, remplacement complet, champ inconnu → 400, 6 envois valables par heure, corps de 1 Mo) | — (suppression puis ajout ; aucun UPDATE accordé) | remplacement ; révocation du téléphone ; cascade depuis le téléphone et la famille |
| `allowed_apps` (applications autorisées d'un enfant : paquet, nom copié de l'inventaire et chiffré, `allowed_apps:label:<enfant>:<paquet>`, position 1 à 4 ; NAR-143) | `family_id` + `child_id` (clé étrangère composite) | membres (`GET /api/children/:id/apps`) ; le téléphone de cet enfant (`allowedApps` de `/api/device/config`, paquet, nom, position) ; export | `owner`, `manager` (`PUT /api/children/:id/allowed-apps` `{ packages }`, liste ordonnée complète ; member 403 quel que soit le corps, autre famille 404 ; chaque paquet dans l'inventaire de CET enfant, jamais protégé ; enfant verrouillé ; audité `allowed_apps_set` avec le seul nombre) | idem (liste inchangée : ni écriture ni audit) ; toute écriture fait avancer `config_version` | idem (liste vide) ; cascade depuis l'enfant |
| `push_tokens` (jeton FCM chiffré, données associées `push_tokens:token:<id>`, index aveugle HMAC unique ; plateforme, langue ; NAR-141 ; `native_display` : coque parent Android qui construit la notification, NAR-311) | la session qui l'envoie : session de compte (`session_id`) **ou** téléphone et sa famille (`device_id` + `family_id`, clé étrangère composite) ; jamais un compte nommé par le client | jamais relu par l'API (le worker seul le déchiffre pour l'envoyer) | `PUT /api/push/token` (session de compte, cookie ou Bearer) ; `PUT /api/device/push/token` (téléphone, Android) ; champ inconnu → 400 ; jeton connu ailleurs → l'ancienne ligne et sa file sont supprimées puis il est recréé (jamais dupliqué) ; un seul jeton par session ou téléphone | plateforme, langue, `native_display` (`nativeDisplay` de la route du compte, Android seulement), `last_seen_at` à chaque enregistrement (`UPDATE (platform, lang, native_display, last_seen_at)` seul) | `DELETE /api/push/token` ou `/api/device/push/token` (jeton de CETTE session, sinon 404) ; cascade depuis `sessions` (déconnexion web et native, révocation, réinitialisation du mot de passe, suppression du compte) et `child_devices` ; révocation du téléphone ; réponse FCM `UNREGISTERED` ou jeton invalide ; purge à 60 jours sans être vu (`purge_expired()`) |
| `push_outbox` (file d'envoi : jeton, type `notification`/`data`, événement `message`/`test`/`config`/`battery_low`/`sim_absent`/`silent`/`locate`/`sos`/`sos_cancelled`/`status`, identifiant de la ressource ; état, tentatives, prochaine tentative, code d'erreur ; aucun contenu ni jeton) | le jeton (`token_id`) | worker seulement | `notifyFamily` (jetons des sessions des membres de la famille, dans la transaction de l'événement ; message rapide à son premier enregistrement), `notifyDevice`, `POST /api/push/test` (sa seule session, 5/h) ; 30 par heure et par compte (ou par téléphone d'enfant) | worker : réservation `FOR UPDATE SKIP LOCKED`, puis état (`UPDATE (status, attempts, next_attempt_at, last_error, sent_at)` seul) ; destinataire parti de la famille → abandon | jeton supprimé → `token_id` effacé, ligne abandonnée (`token_gone`) mais gardée pour le plafond horaire (`owner_key`) ; purge des lignes envoyées, abandonnées ou sans jeton à 7 jours (`purge_expired()`) ; aucun DELETE accordé |
| `push_tokens` (jeton FCM chiffré, données associées `push_tokens:token:<id>`, index aveugle HMAC unique ; plateforme, langue ; NAR-141) | la session qui l'envoie : session de compte (`session_id`) **ou** téléphone et sa famille (`device_id` + `family_id`, clé étrangère composite) ; jamais un compte nommé par le client | jamais relu par l'API (le worker seul le déchiffre pour l'envoyer) | `PUT /api/push/token` (session de compte, cookie ou Bearer) ; `PUT /api/device/push/token` (téléphone, Android) ; champ inconnu → 400 ; jeton connu ailleurs → l'ancienne ligne et sa file sont supprimées puis il est recréé (jamais dupliqué) ; un seul jeton par session ou téléphone | plateforme, langue, `last_seen_at` à chaque enregistrement (`UPDATE (platform, lang, last_seen_at)` seul) | `DELETE /api/push/token` ou `/api/device/push/token` (jeton de CETTE session, sinon 404) ; cascade depuis `sessions` (déconnexion web et native, révocation, réinitialisation du mot de passe, suppression du compte) et `child_devices` ; révocation du téléphone ; réponse FCM `UNREGISTERED` ou jeton invalide ; purge à 60 jours sans être vu (`purge_expired()`) |
| `push_outbox` (file d'envoi : jeton, type `notification`/`data`, événement `message`/`test`/`config`/`battery_low`/`sim_absent`/`silent`/`locate`/`sos`/`sos_cancelled`/`status`/`back_online`, identifiant de la ressource ; état, tentatives, prochaine tentative, code d'erreur ; aucun contenu ni jeton) | le jeton (`token_id`) | worker seulement | `notifyFamily` (jetons des sessions des membres de la famille, dans la transaction de l'événement ; message rapide à son premier enregistrement), `notifyDevice`, `POST /api/push/test` (sa seule session, 5/h) ; 30 par heure et par compte (ou par téléphone d'enfant) | worker : réservation `FOR UPDATE SKIP LOCKED`, puis état (`UPDATE (status, attempts, next_attempt_at, last_error, sent_at)` seul) ; destinataire parti de la famille → abandon | jeton supprimé → `token_id` effacé, ligne abandonnée (`token_gone`) mais gardée pour le plafond horaire (`owner_key`) ; purge des lignes envoyées, abandonnées ou sans jeton à 7 jours (`purge_expired()`) ; aucun DELETE accordé |
| `sos_alerts` (alerte SOS en ligne ; liste des alertes en cours de la famille par `GET /api/families/me/sos`, NAR-249, : enfant, téléphone, `client_id` unique par téléphone, début, fin à 15 min, annulation, prise en charge ; aucune donnée libre ; 90 jours ; NAR-248) | `family_id` + `child_id` (lus sur la session d'appareil, jamais envoyés par le téléphone) + `device_id` | membres, tout rôle (`GET /api/sos/:id`, `GET /api/children/:id/sos`) ; journal de l'enfant (NAR-252 : issue seulement, sans position) ; le téléphone de l'alerte, `{ status }` seul (`GET /api/device/sos/:id`, session d'appareil ou jeton « signal de vie », 30 par minute, NAR-254) ; jamais l'admin | le téléphone pour SON enfant (`POST /api/device/sos`, 5 par 10 min, idempotent par `client_id`) | annulation par le même téléphone dans les 10 s (`cancelled_at`) ; prise en charge par un membre, la première gagne, sous verrou (`handled_by`, `handled_at`) ; « en sécurité » par tout membre (`resolved_at`, `resolved_by`), mot de son auteur (`note_enc`), rouvert par lui dans les 10 min ; `UPDATE (cancelled_at, handled_by, handled_at, resolved_at, resolved_by, note_enc)` seul | purge 90 jours après le début (`purge_expired()`) ; cascade depuis l'enfant et le téléphone ; aucun DELETE accordé |
| `sos_runs` (déroulé d'un SOS natif : identifiant du SOS sur le téléphone, début à l'heure du serveur, issue, étapes en jsonb, 60 au plus, contacts par identifiant ; **ni numéro ni position** ; alerte en ligne rattachée ; 90 jours ; NAR-255, `034_sos_runs.sql`) | `family_id` + `child_id` + `device_id` (lus sur la session d'appareil, jamais envoyés par le téléphone) | membres, tout rôle, avec l'alerte rattachée (`runs` de `GET /api/sos/:id`, autre famille 404), seul par `GET /api/sos-runs/:id` (NAR-256, autre famille 404) et au journal de l'enfant s'il est resté hors ligne (issue et contact qui a décroché, `offline=1`) ; jamais l'admin | le téléphone pour lui-même (`PUT /api/device/sos-runs/:id`, 30 par heure ; renvoi = 200 sans écriture ; identifiant d'un autre téléphone → 409 ; contact hors de la liste de l'enfant gardé sans lui ; alerte d'un autre téléphone non rattachée) | — (ajout seul : aucun UPDATE accordé) | purge 90 jours après réception (`purge_expired()`) ; cascade depuis l'enfant et le téléphone ; aucun DELETE accordé |
| `sos_events` (ce que chaque membre a fait d'une alerte : `seen`, `coming`, `handled`, `released` (« Je ne peux plus y aller », 045), heure de la première fois, remise à jour pour un geste refait après un retrait ; NAR-248) | `sos_id` + `user_id` (la session) | membres de la famille de l'alerte (noms affichés, membres actuels seulement) ; jamais l'admin | membre de la famille (`POST /api/sos/:id/seen|coming|handle`, idempotent) | — | cascade depuis l'alerte et le compte |
| `back_online_watches` (« Me prévenir quand il revient » : une ligne par membre et par enfant, date de la demande ; NAR-311, `042_back_online.sql`) | `family_id` + `child_id` (clé étrangère composite) + `user_id` (la session) | le membre lui-même (`backOnlineWatch` de `GET /api/children/:id/status`) ; jamais l'admin | tout membre, pour lui-même (`PUT /api/children/:id/back-online`, 20 par heure par membre et par enfant ; redemander remet la date à jour) | — | le membre (`DELETE /api/children/:id/back-online`) ; consommées toutes par le signal suivant d'un téléphone actif de l'enfant (`applyHeartbeat`, `DELETE … RETURNING`, notification `back_online` au seul demandeur encore membre, rien après 7 jours) ; cascade depuis l'enfant et le compte |
| `location_requests` (demande de position d'un membre : une ligne par membre et par enfant, début et fin de la consultation, 2 min ; NAR-203) | `family_id` + `child_id` (clé étrangère composite) + `user_id` (la session) | le téléphone de cet enfant : demandes ouvertes des membres actuels, noms affichés seulement (`GET /api/device/locate`) ; le demandeur : la sienne (`GET /api/children/:id/position`) ; jamais l'admin | tout membre (`POST /api/children/:id/locate`, 10 par 10 min par membre et par enfant) | le même membre la prolonge (`UPDATE (created_at, watch_until)` seul) | purge un jour après la fin (`purge_expired()`) ; cascade depuis l'enfant et le compte ; aucun DELETE accordé |
| `positions` (relevé du téléphone ; pendant un SOS, `source` `sos` et `sos_id`, NAR-248, par `POST /api/device/sos/:id/positions`, alerte ouverte seulement ; latitude et longitude chiffrées, `positions:lat:<id>` et `positions:lng:<id>` ; précision en mètres, source `on_demand` ou `sos`, heure du relevé et de réception ; NAR-203) | `family_id` + `child_id` (lus sur la session d'appareil, jamais envoyés par le téléphone) + `device_id` | membres (`GET /api/children/:id/position`, dernière relevée ; autre famille → 404) ; export `owner`/`manager` ; jamais l'admin ni le téléphone | le téléphone pour SON enfant (`POST /api/device/positions`, 6/min), seulement pendant une demande ouverte d'un membre actuel (sinon 409 `no_request`) | — (ajout seul : aucun UPDATE accordé) | purge 30 jours après réception (`purge_expired()`, C20 ; aucun DELETE accordé) ; cascade depuis l'enfant, le téléphone et la famille |

| `ota_bundles` (bundle web zippé en `bytea`, 10 Mo au plus ; app `parent`/`enfant`, canal de cette app (contrainte), version, `min_native_build`, SHA-256 contrôlé par la base ; NAR-189) | aucune famille : ressource globale de l'app visée | public, lecture seule (`POST /api/ota/latest`, `PUT /api/ota/channel`, `GET /api/ota/bundles/:id`) : seulement à la coque de CETTE app, sur un canal de cette app, `min_native_build ≤ version_code` | `server/bin/ota-publish.js` avec le compte propriétaire, à la main ; aucun INSERT accordé au rôle applicatif | — (lignes immuables ; republier sous une nouvelle version) | propriétaire seul (SQL) ; aucun DELETE accordé |

Code parent (NAR-139) : 6 chiffres, ni identiques, ni en suite, ni en motif répété (121212, 112233) (`server/src/parent-code.js`, même règle
dans `src/lib/parentCode.ts`). Seul un hachage PBKDF2-HMAC-SHA256 (600 000 itérations, sel de 16 octets,
format `pbkdf2-sha256$<itérations>$<sel>$<clé>`) est gardé : WebCrypto, qui le vérifiera hors ligne sur le
téléphone (NAR-167), n'a pas scrypt. Les comptes ne reçoivent que `parentCodeSetAt` ; le hachage ne part que
vers le téléphone de CET enfant (`parentCode` de `/api/device/config`), et un nouveau code fait avancer
`config_version` par déclencheur. Limite assumée : six chiffres se retrouvent par force brute à partir du
hachage ; il ne vit que dans le stockage sécurisé d'un téléphone en Device Owner. Tests :
`server/test/parent-code.test.js`.

Sessions d'appareil (NAR-138) : `server/src/app.js` cherche un jeton Bearer des routes `/api/device/*`
parmi les seules `device_sessions` (appareil non révoqué), jamais par cookie ni parmi les sessions de
compte ; une session de compte n'atteint jamais ces routes, une session d'appareil aucune autre.
Jeton « signal de vie » (NAR-180) : schéma `Heartbeat`, cherché dans `child_devices.heartbeat_token_hash`
pour les seules routes `config.heartbeat` (`POST /api/device/heartbeat`, `GET /api/device/sos/:id`, `GET /api/device/config` réduite, `GET /api/device/lock`, `PUT /api/device/lock` « verrouillé », `GET /api/device/locate`, `POST /api/device/positions`). Tests : `server/test/devices.test.js`,
`server/test/heartbeat-token.test.js`.

Garde : `server/src/families.js` — `requireFamilyRole(db, req, familyId, roles)` (pas membre → 404,
rôle insuffisant → 403) avec la famille lue sur la ligne de la ressource, ou `requireOwnFamily`
pour la famille de la session. Tests d'isolation : `server/test/families.test.js`.
Toute nouvelle table ajoute sa ligne ici avant sa première route. Tables métier
attendues (porteuses d'`org_id` = famille) : familles, adhésions, invitations, enfants,
appareils, contacts autorisés, applications autorisées, plages horaires, messages
rapides, journal, alertes SOS, positions.

## Commandes de qualité

`npm run lint`, `npm run build`, `npm test`, `npm run test:api` (Docker),
`npm run test:e2e` ; `npm run test:all` les enchaîne. `npm run recette` : critères
d'acceptation (Docker requis).

Poste macOS 14 : le WebKit de Playwright y est figé (`Unknown setting: PushAPIEnabled`).
Projet `webkit` dans l'image Linux à la version de `@playwright/test` :
`docker run --rm -v "$PWD:/w" -v /w/node_modules -v /w/server/node_modules -v /w/dist -w /w mcr.microsoft.com/playwright:v1.65.1-noble sh -c "npm ci --ignore-scripts && npx playwright test --project=webkit"`.
La recette `iphone` fait foi en CI Linux.
Recette `iphone` sur ce poste (NAR-247) : serveur Playwright WebKit Linux dans Docker, le back de recette reste
local (tunnel `exposeNetwork: '<loopback>'`) :
`docker run -d --rm --name pw-webkit -p 127.0.0.1:3555:3555 --ipc=host mcr.microsoft.com/playwright:v1.65.1-noble npx -y playwright@1.65.1 run-server --port 3555 --host 0.0.0.0`
puis `PW_WEBKIT_WS=ws://127.0.0.1:3555/ npm run recette`.

## Pipeline Linear

Workflow automatisé idée → ticket → PR (skills globales `/ampy-idea` et `/ampy-code`).

- **Équipe Linear** : Nardi.L, clé `NAR` (équipe partagée, tient lieu d'équipe générique).
- **Projet Linear** : `Akaiky v2` (P-NAR-4). Ne pas confondre avec `Akaiky` (P-NAR-3), premier projet.
- **Repo GitHub** : `Nardi-Liantsoa/akaiky-v2` (privé).
- **Branches** : identifiant Linear en minuscules + nom de l'app + slug : `nar-12-akaikyv2-slug-court`.
- **Commandes de qualité** (à passer au vert avant toute PR) : `npm run lint`, `npm run build`,
  `npm test`, `npm run test:api` (Docker), `npm run test:e2e` ; `npm run recette` si le ticket
  touche un critère de `recette/criteres.md`.
- **PR** : description avec `Fixes NAR-<n>` pour la liaison Linear ; ne jamais merger soi-même.
- **Flux** : `/ampy-idea "<idée>"` crée le ticket en Backlog → l'utilisateur le passe en Todo →
  `/ampy-code NAR-<n>` implémente et ouvre la PR → review → merge par l'utilisateur.
