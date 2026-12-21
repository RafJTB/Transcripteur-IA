// Outils communs de l’interface : sélecteurs, état, formats, notifications, fenêtres de dialogue, stockage local.

import { DEFAULT_MODEL, MODELS } from '../config.js';
import { loadLexicon } from '../lexicon.js';
import { ASR_IDS } from '../cloud-asr.js';

export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const store = {
  get: (k, d) => { try { return localStorage.getItem('transcripteur.' + k) ?? d; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem('transcripteur.' + k, v); } catch { /* ignore */ } },
  del: (k) => { try { localStorage.removeItem('transcripteur.' + k); } catch { /* ignore */ } },
};

export const state = {
  caps: null,
  forceWasm: false,
  cache: {},
  modelId: MODELS.some((m) => m.id === store.get('model')) ? store.get('model') : DEFAULT_MODEL,
  language: store.get('lang', 'auto'),
  autoTr: store.get('autotr', '1') === '1', // traduire automatiquement en français
  keepVideo: store.get('video', '0') === '1', // garder la vidéo de l'écran (visio)
  voiceId: store.get('voiceid', '1') === '1', // reconnaître les voix déjà nommées (carnet de voix)
  autoSpk: store.get('autospk', '1') === '1', // identifier qui parle après chaque transcription
  editMode: store.get('edit', '1') === '1', // texte modifiable directement
  autoTune: store.get('auto', '1') === '1', // réglage automatique (son + modèle) avant chaque enregistrement
  asrCloud: ASR_IDS.includes(store.get('asr.cloud')) ? store.get('asr.cloud') : null, // transcription en ligne (sinon modelId, sur l'appareil)
  page: 'home', // vue affichée (accueil, document, projets, paramètres)
  dtab: 'tr', // onglet du document
  capture: ['mic', 'mix', 'system'].includes(store.get('capture', 'mic')) ? store.get('capture', 'mic') : 'mic', // ce qu'on enregistre
  view: store.get('view', 'tr'), // texte affiché quand une traduction existe : orig | tr | both
  audio: null, // { pcm, blob, name, durationS, url, audioId, docId }
  phase: 'idle', // idle | loading | transcribing | live
  segments: [],
  doc: null, // transcription affichée (entrée d'historique)
  run: null, // transcription en cours { doc, jobId, lastAt, maxBlockMs, heavy }
  rec: null, // enregistrement en cours { id, live, mime, startedAt, pending }
  live: null, // LiveSession
  lexicon: loadLexicon(),
  jobId: 0,
};

// ======================================================================
// Utilitaires d'affichage
// ======================================================================
export const fmtMB = (mb) => (mb >= 1000 ? `${(mb / 1000).toFixed(2).replace('.', ',')} Go` : `${Math.round(mb)} Mo`);
export const fmtBytes = (b) => (b < 1e6 ? `${Math.max(1, Math.round(b / 1e3))} Ko` : fmtMB(b / 1e6));
export function fmtDuration(s) {
  if (!isFinite(s)) return '—';
  if (s < 60) return `${Math.max(1, Math.round(s))} s`;
  const m = Math.floor(s / 60);
  const r = Math.round(s % 60);
  if (m < 60) return r ? `${m} min ${String(r).padStart(2, '0')} s` : `${m} min`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
}
export const modelById = (id) => MODELS.find((m) => m.id === id);

/**
 * Message clair quand un module d'IA ne peut pas être téléchargé (pas de connexion, ou réseau
 * d'entreprise qui bloque Hugging Face, où sont rangés les modèles) ; sinon le message d'origine.
 */
export const modelErrorText = (e, { inApp = false } = {}) => (/Failed to fetch|NetworkError|Load failed|network error|ERR_|not found locally/i.test(String(e?.message || e))
  ? (inApp
    ? 'son module, rangé dans l’appli, n’a pas pu être chargé. Vérifie ta connexion, puis recharge la page.'
    : 'son module n’a pas pu être téléchargé. Hugging Face, où il est rangé, ne répond pas : pas de connexion, ou réseau qui le bloque.')
  : String(e?.message || e));
export const caps = () => ({ ...state.caps, webgpu: state.caps?.webgpu && !state.forceWasm });
export const recName = (d = new Date()) => `Enregistrement ${d.toLocaleDateString('fr-FR')} ${d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`;

export function toast(text, kind = 'info', ms = 5000) {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = text;
  $('#toasts').appendChild(el);
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 300); }, ms);
}

export function status(text, kind = '') {
  const el = $('#status-line');
  el.textContent = text || '';
  el.className = `status-line ${kind}`;
}

/** Confirmation. Renvoie false si annulé, sinon { checked } (case à cocher optionnelle). */
export function ask(title, text, okLabel = 'Continuer', { danger = false, checkbox = null, checked = true } = {}) {
  return new Promise((resolve) => {
    const m = $('#modal');
    $('#modal-title').textContent = title;
    $('#modal-text').textContent = text;
    $('#modal-ok').textContent = okLabel;
    $('#modal-ok').classList.toggle('danger-fill', danger);
    $('#modal-check').hidden = !checkbox;
    $('#modal-check-label').textContent = checkbox || '';
    $('#modal-check-input').checked = checked;
    m.hidden = false;
    $('#modal-ok').focus();
    const done = (v) => { m.hidden = true; $('#modal-ok').onclick = $('#modal-cancel').onclick = null; resolve(v); };
    $('#modal-ok').onclick = () => done({ checked: !!checkbox && $('#modal-check-input').checked });
    $('#modal-cancel').onclick = () => done(false);
  });
}

export const progress = {
  show(label, { value = null, sub = '' } = {}) {
    $('#progress-block').hidden = false;
    $('#progress-label').textContent = label;
    const bar = $('#progress-block .bar');
    bar.classList.toggle('indeterminate', value == null);
    $('#progress-fill').style.width = value == null ? '' : `${Math.min(100, value).toFixed(1)}%`;
    $('#progress-value').textContent = value == null ? '' : `${Math.floor(value)} %`;
    $('#progress-sub').textContent = sub;
  },
  hide() { $('#progress-block').hidden = true; },
};

// Échappement HTML : une seule fonction pour toute l'appli
export { esc } from '../html.js';

// ======================================================================
// Recherche dans le texte (surlignage sans toucher au texte éditable)
// ======================================================================
export const fold = (c) => {
  const n = c.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  return n.length === 1 ? n : c.toLowerCase().slice(0, 1) || c;
};

export async function writeClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = Object.assign(document.createElement('textarea'), { value: text });
    ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
    return ok;
  }
}

/** Icône neutre « IA » (étincelles) pour les boutons d'envoi vers une IA. */
export const CLAUDE_ICON = '<svg class="claude-ico" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" stroke="none" d="M10 2.5c.6 5 3.1 7.5 8.1 8.1-5 .6-7.5 3.1-8.1 8.1-.6-5-3.1-7.5-8.1-8.1 5-.6 7.5-3.1 8.1-8.1z"/><path fill="currentColor" stroke="none" opacity=".7" d="M18.5 13.5c.3 2.3 1.4 3.4 3.7 3.7-2.3.3-3.4 1.4-3.7 3.7-.3-2.3-1.4-3.4-3.7-3.7 2.3-.3 3.4-1.4 3.7-3.7z"/></svg>';

/** Logos des IA (même dessin partout : assistant, choix du moteur, page Modèles). */
export const AI_LOGO = {
  claude: '<svg viewBox="0 0 24 24"><path d="M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6 5.6 18.4"/></svg>',
  openai: '<svg viewBox="0 0 24 24"><path d="M12 3.5 19.4 7.75v8.5L12 20.5l-7.4-4.25v-8.5z"/><circle cx="12" cy="12" r="3"/></svg>',
  gemini: '<svg viewBox="0 0 24 24"><path d="M12 2.5c.6 5 4.5 8.9 9.5 9.5-5 .6-8.9 4.5-9.5 9.5-.6-5-4.5-8.9-9.5-9.5 5-.6 8.9-4.5 9.5-9.5z"/></svg>',
  mistral: '<svg viewBox="0 0 24 24"><path d="M3 4h4v3h2.5v3H12V7h2.5V4h4v16h-4v-6.5H12v3H10v-3H7V20H3z"/></svg>',
  local: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="12" rx="2"/><path d="M8 21h8M12 17v4"/></svg>',
  groq: '<svg viewBox="0 0 24 24"><path d="M17 8.5A6 6 0 1 0 18 13h-5.5"/></svg>',
  elevenlabs: '<svg viewBox="0 0 24 24"><path d="M4 10v4M8 6.5v11M12 3.5v17M16 7.5v9M20 10.5v3"/></svg>',
  gladia: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3.6"/><path d="M12 3v2.2M12 18.8V21M3 12h2.2M18.8 12H21M5.6 5.6l1.6 1.6M16.8 16.8l1.6 1.6M5.6 18.4l1.6-1.6M16.8 7.2l1.6-1.6"/></svg>',
};

export const lsGet = (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
export const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch { /* stockage indisponible */ } };
/**
 * Zone de saisie qui grandit avec le texte (jusqu'à `max` pixels, puis défile).
 * Vide : hauteur d'une ligne (Chrome compterait sinon le texte indicatif replié sur plusieurs lignes).
 */
export const autosize = (ta, max = 160) => {
  ta.style.height = 'auto';
  if (ta.value) ta.style.height = `${Math.min(ta.scrollHeight, max)}px`;
};

// ======================================================================
// Tableau de bord (accueil), analyses, modèles, assistant
// ======================================================================
export const DAY_MS = 86400000;

export const fmtHours = (s) => {
  if (s < 60) return `${Math.round(s)} s`;
  if (s < 3600) return `${Math.round(s / 60)} min`;
  const h = s / 3600;
  return h < 10 ? `${h.toFixed(1).replace('.', ',').replace(',0', '')} h` : `${Math.round(h)} h`;
};
export const fmtShortDur = (s) => (s >= 3600 ? `${Math.floor(s / 3600)} h ${String(Math.round((s % 3600) / 60)).padStart(2, '0')}` : `${Math.max(1, Math.round(s / 60))} min`);

export function relDay(t) {
  const d0 = new Date(); d0.setHours(0, 0, 0, 0);
  const diff = Math.floor((d0.getTime() - new Date(t).setHours(0, 0, 0, 0)) / DAY_MS);
  if (diff === 0) return 'Aujourd’hui';
  if (diff === 1) return 'Hier';
  return new Date(t).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
}

export const initials = (name) => (String(name || '').match(/[\p{L}\p{N}]+/gu) || []).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';

export function askText(title, label, value = '', okLabel = 'Valider') {
  return new Promise((resolve) => {
    const m = document.createElement('div');
    m.className = 'modal';
    m.innerHTML = `<div class="modal-box" role="dialog" aria-modal="true"><h3></h3><label class="label"></label><input class="text-input" maxlength="60" /><div class="modal-actions"><button class="btn" type="button" data-x>Annuler</button><button class="btn primary" type="button" data-ok></button></div></div>`;
    $('h3', m).textContent = title;
    $('label', m).textContent = label;
    $('[data-ok]', m).textContent = okLabel;
    const input = $('input', m);
    input.value = value;
    document.body.appendChild(m);
    input.focus();
    input.select();
    const done = (v) => { m.remove(); resolve(v); };
    $('[data-x]', m).onclick = () => done(null);
    $('[data-ok]', m).onclick = () => done(input.value.trim() || null);
    input.onkeydown = (e) => { if (e.key === 'Enter') done(input.value.trim() || null); if (e.key === 'Escape') done(null); };
  });
}
