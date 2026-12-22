// IA en ligne pour l'assistant : ChatGPT (OpenAI), Gemini (Google) et Mistral, appelés directement depuis le
// navigateur avec la clé API de l'utilisateur (gardée dans ce navigateur, envoyée seulement au fournisseur).
// Claude garde son propre client (SDK Anthropic) dans ui/assistant.js.
//
// Les noms de modèles changent souvent : on lit la liste des modèles disponibles avec la clé, et on
// propose par défaut le plus récent. Les listes de secours ne servent que si cette lecture échoue.

export const PROVIDERS = {
  claude: { label: 'Claude', company: 'Anthropic', key: 'assistant.key', model: 'assistant.model', hint: 'sk-ant-…', console: 'console.anthropic.com', color: '217 119 87' },
  openai: { label: 'ChatGPT', company: 'OpenAI', key: 'assistant.key.openai', model: 'assistant.model.openai', hint: 'sk-…', console: 'platform.openai.com/api-keys', color: '16 163 127', fallback: ['gpt-6.2-sol', 'gpt-6.2-astra', 'gpt-5.6-sol'] },
  gemini: { label: 'Gemini', company: 'Google', key: 'assistant.key.gemini', model: 'assistant.model.gemini', hint: 'AIza…', console: 'aistudio.google.com/apikey', color: '66 133 244', fallback: ['gemini-pro-latest', 'gemini-flash-latest'] },
  mistral: { label: 'Mistral', company: 'Mistral AI', key: 'assistant.key.mistral', model: 'assistant.model.mistral', hint: 'Clé de 32 caractères', console: 'console.mistral.ai/api-keys', color: '250 80 15', fallback: ['mistral-5-flash', 'mistral-5-nano'] },
};
export const CLOUD = Object.keys(PROVIDERS);

/**
 * Modèles Claude proposés, le premier par défaut. fallbacks : si le modèle décline une demande, l'API peut
 * la relancer sur un autre modèle.
 */
export const CLAUDE_MODELS = [
  { id: 'claude-opus-5-6', label: 'Claude Opus 5.6 (le plus capable)', fallbacks: true },
  { id: 'claude-sonnet-5-6', label: 'Claude Sonnet 5.6 (rapide)', fallbacks: true },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 (le plus économique)', fallbacks: false },
];
/**
 * Modèle Claude à utiliser pour le choix enregistré. Un choix d'une ancienne version passe à la version
 * actuelle de la même gamme (Sonnet 5.5 → Sonnet 5.6), jamais à une gamme plus chère.
 */
export function claudeModel(saved = '') {
  const range = (id) => String(id).match(/^claude-([a-z]+)/)?.[1];
  return CLAUDE_MODELS.find((m) => m.id === saved) || CLAUDE_MODELS.find((m) => range(m.id) === range(saved)) || CLAUDE_MODELS[0];
}

const OPENAI = 'https://api.openai.com/v1';
const GEMINI = 'https://generativelanguage.googleapis.com/v1beta';
const MISTRAL = 'https://api.mistral.ai/v1'; // même format que l'API d'OpenAI

// Modèles qui ne sont pas faits pour discuter (images, voix, temps réel, recherche, intégration…)
const NOT_CHAT = /(audio|realtime|image|tts|transcribe|whisper|dall|embed|search|moderation|computer|vision|live|veo|imagen|aqa|nano-banana|-instruct|babbage|davinci|ocr|voxtral|^ft:)/i;

/**
 * Numéros de version d'un nom de modèle (« gpt-6.2-sol » → [6, 2]), pour trier du plus récent au plus ancien.
 * Les dates (« mistral-large-2512 », « -2024-08-06 ») et les tailles (« ministral-8b ») ne sont pas des versions : elles sont sautées.
 */
const version = (id) => (String(id).match(/(?<![\d.])\d{1,3}(?:\.\d+)*(?![\d.]|b\b)/i)?.[0] || '0').split('.').map(Number);
export const newer = (a, b) => {
  const x = version(a), y = version(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (y[i] || 0) - (x[i] || 0);
  return 0;
};

/** Modèles de conversation, du plus récent au plus ancien. */
export function chatModels(provider, ids) {
  const keep = provider === 'openai' ? /^(gpt-\d|o\d)/i : provider === 'gemini' ? /^gemini-/i : provider === 'mistral' ? /^(mistral|magistral|ministral)-/i : /^claude-/i;
  return [...new Set(ids)].filter((id) => keep.test(id) && !NOT_CHAT.test(id)).sort((a, b) => newer(a, b) || a.localeCompare(b));
}

/**
 * Modèle proposé par défaut : le plus récent des modèles « complets » (ni mini, ni nano, ni lite,
 * ni aperçu, ni version datée) ; à version égale, le plus puissant (pro avant flash).
 */
export function pickDefault(provider, ids) {
  const list = chatModels(provider, ids);
  // (mots entiers : « gemini » contient « mini »)
  // (Mistral : « -2512 » = version datée, « -5-0- » = alias numéroté du même modèle)
  const full = list.filter((id) => !/(^|[-_.])(mini|nano|lite|preview|exp(erimental)?)([-_.]|$)|-\d{4}-\d{2}-\d{2}|\d{6,}|-\d{4}$|-\d-\d-/i.test(id));
  const rank = (id) => (/pro|astra|opus|large/i.test(id) ? 0 : /flash|sol|sonnet|medium/i.test(id) ? 1 : 2);
  const pool = (full.length ? full : list).slice().sort((a, b) => newer(a, b) || rank(a) - rank(b));
  return pool[0] || PROVIDERS[provider]?.fallback?.[0] || '';
}

/** Texte d'un contenu de message (chaîne, ou blocs { type: 'text', text }). */
const textOf = (c) => (Array.isArray(c) ? c.map((b) => b?.text || '').join('') : String(c ?? ''));

/** Lit un flux « server-sent events » et renvoie chaque donnée (« data: … »), jusqu'à [DONE]. */
export async function* sseData(body) {
  const reader = body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (value) buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.search(/\r?\n\r?\n/)) >= 0) {
      const block = buf.slice(0, i);
      buf = buf.slice(i).replace(/^\r?\n\r?\n/, '');
      const data = block.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n');
      if (!data) continue;
      if (data === '[DONE]') return;
      yield data;
    }
    if (done) {
      const data = buf.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n');
      if (data && data !== '[DONE]') yield data;
      return;
    }
  }
}

/**
 * Message d'erreur clair, en français, à partir de la réponse du fournisseur.
 * L'erreur garde le code HTTP (status) et le détail du fournisseur (detail).
 */
export async function failure(provider, res, { where = 'Paramètres → Assistant IA' } = {}) {
  const name = PROVIDERS[provider].label;
  let detail = '';
  try { const j = await res.json(); detail = j?.error?.message || j?.[0]?.error?.message || (typeof j?.message === 'string' ? j.message : '') || (typeof j?.detail === 'string' ? j.detail : ''); } catch { /* ignore */ }
  const s = res.status;
  const err = s === 401 || (provider === 'gemini' && s === 400 && /api key/i.test(detail)) ? new Error(`Clé API ${name} refusée : vérifie-la dans ${where}.`)
    : s === 403 ? new Error(`Cette clé API ${name} n’a pas accès à ce modèle (ou la facturation n’est pas activée).`)
    : s === 404 ? new Error(`Modèle introuvable chez ${name} : choisis-en un autre dans ${where}.`)
    : s === 429 ? new Error(`Trop de demandes à ${name} pour l’instant (ou crédit épuisé) : réessaie dans une minute.`)
    : new Error(`Erreur de ${name} (${s})${detail ? ` : ${detail}` : ''}`);
  return Object.assign(err, { status: s, detail, kind: s === 401 || s === 403 || /api key/i.test(detail) ? 'key' : s === 429 ? 'quota' : s >= 500 ? 'server' : 'request' });
}

/** Modèles disponibles avec cette clé (du plus récent au plus ancien). */
export async function listModels(provider, key, { signal } = {}) {
  if (provider === 'openai' || provider === 'mistral') {
    const res = await fetch(`${provider === 'mistral' ? MISTRAL : OPENAI}/models`, { headers: { Authorization: `Bearer ${key}` }, signal });
    if (!res.ok) throw await failure(provider, res);
    return chatModels(provider, ((await res.json()).data || []).map((m) => m.id));
  }
  if (provider === 'gemini') {
    const res = await fetch(`${GEMINI}/models?pageSize=200`, { headers: { 'x-goog-api-key': key }, signal });
    if (!res.ok) throw await failure(provider, res);
    const models = ((await res.json()).models || []).filter((m) => !m.supportedGenerationMethods || m.supportedGenerationMethods.includes('generateContent'));
    return chatModels(provider, models.map((m) => String(m.name).replace(/^models\//, '')));
  }
  return [];
}

/**
 * Réponse en flux. messages : [{ role: 'system' }, { role: 'user' | 'assistant' }…] (format de buildMessages).
 * Renvoie le texte complet ; onToken reçoit chaque morceau.
 */
export async function streamChat(provider, { key, model, messages, signal, onToken = () => {} }) {
  const [sys, ...rest] = messages;
  let res;
  if (provider === 'openai' || provider === 'mistral') {
    res = await fetch(`${provider === 'mistral' ? MISTRAL : OPENAI}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({ model, stream: true, messages: [{ role: 'system', content: textOf(sys.content) }, ...rest.map((m) => ({ role: m.role, content: textOf(m.content) }))] }),
      signal,
    });
  } else if (provider === 'gemini') {
    res = await fetch(`${GEMINI}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: textOf(sys.content) }] },
        contents: rest.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: textOf(m.content) }] })),
      }),
      signal,
    });
  } else throw new Error(`Fournisseur inconnu : ${provider}`);
  if (!res.ok) throw await failure(provider, res);
  let text = '';
  try {
    for await (const data of sseData(res.body)) {
      let j;
      try { j = JSON.parse(data); } catch { continue; }
      if (j.error) throw new Error(`Erreur de ${PROVIDERS[provider].label} : ${j.error.message || 'réponse interrompue'}`);
      // (Mistral 5 raisonne : son contenu peut être une liste de blocs ; seul le texte est gardé, pas la réflexion)
      const t = provider !== 'gemini'
        ? (Array.isArray(j.choices?.[0]?.delta?.content) ? j.choices[0].delta.content.map((b) => (b?.type === 'text' ? b.text || '' : '')).join('') : j.choices?.[0]?.delta?.content || '')
        : (j.candidates?.[0]?.content?.parts || []).map((p) => (p.thought ? '' : p.text || '')).join('');
      if (provider === 'gemini' && !t && j.candidates?.[0]?.finishReason === 'SAFETY') throw new Error('Gemini a décliné cette demande.');
      if (t) { text += t; onToken(t); }
    }
  } catch (e) {
    if (e.name === 'AbortError') return text;
    throw e;
  }
  return text;
}
