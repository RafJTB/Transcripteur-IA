// Assistant agrandi : sa colonne s'élargit à côté de la page, qui reste visible et utilisable.
// Bouton « Agrandir / Réduire » dans son en-tête. Agrandi, une poignée entre la page et l'Assistant règle sa largeur
// (souris, doigt ou flèches du clavier ; double-clic : largeur par défaut ; ramenée tout à droite : il reprend sa taille).
// Choix et largeur gardés sur cet appareil ; boot.js les remet avant le premier affichage (aucun saut au chargement).
// Ordinateur et tablette en paysage seulement (ailleurs, l'Assistant occupe déjà toute la largeur).
import { refreshAiAura } from './ai-aura.js';
import { $, store } from './core.js';
import { refreshHoverGlow } from './hover-glow.js';

const root = document.documentElement;
export const ASST_MIN = 360; // jamais plus étroit qu'en temps normal
const PAGE_MIN = 600; // la page garde la largeur qu'elle a déjà sur les petits écrans d'ordinateur
const SNAP = 400; // ramené sous cette largeur avec la poignée : l'Assistant reprend sa taille normale
const STEP = 32; // flèches du clavier
const isWide = () => root.classList.contains('asst-wide');
const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const clamp = (w) => Math.round(Math.min(maxW(), Math.max(ASST_MIN, w)));

/** Largeur la plus grande possible : celle qui laisse PAGE_MIN à la page. */
function maxW() {
  const c = $('.content');
  if (!c) return ASST_MIN;
  const cs = getComputedStyle(c);
  const inner = c.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  return Math.max(ASST_MIN, Math.round(inner - (parseFloat(cs.columnGap) || 0) - PAGE_MIN));
}

/** Bouton et poignée à jour (libellé, largeur annoncée aux lecteurs d'écran). */
function syncUi() {
  const on = isWide(), btn = $('#asst-grow'), grip = $('#asst-grip');
  if (btn) {
    const t = on ? 'Réduire l’Assistant' : 'Agrandir l’Assistant';
    btn.setAttribute('aria-label', t);
    btn.title = t;
  }
  if (grip && on) {
    const w = Math.round($('.panel')?.offsetWidth || 0);
    grip.setAttribute('aria-valuemin', String(ASST_MIN));
    grip.setAttribute('aria-valuemax', String(Math.max(w, maxW())));
    grip.setAttribute('aria-valuenow', String(w));
    grip.setAttribute('aria-valuetext', `${w} pixels`);
  }
}

// Les animations de l'en-tête seraient recalculées à chaque image pendant le changement de largeur : pause le temps du changement
let heroT = 0;
function pauseHero(ms = 380) {
  const hero = $('.hero');
  if (!hero) return;
  hero.classList.add('hs-busy');
  clearTimeout(heroT);
  if (ms) heroT = setTimeout(resumeHero, ms);
}
function resumeHero() {
  clearTimeout(heroT);
  const hero = $('.hero');
  if (!hero?.classList.contains('hs-busy')) return;
  hero.classList.remove('hs-busy');
  document.dispatchEvent(new Event('hero-resume'));
}
/** Après un changement de largeur : le filament du logo et la lueur de survol se recalent (le filament revient en fondu). */
const settle = () => { refreshAiAura(); refreshHoverGlow(); root.classList.remove('asst-moving'); };

/** Agrandit ou réduit l'Assistant. Animation « FLIP » : la largeur change d'un coup, puis seul le panneau s'étire. */
export function setAssistantWide(on) {
  if (on === isWide()) return;
  const panel = $('.panel'), card = $('.pcard.assistant');
  const before = panel?.getBoundingClientRect().width || 0;
  pauseHero();
  root.classList.toggle('asst-wide', on);
  store.set('asst.wide', on ? '1' : '0');
  syncUi();
  const after = panel?.getBoundingClientRect().width || 0;
  if (reduced() || !panel?.animate || !before || !after || Math.abs(before - after) < 2) return settle();
  const opts = { duration: 320, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' };
  root.classList.add('asst-moving'); // le filament mesurerait l'Assistant en plein étirement
  panel.style.transformOrigin = 'right center';
  const a = panel.animate([{ transform: `scaleX(${before / after})` }, { transform: 'none' }], opts);
  // le contenu ne doit pas être étiré : il réapparaît en fondu une fois le panneau en place
  for (const el of card?.children || []) el.animate([{ opacity: 0 }, { opacity: 0, offset: 0.6 }, { opacity: 1 }], opts);
  a.finished.then(settle, settle);
}

/** Largeur choisie (null : largeur par défaut). */
function setWidth(w) {
  if (w == null) { root.style.removeProperty('--asst-w'); store.del('asst.w'); }
  else { root.style.setProperty('--asst-w', `${w}px`); store.set('asst.w', String(w)); }
}

function bindGrip(grip) {
  let drag = null, raf = 0;
  grip.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !isWide()) return;
    e.preventDefault();
    grip.setPointerCapture?.(e.pointerId);
    const c = $('.content'), cs = getComputedStyle(c);
    // Bord droit de la zone de contenu : la largeur est la distance entre la poignée (au milieu de l'écart) et ce bord
    drag = { right: c.getBoundingClientRect().right - parseFloat(cs.paddingRight), half: (parseFloat(cs.columnGap) || 0) / 2, w: 0 };
    root.classList.add('asst-resizing');
    pauseHero(0);
  });
  grip.addEventListener('pointermove', (e) => {
    if (!drag) return;
    drag.w = clamp(drag.right - drag.half - e.clientX);
    if (!raf) raf = requestAnimationFrame(() => { raf = 0; if (drag?.w) root.style.setProperty('--asst-w', `${drag.w}px`); });
  });
  const end = () => {
    if (!drag) return;
    const { w } = drag;
    drag = null;
    cancelAnimationFrame(raf);
    raf = 0;
    root.classList.remove('asst-resizing');
    resumeHero();
    if (!w) return;
    if (w < SNAP) { setWidth(null); setAssistantWide(false); return; }
    setWidth(w);
    syncUi();
    settle();
  };
  grip.addEventListener('pointerup', end);
  grip.addEventListener('pointercancel', end);
  grip.addEventListener('lostpointercapture', end);
  grip.addEventListener('dblclick', () => { setWidth(null); syncUi(); settle(); });
  grip.addEventListener('focus', syncUi);
  grip.addEventListener('keydown', (e) => {
    const cur = $('.panel')?.offsetWidth || ASST_MIN;
    const keys = { ArrowLeft: cur + STEP, ArrowRight: cur - STEP, Home: ASST_MIN, End: maxW() };
    if (e.key === 'Enter') { e.preventDefault(); setWidth(null); syncUi(); settle(); return; }
    if (!(e.key in keys)) return;
    e.preventDefault();
    setWidth(clamp(keys[e.key]));
    syncUi();
    settle();
  });
}

export function bindAssistantSize() {
  const btn = $('#asst-grow'), grip = $('#asst-grip');
  if (!btn) return;
  btn.addEventListener('click', () => setAssistantWide(!isWide()));
  if (grip) bindGrip(grip);
  syncUi();
}
