// Outils communs de l’interface : sélecteurs, état, formats, notifications, fenêtres de dialogue, stockage local.

import { DEFAULT_MODEL, MODELS } from '../config.js';
import { loadLexicon } from '../lexicon.js';
import { ASR_IDS } from '../cloud-asr.js';

export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
/** Interface simple : un seul écran (js/ui/phone-home.js), d'office sur téléphone ou choisie (js/ui/interface.js). Décidé au démarrage par js/boot.js. */
export const isPhone = () => document.documentElement.classList.contains('phone');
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
  finishing: false, // enregistrement arrêté, transcription pas encore lancée (décodage de l'audio)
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
  const close = () => { el.classList.add('out'); setTimeout(() => el.remove(), 300); };
  setTimeout(close, ms);
  return close;
}

/** Bande de l'heure et de la batterie : la couleur de l'écran affiché (noir pendant un enregistrement à transcrire plus tard). */
export function tintBar() {
  const { classList: b } = document.body, black = b.contains('focus-on') && b.contains('rec-eco');
  const css = getComputedStyle(document.documentElement), flat = black ? '#000000' : css.getPropertyValue('--bg').trim();
  // Téléphone, carte ouverte : la bande s'assombrit avec le voile (70 %, comme dans styles.css)
  const veil = isPhone() && (!$('#modal').hidden || !$('#user-menu').hidden) && css.getPropertyValue('--gl-veil').trim().split(/\s+/);
  const mix = veil && flat.match(/[0-9a-f]{2}/gi).map((h, i) => Math.round(parseInt(h, 16) * 0.3 + veil[i] * 0.7).toString(16).padStart(2, '0'));
  $('meta[name=theme-color]')?.setAttribute('content', mix ? `#${mix.join('')}` : flat);
}

export function status(text, kind = '') {
  const el = $('#status-line');
  el.textContent = text || '';
  el.className = `status-line ${kind}`;
}

// Dessin posé en haut de la fenêtre, sur téléphone : ce dont elle parle se voit avant de lire
const MODAL_ICONS = {
  drive: '<svg viewBox="0 0 87.3 78"><path fill="#0066da" d="m6.6 66.85 3.85 6.65c.8 1.4 1.95 2.5 3.3 3.3l13.75-23.8h-27.5c0 1.55.4 3.1 1.2 4.5z"/><path fill="#00ac47" d="m43.65 25-13.75-23.8c-1.35.8-2.5 1.9-3.3 3.3l-25.4 44a9.06 9.06 0 0 0-1.2 4.5h27.5z"/><path fill="#ea4335" d="m73.55 76.8c1.35-.8 2.5-1.9 3.3-3.3l1.6-2.75 7.65-13.25c.8-1.4 1.2-2.95 1.2-4.5h-27.5l5.85 11.5z"/><path fill="#00832d" d="m43.65 25 13.75-23.8c-1.35-.8-2.9-1.2-4.5-1.2h-18.5c-1.6 0-3.15.45-4.5 1.2z"/><path fill="#2684fc" d="m59.8 53h-32.3l-13.75 23.8c1.35.8 2.9 1.2 4.5 1.2h50.8c1.6 0 3.15-.45 4.5-1.2z"/><path fill="#ffba00" d="m73.4 26.5-12.7-22c-.8-1.4-1.95-2.5-3.3-3.3l-13.75 23.8 16.15 28h27.45c0-1.55-.4-3.1-1.2-4.5z"/></svg>',
  trash: '<svg class="ln" viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg>',
  out: '<svg class="ln" viewBox="0 0 24 24"><path d="M9 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h4M16 17l5-5-5-5M21 12H9"/></svg>',
  key: '<svg class="ln" viewBox="0 0 24 24"><circle cx="8" cy="15" r="4.5"/><path d="M11.2 11.8 20 3M16 7l3 3M13.5 9.5l2 2"/></svg>',
  app: '<svg viewBox="0 0 40 40"><path fill="currentColor" d="M5.5 6h30.5l-1.6 7.6H23.3l-4.6 21.3c-.5 2.3-2.7 3.8-5 3.3-2.3-.5-3.8-2.7-3.3-5l4.2-19.6H3.9z"/></svg>',
};

/** Confirmation. Renvoie false si annulé, sinon { checked } (case à cocher optionnelle). */
export function ask(title, text, okLabel = 'Continuer', { danger = false, checkbox = null, checked = true, cancel = 'Annuler', icon = danger ? 'trash' : 'app' } = {}) {
  return new Promise((resolve) => {
    const m = $('#modal');
    m.classList.toggle('danger', danger);
    if (isPhone()) $('#modal-ico').innerHTML = MODAL_ICONS[icon];
    $('#modal-title').textContent = title;
    $('#modal-text').textContent = text;
    $('#modal-ok').textContent = okLabel;
    $('#modal-cancel').textContent = cancel;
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

/**
 * Logo d'une IA, le même partout (« Brancher une IA », choix du moteur, comparaison, page Modèles) :
 * le vrai logo de la marque (assets/logos, provenance dans assets/logos/LISEZMOI.md) ; « Local » garde l'icône de l'appli.
 */
const LOCAL_ICO = '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="12" rx="2"/><path d="M8 21h8M12 17v4"/></svg>';
export const aiMark = (p) => (p === 'local' ? LOCAL_ICO : `<img class="ai-real" src="assets/logos/${p}.svg" alt="" draggable="false">`);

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
