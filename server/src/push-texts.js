// Contenu des notifications push (NAR-141, ampy-push « Le contenu »). Liste FERMÉE
// d'événements ; chaque texte est générique : le prénom de l'enfant au plus, jamais le
// texte d'un message ni un emplacement. `data` ne porte que le type et l'identifiant :
// l'app recharge le contenu par l'API, avec sa session.
export const LANGS = ['mg', 'fr', 'en']
export const MAX_PAYLOAD_BYTES = 4096
// Canal Android créé par l'app (NAR-179) ; importance haute.
export const ANDROID_CHANNEL = 'alertes'
// Canal de l'alerte SOS (NAR-250), créé par la coque parent : importance haute, son d'alarme,
// vibration longue, « Ne pas déranger » contourné si la personne l'autorise. Coque plus ancienne
// sans ce canal : Android retombe sur le canal par défaut du manifeste (`alertes`).
export const SOS_CHANNEL = 'sos'

const TEXTS = {
  message: {
    mg: (n) => ({ title: `Nandefa hafatra i ${n}`, body: 'Sokafy ny Akaiky hamakiana azy.' }),
    fr: (n) => ({ title: `${n} a envoyé un message`, body: 'Ouvrez Akaiky pour le lire.' }),
    en: (n) => ({ title: `${n} sent a message`, body: 'Open Akaiky to read it.' })
  },
  // État du téléphone (NAR-147) : `id` = l'enfant ; l'app ouvre son accueil.
  battery_low: {
    mg: (n) => ({ title: `Efa ho lany ny bateria-n’ny findain’i ${n}`, body: 'Sokafy ny Akaiky hijerena ny toetry ny findainy.' }),
    fr: (n) => ({ title: `Batterie faible chez ${n}`, body: 'Ouvrez Akaiky pour voir son état.' }),
    en: (n) => ({ title: `Low battery on ${n}’s phone`, body: 'Open Akaiky to check it.' })
  },
  sim_absent: {
    mg: (n) => ({ title: `Tsy misy karatra SIM ny findain’i ${n}`, body: 'Sokafy ny Akaiky hijerena ny toetry ny findainy.' }),
    fr: (n) => ({ title: `Carte SIM absente : téléphone de ${n}`, body: 'Ouvrez Akaiky pour voir son état.' }),
    en: (n) => ({ title: `No SIM card in ${n}’s phone`, body: 'Open Akaiky to check it.' })
  },
  silent: {
    mg: (n) => ({ title: `Tsy mamaly intsony ny findain’i ${n}`, body: 'Tsy nisy famantarana nandritra ny adiny iray mahery.' }),
    fr: (n) => ({ title: `Le téléphone de ${n} ne répond plus`, body: 'Aucun signal depuis plus d’une heure.' }),
    en: (n) => ({ title: `${n}’s phone is not responding`, body: 'No signal for more than an hour.' })
  },
  // « Me prévenir quand il revient » (NAR-311) : le téléphone muet a de nouveau envoyé un signal ;
  // au seul membre qui l'a demandé. `id` = l'enfant ; l'app ouvre l'accueil.
  back_online: {
    mg: (n) => ({ title: `Mamaly indray ny findain’i ${n}`, body: 'Sokafy ny Akaiky hijerena ny toetry ny findainy.' }),
    fr: (n) => ({ title: `Le téléphone de ${n} répond à nouveau`, body: 'Ouvrez Akaiky pour voir son état.' }),
    en: (n) => ({ title: `${n}’s phone is responding again`, body: 'Open Akaiky to check it.' })
  },
  // SOS en ligne (NAR-248) : `id` = l'alerte ; l'app ouvre son écran (tranche 2). Prénom seul,
  // jamais de position.
  sos: {
    mg: (n) => ({ title: `SOS : mila fanampiana i ${n}`, body: 'Sokafy ny Akaiky izao.' }),
    fr: (n) => ({ title: `SOS : ${n} a besoin d’aide`, body: 'Ouvrez Akaiky maintenant.' }),
    en: (n) => ({ title: `SOS: ${n} needs help`, body: 'Open Akaiky now.' })
  },
  // « En sécurité » (revue « SOS pris en charge ») : remplace l'alerte dans le volet (même étiquette).
  sos_resolved: {
    mg: (n) => ({ title: `Tsy misy olana intsony i ${n}`, body: 'Vita ny fampandrenesana SOS.' }),
    fr: (n) => ({ title: `${n} est en sécurité`, body: 'L’alerte SOS est terminée.' }),
    en: (n) => ({ title: `${n} is safe`, body: 'The SOS alert is over.' })
  },
  // « Je ne peux plus y aller » : l'alerte a de nouveau besoin de quelqu'un (même étiquette que l'alerte).
  sos_released: {
    mg: (n) => ({ title: `Mbola mila fanampiana i ${n}`, body: 'Tsy afaka mankany intsony ny ray aman-dreny iray.' }),
    fr: (n) => ({ title: `${n} a toujours besoin d’aide`, body: 'Un parent ne peut plus y aller.' }),
    en: (n) => ({ title: `${n} still needs help`, body: 'A parent can no longer go.' })
  },
  sos_cancelled: {
    mg: (n) => ({ title: `Nofoanan’i ${n} ny SOS`, body: 'Nofoanany tao anatin’ny segondra vitsy.' }),
    fr: (n) => ({ title: `SOS annulé par ${n}`, body: 'Annulé dans les premières secondes.' }),
    en: (n) => ({ title: `${n} cancelled the SOS`, body: 'Cancelled within the first seconds.' })
  },
  test: {
    mg: () => ({ title: 'Fampandrenesana andrana', body: 'Mandeha amin’ity finday ity ny fampandrenesana.' }),
    fr: () => ({ title: 'Notification de test', body: 'Les notifications fonctionnent sur ce téléphone.' }),
    en: () => ({ title: 'Test notification', body: 'Notifications work on this phone.' })
  }
}
// Écran verrouillé (NAR-311) : la notification reste privée (`visibility: PRIVATE`) ; sa version
// publique, construite par la coque parent Android (ParentMessagingService), et sur iOS le texte
// de remplacement de la catégorie (`hiddenPreviewsBodyPlaceholder`) ne disent que ceci.
export const LOCK_TEXTS = {
  mg: { title: 'Fampandrenesana manan-danja', body: 'Sokafy ny finday hijerena azy.' },
  fr: { title: 'Alerte importante', body: 'Déverrouillez pour voir.' },
  en: { title: 'Important alert', body: 'Unlock to see it.' }
}
// Boutons des notifications (NAR-311), liste fermée par événement. Ils ouvrent l'app (jamais
// d'appel ni d'écriture en arrière-plan : la session native ne vit que dans l'app) ; aucun numéro
// n'est envoyé, l'app le relit par l'API. `call` : appeler l'enfant ; `coming` : « J'arrive »
// (POST /api/sos/:id/coming) ; `read` : « Marquer comme vu » (POST /api/messages/:id/read).
export const ACTIONS = { sos: ['call', 'coming'], message: ['read', 'call'] }
const ACTION_TEXTS = {
  sos: {
    mg: (n) => ({ call: `Antsoy i ${n}`, coming: 'Ho avy aho' }),
    fr: (n) => ({ call: `Appeler ${n}`, coming: 'J’arrive' }),
    en: (n) => ({ call: `Call ${n}`, coming: 'I’m coming' })
  },
  message: {
    mg: () => ({ read: 'Mariho fa hita', call: 'Antsoy' }),
    fr: () => ({ read: 'Marquer comme vu', call: 'Appeler' }),
    en: () => ({ read: 'Mark as seen', call: 'Call' })
  }
}
// Catégorie iOS (UNNotificationCategory, ios/App/App/AppDelegate.swift) : boutons et texte de
// l'écran verrouillé. Une coque iOS antérieure ignore une catégorie inconnue (aucun bouton).
export const IOS_CATEGORY = { sos: 'AKAIKY_SOS', message: 'AKAIKY_MESSAGE' }
export const IOS_DEFAULT_CATEGORY = 'AKAIKY_ALERT'

// Événements silencieux (réveil du téléphone de l'enfant) : aucune partie `notification`.
// `locate` (NAR-203) : un membre demande la position ; `id` = l'enfant, jamais de position.
// `status` (02/12/2026) : un membre demande l'état du téléphone ; `id` = l'enfant.
const DATA_EVENTS = new Set(['config', 'locate', 'status'])
// Événements dont `ref` est l'enfant (prénom lu sur l'enfant, NAR-147).
export const CHILD_EVENTS = new Set(['battery_low', 'sim_absent', 'silent', 'back_online'])
// Événements dont `ref` est une alerte SOS (prénom lu sur son enfant, NAR-248).
export const SOS_EVENTS = new Set(['sos', 'sos_cancelled', 'sos_resolved', 'sos_released'])
// Types que la coque parent Android sait construire (ParentNotification.kt, VISIBLE) : les autres partent en
// notification ordinaire, sinon la coque les ignore (cas de `back_online` avant le 12/12/2026).
export const NATIVE_EVENTS = new Set(['message', 'battery_low', 'sim_absent', 'silent', 'sos', 'sos_cancelled', 'test'])
export const EVENTS = new Set([...Object.keys(TEXTS), ...DATA_EVENTS])
export const kindOf = (event) => DATA_EVENTS.has(event) ? 'data' : 'notification'

// Prénom affiché : une ligne, 40 caractères au plus (le titre reste court sur l'écran verrouillé).
const shortName = (name) => [...String(name ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim()].slice(0, 40).join('') || '…'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Message FCM HTTP v1 (`message` de projects.messages.send), sans le jeton : ajouté par l'expéditeur.
// `child` : l'enfant d'un message rapide (bouton « Appeler », l'app relit son numéro par l'API).
// `native` (NAR-311) : jeton Android d'une coque parent qui construit elle-même la notification
// (ParentMessagingService : boutons, version publique de l'écran verrouillé). Android affiche
// seul une notification FCM « notification » quand l'app n'est pas devant, sans boutons ni
// version publique : ce jeton reçoit donc un message « data » de priorité haute, textes compris
// (les mêmes que la notification, prénom seul). Une coque antérieure ne le déclare pas et garde
// la notification ordinaire.
export function buildPayload({ event, ref, lang, name, child = null, native = false }) {
  if (!EVENTS.has(event)) throw new Error(`Événement push inconnu : ${event}`)
  const data = { type: event, ...(ref ? { id: String(ref) } : {}), ...(event === 'message' && child && UUID.test(child) ? { child: String(child) } : {}) }
  let message
  if (DATA_EVENTS.has(event)) {
    message = {
      data,
      android: { priority: 'high' },
      apns: { headers: { 'apns-push-type': 'background', 'apns-priority': '5' }, payload: { aps: { 'content-available': 1 } } }
    }
  } else {
    const l = LANGS.includes(lang) ? lang : 'mg'
    const text = TEXTS[event][l](shortName(name))
    // SOS (NAR-251) : une étiquette par alerte. Android ne rend pas `data` dans le volet ; l'app
    // y retrouve la notification de l'alerte pour la retirer (vue, prise en charge, finie), et
    // l'annulation remplace l'alerte au lieu de s'y ajouter ; iOS : même remplacement par
    // `apns-collapse-id`, et l'app lit `data.id`.
    const sos = SOS_EVENTS.has(event) && ref ? `sos-${ref}` : null
    const tag = sos ? { tag: sos } : {}
    // Seule l'alerte est urgente ; son annulation la remplace sans sonner comme elle.
    const urgent = event === 'sos'
    // Boutons : seulement avec la ressource qu'ils visent (alerte, message).
    const actions = ref && ACTIONS[event] ? ACTION_TEXTS[event][l](shortName(name)) : null
    if (native) {
      message = {
        data: {
          ...data,
          title: text.title,
          body: text.body,
          channel: urgent ? SOS_CHANNEL : ANDROID_CHANNEL,
          ...tag,
          lock_title: LOCK_TEXTS[l].title,
          lock_body: LOCK_TEXTS[l].body,
          // « Appeler » d'un message : seulement si son enfant est connu.
          ...(actions ? Object.fromEntries(ACTIONS[event].filter((a) => event !== 'message' || a !== 'call' || data.child).map((a) => [`a_${a}`, actions[a]])) : {})
        },
        android: { priority: 'high' }
      }
    } else message = {
      notification: { title: text.title, body: text.body },
      data,
      // Écran verrouillé : titre et texte masqués (prénom de l'enfant), quel que soit le canal.
      android: { priority: 'high', notification: { channel_id: urgent ? SOS_CHANNEL : ANDROID_CHANNEL, visibility: 'PRIVATE', ...tag } },
      // iOS : l'alerte SOS passe les modes Concentration (`time-sensitive`, capacité de la coque).
      // Jamais `critical` : il exige l'entitlement « Critical Alerts » d'Apple, pas accordé.
      apns: {
        headers: { 'apns-push-type': 'alert', 'apns-priority': '10', ...(sos ? { 'apns-collapse-id': sos } : {}) },
        // Catégorie (NAR-311) : boutons de l'alerte et du message, et « Alerte importante » à la
        // place du contenu tant que le téléphone est verrouillé (aperçus masqués, réglage par défaut).
        payload: { aps: { sound: 'default', category: IOS_CATEGORY[event] ?? IOS_DEFAULT_CATEGORY, ...(urgent ? { 'interruption-level': 'time-sensitive' } : {}) } }
      }
    }
  }
  // Marge pour le jeton (4 Ko au plus pour FCM et APNs).
  if (Buffer.byteLength(JSON.stringify(message)) > MAX_PAYLOAD_BYTES - 512) throw new Error('Notification trop volumineuse')
  return message
}
