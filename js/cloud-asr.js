// Transcription par une IA en ligne (Gemini, ChatGPT, Microsoft, Groq, ElevenLabs, Gladia), au choix de l'utilisateur
// et avec sa clé API.
// L'audio est découpé aux silences, compressé (Ogg/Opus, sinon WAV), puis envoyé directement au
// fournisseur depuis le navigateur : la clé n'est envoyée qu'à lui (rangement : js/key-vault.js).
// Le résultat est une liste de segments { start, end, text } comme celle des modèles locaux : la
// reconnaissance des voix, le lexique, la traduction et les exports fonctionnent pareil ensuite.

import { SAMPLE_RATE } from './config.js';
import { canEncodeOpus, encodeOggOpus } from './opus-ogg.js';
import { PROVIDERS, failure, newer } from './ai-providers.js';

const GEMINI = 'https://generativelanguage.googleapis.com/v1beta';
const OPENAI = 'https://api.openai.com/v1';
const GROQ = 'https://api.groq.com/openai/v1';
const ELEVEN = 'https://api.elevenlabs.io/v1';
const GLADIA = 'https://api.gladia.io/v2';
/**
 * Régions Azure où MAI-Transcribe existe (l'Europe d'abord). Une clé Microsoft ne marche que dans la région de sa
 * ressource : l'appli la trouve toute seule. Chacune est autorisée dans la politique de sécurité (index.html).
 */
export const MS_REGIONS = ['westeurope', 'northeurope', 'swedencentral', 'eastus', 'westus', 'westus2', 'centralus', 'centralindia', 'southeastasia'];
const msUrl = (region, path) => `https://${region}.api.cognitive.microsoft.com/speechtotext/${path}api-version=2025-10-15`;

/** Clé partagée avec l'assistant (Gemini, ChatGPT) : même rangement dans ce navigateur. */
const shared = (p) => ({ key: PROVIDERS[p].key, hint: PROVIDERS[p].hint, console: PROVIDERS[p].console, color: PROVIDERS[p].color, shared: true });

/**
 * Moteurs en ligne proposés pour transcrire. perHour : prix public indicatif par heure d'audio, dans
 * la devise `cur` (tarifs officiels, sauf Google : estimation, le prix dépend du modèle).
 * vocabExtra : supplément quand le lexique est envoyé (ElevenLabs : +20 %). sub : 2e ligne affichée
 * (l'entreprise, ou le modèle quand elle porte le même nom que le service). lex : prise en compte du
 * lexique (fiche « Comparer »), country : pays du siège de l'entreprise, erased : l'appli fait effacer l'envoi,
 * unkept : le service ne garde ni l'audio ni le texte. steps : quoi créer pour avoir la clé, si ce n'est pas évident.
 */
export const ASR_CLOUD = {
  gemini: {
    label: 'Gemini', company: 'Google', sub: 'Google', perHour: 0.36, cur: '$', maxS: 300,
    model: 'gemini-3.5-transcribe', fallback: 'gemini-flash-latest',
    description: 'Le modèle de transcription de Google : très précis, ponctuation soignée, et il tient compte de ton lexique (noms propres, termes métier).',
    lex: ['yes', 'Oui', 'envoyé avec l’audio'], country: 'États-Unis',
    ...shared('gemini'),
  },
  openai: {
    label: 'ChatGPT', company: 'OpenAI', sub: 'OpenAI', perHour: 0.27, cur: '$', maxS: 300,
    model: 'gpt-transcribe', fallback: 'whisper-1',
    description: 'Le modèle de transcription d’OpenAI : précis dans toutes les langues, et il tient compte de ton lexique.',
    lex: ['yes', 'Oui', 'envoyé avec l’audio'], country: 'États-Unis',
    ...shared('openai'),
  },
  microsoft: {
    label: 'Microsoft', company: 'Microsoft', sub: 'MAI-Transcribe', perHour: 0.1, cur: '$', maxS: 300,
    model: 'MAI-Transcribe-2.5', fallback: 'MAI-Transcribe-2',
    description: 'MAI-Transcribe, le modèle de transcription de Microsoft : 65 langues, il tient compte de ton lexique, et Microsoft ne garde ni l’audio ni le texte.',
    lex: ['yes', 'Oui', 'envoyé avec l’audio'], country: 'États-Unis', unkept: true,
    key: 'transcripteur.asr.key.microsoft', hint: 'Clé Azure', console: 'portal.azure.com', color: '0 120 212',
    steps: 'une ressource Speech, région West Europe, puis copie sa «\u00a0KEY\u00a01\u00a0»',
  },
  groq: {
    label: 'Groq', company: 'Groq', sub: 'Whisper Turbo', perHour: 0.04, cur: '$', maxS: 300,
    model: 'whisper-large-v3-turbo', fallback: 'whisper-large-v3',
    description: 'Whisper Large v3 Turbo, le même que sur ton PC, calculé en quelques secondes par Groq : le moins cher, et rapide même sans carte graphique.',
    lex: ['part', 'En partie', 'liste raccourcie'], country: 'États-Unis',
    key: 'transcripteur.asr.key.groq', hint: 'gsk_…', console: 'console.groq.com/keys', color: '245 80 54',
  },
  elevenlabs: {
    label: 'ElevenLabs', company: 'ElevenLabs', sub: 'Scribe', perHour: 0.2, cur: '$', vocabExtra: 0.2, maxS: 300,
    model: 'scribe_v3', fallback: 'scribe_v2',
    description: 'Scribe, le modèle d’ElevenLabs : parmi les plus précis, ponctuation soignée, et il tient compte de ton lexique (+20 % sur le prix).',
    lex: ['yes', 'Oui', '+20 % sur le prix'], country: 'États-Unis',
    key: 'transcripteur.asr.key.elevenlabs', hint: 'sk_…', console: 'elevenlabs.io/app/developers/api-keys', color: '192 38 211',
  },
  gladia: {
    label: 'Gladia', company: 'Gladia', sub: 'Solaria', perHour: 0.16, cur: '€', maxS: 300,
    model: 'solaria-3', fallback: 'solaria-1',
    description: 'Solaria, le modèle de Gladia, entreprise française : conçu pour les langues européennes, il tient compte de ton lexique sans supplément.',
    lex: ['yes', 'Oui', 'inclus dans le prix'], country: 'France', erased: true,
    key: 'transcripteur.asr.key.gladia', hint: 'Clé Gladia', console: 'app.gladia.io', color: '6 182 212',
  },
};
export const ASR_IDS = Object.keys(ASR_CLOUD);

/** « Gemini (Google) », mais « Groq » tout court quand l'entreprise porte le même nom. */
export const asrWho = (p) => (ASR_CLOUD[p].company === ASR_CLOUD[p].label ? ASR_CLOUD[p].label : `${ASR_CLOUD[p].label} (${ASR_CLOUD[p].company})`);

/** Rangement de la clé API dans ce navigateur (partagé avec l'assistant pour Gemini et ChatGPT). */
export const asrKeyName = (p) => ASR_CLOUD[p]?.key || PROVIDERS[p].key;

/** Prix estimé, dans la devise du service, pour une durée d'audio (vocab : nombre de termes du lexique envoyés). */
export const costFor = (p, seconds, { vocab = 0 } = {}) => {
  const c = ASR_CLOUD[p];
  return (c.perHour * (1 + (vocab > 0 ? c.vocabExtra || 0 : 0)) * Math.max(0, seconds || 0)) / 3600;
};

/** « ≈ 0,24 $ », « < 0,01 € » (devise du service p, dollar par défaut). */
export function fmtCost(amount, p) {
  const cur = ASR_CLOUD[p]?.cur || '$';
  if (amount < 0.01) return `< 0,01 ${cur}`;
  return `≈ ${amount.toFixed(amount < 10 ? 2 : 0).replace('.', ',')} ${cur}`;
}

/** « 0,36 $ / h ». */
export const fmtRate = (p) => `${ASR_CLOUD[p].perHour.toFixed(2).replace('.', ',')} ${ASR_CLOUD[p].cur} / h`;

// ======================================================================
// Découpage aux silences
// ======================================================================

/** Énergie (RMS) de chaque tranche de 100 ms. */
export function frameEnergy(pcm, sr = SAMPLE_RATE) {
  const f = Math.round(sr / 10);
  const n = Math.floor(pcm.length / f);
  const e = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    let s = 0;
    for (let i = k * f, end = i + f; i < end; i++) s += pcm[i] * pcm[i];
    e[k] = Math.sqrt(s / f);
  }
  return e;
}

/** Seuil de parole adaptatif (niveau du bruit de fond × 2), comme pour les modèles locaux. */
function noiseThreshold(e) {
  if (!e.length) return 0.006;
  const step = Math.max(1, Math.floor(e.length / 2000));
  const v = [];
  for (let k = 0; k < e.length; k += step) v.push(e[k]);
  v.sort((x, y) => x - y);
  return Math.min(0.006, Math.max(0.0004, v[Math.floor(v.length * 0.15)] * 2));
}

/**
 * Découpe l'audio en blocs de `maxS` secondes au plus, chacun coupé au moment le plus calme de ses
 * `searchS` dernières secondes (pour ne jamais couper un mot). Les blocs sans parole sont marqués.
 * @returns {Array<{ start: number, end: number, silent: boolean }>} en secondes
 */
export function splitAtSilences(pcm, { fromS = 0, maxS = 300, searchS = 60, sr = SAMPLE_RATE } = {}) {
  const e = frameEnergy(pcm, sr);
  const n = e.length;
  const totalS = pcm.length / sr;
  const thr = noiseThreshold(e);
  const maxF = Math.max(10, Math.round(maxS * 10));
  const searchF = Math.min(maxF - 5, Math.max(5, Math.round(searchS * 10)));
  const out = [];
  if (totalS - fromS < 0.3) return [];
  let a = Math.max(0, Math.round(fromS * 10));
  while (a < n) {
    let b = n;
    if (n - a > maxF) {
      // Tranche la plus calme (moyenne sur 300 ms), en préférant la plus tardive à calme égal
      const hi = a + maxF;
      let best = hi, bestE = Infinity;
      for (let i = hi - 1; i >= hi - searchF; i--) {
        const v = e[i - 1] + e[i] + e[i + 1];
        if (v < bestE * 0.98) { bestE = v; best = i; }
      }
      b = best;
    }
    let speech = false;
    for (let i = a; i < b && !speech; i++) speech = e[i] > thr;
    out.push({ start: a / 10, end: b === n ? totalS : b / 10, silent: !speech });
    a = b;
  }
  if (!out.length) out.push({ start: fromS, end: totalS, silent: false });
  return out;
}

// ======================================================================
// Segments
// ======================================================================

/** « 1.5s » (durée Google) ou nombre → secondes. */
export function parseDuration(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const m = String(v).trim().match(/^(-?\d+(?:\.\d+)?)s?$/);
  return m ? Number(m[1]) : null;
}

/** Espaces et ponctuation propres (« mot , » → « mot, »). */
const tidy = (t) => String(t).replace(/\s+/g, ' ').replace(/\s+([,.…)\]])/g, '$1').replace(/([(\[])\s+/g, '$1').trim();
const round2 = (x) => Math.round(x * 100) / 100;
const endsSentence = (t) => /[.?!…]["»”)]?$/.test(t);

/**
 * Segments à partir des mots horodatés : un segment par phrase, coupé aussi aux longues pauses
 * et au-delà de 15 s (à une virgule de préférence).
 */
export function segmentsFromWords(words, offsetS = 0) {
  const segs = [];
  let cur = null;
  let last = 0;
  for (const w of words || []) {
    const t = String(w.word ?? w.text ?? '').trim();
    if (!t) continue;
    const s = parseDuration(w.startOffset ?? w.start) ?? last;
    const e = Math.max(s, parseDuration(w.endOffset ?? w.end) ?? s);
    if (cur) {
      const len = cur.end - cur.start;
      const gap = s - cur.end;
      if (gap > 1.2 || (endsSentence(cur.text) && len >= 0.5) || (len > 15 && /[,;:]$/.test(cur.text)) || len > 25) {
        segs.push(cur);
        cur = null;
      }
    }
    if (!cur) cur = { start: s, end: e, text: t };
    else { cur.text += ` ${t}`; cur.end = e; }
    last = e;
  }
  if (cur) segs.push(cur);
  return segs.map((x) => ({ start: round2(x.start + offsetS), end: round2(Math.max(x.end, x.start + 0.2) + offsetS), text: tidy(x.text) })).filter((x) => x.text);
}

/**
 * Segments à partir d'un texte sans horodatage : découpé en phrases, la durée du bloc est répartie
 * selon la longueur de chaque phrase.
 */
export function segmentsFromText(text, startS, endS) {
  const clean = tidy(text || '');
  if (!clean) return [];
  const parts = clean.split(/(?<=[.?!…]["»”)]?)\s+/).filter(Boolean);
  // Regroupe les phrases très courtes (« Oui. ») avec la suivante
  const sentences = [];
  for (const p of parts) {
    if (sentences.length && sentences[sentences.length - 1].length < 25) sentences[sentences.length - 1] += ` ${p}`;
    else sentences.push(p);
  }
  const total = sentences.reduce((n, s) => n + s.length, 0) || 1;
  const span = Math.max(0.5, endS - startS);
  let t = startS;
  return sentences.map((s) => {
    const d = (span * s.length) / total;
    const seg = { start: round2(t), end: round2(t + d), text: s };
    t += d;
    return seg;
  });
}

/**
 * Remet la ponctuation et les majuscules du texte sur les mots horodatés, quand la liste de mots
 * n'en a pas (« bonjour » + « Bonjour, » → « Bonjour, »). Sans correspondance claire : mots inchangés.
 */
export function alignWords(text, words) {
  const norm = (t) => String(t).normalize('NFD').replace(/[\p{M}\p{P}\p{S}]/gu, '').toLowerCase();
  // Ponctuation isolée (« ? » en français) : rattachée au mot d'avant
  const tokens = [];
  for (const t of String(text || '').split(/\s+/).filter(Boolean)) {
    if (!norm(t) && tokens.length) tokens[tokens.length - 1] += ` ${t}`;
    else tokens.push(t);
  }
  if (!tokens.length || !words?.length) return words || [];
  if (tokens.length === words.length) return words.map((w, i) => ({ ...w, word: tokens[i] }));
  const out = [];
  let k = 0, hit = 0;
  for (const w of words) {
    const n = norm(w.word ?? w.text);
    let j = k;
    while (j < tokens.length && j < k + 4 && norm(tokens[j]) !== n) j++;
    if (j < tokens.length && norm(tokens[j]) === n) { out.push({ ...w, word: tokens[j] }); k = j + 1; hit++; } else out.push(w);
  }
  return hit >= words.length * 0.8 ? out : words;
}

/** Segments fournis par le modèle ({ start, end, text } relatifs au bloc), remis en ordre et bornés. */
function segmentsFromList(list, offsetS, durS) {
  const ok = (list || []).map((s) => ({ start: parseDuration(s.start), end: parseDuration(s.end), text: tidy(s.text || '') })).filter((s) => s.text);
  if (!ok.length) return [];
  const sane = ok.every((s, i) => s.start != null && s.start >= 0 && s.start <= durS + 2 && (!i || s.start >= ok[i - 1].start - 0.5));
  if (!sane) return segmentsFromText(ok.map((s) => s.text).join(' '), offsetS, offsetS + durS);
  return ok.map((s, i) => {
    const start = Math.min(s.start, durS);
    const next = ok[i + 1]?.start ?? durS;
    const end = Math.min(durS, Math.max(start + 0.2, s.end != null && s.end > start ? s.end : next));
    return { start: round2(start + offsetS), end: round2(end + offsetS), text: s.text };
  });
}

// ======================================================================
// Encodage
// ======================================================================

/** WAV 16 bits mono (si le navigateur ne sait pas compresser en Opus). */
export function encodeWav(pcm, sr = SAMPLE_RATE) {
  const buf = new ArrayBuffer(44 + pcm.length * 2);
  const v = new DataView(buf);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + pcm.length * 2, true); str(8, 'WAVEfmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, pcm[i])) * 0x7fff, true);
  return new Blob([buf], { type: 'audio/wav' });
}

async function encodeChunk(pcm) {
  if (canEncodeOpus()) {
    try { return { blob: await encodeOggOpus(pcm, { bitrate: 32000 }), mime: 'audio/ogg', ext: 'ogg' }; } catch { /* repli WAV */ }
  }
  return { blob: encodeWav(pcm), mime: 'audio/wav', ext: 'wav' };
}

async function base64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

// ======================================================================
// Appels aux fournisseurs
// ======================================================================
const WHERE = 'Modèles → IA en ligne';

function cancelled() {
  return Object.assign(new Error('Transcription arrêtée'), { kind: 'cancelled' });
}

/**
 * Message d'erreur clair à partir de la réponse du service. Gemini et ChatGPT : comme pour l'assistant ;
 * Groq ({ error: { message } }), ElevenLabs ({ detail: { status, message } } ou liste) et Gladia
 * ({ statusCode, message }) ont leur propre format.
 */
export async function asrFailure(p, res) {
  if (PROVIDERS[p]) return failure(p, res, { where: WHERE });
  const name = ASR_CLOUD[p].label;
  let detail = '', code = '';
  try {
    const j = await res.json();
    const d = j?.error ?? j?.detail ?? j;
    detail = typeof d === 'string' ? d
      : Array.isArray(d) ? d.map((x) => [Array.isArray(x?.loc) ? x.loc.at(-1) : '', x?.msg || x?.message || ''].filter(Boolean).join(' : ')).filter(Boolean).join(' ; ')
      : String(d?.message || j?.message || '');
    code = String((d && typeof d === 'object' && !Array.isArray(d) && (d.status || d.code)) || '');
    if (Array.isArray(j?.validation_errors)) detail = [detail, ...j.validation_errors].filter(Boolean).join(' ; ');
  } catch { /* réponse vide */ }
  const s = res.status;
  const noRight = /permission/i.test(`${code} ${detail}`);
  const err = p === 'microsoft' && s === 401 ? new Error(`Clé Microsoft refusée : vérifie-la, et que ta ressource Speech est dans une région qui propose MAI-Transcribe (West Europe par exemple, pas France Central).`)
    : noRight ? new Error(`Cette clé API ${name} n’a pas le droit de transcrire : autorise « Speech to Text » dans les permissions de la clé, chez ${ASR_CLOUD[p].company}.`)
    : s === 401 ? new Error(`Clé API ${name} refusée : vérifie-la dans ${WHERE}.`)
    : s === 402 ? new Error(`Crédit ${name} épuisé : recharge ton compte chez ${ASR_CLOUD[p].company}, puis « Reprendre ».`)
    : s === 403 ? new Error(`Cette clé API ${name} n’a pas accès à ce service (ou la facturation n’est pas activée).`)
    : s === 429 ? new Error(`Trop de demandes à ${name} pour l’instant (ou crédit épuisé) : réessaie dans une minute.`)
    : new Error(`Erreur de ${name} (${s})${detail ? ` : ${detail}` : ''}`);
  return Object.assign(err, { status: s, detail, kind: s === 401 || s === 403 || noRight ? 'key' : s === 429 ? 'quota' : s >= 500 ? 'server' : 'request' });
}

/** Le service a refusé le nom du modèle (on essaie alors le modèle de repli). */
const modelRefused = (e) => (e.status === 400 || e.status === 404 || e.status === 422) && /model/i.test(`${e.detail || e.message}`);

function offline(p) {
  return Object.assign(new Error(`Connexion impossible à ${ASR_CLOUD[p].company} : vérifie ta connexion internet, puis « Reprendre ».`), { kind: 'network' });
}

async function post(p, url, init, signal) {
  let res;
  try { res = await fetch(url, { ...init, method: 'POST', signal }); } catch (e) {
    if (signal?.aborted) throw cancelled();
    throw offline(p);
  }
  if (!res.ok) throw await asrFailure(p, res);
  try { return await res.json(); } catch {
    if (signal?.aborted) throw cancelled();
    throw Object.assign(new Error(`Réponse illisible de ${ASR_CLOUD[p].label}.`), { kind: 'server' });
  }
}

async function getJson(p, url, headers, signal) {
  let res;
  try { res = await fetch(url, { headers, signal }); } catch {
    if (signal?.aborted) throw cancelled();
    throw offline(p);
  }
  if (!res.ok) throw await asrFailure(p, res);
  try { return await res.json(); } catch {
    throw Object.assign(new Error(`Réponse illisible de ${ASR_CLOUD[p].label}.`), { kind: 'server' });
  }
}

const wait = (ms, signal) => new Promise((resolve, reject) => {
  if (signal?.aborted) return reject(cancelled());
  const stop = () => { clearTimeout(t); reject(cancelled()); };
  // L'écouteur est retiré à la fin de l'attente : sinon chaque attente en laisserait un sur le signal
  const t = setTimeout(() => { signal?.removeEventListener('abort', stop); resolve(); }, ms);
  signal?.addEventListener('abort', stop, { once: true });
});

/** Réessaie après une surcharge passagère ou une coupure (3 fois, de plus en plus tard). */
async function withRetry(fn, { signal, onWait } = {}) {
  const delays = [3000, 8000, 20000];
  for (let i = 0; ; i++) {
    try { return await fn(); } catch (e) {
      const passing = e.kind === 'quota' || e.kind === 'server' || e.kind === 'network';
      if (!passing || i >= delays.length || signal?.aborted) throw signal?.aborted ? cancelled() : e;
      onWait?.(Math.round(delays[i] / 1000), e);
      await wait(delays[i], signal);
    }
  }
}

/** Meilleur modèle de transcription parmi ceux de la clé (le plus récent, pas « mini », pas « live »). */
export function pickAsrModel(p, ids) {
  const uniq = [...new Set(ids || [])];
  if (p === 'groq') {
    const { model, fallback } = ASR_CLOUD.groq;
    return [model, fallback].find((id) => uniq.includes(id)) || uniq.filter((id) => /whisper/i.test(id) && !/distil/i.test(id)).sort(newer)[0] || null;
  }
  const list = uniq.filter((id) => /transcribe/i.test(id) && !/(live|realtime|diariz|tts)/i.test(id));
  const pref = ASR_CLOUD[p].model;
  if (list.includes(pref)) return pref;
  const rank = (id) => (/(^|[-_.])(mini|nano|lite)([-_.]|$)/i.test(id) ? 2 : /(preview|exp)/i.test(id) ? 1 : 0);
  return list.sort((a, b) => rank(a) - rank(b) || newer(a, b))[0] || null;
}

const modelCache = new Map();

/**
 * Vérifie la clé ElevenLabs ou Gladia par une lecture sans frais (liste des modèles, liste des
 * transcriptions). Une clé ElevenLabs limitée à la transcription peut ne pas avoir le droit de lire
 * les modèles : elle est acceptée, l'envoi dira si elle ne peut pas transcrire.
 */
async function checkOther(p, key, signal) {
  const [url, headers] = p === 'elevenlabs' ? [`${ELEVEN}/models`, { 'xi-api-key': key }] : [`${GLADIA}/pre-recorded?limit=1`, { 'x-gladia-key': key }];
  let res;
  try { res = await fetch(url, { headers, signal }); } catch {
    if (signal?.aborted) throw cancelled();
    throw offline(p);
  }
  if (res.ok) return;
  const e = await asrFailure(p, res);
  if (e.kind === 'key' && !(p === 'elevenlabs' && /permission/i.test(e.detail || ''))) throw e;
}

// ---------- Microsoft : région de la clé ----------
const MS_REGION = 'transcripteur.asr.microsoft.region';
const savedRegion = () => { try { return localStorage.getItem(MS_REGION); } catch { return null; } };

/**
 * Région de la clé Microsoft, par une lecture sans frais (liste des modèles) : la dernière connue, puis l'Europe,
 * puis les autres. Une clé d'une autre région est refusée (401), comme une mauvaise clé.
 */
async function findRegion(key, signal) {
  const known = MS_REGIONS.filter((r) => r === savedRegion());
  const rest = MS_REGIONS.filter((r) => !known.includes(r));
  let refused = null, broken = null;
  for (const group of [known, rest.slice(0, 3), rest.slice(3)]) {
    const found = await Promise.all(group.map(async (region) => {
      try {
        const res = await fetch(msUrl(region, 'models/base?top=1&'), { headers: { 'Ocp-Apim-Subscription-Key': key }, signal });
        if (res.ok) return region;
        const e = await asrFailure('microsoft', res);
        if (res.status === 401) refused = e; else broken = e;
      } catch { broken ??= offline('microsoft'); }
      return null;
    }));
    if (signal?.aborted) throw cancelled();
    const region = found.find(Boolean);
    if (region) {
      try { localStorage.setItem(MS_REGION, region); } catch { /* stockage indisponible */ }
      return region;
    }
  }
  throw broken || refused;
}

/** Modèle à utiliser avec cette clé : lu dans la liste du fournisseur (une fois par session). */
export async function resolveModel(p, key, { signal } = {}) {
  const k = `${p}|${key.slice(-8)}`;
  if (modelCache.has(k)) return modelCache.get(k);
  if (p === 'elevenlabs' || p === 'gladia') {
    // Pas de liste des modèles de transcription : modèle par défaut, et repli s'il est refusé à l'envoi
    await checkOther(p, key, signal);
    const info = { id: ASR_CLOUD[p].model, transcriber: true };
    modelCache.set(k, info);
    return info;
  }
  if (p === 'microsoft') {
    const info = { id: ASR_CLOUD[p].model, transcriber: true, region: await findRegion(key, signal) };
    modelCache.set(k, info);
    return info;
  }
  let ids = null;
  try {
    const res = p === 'gemini'
      ? await fetch(`${GEMINI}/models?pageSize=200`, { headers: { 'x-goog-api-key': key }, signal })
      : await fetch(`${p === 'groq' ? GROQ : OPENAI}/models`, { headers: { Authorization: `Bearer ${key}` }, signal });
    if (res.status === 401 || res.status === 403 || (p === 'gemini' && res.status === 400)) throw await asrFailure(p, res);
    if (res.ok) {
      const j = await res.json();
      ids = p === 'gemini'
        ? (j.models || []).filter((m) => !m.supportedGenerationMethods || m.supportedGenerationMethods.includes('generateContent')).map((m) => String(m.name).replace(/^models\//, ''))
        : (j.data || []).map((m) => m.id);
    }
  } catch (e) {
    if (signal?.aborted) throw cancelled();
    if (e.kind === 'key') throw e;
    // Liste illisible : on tente le modèle par défaut
  }
  const best = ids ? pickAsrModel(p, ids) : ASR_CLOUD[p].model;
  const info = best ? { id: best, transcriber: true } : { id: ASR_CLOUD[p].fallback, transcriber: false };
  modelCache.set(k, info);
  return info;
}

/** Vérifie une clé (liste des modèles) : renvoie le modèle qui sera utilisé, ou lève une erreur claire. */
export async function checkKey(p, key, { signal } = {}) {
  modelCache.delete(`${p}|${key.slice(-8)}`);
  return resolveModel(p, key, { signal });
}

// ---------- Gemini ----------
async function geminiChunk({ key, model, audio, durS, language, vocab, signal }) {
  const data = await base64(audio.blob);
  const parts = [{ inlineData: { mimeType: audio.mime, data } }];
  let generationConfig;
  if (model.transcriber) {
    generationConfig = {
      audioTranscriptionConfig: {
        wordTimestamp: true,
        ...(language && language !== 'auto' ? { languageCodes: [language] } : {}),
        ...(vocab.length ? { customVocabulary: vocab.slice(0, 200) } : {}),
      },
    };
  } else {
    // Modèle généraliste : on lui demande la transcription en JSON, phrase par phrase
    parts.unshift({ text: `Transcris cet audio mot à mot, dans la langue parlée${language && language !== 'auto' ? ` (code ${language})` : ''}, sans résumer ni traduire. Une phrase par élément, avec son début et sa fin en secondes depuis le début de l'audio.${vocab.length ? ` Orthographe à respecter : ${vocab.slice(0, 100).join(', ')}.` : ''}` });
    generationConfig = {
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'ARRAY',
        items: { type: 'OBJECT', properties: { start: { type: 'NUMBER' }, end: { type: 'NUMBER' }, text: { type: 'STRING' } }, required: ['start', 'text'] },
      },
    };
  }
  const j = await post('gemini', `${GEMINI}/models/${encodeURIComponent(model.id)}:generateContent`, {
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({ contents: [{ role: 'user', parts }], generationConfig }),
  }, signal);
  const cand = j.candidates?.[0];
  if (!cand && j.promptFeedback?.blockReason) throw Object.assign(new Error('Gemini a refusé de transcrire ce passage.'), { kind: 'request' });
  const out = cand?.content?.parts || [];
  const tr = out.filter((x) => x.audioTranscription);
  if (tr.length) {
    const words = tr.flatMap((x) => alignWords(x.audioTranscription.text, x.audioTranscription.words));
    if (words.length) return segmentsFromWords(words);
    return segmentsFromText(tr.map((x) => x.audioTranscription.text || '').join(' '), 0, durS);
  }
  const text = out.map((x) => (x.thought ? '' : x.text || '')).join('').trim();
  if (!text) return [];
  if (!model.transcriber) {
    try { return segmentsFromList(JSON.parse(text.replace(/^```(?:json)?|```$/g, '')), 0, durS); } catch { /* texte brut */ }
  }
  return segmentsFromText(text, 0, durS);
}

// ---------- OpenAI ----------
// Capacités découvertes par modèle (gardées dans ce navigateur) : plain = pas d'horodatage,
// noKeywords = le paramètre « keywords » est refusé
const FLAGS = 'transcripteur.asr.openai.flags';
const openaiFlags = (() => { try { return JSON.parse(localStorage.getItem(FLAGS)) || {}; } catch { return {}; } })();
const saveFlags = () => { try { localStorage.setItem(FLAGS, JSON.stringify(openaiFlags)); } catch { /* stockage indisponible */ } };

async function openaiChunk({ key, model, audio, durS, language, vocab, signal }) {
  const flags = (openaiFlags[model.id] ??= {});
  for (let attempt = 0; attempt < 3; attempt++) {
    // Sans horodatage, un long bloc donnerait des temps trop approximatifs : on redécoupe avant
    // d'envoyer (un envoi dont on jetterait le texte serait payé pour rien)
    if (flags.plain && durS > 45) throw Object.assign(new Error('replan'), { replan: true });
    const fd = new FormData();
    fd.append('file', audio.blob, `audio.${audio.ext}`);
    fd.append('model', model.id);
    if (language && language !== 'auto') fd.append('language', language);
    fd.append('response_format', flags.plain ? 'json' : 'verbose_json');
    if (!flags.plain) fd.append('timestamp_granularities[]', 'segment');
    if (vocab.length) {
      if (!flags.noKeywords && /^gpt-transcribe/.test(model.id)) vocab.slice(0, 100).forEach((w) => fd.append('keywords[]', w));
      else fd.append('prompt', `Vocabulaire : ${vocab.slice(0, 60).join(', ')}.`);
    }
    try {
      const j = await post('openai', `${OPENAI}/audio/transcriptions`, { headers: { Authorization: `Bearer ${key}` }, body: fd }, signal);
      if (Array.isArray(j.segments) && j.segments.length) return segmentsFromList(j.segments, 0, durS);
      return segmentsFromText(j.text || '', 0, durS);
    } catch (e) {
      if (e.status !== 400) throw e;
      const d = `${e.detail || e.message}`;
      if (!flags.noKeywords && /keyword/i.test(d)) { flags.noKeywords = true; saveFlags(); continue; }
      if (!flags.plain && /(response_format|timestamp|verbose)/i.test(d)) { flags.plain = true; saveFlags(); continue; }
      throw e;
    }
  }
  throw Object.assign(new Error('Réponse inattendue de ChatGPT.'), { kind: 'request' });
}

// ---------- Groq (Whisper, même format qu'OpenAI) ----------
/** Lexique en consigne pour Whisper (limitée à 224 jetons : on reste sous 400 caractères). */
export function vocabPrompt(vocab) {
  let out = '';
  for (const t of vocab) {
    const next = out ? `${out}, ${t}` : t;
    if (next.length > 380) break;
    out = next;
  }
  return out ? `Vocabulaire : ${out}.` : '';
}

async function groqChunk({ key, model, audio, durS, language, vocab, signal }) {
  const fd = new FormData();
  fd.append('file', audio.blob, `audio.${audio.ext}`);
  fd.append('model', model.id);
  if (language && language !== 'auto') fd.append('language', language);
  fd.append('response_format', 'verbose_json');
  fd.append('timestamp_granularities[]', 'segment');
  fd.append('temperature', '0');
  const prompt = vocabPrompt(vocab);
  if (prompt) fd.append('prompt', prompt);
  const j = await post('groq', `${GROQ}/audio/transcriptions`, { headers: { Authorization: `Bearer ${key}` }, body: fd }, signal);
  if (Array.isArray(j.segments) && j.segments.length) return segmentsFromList(j.segments, 0, durS);
  return segmentsFromText(j.text || '', 0, durS);
}

// ---------- ElevenLabs (Scribe) ----------
/** Termes acceptés par ElevenLabs : 50 caractères et 5 mots au plus, sans < > { } [ ] \ (100 au plus). */
export const elevenTerms = (vocab) => vocab.filter((t) => t.length <= 50 && t.split(/\s+/).length <= 5 && !/[<>{}[\]\\]/.test(t)).slice(0, 100);

async function elevenChunk({ key, model, audio, durS, language, vocab, signal }) {
  const { fallback } = ASR_CLOUD.elevenlabs;
  for (let attempt = 0; ; attempt++) {
    const fd = new FormData();
    fd.append('model_id', model.id);
    fd.append('file', audio.blob, `audio.${audio.ext}`);
    if (language && language !== 'auto') fd.append('language_code', language);
    fd.append('timestamps_granularity', 'word');
    fd.append('tag_audio_events', 'false');
    fd.append('diarize', 'false');
    elevenTerms(vocab).forEach((t) => fd.append('keyterms', t));
    try {
      const j = await post('elevenlabs', `${ELEVEN}/speech-to-text`, { headers: { 'xi-api-key': key }, body: fd }, signal);
      const words = (j.words || []).filter((w) => w.type === 'word' || (!w.type && w.text?.trim())).map((w) => ({ word: w.text, start: w.start, end: w.end }));
      if (words.length) return segmentsFromWords(alignWords(j.text, words));
      return segmentsFromText(j.text || '', 0, durS);
    } catch (e) {
      // Modèle refusé (pas encore ouvert à ce compte) : on passe au modèle de repli pour la suite
      if (attempt || !modelRefused(e) || model.id === fallback) throw e;
      model.id = fallback;
    }
  }
}

// ---------- Microsoft (MAI-Transcribe) ----------
/** Segments d'une réponse Microsoft (temps en millisecondes) : mots horodatés, sinon les phrases, sinon le texte. */
export function microsoftSegments(j, durS) {
  const at = (x) => ({ start: x.offsetMilliseconds / 1000, end: (x.offsetMilliseconds + (x.durationMilliseconds || 0)) / 1000 });
  const timed = (x) => Number.isFinite(x?.offsetMilliseconds);
  const phrases = j?.phrases || [];
  const words = phrases.flatMap((ph) => alignWords(ph.text, (ph.words || []).filter(timed).map((w) => ({ word: w.text, ...at(w) }))));
  // Toutes les phrases ont leurs mots : sinon on perdrait le texte de celles qui n'en ont pas
  if (words.length && phrases.every((ph) => !ph.text?.trim() || ph.words?.some(timed))) return segmentsFromWords(words);
  if (phrases.length > 1 && phrases.every(timed)) return segmentsFromList(phrases.map((ph) => ({ ...at(ph), text: ph.text })), 0, durS);
  return segmentsFromText((j?.combinedPhrases || []).map((x) => x.text).join(' ') || phrases.map((x) => x.text).join(' '), 0, durS);
}

async function microsoftChunk({ key, model, audio, durS, language, vocab, signal }) {
  const { fallback } = ASR_CLOUD.microsoft;
  for (;;) {
    const fd = new FormData();
    fd.append('audio', audio.blob, `audio.${audio.ext}`);
    fd.append('definition', JSON.stringify({
      ...(language && language !== 'auto' ? { locales: [language] } : {}),
      // « clean » : sans les « euh » ni les faux départs, comme les autres modèles
      enhancedMode: { enabled: true, model: model.id, modelOptions: { timestamps: 'word', transcribeStyle: 'clean' } },
      ...(vocab.length ? { phraseList: { phrases: vocab.slice(0, 200) } } : {}),
    }));
    try {
      return microsoftSegments(await post('microsoft', msUrl(model.region, 'transcriptions:transcribe?'), { headers: { 'Ocp-Apim-Subscription-Key': key }, body: fd }, signal), durS);
    } catch (e) {
      if (!modelRefused(e) || model.id === fallback) throw e;
      model.id = fallback;
    }
  }
}

// ---------- Gladia (Solaria) ----------
/** Segments d'un résultat Gladia : mots horodatés de chaque phrase, sinon les phrases, sinon le texte. */
export function gladiaSegments(t, durS) {
  const utt = t?.utterances || [];
  const words = utt.flatMap((u) => alignWords(u.text, (u.words || []).map((w) => ({ word: w.word, start: w.start, end: w.end }))));
  if (words.length) return segmentsFromWords(words);
  if (utt.length) return segmentsFromList(utt, 0, durS);
  return segmentsFromText(t?.full_transcript || '', 0, durS);
}

/** Attentes entre deux lectures du travail Gladia (puis toutes les 3 s), et durée maximale du suivi. */
const GLADIA_POLL = [1000, 2000, 3000];
export const GLADIA_LIMITS = { maxWaitMs: 15 * 60_000, eraseEveryMs: 5000, eraseTries: 120 };

/**
 * Fait effacer chez Gladia un travail, son audio et son texte. Gladia refuse (403) tant que le travail
 * tourne encore (après un « Arrêter ») : on redemande alors toutes les 5 s, 10 min au plus. En arrière-plan,
 * sans le signal d'arrêt : l'effacement doit aller au bout même si l'utilisateur a arrêté.
 */
async function gladiaErase(id, h) {
  const url = `${GLADIA}/pre-recorded/${encodeURIComponent(id)}`;
  for (let i = 0; i < GLADIA_LIMITS.eraseTries; i++) {
    try {
      const res = await fetch(url, { method: 'DELETE', headers: h });
      if (res.status !== 403) return; // effacé (ou déjà absent : 404)
    } catch { /* coupure : on réessaie */ }
    await wait(GLADIA_LIMITS.eraseEveryMs);
  }
}

/** Audio envoyé sans travail de transcription : Gladia ne permet pas de l'effacer, on le dit. */
const ORPHAN = ' L’audio de ce passage est resté chez Gladia, qui ne permet pas de l’effacer : il y sera supprimé automatiquement (sous 3 semaines avec une offre payante, 1 an avec l’offre gratuite).';

async function gladiaChunk({ key, model, audio, durS, language, vocab, signal }) {
  const h = { 'x-gladia-key': key };
  if (signal?.aborted) throw cancelled();
  // Un nouvel essai (coupure, surcharge) réutilise l'audio déjà déposé au lieu d'en déposer un autre
  if (!audio.gladiaUrl) {
    const fd = new FormData();
    fd.append('audio', audio.blob, `audio.${audio.ext}`);
    audio.gladiaUrl = (await post('gladia', `${GLADIA}/upload`, { headers: h, body: fd }, signal)).audio_url;
  }
  const { fallback } = ASR_CLOUD.gladia;
  let job;
  for (let attempt = 0; !job; attempt++) {
    const body = {
      audio_url: audio.gladiaUrl,
      model: model.id,
      ...(language && language !== 'auto' ? { language_config: { languages: [language] } } : {}),
      ...(vocab.length ? { custom_vocabulary: true, custom_vocabulary_config: { vocabulary: vocab.slice(0, 100) } } : {}),
    };
    try {
      // Sans le signal d'arrêt : l'audio déposé doit être rattaché à un travail, seul moyen de le faire effacer
      job = await post('gladia', `${GLADIA}/pre-recorded`, { headers: { ...h, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    } catch (e) {
      if (!attempt && modelRefused(e) && model.id !== fallback) { model.id = fallback; continue; }
      // Message affiché seulement si c'est le dernier essai (un nouvel essai réutilise cet audio)
      e.message = `${e.message.replace(/[\s.]*$/, '')}.${ORPHAN}`;
      throw e;
    }
  }
  delete audio.gladiaUrl; // rattaché au travail : effacé avec lui
  const t0 = Date.now();
  try {
    for (let i = 0; ; i++) {
      if (Date.now() - t0 > GLADIA_LIMITS.maxWaitMs) {
        throw Object.assign(new Error(`pas de réponse après ${Math.round(GLADIA_LIMITS.maxWaitMs / 60_000)} min. «\u00a0Reprendre\u00a0» pour réessayer.`), { kind: 'request' });
      }
      await wait(GLADIA_POLL[Math.min(i, GLADIA_POLL.length - 1)], signal);
      const r = await getJson('gladia', `${GLADIA}/pre-recorded/${encodeURIComponent(job.id)}`, h, signal);
      if (r.status === 'done') return gladiaSegments(r.result?.transcription, durS);
      if (r.status === 'error') {
        throw Object.assign(new Error(`Gladia n’a pas pu transcrire ce passage${r.error_code ? ` (erreur ${r.error_code})` : ''}.`), { kind: r.error_code >= 500 ? 'server' : 'request' });
      }
    }
  } finally {
    // Vie privée : l'audio et le texte sont effacés chez Gladia dès qu'on a le résultat (ou à l'arrêt)
    gladiaErase(job.id, h);
  }
}

const CHUNK = { gemini: geminiChunk, openai: openaiChunk, microsoft: microsoftChunk, groq: groqChunk, elevenlabs: elevenChunk, gladia: gladiaChunk };

/** Taille des blocs : 5 min, ou 30 s pour un modèle qui ne renvoie pas d'horodatage. */
const blockS = (p, model) => (p === 'openai' && openaiFlags[model.id]?.plain ? 30 : ASR_CLOUD[p].maxS);

// ======================================================================
// Transcription complète
// ======================================================================

/**
 * Transcrit `pcm` (16 kHz mono) en ligne, bloc par bloc (3 en parallèle après le premier).
 * - chunks / done : plan déjà établi et nombre de blocs déjà faits (reprise) ;
 * - onPlan(chunks, model) : plan établi ou refait ;
 * - onChunk(index, segments) : bloc terminé (segments en secondes depuis le début de l'audio) ;
 * - onWait(seconds) : le service est surchargé, nouvel essai dans quelques secondes.
 * L'arrêt (signal) lève une erreur { kind: 'cancelled' }.
 */
export async function cloudTranscribe(p, { key, pcm, fromS = 0, chunks = null, done = 0, language = 'auto', vocab = [], signal, onPlan, onChunk, onWait, parallel = 3 }) {
  if (!ASR_CLOUD[p]) throw new Error(`Moteur inconnu : ${p}`);
  if (!key) throw Object.assign(new Error(`Ajoute ta clé API ${ASR_CLOUD[p].label} pour transcrire en ligne.`), { kind: 'key' });
  const model = await resolveModel(p, key, { signal });
  if (signal?.aborted) throw cancelled();
  let plan = chunks?.length ? chunks : splitAtSilences(pcm, { fromS, maxS: blockS(p, model) });
  onPlan?.(plan, model);
  const call = CHUNK[p];
  const one = async (i) => {
    const c = plan[i];
    if (c.silent) return [];
    const part = pcm.subarray(Math.round(c.start * SAMPLE_RATE), Math.round(c.end * SAMPLE_RATE));
    const audio = await encodeChunk(part);
    if (signal?.aborted) throw cancelled();
    const segs = await withRetry(() => call({ key, model, audio, durS: c.end - c.start, language, vocab, signal }), { signal, onWait });
    return segs.map((s) => ({ ...s, start: round2(s.start + c.start), end: round2(s.end + c.start) }));
  };

  let next = done;
  // Premier bloc envoyé seul : il vérifie la clé et les capacités du modèle avant d'en lancer
  // plusieurs (les blocs sans parole d'avant ne sont pas envoyés, ils ne vérifient rien)
  while (next < plan.length) {
    try {
      const sent = !plan[next].silent;
      const segs = await one(next);
      onChunk?.(next, segs);
      next++;
      if (sent) break;
    } catch (e) {
      if (!e.replan) throw e;
      plan = [...plan.slice(0, next), ...splitAtSilences(pcm, { fromS: plan[next].start, maxS: 30, searchS: 10 })];
      onPlan?.(plan, model);
    }
  }
  let failed = null;
  const worker = async () => {
    while (!failed && next < plan.length) {
      const i = next++;
      try {
        const segs = await one(i);
        onChunk?.(i, segs);
      } catch (e) { failed ??= e; }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, parallel) }, worker));
  if (failed) throw failed;
  return { model };
}
