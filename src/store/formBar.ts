import { ref } from 'vue'

// Formulaire en cours avec sa barre « Annuler / Enregistrer » (refonte NAR-268, PDF pages 4, 15, 16, 21,
// 24, 28) : sur téléphone, la barre d'onglets se retire et la barre d'actions prend le bas de l'écran.
// Compteur : une barre montée l'incrémente, démontée la décrémente.
export const formBars = ref(0)
