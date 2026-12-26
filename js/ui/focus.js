// Mode focus : pendant l'enregistrement, l'appli s'efface (floutée, assombrie) et seule la transcription
// en direct reste, en grand. « Réduire » (ou Échap) rend l'appli ; le bouton plein écran de la barre
// d'enregistrement le rouvre. Il se ferme tout seul à l'arrêt.
import { $, esc } from './core.js';
import { calm } from './motion.js';
import { wakeSphere } from './sphere.js';

const MAX = 60; // phrases affichées (les plus récentes : le reste est dans la réunion)
let opened = false, back = null, hideTimer = 0;

export const focusOpen = () => opened;

export function openFocus() {
  const f = $('#focus');
  if (!f || opened) return;
  opened = true;
  clearTimeout(hideTimer);
  back = document.activeElement;
  f.hidden = false;
  document.body.classList.add('focus-on');
  $('.app').inert = true; // (le clavier reste dans la transcription ; notifications et fenêtres restent au-dessus)
  void f.offsetWidth; // (départ du fondu)
  f.classList.add('on');
  f.focus({ preventScroll: true });
  const t = $('#fx-text');
  t.scrollTop = t.scrollHeight;
  $('#rb-focus').hidden = true;
  wakeSphere();
}

/** Ferme le mode focus ; `keep` : on revient à l'appli pendant l'enregistrement (bouton pour le rouvrir). */
export function closeFocus({ keep = false } = {}) {
  const f = $('#focus');
  if (!f || !opened) return;
  opened = false;
  f.classList.remove('on');
  document.body.classList.remove('focus-on');
  $('.app').inert = false;
  hideTimer = setTimeout(() => { if (!opened) f.hidden = true; }, calm() ? 0 : 320);
  $('#rb-focus').hidden = !keep;
  const to = keep ? $('#rb-focus') : back;
  if (to?.isConnected && !to.closest('[hidden]')) to.focus({ preventScroll: true });
  back = null;
  wakeSphere();
}

/** Texte en direct (phrases validées puis en cours), et message tant qu'il n'y a rien. */
export function renderFocus(segs, { live = true, later = false, ready = true, failed = false } = {}) {
  const t = $('#fx-text');
  if (!t) return;
  const nearBottom = t.scrollHeight - t.scrollTop - t.clientHeight < 140;
  const shown = segs.filter((s) => s.text?.trim()).slice(-MAX);
  const hint = later ? 'Le son est enregistré. Tu le transcriras plus tard.'
    : !live ? 'Enregistrement en cours : le texte arrivera à l’arrêt.'
    : failed ? 'Direct interrompu : le texte sera complété à l’arrêt.'
      : !ready ? 'Préparation du modèle… ta voix est gardée en attendant.'
        : 'Parle : le texte s’affiche ici.';
  t.innerHTML = shown.length
    ? shown.map((s) => `<p${s.tentative ? ' class="fx-tent"' : ''}>${esc(s.text.trim())}</p>`).join('')
    : `<p class="fx-empty">${hint}</p>`;
  t.classList.toggle('has-text', shown.length > 0);
  if (nearBottom) t.scrollTop = t.scrollHeight;
}

/** État de l'enregistrement : chrono, pause, niveau du micro. */
export function renderFocusRec(s, { later = false } = {}) {
  const f = $('#focus');
  if (!f) return;
  f.classList.toggle('paused', s === 'paused');
  document.body.classList.toggle('rec-eco', later);
  $('#fx-state').textContent = s === 'paused' ? 'En pause' : later ? 'Enregistrement' : 'En direct';
  $('#fx-pause span').textContent = s === 'paused' ? 'Reprendre' : 'Pause';
  $('#fx-pause svg').innerHTML = s === 'paused' ? '<path d="M8 5.5v13l10.5-6.5z"/>' : '<path d="M9 5v14M15 5v14"/>';
  $('#fx-pause').setAttribute('aria-pressed', String(s === 'paused'));
  if (s === 'idle') $('#fx-time').textContent = '00:00';
}
export function focusTime(text) { if (opened) $('#fx-time').textContent = text; }
export function focusLevel(lvl) { if (opened) $('#focus').style.setProperty('--lvl', lvl); }
