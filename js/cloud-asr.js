// Transcription par une IA en ligne (Gemini, ChatGPT), au choix de l'utilisateur et avec sa clé API.
// L'audio est découpé aux silences, compressé (Ogg/Opus, sinon WAV), puis envoyé directement au
// fournisseur depuis le navigateur : la clé reste dans ce navigateur et n'est envoyée qu'à lui.
// Le résultat est une liste de segments { start, end, text } comme celle des modèles locaux : la
// reconnaissance des voix, le lexique, la traduction et les exports fonctionnent pareil ensuite.

import { SAMPLE_RATE } from './config.js';
import { canEncodeOpus, encodeOggOpus } from './opus-ogg.js';
import { PROVIDERS, failure, newer } from './ai-providers.js';

const GEMINI = 'https://generativelanguage.googleapis.com/v1beta';
const OPENAI = 'https://api.openai.com/v1';

/**
 * Moteurs en ligne proposés pour transcrire. perHour : prix public indicatif en dollars par heure
 * d'audio (OpenAI : tarif officiel de gpt-transcribe ; Google : estimation, le prix dépend du modèle).
 */
export const ASR_CLOUD = {
  gemini: {
    label: 'Gemini', company: 'Google', perHour: 0.36, maxS: 300,
    model: 'gemini-3.5-transcribe', fallback: 'gemini-flash-latest',
    description: 'Le modèle de transcription de Google : très précis, ponctuation soignée, et il tient compte de ton lexique (noms propres, termes métier).',
  },
  openai: {
    label: 'ChatGPT', company: 'OpenAI', perHour: 0.27, maxS: 300,
    model: 'gpt-transcribe', fallback: 'whisper-1',
    description: 'Le modèle de transcription d’OpenAI : précis dans toutes les langues, et le moins cher des deux.',
  },
};
export const ASR_IDS = Object.keys(ASR_CLOUD);

/** Clé API du fournisseur, partagée avec l'assistant (même rangement dans ce navigateur). */
export const asrKeyName = (p) => PROVIDERS[p].key;

/** Prix estimé, en dollars, pour une durée d'audio. */
export const costFor = (p, seconds) => (ASR_CLOUD[p].perHour * Math.max(0, seconds || 0)) / 3600;

/** « ≈ 0,24 $ », « < 0,01 $ ». */
export function fmtCost(dollars) {
  if (dollars < 0.01) return '< 0,01 $';
  return `≈ ${dollars.toFixed(dollars < 10 ? 2 : 0).replace('.', ',')} $`;
}

/** « 0,36 $ / h ». */
export const fmtRate = (p) => `${ASR_CLOUD[p].perHour.toFixed(2).replace('.', ',')} $ / h`;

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

function offline(p) {
  return Object.assign(new Error(`Connexion impossible à ${ASR_CLOUD[p].company} : vérifie ta connexion internet, puis « Reprendre ».`), { kind: 'network' });
}

async function post(p, url, init, signal) {
  let res;
  try { res = await fetch(url, { ...init, method: 'POST', signal }); } catch (e) {
    if (signal?.aborted) throw cancelled();
    throw offline(p);
  }
  if (!res.ok) throw await failure(p, res, { where: WHERE });
  try { return await res.json(); } catch {
    if (signal?.aborted) throw cancelled();
    throw Object.assign(new Error(`Réponse illisible de ${ASR_CLOUD[p].label}.`), { kind: 'server' });
  }
}

const wait = (ms, signal) => new Promise((resolve, reject) => {
  const t = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); reject(cancelled()); }, { once: true });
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
  const list = [...new Set(ids || [])].filter((id) => /transcribe/i.test(id) && !/(live|realtime|diariz|tts)/i.test(id));
  const pref = ASR_CLOUD[p].model;
  if (list.includes(pref)) return pref;
  const rank = (id) => (/(^|[-_.])(mini|nano|lite)([-_.]|$)/i.test(id) ? 2 : /(preview|exp)/i.test(id) ? 1 : 0);
  return list.sort((a, b) => rank(a) - rank(b) || newer(a, b))[0] || null;
}

const modelCache = new Map();

/** Modèle à utiliser avec cette clé : lu dans la liste du fournisseur (une fois par session). */
export async function resolveModel(p, key, { signal } = {}) {
  const k = `${p}|${key.slice(-8)}`;
  if (modelCache.has(k)) return modelCache.get(k);
  let ids = null;
  try {
    const res = p === 'gemini'
      ? await fetch(`${GEMINI}/models?pageSize=200`, { headers: { 'x-goog-api-key': key }, signal })
      : await fetch(`${OPENAI}/models`, { headers: { Authorization: `Bearer ${key}` }, signal });
    if (res.status === 401 || res.status === 403 || (p === 'gemini' && res.status === 400)) throw await failure(p, res, { where: WHERE });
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
      if (!flags.plain || durS <= 45) return segmentsFromText(j.text || '', 0, durS);
      // Sans horodatage, un long bloc donnerait des temps trop approximatifs : on redécoupe
      throw Object.assign(new Error('replan'), { replan: true, text: j.text || '' });
    } catch (e) {
      if (e.replan || e.status !== 400) throw e;
      const d = `${e.detail || e.message}`;
      if (!flags.noKeywords && /keyword/i.test(d)) { flags.noKeywords = true; saveFlags(); continue; }
      if (!flags.plain && /(response_format|timestamp|verbose)/i.test(d)) { flags.plain = true; saveFlags(); continue; }
      throw e;
    }
  }
  throw Object.assign(new Error('Réponse inattendue de ChatGPT.'), { kind: 'request' });
}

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
  if (!key) throw Object.assign(new Error(`Ajoute ta clé API ${PROVIDERS[p].label} pour transcrire en ligne.`), { kind: 'key' });
  const model = await resolveModel(p, key, { signal });
  if (signal?.aborted) throw cancelled();
  let plan = chunks?.length ? chunks : splitAtSilences(pcm, { fromS, maxS: blockS(p, model) });
  onPlan?.(plan, model);
  const call = p === 'gemini' ? geminiChunk : openaiChunk;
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
  // Premier bloc seul : il vérifie la clé et les capacités du modèle avant d'en lancer plusieurs
  while (next < plan.length) {
    try {
      onChunk?.(next, await one(next));
      next++;
      break;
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
      try { onChunk?.(i, await one(i)); } catch (e) { failed ??= e; }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, parallel) }, worker));
  if (failed) throw failed;
  return { model };
}
