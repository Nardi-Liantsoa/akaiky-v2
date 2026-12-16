# Mode simple : épinglage sans Device Owner (essai NAR-315)

Essai du 16/12/2026 pour NAR-314. Question : l'app enfant épinglée **sans** Device Owner
peut-elle encore appeler, recevoir un appel et lancer le SOS ?

Rien de cet essai n'est livré. Le code d'essai (commandes `am start --es essai …`, journal des
fenêtres dans la garde, confirmation automatique) est resté sur une branche locale jetable.

## Conditions

- Émulateurs `kiosk34` (Android 14, API 34) et `nar172-api27` (Android 8.1, API 27), données
  effacées : **aucun** Device Owner (`dpm` : `Device Owner Type: -1`).
- APK enfant debug, permissions d'exécution accordées par `adb` (`CALL_PHONE`, `ANSWER_PHONE_CALLS`,
  `SEND_SMS`, `READ_CALL_LOG`…), garde d'accessibilité activée par `adb`.
- Appels entrants simulés par `adb emu gsm call`. Désépinglage simulé par `adb shell am task lock stop`
  (le geste réel, « balayer et maintenir » ou « Retour + Aperçu », ne se rejoue pas par `adb`).
- Samsung et Xiaomi : **non testés (appareils absents)**.

## Résultats

✅ marche tel quel · ⚠️ marche à une condition · ❌ ne marche pas

| Cas | kiosk34 (API 34) | nar172 (API 27) | Samsung | Xiaomi |
|---|---|---|---|---|
| 1a. Appel sortant par `ACTION_CALL` (`AkaikyCall.call` actuel) | ❌ refusé : « Lock Task Mode violation » sur `UserCallActivity` de Telecom, aucun appel | ❌ idem | non testé (appareil absent) | non testé (appareil absent) |
| 1b. Appel sortant par `TelecomManager.placeCall` | ⚠️ l'appel part, mais l'écran d'appel est refusé (`LegacyInCallActivity`) ; raccrocher par `TelecomManager.endCall()` depuis l'app marche | ⚠️ l'appel part, écran d'appel refusé (`InCallActivity`) ; **pas de `endCall` avant Android 9** : l'enfant ne peut pas raccrocher tant que l'app reste épinglée | non testé (appareil absent) | non testé (appareil absent) |
| 1c. Appel sortant, puis l'app se désépingle elle-même (`stopLockTask()`) | ✅ aucune confirmation, l'écran d'appel apparaît aussitôt, raccrocher au doigt | ✅ idem ([capture](#captures)) | non testé (appareil absent) | non testé (appareil absent) |
| 2a. Cascade du SOS (`SosService`) : SMS et appels | ⚠️ SMS envoyé, appel lancé par `placeCall`, sans écran d'appel | ⚠️ SMS envoyé, appel lancé et décroché (`answered`), sans écran d'appel ; coupure à 25 s impossible sur Android 8 (limite déjà connue) | non testé (appareil absent) | non testé (appareil absent) |
| 2b. Composeur des secours prérempli (`ACTION_DIAL`) | ❌ refusé (`com.android.dialer.main.impl.MainActivity`) | ❌ refusé (`GoogleDialtactsActivity`), message « To unpin this screen… » | non testé (appareil absent) | non testé (appareil absent) |
| 3a. Appel entrant pendant l'épinglage | ❌ ça sonne, mais rien à l'écran : notification d'appel masquée, écran d'appel refusé | ❌ idem (`InCallActivity` refusée) | non testé (appareil absent) | non testé (appareil absent) |
| 3b. Décrocher depuis l'app (`acceptRingingCall()`), app épinglée | ⚠️ décroché ; raccrocher par `endCall()` | ⚠️ décroché ; raccrocher impossible (pas de `endCall`) | non testé (appareil absent) | non testé (appareil absent) |
| 3c. Appel entrant, l'app se désépingle | ✅ écran de sonnerie aussitôt, décrocher et raccrocher au doigt | ✅ idem | non testé (appareil absent) | non testé (appareil absent) |
| 4. Épinglage en un appui (`startLockTask()` sans Device Owner) | ✅ boîte « App is pinned », « No thanks / Got it », même avec le réglage « Épinglage » jamais activé | ✅ boîte « Screen is pinned », « NO THANKS / GOT IT », idem | non testé (appareil absent) | non testé (appareil absent) |
| 5a. La garde touche « Got it » elle-même | ✅ bouton trouvé par son identifiant | ✅ idem | non testé (appareil absent) | non testé (appareil absent) |
| 5b. Ré-épinglage après désépinglage | ⚠️ 0,75 à 1,1 s (3 essais) ; 2 s quand l'accueil est déjà devant (délai de 1,5 s entre deux essais du code d'essai) | ✅ 0,45 à 0,6 s (4 essais) | non testé (appareil absent) | non testé (appareil absent) |
| 6a. Menu d'arrêt fermé par la garde (`GLOBAL_ACTION_BACK`) | ✅ fermé en moins de 0,5 s ; le menu s'ouvre **même épinglé** | ✅ idem | non testé (appareil absent) | non testé (appareil absent) |
| 6b. Boîte « Reboot to safe mode » fermée par la garde | ✅ fermée en quelques ms | ✅ idem | non testé (appareil absent) | non testé (appareil absent) |

Notes :

- Le refus d'une activité étrangère pendant l'épinglage est le même qu'elle vienne de l'écran ou d'un
  service (`SosService`). Seul `placeCall` passe, car Telecom lance l'appel sans ouvrir d'activité
  dans notre tâche.
- `stopLockTask()` appelé par l'app elle-même ne demande rien sur les deux versions. Sur un vrai
  téléphone avec « Demander le code avant de désépingler », il peut verrouiller l'écran : l'écran
  d'appel passe au-dessus de l'écran verrouillé, mais c'est à vérifier.
- Émulateur API 34 : l'appui long sur Marche lance l'Assistant par défaut ; le menu d'arrêt a été
  ouvert après `settings put global power_button_long_press 1`. Il contient un bouton « Emergency ».
- Émulateur API 34 : un appel sortant vers `+261…` est coupé aussitôt par le réseau simulé ;
  le SOS est donc passé au composeur des secours, refusé lui aussi.

## Noms des fenêtres

Paquet et classe lus dans `AccessibilityEvent` (`TYPE_WINDOW_STATE_CHANGED`) ; titre de fenêtre lu
par `dumpsys window`.

| Fenêtre | kiosk34 (API 34) | nar172 (API 27) | Samsung | Xiaomi |
|---|---|---|---|---|
| Confirmation d'épinglage | `com.android.systemui`, `android.widget.FrameLayout`, titre `ScreenPinningConfirmation`, bouton `com.android.systemui:id/screen_pinning_ok_button` (« Got it ») | idem, bouton « GOT IT » | non relevé (appareil absent) | non relevé (appareil absent) |
| Menu d'arrêt | `com.android.systemui`, `com.android.systemui.globalactions.GlobalActionsDialogLite$ActionsDialogLite`, titre `ActionsDialog` | `com.android.systemui`, `com.android.systemui.globalactions.GlobalActionsDialog$ActionsDialog`, titre `ActionsDialog` | non relevé (appareil absent) | non relevé (appareil absent) |
| « Redémarrer en mode sans échec » | `android`, `android.app.AlertDialog`, titre `android` | idem | non relevé (appareil absent) | non relevé (appareil absent) |
| Écran d'appel | `com.google.android.dialer`, `com.android.incallui.LegacyInCallActivity` | `com.google.android.dialer`, `com.android.incallui.InCallActivity` | non relevé (appareil absent) | non relevé (appareil absent) |
| Appel par `ACTION_CALL` | `com.android.server.telecom`, `.components.UserCallActivity` | idem | non relevé (appareil absent) | non relevé (appareil absent) |
| Composeur (`ACTION_DIAL`) | `com.google.android.dialer`, `com.android.dialer.main.impl.MainActivity` | `com.google.android.dialer`, `com.google.android.apps.dialer.extensions.GoogleDialtactsActivity` | non relevé (appareil absent) | non relevé (appareil absent) |

La boîte du mode sans échec n'a pas de classe propre : c'est un `AlertDialog` du paquet `android`.

## Captures

Confirmation d'épinglage, API 34 puis API 27 :

<img src="https://raw.githubusercontent.com/Nardi-Liantsoa/akaiky-v2/004f566c961959913009c0058cf6f163352b85e0/mode-simple-essai/api34-pin-dialog.png" width="220"> <img src="https://raw.githubusercontent.com/Nardi-Liantsoa/akaiky-v2/004f566c961959913009c0058cf6f163352b85e0/mode-simple-essai/api27-pin-dialog.png" width="220">

Appel entrant pendant l'épinglage (API 34 : ça sonne, rien à l'écran), puis le même appel après
`stopLockTask()` de l'app (API 34, API 27) :

<img src="https://raw.githubusercontent.com/Nardi-Liantsoa/akaiky-v2/004f566c961959913009c0058cf6f163352b85e0/mode-simple-essai/api34-call-in-ring.png" width="220"> <img src="https://raw.githubusercontent.com/Nardi-Liantsoa/akaiky-v2/004f566c961959913009c0058cf6f163352b85e0/mode-simple-essai/api34-ring-after-stop.png" width="220"> <img src="https://raw.githubusercontent.com/Nardi-Liantsoa/akaiky-v2/004f566c961959913009c0058cf6f163352b85e0/mode-simple-essai/api27-ring-after-stop.png" width="220">

Appel en cours après désépinglage (API 34 entrant, API 27 sortant lancé par `placeCall`) :

<img src="https://raw.githubusercontent.com/Nardi-Liantsoa/akaiky-v2/004f566c961959913009c0058cf6f163352b85e0/mode-simple-essai/api34-incall-unpinned.png" width="220"> <img src="https://raw.githubusercontent.com/Nardi-Liantsoa/akaiky-v2/004f566c961959913009c0058cf6f163352b85e0/mode-simple-essai/api27-call-after-stop.png" width="220">

Menu d'arrêt ouvert pendant l'épinglage (API 27, avec le message du composeur refusé), menu d'arrêt
API 34, boîte du mode sans échec (API 34, API 27) :

<img src="https://raw.githubusercontent.com/Nardi-Liantsoa/akaiky-v2/004f566c961959913009c0058cf6f163352b85e0/mode-simple-essai/api27-power-pinned.png" width="220"> <img src="https://raw.githubusercontent.com/Nardi-Liantsoa/akaiky-v2/004f566c961959913009c0058cf6f163352b85e0/mode-simple-essai/api34-power.png" width="220"> <img src="https://raw.githubusercontent.com/Nardi-Liantsoa/akaiky-v2/004f566c961959913009c0058cf6f163352b85e0/mode-simple-essai/api34-safemode.png" width="220"> <img src="https://raw.githubusercontent.com/Nardi-Liantsoa/akaiky-v2/004f566c961959913009c0058cf6f163352b85e0/mode-simple-essai/api27-safemode.png" width="220">

## Décision

**Le mode simple est viable, à une condition : l'app sort elle-même de l'épinglage pendant tout
appel, puis s'y remet.** Épinglée, elle ne montre ni l'écran d'appel ni le composeur des secours :
un appel entrant sonne sans rien à l'écran, et sur Android 8 l'enfant ne peut pas raccrocher.

Règles retenues pour la suite (NAR-317) :

1. **Épingler** : `startLockTask()` au bouton de l'écran ; la garde touche la confirmation elle-même.
2. **Appels sortants** : jamais `ACTION_CALL` pendant l'épinglage. L'app appelle `stopLockTask()`,
   puis passe l'appel (`placeCall`, ou `ACTION_CALL` une fois désépinglée).
3. **Appel entrant** : dès la sonnerie (filtre d'appels ou `CALL_STATE_RINGING`), l'app appelle
   `stopLockTask()` ; l'écran de sonnerie du système apparaît.
4. **SOS** : `SosService` demande le désépinglage à l'écran avant le premier appel et avant le
   composeur des secours (un service n'a pas `stopLockTask()`).
5. **Fin d'appel** (`CALL_STATE_IDLE`, plus aucun appel) : ré-épinglage et confirmation par la garde.
6. **Pendant la sortie pour appel**, la garde ne ferme jamais l'écran d'appel, Telecom ni le composeur
   d'urgence ; elle ramène l'app pour tout le reste (accueil, Réglages, composeur ordinaire,
   « Ajouter un appel ») et prévient le parent si la sortie dure sans appel.

Le plan B (rester épinglé, décrocher par `acceptRingingCall()` et raccrocher par `endCall()` avec nos
propres boutons) ne tient pas : pas de `endCall` sur Android 8, ni haut-parleur ni clavier du système.

### Ce que `GuardPolicy` doit contenir (NAR-317)

- **Confirmation d'épinglage** : paquet `com.android.systemui`, bouton
  `com.android.systemui:id/screen_pinning_ok_button` ; repli sur le texte (« Got it », « GOT IT »,
  et sa traduction française et malgache à relever). Exige `canRetrieveWindowContent="true"` et
  `flagRetrieveInteractiveWindows` : la garde lit alors le contenu de cette seule boîte.
- **Ré-épinglage** : `lockTaskModeState == NONE`, verrou armé, aucun appel en cours → l'app ramenée
  devant puis `startLockTask()`. Lecture toutes les 200 ms (le changement d'état n'envoie pas toujours
  d'événement), nouvel essai dès que l'accueil prend la main, sans délai de 1,5 s : vise moins de 1 s.
  Le démarrage d'activité depuis la garde (service d'accessibilité lié) a marché sur Android 14.
- **Menu d'arrêt** : paquet `com.android.systemui`, classe contenant `.globalactions.GlobalActionsDialog`
  → `GLOBAL_ACTION_BACK`. Conséquence à assumer : l'enfant ne peut plus éteindre le téléphone par
  le menu (l'appui très long force quand même le redémarrage).
- **Mode sans échec** : paquet `android`, classe `android.app.AlertDialog` → `GLOBAL_ACTION_BACK`.
  Classe générique : limiter aux 5 s qui suivent un menu d'arrêt, ou lire le texte de la boîte.
- **Jamais fermés** : `com.android.incallui.*` (`InCallActivity`, `LegacyInCallActivity`),
  `com.android.server.telecom`, `EmergencyDialer` (règles déjà dans `GuardPolicy`).

### Reste à vérifier sur un vrai téléphone

- Samsung (One UI) et Xiaomi (MIUI / HyperOS) : boîte d'épinglage, identifiant du bouton, menu
  d'arrêt (Samsung a son propre paquet, nom à relever), mode sans échec, écran d'appel.
- Réglage « Épinglage d'application » désactivé : sur certaines surcouches, `startLockTask()` peut ne
  rien faire au lieu de montrer la boîte (Baiboly Plus ouvre alors le réglage).
- `stopLockTask()` avec « Demander le code avant de désépingler » activé.
- Le vrai geste de désépinglage, et le temps de ré-épinglage mesuré à partir de lui.
- Android 13+ : activation de la garde pour une app installée hors store (paramètres restreints,
  NAR-214).
