// Cohere Transcribe 2 : modèles de transcription locaux (14 langues, licence Apache 2.0). Deux tailles, un seul moteur :
// Nano (450 M de paramètres, par défaut) et le grand (2 milliards, « Précision max », carte graphique obligatoire).
//
// Transformers.js ne connaît pas encore cette famille de modèles : ses deux fichiers ONNX sont donc chargés
// comme de simples réseaux, et tout ce qui les entoure est fait ici :
//   1. couper l'audio dans les silences (30 s au plus par bloc) ;
//   2. transformer le son en image (spectrogramme log-mel, comme à l'entraînement) ;
//   3. écrire le texte mot à mot ;
//   4. retrouver l'horaire de chaque mot en recalant le texte sur le son (alignement forcé), puis regrouper
//      les mots en phrases.
// Méthode reprise du code officiel (processing_cohere_asr_v2.py de Transformers, Apache 2.0).
// Les fonctions exportées sont pures (testables sans modèle), sauf `loadCohere` et `CohereEngine`.

const SR = 16000;

/**
 * Dépôts connus : version exacte des fichiers sur Hugging Face (une mise à jour du dépôt ne change rien à l'appli
 * tant que cette ligne ne change pas) et nombre de couches du décodeur.
 */
export const COHERE_REPOS = {
  'ryusei-46/cohere-transcribe-2-nano-ONNX': { revision: '6166e6d4a54f07f5d8a3524961d9edbc5cfc8502', layers: 4 },
  'ryusei-46/cohere-transcribe-2-ONNX': { revision: 'e801bb77ee513e893d351fc9690a3dc60a892dfe', layers: 8 },
};
/** Langues du modèle. Le turc, le russe et le roumain n'en font pas partie. */
export const COHERE_LANGS = ['ar', 'de', 'el', 'en', 'es', 'fr', 'it', 'ja', 'ko', 'nl', 'pl', 'pt', 'vi', 'zh'];
const CACHE = 'transformers-cache'; // cache de Transformers.js : la gestion des modèles téléchargés le connaît déjà
const TOKENIZERS = ['tokenizer.json', 'alignment_tokenizer/tokenizer.json'];

const hub = (repo, file) => `https://huggingface.co/${repo}/resolve/${COHERE_REPOS[repo].revision}/${file}`;
const onnxFiles = (dtype) => [`encoder_${dtype.encoder}`, `decoder_${dtype.decoder}`];
const allUrls = (repo, dtype) => [...onnxFiles(dtype).map((f) => `onnx/${f}.onnx`), ...TOKENIZERS].map((f) => hub(repo, f));

// ---------- Fichiers ----------
/** Tous les fichiers du modèle sont-ils déjà dans le navigateur ? */
export async function cohereCached({ repo, dtype }) {
  const c = await caches.open(CACHE);
  const hits = await Promise.all(allUrls(repo, dtype).map((u) => c.match(u)));
  return hits.every(Boolean);
}

/** Efface du navigateur les fichiers d'un dépôt (toutes versions). */
export async function dropRepo(repo) {
  const c = await caches.open(CACHE);
  for (const r of await c.keys()) if (r.url.startsWith(`https://huggingface.co/${repo}/`)) await c.delete(r);
}

async function fetchJson(url) {
  const c = await globalThis.caches?.open(CACHE).catch(() => null);
  const hit = await c?.match(url);
  if (hit) return hit.json();
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to fetch ${url} (${res.status})`);
  await c?.put(url, res.clone()).catch(() => {}); // stockage plein : le modèle marche quand même
  return res.json();
}

/**
 * Charge le modèle. `T` : Transformers.js (voir transformers-loader.js), moteur déjà prêt.
 * @param {(p: {loaded: number, total: number, progress: number}) => void} [onProgress]
 */
export async function loadCohere(T, { repo, device, dtype }, onProgress) {
  const seen = {};
  const progress_callback = (p) => {
    if (p.status !== 'progress' || !p.total) return;
    seen[p.file] = [p.loaded, p.total];
    // Rien d'affiché tant que la taille des deux fichiers n'est pas connue : la barre reculerait
    if (Object.keys(seen).length < 2) return;
    const [loaded, total] = Object.values(seen).reduce((a, b) => [a[0] + b[0], a[1] + b[1]], [0, 0]);
    onProgress?.({ loaded, total, progress: (loaded / total) * 100 });
  };
  const [encFile, decFile] = onnxFiles(dtype);
  const { revision, layers } = COHERE_REPOS[repo];
  // Carte graphique : la mémoire du modèle y reste d'un mot à l'autre ; seuls les scores reviennent au processeur
  const keep = (names) => (device === 'webgpu' ? { preferredOutputLocation: Object.fromEntries(names.map((n) => [n, 'gpu-buffer'])) } : {});
  const kv = (p) => Array.from({ length: layers }, (_, i) => [`${p}_k_${i}`, `${p}_v_${i}`]).flat();
  // `config` fourni : Transformers.js lit le fichier ONNX tel quel, sans chercher à reconnaître le modèle
  const net = (file, session_options) => T.AutoModel.from_pretrained(repo, {
    revision, config: { model_type: 'bert' }, model_file_name: file, dtype: 'fp32', device, session_options, progress_callback,
  });
  const [enc, dec, tok, ali] = await Promise.all([
    net(encFile, keep(kv('cross'))), net(decFile, keep(kv('present'))),
    ...TOKENIZERS.map((f) => fetchJson(hub(repo, f))),
  ]);
  return new CohereEngine(T, { layers, enc, dec, vocab: new Vocab(tok), aligner: new Aligner(ali) });
}

// ---------- 1. Découpage ----------
/**
 * Coupe l'audio en blocs de 30 s au plus, chaque fois au moment le plus calme des 8 dernières secondes :
 * aucun mot n'est coupé en deux, et le résultat est toujours le même (nécessaire pour reprendre).
 * @returns {{off: number, end: number}[]} en échantillons
 */
export function planCohere(audio, { maxS = 30, searchS = 8 } = {}) {
  const out = [];
  const F = SR / 50; // 20 ms
  const W = 10; // calme jugé sur 200 ms
  let off = 0;
  while (audio.length - off > maxS * SR) {
    const from = off + (maxS - searchS) * SR;
    const n = Math.floor((searchS * SR) / F);
    const e = new Float64Array(n);
    for (let k = 0; k < n; k++) for (let i = from + k * F; i < from + (k + 1) * F; i++) e[k] += audio[i] * audio[i];
    let sum = 0;
    for (let k = 0; k < W; k++) sum += e[k];
    let best = sum;
    let at = 0;
    for (let k = W; k < n; k++) {
      sum += e[k] - e[k - W];
      if (sum <= best) { best = sum; at = k - W + 1; } // à égalité, le plus tard : des blocs plus longs
    }
    const cut = from + Math.round((at + W / 2) * F);
    out.push({ off, end: cut });
    off = cut;
  }
  if (audio.length > off) out.push({ off, end: audio.length });
  return out;
}

// ---------- 2. Son → spectrogramme ----------
const N_FFT = 512;
const HOP = 160;
const WIN = 400;
const MELS = 128;
const BINS = N_FFT / 2 + 1;

/** Filtres mel (échelle « slaney ») : pour chaque bande, sa première fréquence et ses poids. */
const FILTERS = (() => {
  const hz = (m) => (m < 15 ? (200 / 3) * m : 1000 * Math.exp((Math.log(6.4) / 27) * (m - 15)));
  const top = 15 + (Math.log(8) * 27) / Math.log(6.4); // 8 000 Hz
  const f = Array.from({ length: MELS + 2 }, (_, i) => hz((top * i) / (MELS + 1)));
  return Array.from({ length: MELS }, (_, m) => {
    const w = [];
    let first = -1;
    for (let k = 0; k < BINS; k++) {
      const h = (k * SR) / N_FFT;
      const v = Math.min((h - f[m]) / (f[m + 1] - f[m]), (f[m + 2] - h) / (f[m + 2] - f[m + 1]));
      if (v <= 0) continue;
      if (first < 0) first = k;
      w[k - first] = (v * 2) / (f[m + 2] - f[m]);
    }
    return { first: Math.max(0, first), w: Float64Array.from(w, (x) => x || 0) };
  });
})();
const HANN = Float64Array.from({ length: N_FFT }, (_, i) => {
  const j = i - (N_FFT - WIN) / 2;
  return j >= 0 && j < WIN ? 0.5 - 0.5 * Math.cos((2 * Math.PI * j) / (WIN - 1)) : 0;
});
const COS = Float64Array.from({ length: N_FFT / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / N_FFT));
const SIN = Float64Array.from({ length: N_FFT / 2 }, (_, i) => Math.sin((2 * Math.PI * i) / N_FFT));

/** Transformée de Fourier rapide, sur place. */
function fft(re, im) {
  for (let i = 1, j = 0; i < N_FFT; i++) {
    let bit = N_FFT >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= N_FFT; len <<= 1) {
    const step = N_FFT / len;
    const half = len >> 1;
    for (let i = 0; i < N_FFT; i += len) {
      for (let k = 0; k < half; k++) {
        const c = COS[k * step];
        const s = -SIN[k * step];
        const a = i + k;
        const b = a + half;
        const x = re[b] * c - im[b] * s;
        const y = re[b] * s + im[b] * c;
        re[b] = re[a] - x; im[b] = im[a] - y;
        re[a] += x; im[a] += y;
      }
    }
  }
}

/** Spectrogramme log-mel normalisé. @returns {{data: Float32Array, frames: number}} frames × 128 */
export function logMel(x) {
  const frames = Math.floor(x.length / HOP);
  const data = new Float32Array(frames * MELS);
  const re = new Float64Array(N_FFT);
  const im = new Float64Array(N_FFT);
  const pow = new Float64Array(BINS);
  // Préaccentuation (0,97) ; du silence est ajouté avant et après
  const at = (i) => (i < 0 || i >= x.length ? 0 : i ? x[i] - 0.97 * x[i - 1] : x[0]);
  for (let t = 0; t < frames; t++) {
    const s = t * HOP - N_FFT / 2;
    for (let i = 0; i < N_FFT; i++) { re[i] = HANN[i] ? at(s + i) * HANN[i] : 0; im[i] = 0; }
    fft(re, im);
    for (let k = 0; k < BINS; k++) pow[k] = re[k] * re[k] + im[k] * im[k];
    for (let m = 0; m < MELS; m++) {
      const { first, w } = FILTERS[m];
      let e = 0;
      for (let k = 0; k < w.length; k++) e += pow[first + k] * w[k];
      data[t * MELS + m] = Math.log(e + 2 ** -24);
    }
  }
  for (let m = 0; m < MELS; m++) {
    let avg = 0;
    for (let t = 0; t < frames; t++) avg += data[t * MELS + m];
    avg /= frames;
    let v = 0;
    for (let t = 0; t < frames; t++) v += (data[t * MELS + m] - avg) ** 2;
    const sd = Math.sqrt(v / Math.max(1, frames - 1)) + 1e-5;
    for (let t = 0; t < frames; t++) data[t * MELS + m] = (data[t * MELS + m] - avg) / sd;
  }
  return { data, frames };
}

// ---------- 3. Vocabulaire ----------
const START = '▁'; // début de mot
const BYTE = /^<0x([0-9A-F]{2})>$/; // caractère rare, écrit octet par octet
const CJK = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/;

/** Vocabulaire du modèle : numéros ↔ morceaux de mots. */
export class Vocab {
  constructor(json) {
    this.special = new Map(json.added_tokens.map((t) => [t.content, t.id]));
    this.isSpecial = new Set(this.special.values());
    this.ids = json.model.vocab;
    this.pieces = [];
    for (const k of Object.keys(this.ids)) this.pieces[this.ids[k]] = k;
    this.marks = [',', '.', '?'].map((c) => this.ids[c]).filter((x) => x != null); // ponctuation courante
    this.eos = this.special.get('<|endoftext|>');
  }

  /** Consigne donnée au modèle : mot à mot, avec ponctuation, dans la langue voulue (null : il la reconnaît seul). */
  prompt(language) {
    const lang = COHERE_LANGS.includes(language) ? language : 'unklang';
    return [this.ids[START], ...['startofcontext', 'startoftranscript', 'pnc', 'verbatim', lang].map((t) => this.special.get(`<|${t}|>`))];
  }

  /**
   * Morceaux écrits par le modèle → mots, chacun avec la confiance moyenne du modèle.
   * Chinois et japonais, écrits sans espaces : un morceau = un « mot ».
   * @param {number[]} ids @param {number[]} probs
   * @returns {{words: {text: string, conf: number}[], sep: string}}
   */
  words(ids, probs = []) {
    const list = ids.map((id, i) => ({ piece: this.pieces[id], p: probs[i] ?? 1, id })).filter((x) => x.piece && !this.isSpecial.has(x.id));
    const letters = list.map((x) => x.piece).join('').replace(/[\s\p{P}▁]/gu, '');
    const glued = letters && [...letters].filter((c) => CJK.test(c)).length > letters.length / 2;
    const groups = [];
    let prevByte = false;
    for (const x of list) {
      const byte = BYTE.exec(x.piece);
      if (!groups.length || (glued ? !(byte && prevByte) : x.piece.startsWith(START))) groups.push({ bytes: [], probs: [] });
      const g = groups.at(-1);
      if (byte) g.bytes.push(parseInt(byte[1], 16));
      else g.bytes.push(...new TextEncoder().encode(x.piece.replaceAll(START, ' ')));
      g.probs.push(x.p);
      prevByte = !!byte;
    }
    const words = groups
      .map((g) => ({ text: new TextDecoder().decode(new Uint8Array(g.bytes)).trim(), conf: g.probs.reduce((a, b) => a + b, 0) / g.probs.length }))
      .filter((w) => w.text);
    return { words, sep: glued ? '' : ' ' };
  }
}

// ---------- 4. Horaires ----------
/** Écriture « sonore » des mots : la partie du modèle qui donne les horaires a son propre vocabulaire. */
export class Aligner {
  constructor(json) {
    this.ids = json.model.vocab;
    this.blank = this.ids[START];
    this.rank = new Map(json.model.merges.map((m, i) => [Array.isArray(m) ? m.join(' ') : m, i]));
  }

  /** Mot → numéros (vide pour un signe de ponctuation seul). */
  labels(word) {
    const w = word.normalize('NFKC').toLowerCase().replace(/ß/g, 'ss').replace(/ς/g, 'σ')
      .replace(/[^\P{P}.]|[\p{C}\p{S}]|\.(?!\p{N})|(?<!\p{N})\./gu, '').replace(/\s+/g, '');
    if (!w) return [];
    let parts = [START, ...w];
    // Fusion des morceaux voisins, de la plus fréquente à la plus rare (BPE)
    for (;;) {
      let best = Infinity;
      let at = -1;
      for (let i = 0; i + 1 < parts.length; i++) {
        const r = this.rank.get(`${parts[i]} ${parts[i + 1]}`);
        if (r < best) { best = r; at = i; }
      }
      if (at < 0) break;
      parts = [...parts.slice(0, at), parts[at] + parts[at + 1], ...parts.slice(at + 2)];
    }
    return parts
      .flatMap((p) => this.ids[p] ?? [...new TextEncoder().encode(p)].map((b) => this.ids[`<0x${b.toString(16).toUpperCase().padStart(2, '0')}>`]))
      .filter((id) => id != null && id !== this.blank);
  }
}

/**
 * Alignement forcé (CTC) : place une suite de numéros, dans l'ordre, sur les images du son.
 * @param {Float32Array} logp scores (images × V)
 * @returns {{start: number, end: number}[] | null} images [début, fin[ de chaque numéro ; null si le son est trop court
 */
export function ctcAlign(logp, frames, V, labels, blank) {
  const repeats = labels.filter((l, i) => i && l === labels[i - 1]).length;
  // Parole très rapide : chaque image est coupée en deux
  const split = frames >= labels.length + repeats ? 1 : 2;
  const T = frames * split;
  if (!labels.length || T < labels.length + repeats) return null;
  const S = labels.length * 2 + 1; // rien, 1er numéro, rien, 2e numéro…
  const lab = (s) => (s & 1 ? labels[s >> 1] : blank);
  let prev = new Float64Array(S).fill(-Infinity);
  let cur = new Float64Array(S);
  const back = new Uint8Array(T * S); // de combien d'états on vient : 0, 1 ou 2
  for (let t = 0; t < T; t++) {
    const row = Math.floor(t / split) * V;
    for (let s = 0; s < S; s++) {
      let v = t ? prev[s] : s < 2 ? 0 : -Infinity;
      let b = 0;
      if (t && s > 0 && prev[s - 1] > v) { v = prev[s - 1]; b = 1; }
      if (t && s & 1 && s > 1 && labels[s >> 1] !== labels[(s >> 1) - 1] && prev[s - 2] > v) { v = prev[s - 2]; b = 2; }
      cur[s] = v + logp[row + lab(s)];
      back[t * S + s] = b;
    }
    [prev, cur] = [cur, prev];
  }
  let s = prev[S - 1] >= prev[S - 2] ? S - 1 : S - 2;
  if (!Number.isFinite(prev[s])) return null;
  const spans = labels.map(() => null);
  for (let t = T - 1; t >= 0; t--) {
    if (s & 1) {
      const k = s >> 1;
      spans[k] ??= { start: t / split, end: (t + 1) / split };
      spans[k].start = t / split;
    }
    s -= back[t * S + s];
  }
  return spans.every(Boolean) ? spans : null;
}

const round = (x) => Math.round(x * 100) / 100;
/**
 * Confiance ramenée à l'échelle de l'appli, où une phrase est douteuse sous 0,6 (voir verify.js).
 * Cohere est toujours très sûr de lui : mesuré sur 272 phrases de réunions et de lecture, il se trompe
 * environ trois fois plus souvent sous 0,85 qu'au-dessus.
 */
export const scaleConf = (c) => (c < 0.85 ? (c / 0.85) * 0.6 : 0.6 + ((c - 0.85) / 0.15) * 0.4);

const ENDS = /[.!?…。！？]["»”')\]]*$/;

/**
 * Mots horodatés → phrases. On coupe après un point, à un silence (plus d'une seconde devant une majuscule,
 * plus de deux au milieu d'une phrase : une simple hésitation ne la coupe pas) et, dans une phrase
 * interminable, à la plus longue pause.
 * @param {{text: string, conf: number, start?: number, end?: number}[]} words
 */
export function toPhrases(words, { sep = ' ', pauseS = 1, maxS = 15 } = {}) {
  // Un signe seul (« ? » après une espace) suit le mot d'avant
  const list = [];
  for (const w of words) {
    if (w.start == null && list.length) { const last = list.at(-1); last.text += sep + w.text; continue; }
    if (w.start != null) list.push({ ...w });
    else if (words.some((x) => x.start != null)) (words.find((x) => x.start != null)).before = w.text;
  }
  const groups = [];
  let g = [];
  list.forEach((w, i) => {
    g.push(w);
    const next = list[i + 1];
    // « M. Martin », « 3.5 » : pas une fin de phrase si la suite ne commence pas comme une phrase
    const stop = ENDS.test(w.text) && !/^(M|Mme|Mr|Dr|St|etc)\.$/i.test(w.text) && !/^\p{Ll}/u.test(next?.text || '');
    if (!next || stop || next.start - w.end > (/^\p{Ll}/u.test(next.text) ? pauseS * 2 : pauseS)) { groups.push(g); g = []; }
  });
  const cut = (a) => {
    if (a.length < 4 || a.at(-1).end - a[0].start <= maxS) return [a];
    let at = 1;
    let best = -1;
    for (let i = 1; i < a.length; i++) {
      // Pause la plus longue ; une virgule compte pour une petite pause, le tout début et la toute fin sont évités
      const edge = Math.min(a[i].start - a[0].start, a.at(-1).end - a[i - 1].end);
      const score = a[i].start - a[i - 1].end + (/[,;:]$/.test(a[i - 1].text) ? 0.3 : 0) + Math.min(edge, 4) * 0.1;
      if (score > best) { best = score; at = i; }
    }
    return [...cut(a.slice(0, at)), ...cut(a.slice(at))];
  };
  return groups.flatMap(cut).map((a) => {
    // Confiance de la phrase : ses mots les moins sûrs comptent double, sinon une erreur se noie dans une longue phrase
    const c = a.map((w) => w.conf).sort((x, y) => x - y);
    const low = c.slice(0, Math.max(1, Math.ceil(c.length / 4)));
    const mean = (l) => l.reduce((x, y) => x + y, 0) / l.length;
    return { start: round(a[0].start), end: round(a.at(-1).end), text: a.map((w) => (w.before ? w.before + sep : '') + w.text).join(sep), conf: round(scaleConf((mean(c) + mean(low)) / 2)) };
  });
}

/** Phrase de dix mots ou plus sans un seul signe de ponctuation (langues écrites avec des espaces). */
export const unpunctuated = ({ text }) => text.split(' ').length >= 10 && !/[.,?!…:;،؟]/.test(text);

// ---------- Moteur ----------
export class CohereEngine {
  constructor(T, { layers, enc, dec, vocab, aligner }) {
    Object.assign(this, { T, enc, dec, vocab, aligner });
    this.slots = Array.from({ length: layers }, (_, i) => [`k_${i}`, `v_${i}`]).flat(); // mémoire du décodeur
  }

  tensor(type, data, dims) { return new this.T.Tensor(type, data, dims).ort_tensor; }

  /**
   * Transcrit un bloc de 30 s au plus.
   * @param {{language?: string, isLoop?: (text: string, hitMax: boolean) => boolean, cancelled?: () => boolean}} o
   * @returns {Promise<{start: number, end: number, text: string, conf: number}[]>} phrases, en secondes depuis le début du bloc
   */
  async transcribe(audio, { language = null, isLoop = () => false, cancelled = () => false } = {}) {
    if (audio.length < SR / 10) return [];
    const { data, frames } = logMel(audio);
    const out = await this.enc.sessions.model.run({ input_features: this.tensor('float32', data, [1, frames, MELS]) });
    const cross = Object.fromEntries(Object.entries(out).filter(([k]) => k.startsWith('cross_')));
    const times = out.timestamp_logprobs;
    try {
      const seconds = audio.length / SR;
      let r = await this.write(cross, { language, seconds, cancelled });
      // Boucle (« d'accord, d'accord, d'accord… ») : second essai, sans pouvoir redire quatre fois les mêmes morceaux
      if (isLoop(this.vocab.words(r.ids).words.map((w) => w.text).join(' '), r.hitMax)) r = await this.write(cross, { language, seconds, cancelled, noRepeat: 4 });
      const read = (x) => {
        const { words, sep } = this.vocab.words(x.ids, x.probs);
        this.time(words, times, seconds);
        return toPhrases(words, { sep });
      };
      const phrases = read(r);
      // Extrait qui commence en pleine phrase (direct) : le modèle oublie parfois la ponctuation. Second essai en
      // l'encourageant un peu ; les mots, eux, ne changent pas
      if (!phrases.some(unpunctuated)) return phrases;
      const again = read(await this.write(cross, { language, seconds, cancelled, punctuate: 2 }));
      return again.filter(unpunctuated).length < phrases.filter(unpunctuated).length ? again : phrases;
    } finally {
      for (const t of Object.values(out)) t.dispose?.();
    }
  }

  /** Écrit le texte, un morceau après l'autre (toujours le plus probable). */
  async write(cross, { language, seconds, cancelled, noRepeat = 0, punctuate = 0 }) {
    const session = this.dec.sessions.model;
    const max = Math.min(440, Math.ceil(seconds * 10) + 24); // au-delà : une boucle
    const ids = [];
    const probs = [];
    const seen = new Map(); // suites déjà écrites → morceaux qui les ont suivies
    let feed = this.vocab.prompt(language);
    let past = Object.fromEntries(this.slots.map((s) => [`past_${s}`, this.tensor('float32', new Float32Array(0), [1, 4, 0, 128])]));
    const free = (o) => { for (const t of Object.values(o)) if (t.location === 'gpu-buffer') t.dispose(); };
    while (ids.length < max && !cancelled()) {
      const r = await session.run({ input_ids: this.tensor('int64', BigInt64Array.from(feed.map(BigInt)), [1, feed.length]), ...past, ...cross });
      free(past);
      past = Object.fromEntries(this.slots.map((s) => [`past_${s}`, r[`present_${s}`]]));
      const logits = r.logits.data;
      // Seulement après une douzaine de morceaux sans signe : la suite garde le même style d'elle-même
      if (punctuate && !ids.slice(-12).some((x) => this.vocab.marks.includes(x))) for (const m of this.vocab.marks) logits[m] += punctuate;
      const key = noRepeat && ids.length >= noRepeat - 1 ? ids.slice(1 - noRepeat).join() : null;
      const banned = key != null ? seen.get(key) : null;
      let id = -1;
      for (let i = 0; i < logits.length; i++) if (!(banned?.has(i)) && (id < 0 || logits[i] > logits[id])) id = i;
      let sum = 0;
      for (let i = 0; i < logits.length; i++) sum += Math.exp(logits[i] - logits[id]);
      if (id === this.vocab.eos) break;
      if (key != null) seen.set(key, (banned || new Set()).add(id));
      ids.push(id);
      probs.push(1 / sum);
      feed = [id];
    }
    free(past);
    return { ids, probs, hitMax: ids.length >= max };
  }

  /** Donne à chaque mot son début et sa fin (en secondes). Si le recalage échoue, les mots sont répartis sur la durée. */
  time(words, logits, seconds) {
    const [, frames, V] = logits.dims;
    const labels = words.map((w) => this.aligner.labels(w.text));
    const spans = ctcAlign(logits.data, frames, V, labels.flat(), this.aligner.blank);
    const F = 0.08; // une image du son = 80 ms
    let k = 0;
    words.forEach((w, i) => {
      if (spans && !labels[i].length) return; // ponctuation seule
      if (spans) {
        w.start = spans[k].start * F;
        k += labels[i].length;
        w.end = Math.min(seconds, spans[k - 1].end * F);
      } else {
        w.start = (i / words.length) * seconds;
        w.end = ((i + 1) / words.length) * seconds;
      }
    });
  }

  async dispose() {
    await Promise.allSettled([this.enc.dispose(), this.dec.dispose()]);
  }
}
