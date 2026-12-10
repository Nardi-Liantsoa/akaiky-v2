// Fonctions activées au build (03/12/2026).
//
// Connexion et inscription par numéro de téléphone (NAR-136, NAR-201, NAR-202) : masquées tant
// qu'aucun fournisseur SMS n'est branché (NAR-206 ; décision utilisateur). Le choix
// « Email / Téléphone » n'apparaît qu'avec VITE_PHONE_AUTH=1 au build ; sinon l'écran ne propose
// que l'adresse email, et un choix « phone » retenu sur l'appareil est ignoré. Les routes du
// serveur restent en place (en production, SMS_PROVIDER=none : 503 sms_unavailable).
export const PHONE_AUTH = import.meta.env.VITE_PHONE_AUTH === '1'
