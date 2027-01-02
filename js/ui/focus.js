// Mode focus : pendant l'enregistrement, l'appli s'efface (floutée, assombrie) et seule la transcription
// en direct reste, en grand, et chaque mot nouveau sort de la sphère (js/ui/grains.js). « Réduire » (ou Échap) rend l'appli ; le bouton plein écran de la barre
// d'enregistrement le rouvre. Il se ferme tout seul à l'arrêt.
import { $, esc, isPhone, tintBar } from './core.js';
import { handheld } from './interface.js';
import { calm } from './motion.js';
import { wakeSphere } from './sphere.js';
import { clearWords, planWords, trackWords, wordDelay } from './grains.js';

const MAX = 60; // phrases affichées (les plus récentes : le reste est dans la réunion)
let opened = false, back = null, hideTimer = 0;
let said = -1, from = 0; // mots déjà affichés (-1 : écran tout juste ouvert, son texte n'est pas nouveau), première phrase affichée

export const focusOpen = () => opened;

export function openFocus() {
  const f = $('#focus');
  if (!f || opened) return;
  opened = true;
  said = -1;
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
  tintBar();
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
  clearWords();
  tintBar();
  wakeSphere();
}

/** Texte en direct (phrases validées puis en cours), et message tant qu'il n'y a rien. */
export function renderFocus(segs, { live = true, later = false, ready = true, failed = false } = {}) {
  const t = $('#fx-text');
  if (!t) return;
  const nearBottom = t.scrollHeight - t.scrollTop - t.clientHeight < 140;
  const all = segs.filter((s) => s.text?.trim()).map((s) => ({ words: s.text.trim().split(/[ \n\t]+/), tentative: s.tentative }));
  const shown = all.slice(-MAX), first = all.length - shown.length, full = shown.length > 0;
  const hint = later ? (isPhone() && handheld() ? 'Le son est enregistré. Ton PC écrira le texte.' : 'Le son est enregistré. Tu le transcriras plus tard.')
    : !live ? 'Enregistrement en cours : le texte arrivera à l’arrêt.'
    : failed ? 'Direct interrompu : le texte sera complété à l’arrêt.'
      : !ready ? 'Préparation du modèle… ta voix est gardée en attendant.'
        : 'Parle : le texte s’affiche ici.';
  // Les mots en plus depuis la dernière fois sortent de la sphère (pas si elle est cachée par le QR code)
  const count = all.reduce((n, s) => n + s.words.length, 0), sphere = $('#fx-sphere'), came = full && !t.classList.contains('has-text');
  const was = { sphere: sphere.getBoundingClientRect(), line: topOf(t, first - from) };
  if (said >= 0 && $('#fx-join').hidden) planWords(said, count, came ? 260 : 0);
  let n = count - shown.reduce((k, s) => k + s.words.length, 0);
  const late = new Map();
  t.innerHTML = full
    ? shown.map((s) => `<p${s.tentative ? ' class="fx-tent"' : ''}>${s.words.map((w) => {
      const d = wordDelay(n++);
      if (d === null) return esc(w);
      late.set(n - 1, d);
      return `<span class="fx-w" data-w="${n - 1}">${esc(w)}</span>`;
    }).join(' ')}</p>`).join('')
    : `<p class="fx-empty">${hint}</p>`;
  t.classList.toggle('has-text', full);
  if (nearBottom) t.scrollTop = t.scrollHeight;
  const els = new Map([...t.querySelectorAll('.fx-w')].map((w) => [+w.dataset.w, w]));
  els.forEach((w, i) => { w.style.animationDelay = `${Math.round(late.get(i))}ms`; });
  if (said >= 0 && !calm()) settle(t, was, { sphere, came, skip: from - first });
  from = first;
  said = count;
  trackWords(els);
}
const topOf = (t, i) => (i >= 0 && t.classList.contains('has-text') ? t.children[i]?.getBoundingClientRect().top : undefined);

/** Sans à-coup : le texte monte en douceur quand une ligne arrive, et la sphère glisse à sa place à l'arrivée du premier mot. */
function settle(t, was, { sphere, came, skip }) {
  const dy = was.line === undefined ? 0 : was.line - topOf(t, Math.max(0, skip));
  if (Math.abs(dy) > 1 && Math.abs(dy) < 260) for (const p of [...t.children].slice(-12)) p.animate({ transform: [`translateY(${dy}px)`, 'none'] }, { duration: 360, easing: 'ease-out' });
  const a = was.sphere, b = sphere.getBoundingClientRect();
  if (!came || !a.width || !b.width) return;
  const mid = (r) => [r.x + r.width / 2, r.y + r.height / 2], [ax, ay] = mid(a), [bx, by] = mid(b);
  sphere.animate({ transform: [`translate(${ax - bx}px, ${ay - by}px) scale(${a.width / b.width})`, 'none'] }, { duration: 520, easing: 'cubic-bezier(0.4, 0, 0.2, 1)' });
}

/** État de l'enregistrement : chrono, pause, niveau du micro. */
export function renderFocusRec(s, { later = false } = {}) {
  const f = $('#focus');
  if (!f) return;
  f.classList.toggle('paused', s === 'paused');
  if (later !== document.body.classList.contains('rec-eco')) { document.body.classList.toggle('rec-eco', later); tintBar(); }
  $('#fx-state').textContent = s === 'paused' ? 'En pause' : later ? 'Enregistrement' : 'En direct';
  $('#fx-pause span').textContent = s === 'paused' ? 'Reprendre' : 'Pause';
  $('#fx-pause svg').innerHTML = s === 'paused' ? '<path d="M8 5.5v13l10.5-6.5z"/>' : '<path d="M9 5v14M15 5v14"/>';
  $('#fx-pause').setAttribute('aria-pressed', String(s === 'paused'));
  if (s === 'idle') $('#fx-time').textContent = '00:00';
}
export function focusTime(text) { if (opened) $('#fx-time').textContent = text; }
export function focusLevel(lvl) { if (opened) $('#focus').style.setProperty('--lvl', lvl); }
