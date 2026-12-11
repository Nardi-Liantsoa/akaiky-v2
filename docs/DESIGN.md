# Akaiky — maquettes et jetons d'apparence

Source : « Akaiky — mobile app design.pdf » (10 écrans, reçu le 17/11/2026, hors
dépôt). Couleurs relevées sur le rendu du PDF ; la police y est vectorisée, donc
non identifiable avec certitude : arrondie et très grasse, proche de **Nunito**
(800–900 pour les titres) — à confirmer avec le designer. Retenue en attendant :
Nunito variable (Fontsource 5.3.0), sous-ensemble latin `woff2` de 39 Ko servi
par l'app (`src/assets/fonts/`, haché par Vite ; licence SIL OFL 1.1 dans `public/licenses/`), repli `ui-rounded`.

**Refonte UI/UX (NAR-221, 25/11/2026)** : audit et 7 maquettes de référence dans
`docs/maquettes/2026-11/` (accueil parent mobile et bureau, accueil public mobile et bureau,
réglages bureau, administration mobile, ajout d'un enfant). Elles priment sur le PDF du
17/11/2026 pour les écrans qu'elles montrent ; chantiers NAR-222 à NAR-226.

**Mode sombre** : absent des maquettes, désactivé explicitement (`color-scheme: light`).

## Jetons (posés dans `src/style.css`, jamais de valeur en dur dans un composant)

| Jeton | Valeur | Usage |
|---|---|---|
| `--bg-child` | `#fff8ee` | fond de l'app enfant |
| `--bg-child-school` | `#e9f0f8` | fond enfant pendant la plage « école » |
| `--bg-parent` | `#f6f3ee` | fond de l'app parent |
| `--surface-card` (alias `--surface`) | `#ffffff` | cartes |
| `--surface-muted` | `#e9e5dc` | puces, tuiles d'état |
| `--ink` | `#1c2431` | texte principal, bouton « Je prends en charge », toast |
| `--sos` | `#c8261b` | bouton SOS, écran de maintien, bandeau d'alerte parent |
| `--sos-deep` | `#8e170f` | écran « Alerte envoyée » |
| `--call` | `#0b795c` | appeler, actions positives, onglet actif |
| `--navy` | `#203f82` | « J'arrive », pastille « école » |
| `--tint-peach` / `--accent-orange` | `#ffe3ce` / `#e9814a` | contact 1 (Maman), « Viens me chercher » |
| `--tint-sky` / `--accent-blue` | `#d6edff` / `#3d80d1` | contact 2 (Papa), « Tout va bien », « Où est … ? » |
| `--tint-lilac` / `--accent-violet` | `#e9e1f9` / `#7b5ccc` (approx.) | contact 3 |
| `--tint-mint` | `#d5f1e3` | contact 4, « Je suis arrivé », puces « autorisé » |
| `--tint-butter` / `--accent-yellow` | `#fef0c1` / `#f6b82f` | « Je suis en retard », avertissements, Messages |

Rayons généreux (≈ 24 px pour les cartes, pilule pour boutons et puces).
Zones tactiles enfant ≥ 64 px (CdC §7.3) ; les vignettes de contact en font bien plus.

### Jetons de structure (NAR-182)

| Jeton | Valeur | Usage |
|---|---|---|
| `--on-color` | `#ffffff` | texte et fond blanc posés sur une couleur (bandeau marine, fond du QR) |
| `--warning-bg` / `--warning-ink` | `--tint-butter` / `#5c3d00` | avertissement (ni erreur ni succès), encre ≥ 7:1 |
| `--fs-h1` / `--fs-h2` | `2rem` / `1.15rem` | titres de page et de section (règles globales `h1`, `h2`) |
| `--fs-body` / `--fs-small` | `1rem` / `0.9rem` | texte courant, texte secondaire et petits boutons |
| `--space-1` … `--space-6` | 4, 8, 12, 16, 24, 32 px | espacements (échelle de 4 px) |
| `--radius-pill` | `999px` | boutons et puces |
| `--tap` / `--tap-child` | `48px` / `64px` | zone tactile minimale, app parent / app enfant |
| `--focus-ring` / `--focus-offset` | `3px solid var(--accent)` / `2px` | anneau de focus clavier |

`h1` et `h2` sont stylés globalement (`src/style.css`) : un composant ne redéfinit que
la marge, ou la taille quand l'écran l'exige (écrans enfant, titres de jour du journal).

## Composants d'interface (`src/components/ui/`)

- **`AppButton`** — tout bouton d'action. `variant` : `primary` (défaut, fond `--accent`),
  `ghost` (contour), `danger` (fond `--danger`), `link` (texte souligné), `danger-link`
  (texte souligné rouge) ; `small` (texte `--fs-small`, moins de marge interne) et
  `block` (pleine largeur) se combinent avec toute variante. Toujours ≥ `--tap` (48 px) de
  haut, `type="button"` par défaut (`type="submit"` à demander), anneau `--focus-ring` au
  clavier ; désactivé en couleurs pleines (`--text-mute` sur `--surface-muted`), lisible.
  **Jamais désactivé pour une saisie incomplète** (NAR-222) : seulement pendant un envoi
  (`busy`). Le formulaire (`novalidate`) vérifie à l'envoi, montre l'erreur sous chaque champ
  fautif (`FormField` `error`, textes `t.forms.*`) et met le focus sur le premier
  (`focusFirstInvalid`, `src/lib/formErrors.ts`) ; rien à enregistrer : un message le dit.
  Les classes globales `.btn`, `.btn-ghost`… restent pour un `RouterLink` présenté en bouton.
- **`AppIcon`** — icône du jeu unique `src/components/ui/icons.ts` (tracés en ligne, sans
  bibliothèque), par `name`. Décorative par défaut (`aria-hidden`) ; avec `label`, image
  nommée (`role="img"`). `size` fixe la largeur (24 par défaut), la hauteur suit le cadre.
  Une icône nouvelle s'ajoute au jeu, jamais en `<svg>` local.
- **`StatusBlock`** (NAR-183) — tout état de chargement, d'erreur de chargement ou de liste
  vide. `state` : `loading` (anneau `--accent` sur `--surface-muted` et texte visibles, zone
  `role="status"` lue une fois ; anneau immobile sous `prefers-reduced-motion`), `error`
  (bandeau `.error`, `role="alert"`, « Réessayer » en `AppButton` ghost, événement `retry`),
  `empty` (texte `--text-soft`, emplacement `action` facultatif). `fill` réserve la hauteur
  d'une zone de page, `card` le présente en carte. Un écran garde **un seul** bloc de
  chargement du début à la fin (famille puis enfants) pour n'être annoncé qu'une fois ; les
  relectures qui laissent le contenu affiché gardent leur estompage (`aria-busy`).
- **`SectionCard`** (NAR-186) — carte de section : `title` en `h2` qui nomme la `<section>`,
  `help` facultatif dessous (classe globale `.help`, `--text-soft`), emplacement `aside` à
  droite du titre (compteur), contenu en emplacement par défaut. `level="1"` (NAR-185) : le
  titre devient le `h1` de la page quand la carte l'occupe seule, avec l'apparence d'un `h2`.
- **`ToggleSwitch`** (NAR-186) — interrupteur : `<button role="switch" aria-checked>`, zone
  ≥ `--tap`, `v-model` contrôlé (l'état affiché reste celui du parent, pas d'affichage
  anticipé), `disabled`, libellé dans le bouton (`hideLabel` : lu seulement), `description`
  reliée par `aria-describedby`. Sélectionnable en e2e par `getByRole('switch', { name })`.
- **`FormField`** (NAR-186) — champ : libellé (`for`/`id`), `help` et `error` reliés par
  `aria-describedby`, `aria-invalid` sur erreur. Le champ vient de l'emplacement, qui reçoit
  `control` à poser dessus (`v-bind="control"`) ; id généré si absent. Libellés de champ en
  casse normale, `--fs-small`, `--text-soft` (≥ 7:1).
- **`PageHeader`** (NAR-222, maquette 07) — en-tête des sous-écrans : flèche de retour seule
  (vrai lien, ≥ `--tap`, nommée par `backLabel`, clic par `backTo`), `title` en `h1` centré
  (absent pendant un chargement), emplacement `aside` à droite (sélecteur d'enfant). Ajout et
  modification d'un enfant ou d'un contact, appairage, Mon compte. Les sections de Réglages
  gardent `BackLink` jusqu'au maître/détail de NAR-223.
- **`ColorPicker`** (NAR-207, NAR-222) — couleur d'avatar : vrais boutons radio (flèches du
  clavier), nom écrit sous chaque pastille, coche sur fond `--ink` sur la couleur choisie ;
  à l'ajout, la moins portée est choisie d'office (`leastUsedColor`, même règle que le serveur).
- **Champs** (NAR-222) : `.input` blanc (`--surface`), bord `--border-strong` de 1,5 px, anneau
  de 3 px au focus, bord `--danger` si `aria-invalid` ; exemple de saisie en italique
  `--text-mute`, jamais confondu avec une valeur. Case de consentement encadrée, texte en
  taille normale, bord `--danger` sur erreur.
- **Mise en page de l'ordinateur** (NAR-223, maquettes 02 et 05) — ≥ 1024 px (`DESKTOP`,
  `useMediaQuery`) : barre latérale de `--rail-width` (248 px) pleine hauteur, nom de l'app en
  tête, onglets en lignes (actif sur `--accent-soft`), compte (nom, famille) en bas vers Mon
  compte ; seuls les onglets portent `aria-current`. Routes `meta.wide` (accueil, Réglages) :
  colonne de 1200 px, les autres gardent 720 px. Accueil : cartes à gauche, « Aujourd'hui » de
  l'enfant choisi à droite (sa carte ne le répète pas). Réglages : maître/détail, liste montée à
  gauche (rien n'est relu en changeant de section, `aria-current` sur la section ouverte),
  section à droite en `h2` sous le `h1` « Réglages » ; `/espace/reglages` ouvre la première
  section par `replace`. Sous 1024 px : rien ne change (une page par section). Tests e2e de
  parcours à 960 px ; mise en page de l'ordinateur : `desktop-layout.spec.ts`,
  `wide-navigation.spec.ts`.
- **Accueil parent et carte enfant** (NAR-227, maquettes 01 et 02) — en-tête « Bonjour Hanta »
  + initiale du compte (téléphone), date du jour + « + Ajouter un enfant » (ordinateur), titre
  « Vos enfants ». Carte : bord jaune (à vérifier) ou rouge (ne répond plus), badge d'état et
  « vu à », bandeau « Batterie faible · 12 % » + « Signalé il y a … . Pensez à lui rappeler de
  charger. », puis **Appeler** (plein) et **Message** (teinté `--accent-soft` / `--accent-deep`),
  puis une ligne d'état discrète (02/12/2026 : texte, plus de pastilles qui ressemblaient à des boutons) —
  icônes qui suivent le relevé (batterie remplie selon le pourcentage, éclair en charge ; Wi-Fi, mobile, aucun
  réseau ; carte SIM barrée), valeur en défaut en tête, en rouge et encadrée, « relevé il y a … » dessous
  (« ancien relevé » au-delà de 30 min) —, puis la ligne « Aujourd'hui · N
  appels, N bloqués › » (`TodaySummary`). Sans téléphone : « Téléphone non relié », phrase en
  3 étapes, « Relier le téléphone » avec l'icône QR. « ⋯ » sans contour. Ordinateur : panneau
  « Derniers événements » à droite, « Voir tout le journal › » en bas ; actions teintées
  (« Autoriser ce numéro »).
- **`DisclosureCard`** (NAR-228) — section repliable d'une page longue : `<details>`/`<summary>`
  natifs (clavier et lecteur d'écran sans code), pastille d'icône ronde (`icon`, comme les lignes
  de Réglages), titre en `h2`, résumé d'une ligne, chevron qui tourne à l'ouverture ; `open`
  pour la déplier d'office. Une `.card` rangée dedans perd son cadre (pas de double marge).
- **Page Famille** (NAR-228, design créé sans maquette d'après Réglages) — carte du nom
  (« Renommer » avec icône crayon), puis « Membres et invitations » (dépliée d'office,
  « N membres »), « Données de la famille » (gestionnaires ; texte à gauche, « Exporter » à
  droite), lien « Mon compte » au même gabarit (icône compte, résumé, chevron) ; zone sensible
  seule en bas. Boutons de formulaire avec icône : créer (plus), enregistrer (coche), annuler,
  retirer et quitter (croix), envoyer l'invitation (enveloppe), exporter (téléchargement).
  Création de la famille : la langue, puis deux liens discrets « Mon compte » (seul accès au
  compte sans famille) et « Déconnexion ».
- **Mon compte** (NAR-228) — chaque carte (`SectionCard` `icon`) porte sa pastille : langue et
  session (globe), notifications (cloche), double authentification (bouclier), navigateurs
  (écran), application mobile (téléphone) ; boutons avec icône : déconnexion, nouveaux codes,
  retirer (croix), supprimer (corbeille).
- **Configurer le téléphone** (NAR-229, design créé sans maquette) — étapes en pastilles
  numérotées (cercle `--accent`), chacune avec son icône dans une tuile `--surface-muted`
  (réinitialiser, toucher l'écran, scanner le QR) ; « Étape n sur 3 » lu seulement. Ordinateur
  (`meta.wide`) : étapes à gauche, QR à droite, affiché au clic comme sur téléphone (un nouveau
  jeton annule le QR déjà affiché ailleurs : jamais créé sans geste). Boutons avec icône (QR, nouveau QR, retirer) ; titre « Téléphones
  appairés » avec la pastille téléphone, cartes des téléphones sans icône (demande utilisateur).
- **Journal** (NAR-231, design créé sans maquette, d'après les cartes et les lignes du journal) —
  jour et filtre (02/12/2026, plus de tuiles) : sous le titre, deux boutons pilules à parts égales (48 px, bord
  `--border-strong`), « [calendrier] Aujourd'hui ▾ » (calendrier natif, sans flèches) et « [icône] Tout ▾ » (filtre choisi :
  bord `--accent`, fond `--accent-soft`, encre `--accent-deep` ; point rouge s'il y a des appels bloqués ou un SOS ce jour) ;
  sous 360 px, sans chevron. Le filtre ouvre une feuille du bas « Afficher dans le journal » (« Nombres : <jour> » en tête) :
  Tout, SOS, Appels, Bloqués, Messages, Sorties du verrou, chacun avec sa pastille d'icône teintée 40 px identique à celle
  des lignes, son nombre du jour à droite (« Tout » : le total ; bloqués et SOS en rouge dès 1) et une
  coche pour le choix actif ; un choix ferme la feuille. La liste du jour est à sa
  hauteur naturelle (02/12/2026 : plus de cadre défilant) ; seule la page défile, quand le journal dépasse l'écran ;
  pas de ligne « Filtre : … · Tout afficher » (lue par les
  lecteurs d'écran seulement, NAR-243) ; numéro d'un appel bloqué jamais coupé (heure en haut à droite de la ligne).
  Sélecteur de jour (NAR-233) : « Aujourd'hui », « Hier », sinon la date en toutes lettres (coupée par une ellipse
  si la place manque) ; le bouton ouvre le calendrier natif ; 90 jours au plus, jamais demain. Une
  seule carte par jour affiché, sans titre de jour (le sélecteur le dit) ; « Rien ce jour-là. »
  Sélecteur d'enfant (dès deux enfants) à droite du titre, sur la même ligne (position de la
  maquette 05 ; menu déroulant gardé à la place de ses onglets avatars, qui ne tiennent pas à
  trois enfants ou plus, décision utilisateur NAR-232). Réglages au
  téléphone : même place, à droite du titre ou du retour « ‹ Réglages » dans une section.
- **Réglages** (NAR-232, maquette 05) — les six sections dans une seule carte, lignes séparées de
  4 px, 24 px sous le sélecteur d'enfant ; elles tiennent sans défiler à 360 × 640. Pastille
  d'icône en carré arrondi
  (`--surface-muted`, 12 px), titre, description courte (ce que règle la section, `--text-soft`),
  état en gras ; section ouverte sur `--accent-soft`, pastille blanche. Pas de ligne « Téléphone de
  Fy » sur les sections : le sélecteur nomme l'enfant (un seul enfant : avatar et prénom à sa
  place) ; la fiche d'un contact la garde (son en-tête ne dit pas l'enfant). Carte « Téléphone
  de Fy » en tirets sous les sections : état du téléphone, « Gérer le téléphone » (gestionnaire). Contacts : aide « Seuls ces numéros peuvent
  appeler Fy… », compteur en badge `.count-badge`, ligne rang · avatar (48 px, 40 sous 560 px) ·
  nom + rôle en badge `--surface-muted` · numéro, flèches d'ordre en chevrons sans cadre ; écran
  large : « Modifier » bordé, téléphone : la ligne ouvre la fiche ; ajout en bouton teinté
  `.btn-tinted` avec « + ». Mêmes règles pour Applications (badge, ajout teinté) et Plages (ajout
  teinté). Boutons des formulaires avec icône : enregistrer (coche), annuler (croix), modifier
  (crayon), retirer (corbeille, aussi sur la confirmation), déverrouiller (cadenas), remettre le
  texte par défaut (flèches). Champs du code parent sur toute la largeur.
- **Invitation** (NAR-230, design créé sans maquette) — carte centrée, pastille enveloppe
  (`--accent-soft` / `--accent-deep`), « Hanta vous invite dans « Famille Rakoto » comme
  Contact. » (sans invitant connu : « Vous êtes invité à rejoindre… »), « Rejoindre la famille »
  pleine largeur avec coche ; connexion et inscription avec
  leurs icônes.
- **`BackLink`** (NAR-195) — lien de retour en tête d'écran (« ‹ Réglages », « ‹ Accueil ») :
  chevron + libellé `--accent`, ≥ `--tap`, vrai lien (`href`) dont le clic passe par `backTo`
  (`src/lib/navigation.ts` : retour de l'historique si l'écran précédent est la cible, sinon
  remplacement) ; `ariaLabel` donne le nom complet lu. Remplace tout « Annuler » de navigation.

Tout autre contrôle sans règle de focus propre reçoit l'anneau par une règle globale de
spécificité nulle (`:where(button, a, …):focus-visible`).

## Écrans

App **enfant** (Android, mode appareil dédié). Maquette allégée du 25/11/2026 (12 planches
avant/après et note) : `docs/maquettes/2026-11-enfant/`, appliquée écran par écran (NAR-236).

1. **Accueil** (NAR-237, planche 01) — heure 44 px alignée à gauche et date dessous (ni réseau
   ni batterie : déjà dans la barre système) ; cadenas du code parent en haut à droite (rond de
   44 px, cible 64 px) ; indicateur « Papa regarde où tu es » ; grille 2×2 de contacts (avatar
   68 px, prénom, « Appeler » et son icône : une seule action, toute la vignette appelle) ;
   « Dire à mes parents » en bouton pleine largeur (`--tint-butter`) ; rangée d'apps
   autorisées ; pied compact : SOS de 172 px de large (64 px de haut, cible de l'enfant, au lieu
   des 60 px de la maquette), « Garde le doigt 3 secondes » dessous. **Plus de 117 sur
   l'accueil** (décision utilisateur du 25/11/2026) : il reste sur l'écran du SOS en cours,
   l'alerte envoyée et les écrans d'attente ou d'erreur.
   **États** (NAR-238, planches 02 à 05) : pastilles d'une ligne sous l'heure (école marine
   `--navy` avec chapeau, localisation `--tint-sky`, filtrage inactif ambre `--warning-bg`
   « Appels pas encore filtrés » ; détail et « Activer » seulement téléphone ouvert) ; sans
   contacts : rond pêche 112 px (pictogramme famille), « Ta famille arrive bientôt » ; avec des
   applications : icônes de 46 px sur 4 colonnes, au-delà de 3 une case « Plus » montre les
   autres, vignettes resserrées (avatar 58 px) pour tout voir sans défiler ; plage « école » :
   fond bleu pâle, un seul contact en vignette large (avatar à gauche), contacts masqués en
   fantôme (cadre en tirets, avatars pâles, « Papa, Tonton et Mamie reviennent à 23:30 ») ; mode
   parent : barre verte en haut (« Mode parent / jusqu'à … », engrenage, « Reverrouiller » blanc ;
   visuels de 44 px dans des cibles de 64 px), sans cadenas.
2. **SOS — maintien** (NAR-239, planche 10) — pendant l'appui de 3 s, voile plein écran
   `--sos-veil` (sans capter le toucher), décompte 3 · 2 · 1 en très grand, « Continue
   d'appuyer… », « Tes parents seront prévenus. Lâche le doigt pour annuler. » ; anneau blanc qui
   fait le tour du bouton en 3 s, secondes passées dessous (« 1 » au décompte et « 2 s sur 3 »,
   `--sos-veil-ink`) ; le bouton ne change
   jamais de taille (le doigt n'en sort pas). Rien n'est lancé avant la fin. Vibration à chaque
   seconde : pas encore (permission `VIBRATE`, nouvelle coque, à valider).
3. **SOS en cours** (NAR-239, planche 11) — fond `--sos-deep`, « ALERTE EN COURS » / « On
   prévient ta famille », étapes dans une carte translucide : faite (coche blanche), en cours
   (initiale du contact appelé, « ça sonne… »), à venir (cercle en tirets, « Ensuite : … / si
   Maman ne répond pas ») ; « Appeler les secours · 117 » blanc, « Annuler l'alerte » bordé.
   **Alerte envoyée** (planche 12) — réussites en coches (« SMS envoyé à ta famille » : le SMS part
   aux contacts parents, sinon à tous ; « Ta position est dans le SMS ») ; personne n'a répondu : carte blanche « PERSONNE N'A RÉPONDU /
   Si tu es en danger, appelle les secours. » et « Appeler le 117 » rouge ; « Fermer » en lien
   discret, qui cache l'écran sans arrêter le service (sirène gardée sur le composeur). SOS en
   échec : « Le SOS n'a pas pu partir », même carte des secours sans « Personne n'a répondu ».
   Écart : pas de « sonne depuis 8 s » (le service ne donne pas l'heure de l'appel).
4. **Messages rapides** (NAR-240, planche 07) — flèche de retour ronde (44 px, cible 64) et titre
   à gauche, aide « Touche un message, ta famille le reçoit. » (écart à la maquette, qui nomme Maman et
   Papa : chaque membre de la famille reçoit le message), quatre grandes tuiles icône + texte, la tuile envoyée bordée `--call` avec une
   coche ; confirmation en bas sur fond `--ink` avec pastille verte : « « Je suis arrivé » envoyé
   à ta famille » (coche et contour une fois parti, pas en file hors ligne), puis « … · Maman l'a vu · 16:05 ».
   **Code parent** (planche 08) — flèche de retour en haut à gauche (plus de « Fermer » dans le
   pavé), cadenas blanc sur rond `--ink` de 64 px, titre, « Réservé aux parents. », six points ;
   code faux : points rouges et « Code incorrect, réessaie. » juste dessous ; touches pleines
   `--surface-muted` de 78 px, sans contour, effacer en icône. Retour d'Android : ferme le panneau
   du dessus (pile des feuilles), jamais l'app.
   **Paysage** (NAR-242, planche 06 ; écran couché de 500 px de haut au plus, CSS seul) — trois
   colonnes sans défiler : à gauche (190 px) l'heure, la date et les pastilles, le cadenas épinglé
   en bas ; au centre les contacts sur une rangée (avatar 58 px), « Dire à mes parents » et les
   applications ; à droite (150 px, filet à gauche) le SOS rond de 112 px et sa consigne, anneau
   rond pendant l'appui. Moins de 720 px de large : colonne de gauche de 130 px, avatar 44 px,
   « Appeler » sans icône. 5 ou 6 contacts : deux rangées de 3 (avatar 40 px et prénom, sans
   « Appeler »). Colonne du SOS : 136 px utiles plus la zone sûre de droite ; halo de 4 px pendant
   l'appui (l'anneau reste visible) ; mode parent : barre au-dessus des deux colonnes.
   **Écrans sans famille** (attente, erreur, téléphone retiré ; NAR-241, planche 09) — message
   pour l'enfant au centre (« Akaiky », titre, phrase, « Réessayer » si utile) ; téléphone ouvert
   par un parent : une seule carte blanche avec la pastille « Mode parent · jusqu'à … »,
   « Libérer ce téléphone » (seule action principale) et « Supprime tous les verrous Akaiky. »
   dessous, « Reverrouiller maintenant » en lien ; « Code parent » en lien si verrouillé ;
   « Appeler les secours · 117 » en bas, bordé `--sos-line` (sans famille, le SOS ne prévient
   personne).
5. **Plage « école »** — depuis NAR-238 (planche 04) : pastille « École jusqu'à 16:00 », seuls
   les parents restent, les autres en fantôme « Papa, Tonton et Mamie reviennent à 16:00 », SOS
   toujours là.

App **parent** (Android + iOS), barre d'onglets Accueil · Journal · Réglages · Famille. Selon la
largeur (NAR-208) : barre du bas sur téléphone ; à partir de 768 px, onglets regroupés au centre
sous la colonne de contenu (720 px) ; à partir de 1024 px, rail à gauche (`--rail-width`, 96 px),
onglets empilés en haut, colonne centrée dans la place restante. Mêmes liens et même ordre partout :

6. **Accueil** — sélecteur d'enfant en puces (+ ajouter), carte enfant (joignable / vu
   il y a…, mode), tuiles Batterie · Réseau · Carte SIM, « Appeler Fy », « Où est Fy ? »
   (+ mention « Fy verra que vous consultez sa position »), « Aujourd'hui » (extrait du journal).
7. **Alerte SOS** — bandeau rouge « Fy a besoin d'aide », heure, batterie ; carte avec
   cercle de précision ; adresse approximative « En direct · mis à jour il y a 8 s ·
   ±15 m » ; qui est appelé / qui a vu ; Appeler · J'arrive · Je prends en charge.
   Livré par NAR-249 (`SosAlertView.vue`, planche `docs/maquettes/2026-11/08-alerte-sos-parent.png`), plein
   écran sans onglets : bandeau `--sos` (triangle, « ALERTE SOS », « il y a 12 s », titre, « Déclenché à 17:42 ·
   batterie 61 % »), zone de carte, carte de position chevauchante (point rouge, « En direct · mis à jour il y a
   8 s · ±15 m »), carte « qui fait quoi » (une ligne par membre, pastille de couleur), Appeler (`--call`) et
   J'arrive (`--navy`) côte à côte, « Je prends en charge » (`--ink`) pleine largeur, mention dessous.
   Carte (NAR-205) : fond OpenStreetMap auto-hébergé (style clair de Protomaps, sans icônes), pastille de l'enfant
   (initiale, couleur de l'enfant, bord blanc), cercle de précision `--sos`, mention « © OpenStreetMap » en haut à
   droite (la carte de position la recouvre en bas). Sans WebGL2 ou sans fond installé : l'enfant et son cercle sur
   `--surface-muted`, avec « Carte indisponible sur ce téléphone ».
   **Écarts** : pas d'adresse (aucun géocodage) : les
   coordonnées à 5 décimales à la place de « [Adresse approximative] » ; pas de ligne « le téléphone de Fy
   l'appelle… » (état de la cascade non remonté, NAR-181) ; lien « Retour à l'accueil » en bas (sortie de l'écran
   plein, absente de la planche). Bandeau des alertes en cours en tête de chaque onglet (rouge `--sos`, pris en
   charge `--sos-deep`, « Voir l'alerte › »), sans maquette, même langage que l'en-tête de l'alerte.
8. **Réglages** (téléphone de l'enfant) — contacts autorisés ordonnés par glisser
   (« L'ordre sert aussi pour les appels SOS », 4 sur 6, rôle de chacun), applications
   autorisées en puces, plage « École », sirène pendant un SOS, « Déverrouiller 15 min ».
   Depuis NAR-185 : un **résumé** (une ligne ≥ 48 px par section : icône, titre, état réel
   en une ligne, chevron ; tient sans défiler à 360 px pour un enfant), chaque section sur
   sa page (`/espace/reglages/<section>`, retour « ‹ Réglages » = retour de l'historique),
   sélecteur d'enfant en haut, même enfant partout.
   Carte **Code parent**, sortie du verrou (NAR-216, sans maquette : langage de l'existant) :
   état réel du téléphone sur la ligne d'état (cadenas ouvert couleur accent, « Téléphone ouvert
   jusqu'à 14:32, avec le code parent » ou « …, à distance »), qui remplace « Déverrouillage
   demandé jusqu'à … » ; bouton plein « Reverrouiller maintenant » (cadenas) à la place de
   « Déverrouiller 15 min » tant que le téléphone est ouvert ou la demande en attente, avec son
   aide dessous ; confirmation par la feuille commune (`ConfirmSheet`) ; « Reverrouillage
   envoyé : … dès que le téléphone sera joignable » en aide sous l'état. Un contact voit l'état,
   aucun bouton.
   « **Où est … ?** » (NAR-205, sans maquette ; l'ancienne planche 6 le mettait sur la carte de l'enfant, la planche
   01 de 2026-11 l'a remplacé par « Message ») : entrée en tête du menu « ⋯ » de la carte de l'enfant, ouvert à tout
   membre dès qu'un téléphone est relié. Page de la coquille : « ‹ Retour », titre, « Fy verra que vous consultez sa
   position » (icône info), carte arrondie (420 px au plus), carte de position comme l'alerte SOS (point vert si le
   relevé répond à la demande, gris sinon), « Redemander » si le téléphone n'a pas répondu en 2 minutes.
9. **Journal** — filtres Tout · Appels · Bloqués · Messages · SOS, groupé par jour,
   « Autoriser » sur un appel bloqué, mention « gardé 90 jours, puis effacé ».
10. **Appairage, étape 3 sur 3** — QR « Valable 15 minutes · usage unique », liste des
    étapes (réinitialisé, 6 touches sur l'écran de bienvenue, scanner + Wi-Fi), mise en
    garde « verrouillé, sortie avec le code parent à 6 chiffres ».

## Écarts à trancher entre maquette et cahier des charges

- **Carte** (écran 7) : fond de carte à choisir sans service tiers qui verrait les
  positions d'enfants (CdC §7.1) — `ampy-carte`.
- **« Appeler les secours · 117 »** : 117 est le numéro de police à Madagascar ; dépend
  du marché (CdC §12.1).
- **« Messages » dans la rangée d'apps enfant** : la maquette en fait une app ; le CdC
  la place à part (§4.4). Même écran, à garder hors du quota de 2 à 4 apps autorisées.
- **Écran 6 « Mode libre »** : correspond à la sortie temporaire du mode verrouillé
  (§5.3) ; libellé à valider.
- Écrans absents de la maquette : inscription, famille / invitations, code parent,
  back-office, réception d'un appel entrant, journal d'une plage horaire, consentement RGPD.

## État appuyé (02/12/2026)

La zone bleue du navigateur au toucher est retirée (`-webkit-tap-highlight-color: transparent`). Tout ce qui se
touche s'enfonce et s'assombrit le temps de l'appui : jetons `--press-scale` (0,97) et `--press-dim` (0,92), 0,12 s ;
liens dans un paragraphe estompés ; bouton transparent (`.btn-ghost`) : fond `--surface-muted`. Jamais sur un élément
désactivé ; jamais de changement de taille sur le bouton SOS de l'enfant (`data-no-press`). « Réduire les animations » :
assombrissement seul.

## Menu « ⋯ » d'un enfant (02/12/2026)

Chaque action a son icône dans une pastille neutre 36 px (`--surface-muted`) : Où est … ? (repère), Modifier (crayon),
Téléphone (téléphone), Code parent (cadenas).

## Couleur des icônes (02/12/2026)

Chaque icône a sa couleur, la même partout dans l'app parent (jetons `--icon-*` de `src/style.css`) : appel bleu
(`--accent-blue`), message vert (`--call`), alerte, SOS et appel bloqué rouge (`--sos`), cadenas, cloche et école orange
(`--accent-orange-deep`), lieu et personnes violet (`--accent-violet`), jour, heure et téléphone marine (`--navy`),
modifier, rafraîchir, télécharger et liste bleu, coche, bouclier et « + » vert, supprimer et déconnexion rouge
(`--danger`), réglages gris (`--ink-soft`). Pastille d'icône (`.icon-chip`) : fond de cette couleur, icône blanche. Icône
seule : de cette couleur. Sur un fond plein (bouton plein, bandeau, pastille d'état, barre d'onglets), l'icône garde la
couleur du texte. App de l'enfant et pastilles des messages rapides : inchangées.

## Refonte de l'app parent (maquette du 10/12/2026, NAR-262)

Maquette « Akaiky parent — refonte web et mobile » (48 écrans téléphone, 2 ordinateur), jointe à NAR-262, livrée par
tranches (NAR-263 à NAR-271). Écarts et nouvelles fonctions à décider : NAR-264.

**Tranche 1 (NAR-263) : langage commun.**
- **Boîte de confirmation** (`ConfirmSheet`) : carte centrée, marges autour, coins de 24 px. En tête, une pastille ronde de
  52 px avec l'icône de l'action (`confirmIcon`, sinon l'avertissement), sur la teinte de son ton : `danger` (rouge,
  retirer, supprimer) ou `primary` (vert, reverrouiller). Puis le titre (1,35 rem), le texte ou la liste des conséquences,
  l'action pleine largeur de la couleur du ton, et « Annuler » bordé. Avec mot de passe, elle reste une **feuille du bas**
  (le clavier pousse le contenu) : poignée, titre et ×.
- **Feuille du bas** (`ChildSheet`) : poignée de 40 × 5 px, titre et sous-titre facultatif à gauche, × de 48 px à droite ;
  plus de grand bouton « Fermer ». Échap, retour Android et fond la ferment toujours.
- **Barre d'onglets** (téléphone) : l'icône de l'onglet actif sur une pastille `--accent-soft` ; la barre latérale de
  l'ordinateur garde sa ligne teintée.

**Tranche 2 (NAR-265) : accueil.**
- **En-tête** : la date (« Jeudi 10 décembre »), puis « Bonjour Hanta » en titre ; l'initiale du compte à droite.
- **Carte d'enfant** : avatar dans un anneau de la couleur de l'état (vert en sécurité, jaune à vérifier, rouge si le
  téléphone ne répond plus ou pendant un SOS), pastille « En sécurité » à point (les autres états gardent leur icône),
  « vu à … ». Appeler et Message, puis trois raccourcis en tuiles (Où est Fy ?, Code parent pour les gestionnaires,
  Réglages), la ligne d'état du téléphone (batterie, réseau, carte SIM, « Actualiser » : gardée, écart à la
  maquette), puis « Aujourd'hui » et des puces colorées (SOS rouge, appels bleu, bloqués orange, messages vert, sorties
  du verrou gris), la phrase complète
  restant le nom du lien.
- **SOS en cours** (non pris en charge) : pastille « SOS en cours », anneau rouge, « Position en direct », carte en tête de liste, « Appeler Fy »
  et « Où est Fy ? » ; ni raccourcis ni puces. Le bandeau devient une grande carte rouge : « SOS en cours · il y a 1 min »,
  « Fy a besoin d'aide », « Personne n'a encore pris en charge », bouton blanc « Ouvrir l'alerte », × en haut à droite.
  Il reste en tête de chaque onglet (écart : la maquette le place sous l'en-tête de l'accueil).
- **Enfant sans téléphone** : « Téléphone pas encore relié » en texte, « Reliez son téléphone … (3 étapes, 5 min). » et
  « Relier le téléphone de Tiana ».
- **« Ajouter un enfant »** : lien simple centré avec « + », plus de tuile en pointillés.
- **Menu d'un enfant** : le prénom en titre (annoncé « Actions pour Fy »), l'état en sous-titre ; Où est Fy ?, Journal de
  Fy, Code parent, Téléphone de Fy, Modifier le profil, chacun avec une flèche.

**Tranche 3 (NAR-266) : journal.**
- **Jour puis filtre**, l'un sous l'autre sur toute la largeur. Le filtre dit « Tout · 5 événements », avec le nombre
  de SOS et d'appels bloqués du jour en pastille rouge. Pas de flèches de jour (décision du 02/12, voir NAR-264).
- **« À traiter · N »** (gestionnaires, filtres Tout et Bloqués) : le dernier appel bloqué de chaque numéro complet qui
  n'est pas un contact, en carte pêche, « Appel bloqué · 15:31 », « +261 … n'est pas dans les contacts. Le téléphone
  n'a pas sonné. », bouton « Autoriser ». Ces lignes sortent de la chronologie. « Ignorer » attend NAR-264.
- **« Chronologie »** : heure à gauche, pastille d'icône, titre et détail ; plus de liseré ni de fond teinté pour les
  appels bloqués et les SOS (la couleur tient à la pastille).
- **Feuille « Filtrer le journal »** : enfant et jour en sous-titre, nombres en pastilles (SOS en rouge, appels bloqués
  en orange dès 1), note « Les pastilles en couleur signalent ce qui demande votre attention. ».
- **Feuille « Autoriser ce numéro ? »** : encadré pêche « +261 … a essayé d'appeler Fy à 15:31. », champ « Nom affiché
  sur le téléphone de Fy » (obligatoire), rang (« Il deviendra le 4e contact autorisé sur 6, appelé en dernier en cas de
  SOS. ») ; Annuler / Autoriser. Liste pleine : explication et « Gérer les contacts ».

**Tranche 4 (NAR-267), première partie : résumé des réglages et choix de l'enfant.**
- **Carte du téléphone en tête** : pastille téléphone, modèle (« Samsung Galaxy A10 », sinon « Téléphone de Fy »),
  « Relié · vu à 16:20 », « · déverrouillé jusqu'à … » pendant une sortie, ou « Téléphone pas encore relié » ; elle ouvre
  « Téléphone de Fy » pour un gestionnaire. Écart : « verrouillé » n'est pas affiché (le serveur ne sait pas si le
  téléphone est armé).
- **Trois groupes**, titre en petites capitales et carte chacun : Qui peut joindre Fy (Contacts, Messages rapides),
  Ce que Fy peut utiliser (Applications, Plages horaires), Sécurité (Code parent, SOS). Plus de ligne de description
  sous le titre de section : le résumé seul. Les six lignes ne tiennent plus sans défiler à 360 × 640 (écart assumé à
  NAR-185, la maquette prime).
- **Feuille « Afficher les réglages de »** (« le journal de » dans le Journal) : chaque enfant en carte bordée
  (« Téléphone relié » / « Téléphone pas encore relié »), l'enfant affiché bordé d'accent et coché, « + Ajouter un
  enfant », note « Les réglages s'appliquent au téléphone de l'enfant choisi. ».

**Conformité au PDF (10/12/2026), écarts restants assumés.**
- Accueil : « N À TRAITER » (dernier appel bloqué à autoriser, ouvre le journal filtré) et pastille orange du nombre sur
  l'onglet Journal ; caché pendant un SOS. La ligne d'état du téléphone (batterie, réseau, SIM, « Actualiser ») reste une
  ligne à part, avant Appeler / Message (le PDF la résume en « Vu il y a 2 min · Wi-Fi · batterie 64 % »).
- Journal : pastilles d'icône claires (`.icon-chip.soft`), titres « SOS résolu », « « Je suis arrivé » », « Sortie du
  verrou » et détails « Décroché · 2 min 14 s », « Code parent · 10 min » ; « Aujourd'hui, 10 décembre ». « Ignorer » et
  les flèches du jour : NAR-264.
- Réglages : sur téléphone, « ‹ Titre » en tête de chaque section (le titre n'est plus dans la carte) ; « Applications » ;
  icônes cadenas (code parent) et bulle (messages) ; « 3 sur 6 · ordre d'appel SOS » ; pastille « Active » des plages.
  SOS garde la sirène (cloche dans le PDF).
- Confirmations : « Déverrouiller le téléphone de Fy pendant 15 min ? » (nouvelle, avant l'envoi), « Reverrouiller le
  téléphone de Fy maintenant ? » avec « Laisser ouvert jusqu'à 16:52 », « Retirer Papa des contacts de Fy ? » avec le
  suivant qui monte, « Retirer Papa » / « Garder ».

**Tranche 4 (NAR-267), sections : Applications, Code parent, Plages (pages 22, 23, 25, 34, 45).**
- **Applications** : intro hors carte ; carte « Toujours disponibles » (Téléphone, Messages, SOS en puces) ; carte « Choisies
  par vous » (« 1 sur 4 », lignes icône · nom · « Retirer » en rouge, puis un « + Emplacement libre · ajouter » en pointillés
  par place libre) ; feuille « Ajouter une application » (places libres en sous-titre, recherche, « Sur le téléphone de Fy »,
  « Ajouter » par ligne, note « Les navigateurs ne peuvent pas être ajoutés. »). Écarts : pas de date d'ajout ni de
  description des applications (le serveur ne les a pas) ; la note ne cite pas les réseaux sociaux (non bloqués).
- **Code parent** : carte du code (intro, « •••••• défini le 20 novembre », « Changer le code » sur toute la largeur), carte
  « Déverrouiller à distance » ; pendant une sortie, carte orange en tête (« Téléphone ouvert · encore 12 min », « Jusqu'à
  16:52 », barre de temps, « Reverrouiller maintenant »). Écarts (NAR-264) : pas de 30 min / 1 h, ni « Prolonger de 15 min »,
  ni « Dernière sortie ».
- **Plages** : une carte par plage (nom, « En cours jusqu'à 16:30 », interrupteur ; « 07:30 → 16:30 · parents + SOS » ; jours en
  ronds L M M J V S D ; Modifier / Retirer), « + Ajouter une plage » sur toute la largeur, idées « Nuit 21:00 → 06:30 » et
  « Devoirs » qui préremplissent le formulaire.

**Tranche 4 (NAR-267), sections : SOS, Messages rapides, Téléphone de Fy (pages 27, 28, 44).**
- **SOS** : carte de la sirène (texte au prénom de l'enfant), puis « Qui est appelé, et dans quel ordre » (« Maman → Papa →
  Mamie », vers Contacts), « Sans Internet » (SMS aux parents reliés, sinon à tous les contacts, comme le téléphone),
  « Position ». Écart : « Faire un essai / Tester l'alerte » attend NAR-264.
- **Messages rapides** : « Aperçu sur le téléphone de Fy » (4 tuiles, texte en cours de saisie), carte des 4 messages (icône,
  « Message N », « Personnalisé » et « Rétablir » pour un texte changé, texte par défaut en encre normale), barre
  « Annuler / Enregistrer » collée en bas, au-dessus des onglets.
- **Téléphone de Fy** (téléphone relié) : carte du téléphone (modèle, « Relié le … », « En ligne » sous 20 min, tuiles Vu /
  Batterie / Réseau, « Retirer ce téléphone »), « Nouveau téléphone ? » et « Relier un autre téléphone » (ouvre l'appairage),
  note orange du cadenas. Écart : le PDF dit que l'ancien téléphone est retiré automatiquement ; le serveur en garde jusqu'à
  3, le texte dit de retirer l'ancien ici. Onglet actif : Accueil (l'écran est sous /espace/enfant), Réglages dans le PDF.

**Tranche 5 (NAR-268), première partie : formulaires (pages 4, 15, 16, 21, 24).**
- **En-tête des sous-écrans** : « ‹ Titre » à gauche, sous-titre facultatif (« Contact autorisé de Fy », « 4e contact
  autorisé de Fy, sur 6 »).
- **Barre d'actions** (`FormBar`) : « Annuler » à gauche, l'action à droite, collée en bas ; sur téléphone, la barre
  d'onglets se retire tant qu'elle est là (contact, enfant, nouveau code, messages rapides).
- **Numéro** (`PhoneField`) : indicatif « +261 » (ou « +33 ») en case grise devant la saisie ; « 034… » et « +… » gardés.
- **Contact** : « Nom affiché sur le téléphone » (aide à l'ajout), « Lien avec un membre de la famille », carte « Ordre d'appel
  en cas de SOS » (rang comme la cascade, parents d'abord), « Retirer ce contact » en lien rouge. Écart : « Choisir dans mes
  contacts / ou saisir » demande un greffon natif (nouvelle coque) : NAR-264.
- **Enfant** : aperçu de l'avatar à l'ajout, « + Ajouter l'enfant » seul en bas ; à la modification, carte rouge « Retirer Fy
  de la famille ». La palette garde ses noms de couleur (accessibilité).
- **Nouveau code** : deux rangées de 6 cases (`CodeBoxes`, un seul vrai champ), conseil, « Enregistrer le code ». Écart : le
  titre reste « Code parent » (section), « Nouveau code parent » dans le PDF.

**Tranche 5 (NAR-268), seconde partie : famille, invitation, plage, sortie (pages 26, 30, 31, 40, 41, 50).**
- **Famille** : carte du nom (« Nom de la famille », crayon → boîte centrée « Renommer la famille »), « MEMBRES · 3 » (avatar,
  nom, rôle en pastille, flèche → feuille du membre : rôle en choix, « Enregistrer le rôle », « Retirer … de la famille »),
  « INVITATION EN ATTENTE » (courrier, adresse, rôle et échéance, « Annuler »), « + Inviter un proche ». Écarts : l'export des
  données et « Mon compte » restent sur la page (absents du PDF) ; « Supprimer la famille » garde sa carte (mot de passe
  redemandé), séparée de « Mon compte ». « membre depuis le … » absent (donnée non rendue).
- **Inviter un proche** (page `famille/inviter`) : adresse et aide, « QUEL RÔLE ? » en cartes à choix, note du parent
  principal, « Envoyer l'invitation » en bas ; retour à Famille qui annonce l'envoi.
- **Plage** : formulaire en carte (nom, jours en ronds, début et fin, « Lun–Ven · 9 h par jour »), barre Annuler / Enregistrer.
  Écart : « Pendant la plage, Fy peut joindre » demande une règle serveur nouvelle (NAR-264).
- **Sortie avec changements** (fiche enfant) : « Enregistrer avant de quitter ? », « Enregistrer et quitter », « Quitter sans
  enregistrer », « Continuer la modification ».

**Tranche 6 (NAR-269) : connexion, inscription, mot de passe oublié, création de la famille, invitation (pages 7 à 11).**
- **Connexion** : « Content de vous revoir » et une phrase hors de la carte ; « Mot de passe oublié ? » sous le mot de passe ;
  « Se souvenir de cet appareil » dans un encadré ; « Pas encore de compte ? » puis « Créer un compte » bordé en bas.
- **Inscription** : « ‹ Créer un compte », règles du mot de passe en direct (✗ 12 caractères minimum (encore N), ✓ astuce),
  consentement hors de la carte, « Créer le compte ».
- **Mot de passe oublié** : « ‹ Mot de passe oublié », pastille courrier, texte, carte, rappel des courriers indésirables,
  « Retour à la connexion ».
- **Création de la famille** : logo et initiale du compte (vers Mon compte, qui porte langue et déconnexion), « Bienvenue,
  Hanta », exemple sous le champ, « Un proche vous a invité ? Ouvrir mon invitation », « + Créer ma famille » en bas.
- **Invitation reçue** : titre « Rado vous invite dans « Famille Rabe » », « Rôle : Contact », ce que le rôle permet (✓ / ✗),
  « Rejoindre la famille », « Connecté en tant que … ».
- Écarts (NAR-264) : barre d'étapes, « Refuser », « Changer de compte », « 60 secondes » ; l'en-tête du site (logo, langue)
  reste au-dessus des écrans d'inscription et d'invitation.

**Tranches 7 et 8 (NAR-270) : Mon compte, alerte SOS, « Où est … ? », déroulé d'un SOS (pages 2, 12, 14, 29).**
- **Mon compte** : carte d'identité (initiale, nom, adresse ou numéro), liste dépliable (Langue et sa valeur, Double
  authentification et sa pastille, Navigateurs de confiance (libellé exact : ce sont les navigateurs de la double authentification, pas les sessions), Application mobile, Administration pour l’équipe ; pastille « Désactivée » seulement pour l’équipe, seule à pouvoir l’activer), notifications
  (app), « Se déconnecter » bordé, puis la suppression du compte. Écarts : les lignes se déplient sur place (pas de pages) ;
  la suppression garde sa carte (mot de passe redemandé), « Céder mon rôle à Rivo » (page 42) attend NAR-264.
- **Alerte SOS** : retour en haut à gauche, « • SOS EN COURS · 1 MIN », carte et position dans une même carte, « QUI S'EN
  OCCUPE », « Appeler Fy » puis « Je m'en occupe » bordé, « J'arrive » gardé en lien discret. Écarts (NAR-264) : nom du lieu,
  Ouvrir dans Maps, Copier, arrêter la sirène.
- **Où est … ?** : « ‹ Où est Fy ? », note en encadré, carte, position, « Actualiser la position ». Écarts : nom du lieu,
  Maps, Copier (NAR-264).
- **Déroulé d'un SOS** : « ‹ SOS de Fy » daté, carte rose de l'issue, « CE QUI S'EST PASSÉ » en frise à points, note.
  Écart : « Résolu en 1 min » (durée) non calculé.

**Tranche 9 (NAR-271) : ordinateur (pages 5 et 6).**
- **Accueil** : la carte de l'enfant affiche quatre tuiles (plage active et son heure de fin, contacts « 3 sur 6 » et le
  premier appelé, applications « 1 sur 4 » et leurs noms, sirène du SOS), puis « Où est Fy ? », « Déverrouiller 15 min »
  (gestionnaires, code posé) et « Tous les réglages de Fy » ; la colonne de droite devient « Aujourd'hui · Fy » avec
  « Tout le journal » en tête, et la ligne « Aujourd'hui » de la carte de cet enfant disparaît. Enfant sans téléphone :
  texte et « Relier le téléphone » sur une ligne. Écarts : Appeler / Message restent sous l'en-tête (pleine largeur) ;
  « Déverrouiller 15 min » ouvre la page du code parent (pas d'action directe depuis l'accueil).
- **Réglages** : barre latérale et deux colonnes (sections, puis la section ouverte) déjà en place. Écart : le panneau
  d'édition en troisième colonne (« Modifier Maman ») reste une feuille.

## Refonte web (maquette du 11/12/2026, NAR-284) — ordinateur ≥ 1024 px

Référence : `~/Downloads/Akaiky – refonte web.pdf`, dessinée pour 1440 px (comparer une capture à 1440 × 1080 réduite
à 1200). Barre latérale de 220 px (`--rail-width`, boîte comprise). Téléphone et tablette en portrait : PDF du 10/12.

**Accueil (NAR-285, page 1)** : « VOS ENFANTS · N · LES PLUS URGENTS D'ABORD » et une puce par enfant (état en couleur :
hors ligne depuis N jours en rouge, téléphone à relier en ambre), la fiche affichée est celle cliquée, sinon la plus
urgente. Fiche : en-tête, bandeau rouge « Le téléphone de … ne répond plus depuis … » avec Appeler, Envoyer un message,
Dernière position connue (sinon Appeler, Message, Où est … ?), « Dernier état connu » en encadré pointillé, « PROTECTION
ACTIVE » (plages horaires, contacts, applications, sirène), « Déverrouiller 15 min » et « Tous les réglages de … ».
Carte « N téléphones à relier ». À droite : « Dernière activité · … » (lien « Journal → ») et, pour une famille d'un
seul membre, « Vous êtes seul·e à recevoir les SOS » avec « Inviter un proche ». Écarts : « Dernière journée active »
(NAR-288) ; le dernier état connu donne l'âge du relevé plutôt que sa date.

**Téléphone (11/12/2026, demande utilisateur)** : la carte d'un enfant dont le téléphone ne répond plus n'a plus de
bordure rouge (pastille et anneau rouges gardés) ; la bordure rouge reste pour un SOS en cours.
Toujours sur téléphone (11/12/2026) : l'état du téléphone de la carte est dans un encadré pointillé (sans libellé, place
comptée à 360 × 640 ; « Dernier état connu » sur ordinateur) ; le menu « ⋯ » de l'enfant n'a plus « Où est … ? » ni
« Code parent » (la carte les offre) : Journal, Téléphone, Modifier le profil.

**Journal (NAR-286, page 2)** : page large ; « Journal » et « Enfant [choix] » ; une barre : le jour (calendrier, sans
flèches, décision du 02/12) et « Aujourd'hui » quand un autre jour est affiché, puis le filtre du téléphone (bouton
« Tout · N événements » et sa feuille de choix ; demande utilisateur du 11/12, à la place des puces de la maquette) ; « À traiter » puis « Chronologie » à gauche ; à droite « Résumé
du … » (événements, alertes = SOS + appels bloqués, dernier passage du téléphone). Écarts : filtre en feuille plutôt qu'en puces
(décision du 11/12) ; dernier passage du téléphone montré pour aujourd'hui seulement ; « À vérifier » d'un
SOS sans réponse, « Marquer comme vu », « 6 SOS résolus » regroupés et « Jours avec activité » attendent NAR-288.

**Famille, Inviter un proche, Mon compte (NAR-287, pages 3 à 5)** : pages larges. Famille : « Famille » puis le nom en titre
(crayon), « + Inviter un proche » à droite ; « MEMBRES · N » dans sa carte, ce que permet chaque rôle sous le nom ; seul
membre : carte « Vous êtes seul·e à recevoir les SOS », sans bouton (celui de l'en-tête suffit) ; suppression en carte grise
avec lien rouge, sous les invitations ; à droite Mon compte et Données de la famille (« Qui peut faire quoi ? » retiré,
retours utilisateur du 11/12). Inviter : formulaire
en carte, Annuler / Envoyer en bas ; à droite « Déjà en attente » et « Déjà membres ». Mon compte : identité (adresse, rôle
dans la famille), « SÉCURITÉ » (double authentification sans « Activer » pour un parent, navigateurs de confiance listés),
« PRÉFÉRENCES » (langue en menu, application mobile) ; à droite « Session » et la suppression en carte grise. Écarts :
« Céder mon rôle » (NAR-280) ; Mon compte et Données de la famille en deux cartes ; fil « ‹ Famille » remplacé par la flèche
de retour habituelle.
Journal vide (téléphone et ordinateur, retour utilisateur du 11/12/2026) : pas de résumé, une grande carte blanche qui occupe
la place restante, « Les appels, messages et alertes apparaîtront ici » au centre.

**Carte d'un enfant sur téléphone (NAR-289, maquettes « Carte Rasoa – version mobile », « Carte Relier le téléphone »,
« Configurer le téléphone — mobile », 11/12/2026).**
- Relié, en ligne (tout va bien, passage < 20 min) : anneau vert et point, « En ligne », « Active il y a … » ; tuiles
  Batterie (jauge), Réseau (barres), Carte SIM (la maquette montre « Écran 1 h 10 sur 2 h » : aucune donnée d'usage
  collectée) ; « relevé il y a … · Actualiser » gardé sous les tuiles ; Appeler / Message ; « Où est … ? » avec aperçu de
  carte (vraie carte, sinon fond fictif, point vert) ; Code parent / Réglages ; frise « Aujourd'hui » (« En ligne » puis
  les deux derniers événements) et « Tout voir ».
- Relié, hors ligne (alerte « silence ») : anneau orange qui pulse (sauf mouvement réduit), réseau barré ; « Hors ligne
  depuis N jours », « Vue pour la dernière fois le … » ; « 12 derniers jours » (vert : jour du dernier signe ; hachuré :
  aucun signe depuis ; gris : sans information, l'historique attend NAR-288) ; (encadré « Dernier état connu » retiré, retour utilisateur du 11/12) ; « L'appel peut ne pas aboutir… » ; épingle orange ; « Dernière activité » (« Dernière
  connexion » puis les événements datés). Plus de bandeau rouge ni de bordure rouge.
- Pas relié : anneau ambre en pointillés, pastille « Téléphone pas encore relié », crayon (Modifier le profil) ; encadré
  vert (téléphone dessiné, « l'appeler » et « recevoir ses alertes » en gras, étapes Scanner – Confirmer – Prêt !, 5 min) ;
  « Relier le téléphone de … › » ; « Appeler » gardé si le numéro est connu.
- Configurer le téléphone : « Étape N sur 3 · ≈ 5 min » et sa barre, étapes (titre et précision, l'étape en cours
  surlignée, icônes de la même couleur), « Afficher le QR code », note jaune (verrouillé, code parent en gras), « En
  attente du téléphone… » (bleu nuit, écho animé).
- Fonds gris de l'app parent : #f3f2ed (mesuré sur les maquettes) ; les bordures gardent #e9e5dc.
Écarts : noms de lieux et « Arrivée à … » (NAR-276) ; « Écran » ; historique des 12 jours (NAR-288).
- Téléphone relié (maquette « Téléphone de Rasoa — mobile », HTML du 11/12/2026) : icône du téléphone qui « respire » avec
  une coche, « Relié le … » ; tuiles « Vu pour la dernière fois » (horloge blanche), Batterie (jauge qui se remplit), Réseau
  (ondes Wi-Fi animées) ; « Retirer ce téléphone » confirmé sur place (Annuler / Oui, retirer) ; « Nouveau téléphone ? »
  (échange animé) ; note du verrou orange (cadenas qui oscille). « Annuler » retiré du mode « relier un autre téléphone ».
  Carte de l'enfant relié : crayon « Modifier le profil » à la place du menu « ⋯ » (ordinateur : le menu reste).
- Téléphone de … (maquette « refonte vivante » et sa spécification, 11/12/2026) : n'affiche que ce que le téléphone a
  signalé. En ligne (vert, signe < 20 min) : anneau qui respire (2 s), « En ligne » au point clignotant, « Dernier signal ·
  il y a N min », pouls qui défile, « État en direct » (batterie avec jauge, réseau, carte SIM). Hors ligne (orange
  argile) : téléphone barré, anneau lent (3,2 s), compteur « Aucun signe depuis N j N h N min » (toutes les 20 s), pouls
  plat en pointillé après le dernier signe, « Réessayer de joindre » (icône qui tourne, « Recherche du téléphone… », un
  point balaie la ligne, puis « Toujours pas de réponse · essayé à HH:MM » après 5 s), « Dernier état connu · date ».
  Connexion · 12 derniers jours (pas encore relié, en ligne, aucun signe, sans historique ; aujourd'hui encadré qui pulse).
  Nouveau téléphone ?, note du verrou (texte d'origine), « Retirer ce téléphone » en dernier, confirmé sur place.
  Écarts : tuile « Écran » → carte SIM ; pas de lieu ; jours sans historique neutres (NAR-288).

## Journal plus vivant (maquette du 11/12/2026, NAR-290)

- **Couleurs relevées** : vert `--journal-green` #206B4A (jour choisi, « Revenir à aujourd'hui »), rouge `--journal-red` #C2412C
  (bandeau SOS, barres et points SOS), vert clair `--journal-bar` #7EB99B (barres, points d'activité), gris `--journal-empty`.
- **Haut fixe** : date (« Aujourd'hui, 11 décembre » / « Mercredi 2 décembre »), « Journal », pastille de l'enfant (point vert en
  ligne, orange hors ligne, gris pas relié), carte semaine. « Chronologie » + « Filtrer » se calent 16 px dessous.
- **Défilent** : bandeau « N SOS ce jour-là » (« Voir les SOS » filtre), « Activité de la journée » (une barre par heure, hauteur
  relative à l'heure la plus chargée, part des SOS en rouge en bas de la barre).
- **Chronologie** : moments (Soir dès 17 h) avec trait et nombre ; ligne = heure, pastille 40 px reliée par un trait, titre
  (« Appel entrant », « Message reçu »…), détail, « Pris en charge en N min » sous un SOS résolu, chevron sur les SOS seulement
  (les autres lignes n'ouvrent rien).
- **Feuilles** (« Choisir une date », « Tous les filtres ») : titre appuyé, fermeture dans un rond gris (`ChildSheet bold`).
- **Journée vide** : maison au soleil, « Journée calme pour X », « Téléphone protégé · vu il y a 5 min », carte « Dernière journée
  active » ; la carte calme occupe la place restante.

## Réglages vivants (maquette du 11/12/2026, NAR-291)

- **Couleurs relevées** : carte d'état orange `--settings-hero` #C4572C, jours des plages `--settings-days` #2E46A8, carte
  de la sirène `--settings-sos` #C7342B ; les verts et rouges du Journal (`--journal-*`) pour les actions et alertes.
- **En-têtes** : résumé « ‹ Accueil » + pastille de l'enfant, puis « Réglages » ; section : rond blanc de retour, titre
  (1,45 rem, sur deux lignes au besoin), pastille.
- **Résumé** : carte d'état (plage en cours, barre, « encore 2 h 35 », tuiles contacts / applis / SOS), puis une carte par
  section avec son aperçu (avatars, messages en pastilles, applis, jours de la plage avec aujourd'hui entouré, points du code,
  SOS teinté rouge).
- **Sections** : SOS (sirène, ordre d'appel, sans Internet, position), Contacts (jauge par place, rang sur l'avatar, crayon,
  ajout en pointillés), Messages rapides (aperçu 2 × 2 sur cadre sombre), Applications (toujours disponibles, jauge, Retirer,
  emplacement libre, navigateurs), Plages (frise de 24 h avec l'heure, jours, Modifier / Retirer, idées), Code parent.
- **Écarts** : sous-titres des applications (« Conduite », « Vidéos ») absents des données du téléphone ; noms d'applications
  tels que le téléphone les donne (« Android Auto », pas « Auto »).
