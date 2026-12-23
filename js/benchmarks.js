// Nos mesures des IA de transcription (page Analyses, « Les IA ») : chiffres seulement, sans affichage.
//
// Sur ton PC : mesuré par nous le 23/12/2026, en français, sur les mêmes extraits pour toutes les IA.
//   Score = 100 − mots faux, oubliés ou ajoutés pour 100 mots dits. Lecture : 60 extraits de FLEURS. Réunion :
//   37 extraits, un micro par personne. Micro loin : les mêmes, avec écho et bruit ajoutés. Noms propres : part
//   des noms bien écrits. Les modèles sont testés seuls, sans les protections que l'appli ajoute autour.
// En ligne : pas mesuré par nous. Classement Artificial Analysis (anglais), relevé le 21/12/2026.
// Les deux séries ne se comparent pas : ni la même langue, ni les mêmes extraits.

export const TESTS = [
  { id: 'read', label: 'Lecture', unit: 'mots justes', about: 'Des phrases lues à voix haute, près du micro. 60 extraits, 1 604 mots.' },
  { id: 'meet', label: 'Réunion', unit: 'mots justes', about: 'De vraies discussions, un micro par personne. 37 extraits, 2 912 mots.' },
  { id: 'far', label: 'Micro loin', unit: 'mots justes', about: 'Les mêmes discussions, avec de l’écho et du bruit ajoutés, comme un micro posé loin.' },
  { id: 'name', label: 'Noms propres', unit: 'noms bien écrits', about: 'Les noms de personnes et de lieux dans les phrases lues. 84 noms.' },
];

/** id : celui de MODELS (js/config.js). invented : extraits, sur SILENCES, où l'IA a écrit une phrase que personne n'a dite. */
export const LOCAL = [
  { id: 'cohere-max', name: 'Précision max', sub: 'Le plus juste, plus lent', logo: 'cohere', scores: { read: 97.4, meet: 92.7, far: 85.8, name: 90 }, invented: 0 },
  { id: 'cohere', name: 'Cohere Nano', sub: 'Juste et rapide', logo: 'cohere', scores: { read: 96, meet: 88.9, far: 79.4, name: 82 }, invented: 0 },
  { id: 'turbo', name: 'Whisper Turbo', sub: 'Presque toutes les langues', logo: 'openai', scores: { read: 94.9, meet: 86.6, far: 71.9, name: 83 }, invented: 1 },
  { id: 'base', name: 'Whisper Base', sub: 'Léger, livré avec l’appli', logo: 'openai', scores: { read: 68.8, meet: 69, far: 28.4, name: 37 }, invented: 0 },
];
export const SILENCES = 4;

/** Pas mesurable sans carte graphique : affichée comme telle, jamais avec un chiffre d'ailleurs. */
export const UNTESTED = [{ id: 'voxtral', name: 'Voxtral', logo: 'mistral' }];

// Écarts trop petits pour départager deux IA (intervalle à 95 % qui contient 0, extraits tirés au sort 4 000 fois)
const TIES = new Set(['read:cohere:turbo', 'name:cohere-max:turbo', 'name:cohere:turbo']);

/** model : celui de js/cloud-asr.js au moment du relevé (un test prévient s'il change : chiffre à refaire). */
export const ONLINE = [
  { id: 'elevenlabs', model: 'scribe_v3', score: 98.1 },
  { id: 'microsoft', model: 'MAI-Transcribe-2.5', score: 98.1 },
  { id: 'gemini', model: 'gemini-3.5-transcribe', score: 97.5 },
  { id: 'gladia', model: 'solaria-3', score: 96.9 },
  { id: 'openai', model: 'gpt-transcribe', score: 96.8 },
  { id: 'groq', model: 'whisper-large-v3-turbo', score: 95.5 },
];
export const ONLINE_URL = 'https://artificialanalysis.ai/speech-to-text/non-streaming';

export const ai = (id) => LOCAL.find((m) => m.id === id);
export const isTie = (test, a, b) => a === b || TIES.has(`${test}:${a}:${b}`) || TIES.has(`${test}:${b}:${a}`);

/** Duel de deux IA : chaque test avec son gagnant (0, 1, ou null à égalité), et le nombre de tests gagnés. */
export function duel(a, b) {
  const [x, y] = [ai(a), ai(b)];
  const rows = TESTS.map((t) => {
    const v = [x.scores[t.id], y.scores[t.id]];
    return { ...t, v, win: isTie(t.id, a, b) ? null : v[0] > v[1] ? 0 : 1 };
  });
  return { rows, score: [0, 1].map((s) => rows.filter((r) => r.win === s).length) };
}
