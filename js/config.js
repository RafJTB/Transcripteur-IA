// Configuration centrale : modèles, langues, paramètres de découpage.
// Versions vérifiées le 17/11/2026 sur npm et Hugging Face.

import { COHERE_LANGS } from './cohere-engine.js';

/**
 * Connexion Google (facultative) : identifiant client OAuth « Application Web » créé dans
 * Google Cloud (pas un secret). Vide = connexion désactivée, sauf si un identifiant est saisi
 * dans Paramètres (pratique pour tester).
 */
export const GOOGLE_CLIENT_ID = '770910751766-si7jchglbtg2sndoo9gjtrc6kpd9m4in.apps.googleusercontent.com';

export const TRANSFORMERS_VERSION = '4.3.2';
/** Transformers.js, copié dans le site, avec la vérification de son moteur de calcul (voir transformers-loader.js). */
export const TRANSFORMERS_URL = new URL('./transformers-loader.js', import.meta.url).href;

/**
 * Chaque modèle a une variante par backend :
 *  - webgpu : encodeur en précision élevée (qualité) + décodeur q4 (vitesse)
 *  - wasm   : tout en q8 (le plus rapide sur CPU)
 * Tailles en Mo = somme réelle des fichiers ONNX sur Hugging Face.
 */
export const MODELS = [
  {
    id: 'base',
    repo: 'onnx-community/whisper-base',
    logo: 'openai',
    label: 'Léger',
    name: 'Whisper Base',
    params: '74 M',
    description: 'Petit et livré avec l’appli : il marche tout de suite, même si Hugging Face est bloqué. Beaucoup plus d’erreurs que les autres.',
    variants: {
      webgpu: { dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' }, sizeMB: 206 },
      // local : fichiers rangés dans l'appli (models/), pas sur Hugging Face. Marche aussi sur un réseau
      // qui bloque Hugging Face, et sert de secours aux autres modèles (voir fallbackFor).
      wasm: { dtype: { encoder_model: 'q8', decoder_model_merged: 'q8' }, sizeMB: 77, local: true },
    },
  },
  {
    id: 'cohere',
    kind: 'cohere', // moteur à part : js/cohere-engine.js (Transformers.js ne connaît pas encore ce modèle)
    repo: 'ryusei-46/cohere-transcribe-2-nano-ONNX',
    logo: 'cohere',
    label: 'Précis',
    name: 'Cohere Nano',
    params: '450 M',
    description: 'Très juste en français, et rapide même sans carte graphique. Connaît 14 langues, mais pas le russe, le turc ni le roumain.',
    langs: COHERE_LANGS,
    variants: {
      webgpu: { dtype: { encoder: 'q4', decoder: 'q4' }, sizeMB: 358 },
      wasm: { dtype: { encoder: 'int8h', decoder: 'int8' }, sizeMB: 437 },
    },
  },
  {
    id: 'cohere-max', // même moteur que Nano, en plus grand
    kind: 'cohere',
    repo: 'ryusei-46/cohere-transcribe-2-ONNX',
    logo: 'cohere',
    label: 'Précision max',
    note: 'Précision max : moins d’erreurs que Nano, mais plus lent.', // page Modèles
    name: 'Cohere Transcribe 2',
    params: '2 B',
    description: 'Le plus juste en français dans nos essais : un tiers d’erreurs en moins que Cohere Nano, mais plus lent. Idéal pour un fichier ou une réunion importante. Mêmes 14 langues. Carte graphique obligatoire.',
    langs: COHERE_LANGS,
    variants: {
      webgpu: { dtype: { encoder: 'q4', decoder: 'q4' }, sizeMB: 1421 },
      // Pas de version processeur : environ 3 fois plus lent que Nano, avec 3 Go de mémoire.
    },
    heavy: true,
    gpuOnly: true,
  },
  {
    id: 'turbo',
    repo: 'onnx-community/whisper-large-v3-turbo',
    logo: 'openai',
    label: 'Multilingue',
    name: 'Whisper Large v3 Turbo',
    params: '809 M',
    description: 'Très précis, dans presque toutes les langues. Conçu pour une carte graphique ; très lent sans.',
    variants: {
      // shader-f16 disponible : encodeur fp16 (meilleure qualité)
      webgpu: { dtype: { encoder_model: 'fp16', decoder_model_merged: 'q4' }, sizeMB: 1609 },
      // pas de shader-f16 : encodeur q4 (fp32 = 2,5 Go, trop lourd)
      webgpuNoF16: { dtype: { encoder_model: 'q4', decoder_model_merged: 'q4' }, sizeMB: 759 },
      wasm: { dtype: { encoder_model: 'q8', decoder_model_merged: 'q8' }, sizeMB: 1085 },
    },
    heavy: true,
  },
  {
    id: 'voxtral',
    kind: 'voxtral',
    repo: 'onnx-community/Voxtral-Mini-4B-Realtime-2602-ONNX',
    logo: 'mistral',
    label: 'Temps réel',
    name: 'Voxtral Realtime (Mistral)',
    params: '4 B',
    description: 'Vrai temps réel : le texte suit la parole avec ~0,5 s de décalage. Langue détectée automatiquement. Carte graphique obligatoire.',
    variants: {
      webgpu: { dtype: { audio_encoder: 'q4f16', embed_tokens: 'q4f16', decoder_model_merged: 'q4f16' }, sizeMB: 2835 },
      webgpuNoF16: { dtype: { audio_encoder: 'q4', embed_tokens: 'q4', decoder_model_merged: 'q4' }, sizeMB: 3184 },
      // Pas de version processeur : 4 milliards de paramètres, beaucoup trop lent sans carte graphique.
    },
    heavy: true,
    gpuOnly: true,
  },
];

export const DEFAULT_MODEL = 'cohere';

/** Retourne la variante adaptée aux capacités détectées (null = modèle inutilisable sur ce PC). */
export function pickVariant(model, caps) {
  if (model.gpuOnly && !caps.webgpu) return null;
  if (caps.webgpu) {
    if (!caps.f16 && model.variants.webgpuNoF16) return { device: 'webgpu', ...model.variants.webgpuNoF16 };
    return { device: 'webgpu', ...model.variants.webgpu };
  }
  return { device: 'wasm', ...model.variants.wasm };
}

/** Modèle plus léger à proposer en cas d'échec (mémoire insuffisante, etc.), qui connaît la langue demandée. */
export function lighterModel(id, language = null) {
  const i = MODELS.findIndex((m) => m.id === id);
  return MODELS.slice(0, Math.max(0, i)).findLast((m) => !m.heavy && speaks(m, language)) || null;
}

/** Ce modèle connaît-il cette langue ? (« auto » : il la reconnaît lui-même) */
export const speaks = (model, language) => !model?.langs || !language || language === 'auto' || model.langs.includes(language);

/** Modèle conçu pour le flux continu (direct sans re-transcription). */
export const isStreaming = (model) => model?.kind === 'voxtral';

// Whisper (Transformers.js v4) ne détecte pas la langue automatiquement :
// elle doit être fournie explicitement. Voxtral et Cohere, eux, la détectent seuls.
export const LANGUAGES = [
  ['fr', 'Français'], ['en', 'Anglais'], ['es', 'Espagnol'], ['de', 'Allemand'],
  ['it', 'Italien'], ['pt', 'Portugais'], ['nl', 'Néerlandais'], ['ar', 'Arabe'],
  ['zh', 'Chinois'], ['ja', 'Japonais'], ['ru', 'Russe'], ['pl', 'Polonais'],
  ['tr', 'Turc'], ['ro', 'Roumain'],
];

// Découpage des fichiers longs : fenêtres de 30 s (taille native de Whisper),
// chevauchement de 5 s de chaque côté, fusionné au niveau des tokens.
export const CHUNKING = { chunkLengthS: 30, strideLengthS: 5 };


export const SAMPLE_RATE = 16000;

/**
 * Assistant : petit modèle de langage local (Transformers.js).
 * Avec une carte graphique (WebGPU) : Qwen3 1,7B ; sinon Qwen3 0,6B sur le processeur.
 */
export const LLM_MODELS = {
  large: { repo: 'onnx-community/Qwen3-1.7B-ONNX', device: 'webgpu', dtype: 'q4f16', sizeMB: 1430, label: 'Qwen3 1,7B' },
  xl: { repo: 'onnx-community/Qwen3-4B-ONNX', device: 'webgpu', dtype: 'q4f16', sizeMB: 2830, label: 'Qwen3 4B' },
  small: { repo: 'onnx-community/Qwen3-0.6B-ONNX', device: 'wasm', dtype: 'q8', sizeMB: 620, label: 'Qwen3 0,6B' },
};

/**
 * Espaces collaboratifs (Supabase) : adresse du projet et clé publique « anon » / « publishable ».
 * Ces deux valeurs sont faites pour être publiques (la sécurité vient des règles d'accès du script SQL).
 * Vides : à renseigner dans l'appli (onglet Espaces). Ne jamais mettre la clé « service_role ».
 */
export const SUPABASE_URL = 'https://qcrtmhghjaetfxnwsqto.supabase.co';
export const SUPABASE_ANON_KEY = 'sb_publishable_ChGBljQJ7O0ks4eNnsn4Zw_hbJnlu7c';

// Calendrier Outlook : identifiant (client) de l'appli inscrite dans le portail Microsoft (Entra ID).
// Public par nature (pas un secret). Vide : à renseigner dans l'onglet Calendrier.
export const OUTLOOK_CLIENT_ID = '';
