// En-tête de l'Accueil en haut des onglets marqués data-hero (ordinateur) : même bloc, même taille et même place
// (vocal, ondes, logo en orbite, filament de l'aura et filament vers l'Assistant), avec le titre et la phrase de
// l'onglet (data-hero-title, data-hero-sub) à la place du salut et de la phrase de l'Accueil. Une vue partagée par
// deux entrées du menu (Mes projets / Historique) a un titre et une phrase par entrée : data-hero-title-history…
// (sinon data-hero-title) ; data-hero="projects" réserverait l'en-tête à une seule des deux.
// Il est déplacé, pas copié : un seul en-tête dans la page, avec les mêmes animations, mesures et filaments.
// Page d'une réunion : son titre, modifiable (le champ #result-title, déplacé lui aussi), et sa ligne d'infos
// (date, durée, intervenants) à la place du titre et de la phrase de l'onglet (heroText).

import { $, state } from './core.js';

const wide = matchMedia('(min-width: 761px)');

/**
 * Place l'en-tête sur la page qui va s'afficher (appelé avant son affichage) : en tête d'un onglet marqué data-hero
 * (écran large), avec le titre de l'onglet ; partout ailleurs, il reste sur l'Accueil. name : entrée du menu.
 */
let lastNav = '';
export function placeHero(page, name = lastNav) {
  lastNav = name;
  const hero = $('.hero');
  const view = wide.matches ? $(`.view[data-hero][data-page="${page}"]`) : null;
  const tab = view && (!view.dataset.hero || view.dataset.hero === name) ? view : null;
  const where = tab || $('.view[data-page="home"]');
  if (!hero || !where) return;
  if (tab) {
    // (une vue partagée par deux entrées du menu change de titre sans que l'en-tête bouge)
    const own = (k) => tab.dataset[`${k}${name ? name[0].toUpperCase() + name.slice(1) : ''}`] ?? tab.dataset[k];
    hero.querySelector('.hero-pt').textContent = own('heroTitle');
    hero.querySelector('.hero-ps').textContent = own('heroSub');
  }
  // Le champ du titre d'une réunion suit l'en-tête : dedans sur sa page, sinon à sa place au-dessus du texte
  const onDoc = tab?.dataset.page === 'doc';
  const title = $('#result-title');
  if (title && onDoc) hero.querySelector('.hero-pt').after(title);
  else if (title && title.parentElement !== $('.title-row')) $('.title-row')?.prepend(title);
  hero.classList.toggle('on-doc', onDoc);
  requestAnimationFrame(fitTitle); // (une fois la page affichée ; sur l'Accueil, rien si sa largeur n'a pas changé)
  if (hero.parentElement === where) return;
  where.prepend(hero);
  hero.classList.toggle('on-page', !!tab);
  // Déplacé, il repart de zéro : remesuré (hauteur du vocal, filaments) et recalé sur l'aura
  document.dispatchEvent(new Event('hero-placed'));
}

/** Titre et phrase d'un onglet qui changent (page d'une réunion : son titre et sa ligne d'infos). */
export function heroText(page, { title, sub } = {}) {
  const view = $(`.view[data-hero][data-page="${page}"]`);
  if (!view) return;
  if (title != null) view.dataset.heroTitle = title;
  if (sub != null) view.dataset.heroSub = sub;
  const hero = $('.hero.on-page');
  if (hero?.parentElement !== view) return;
  hero.querySelector('.hero-pt').textContent = view.dataset.heroTitle;
  hero.querySelector('.hero-ps').textContent = view.dataset.heroSub;
  requestAnimationFrame(fitTitle);
}

/**
 * Titre ou phrase trop longs pour la place à gauche du logo (« Bienvenue dans Personnalisation » sur un
 * portable, ou Assistant ouvert) : un peu plus petits, toujours sur une ligne, plutôt que cachés sous le logo. Sous la
 * taille minimale, la phrase passe sur deux lignes (comme celle de l'Accueil, dashboard.js fitHeroLine).
 */
function fit(el, min) {
  el.style.fontSize = '';
  el.classList.remove('wrap');
  if (!el.clientWidth) return;
  const r = document.createRange();
  r.selectNodeContents(el);
  const need = r.getBoundingClientRect().width, room = el.clientWidth;
  if (need <= room + 0.5) return;
  const size = Math.floor(parseFloat(getComputedStyle(el).fontSize) * (room / need) * 10) / 10;
  el.style.fontSize = `${Math.max(min, size)}px`;
  if (size < min && el.matches('.hero-sub')) el.classList.add('wrap');
}
/**
 * Titre de l'Accueil (« Bienvenue dans Transcripteur IA ») : sur une ligne lui aussi, comme celui des onglets. Remesuré
 * seulement si la largeur de l'en-tête a changé (force : police chargée), pour que le retour sur l'Accueil reste fluide.
 */
let homeW = -1;
function fitHome(hero, force) {
  const t = $('#hero-hello');
  if (!t) return;
  if (!wide.matches) { t.style.fontSize = ''; homeW = -1; return; }
  const w = hero.offsetWidth;
  if (!w || (!force && w === homeW)) return;
  homeW = w;
  fit(t, 20);
}
function fitTitle(force) {
  const hero = $('.hero');
  if (!hero) return;
  if (!hero.classList.contains('on-page')) { fitHome(hero, force === true); return; }
  fit(hero.querySelector('.hero-pt'), 20);
  fit(hero.querySelector('.hero-ps'), 13);
}

export function bindPageHero() {
  // Fenêtre qui passe sous la largeur d'un ordinateur (ou au-dessus) : l'en-tête revient sur l'Accueil (ou repart)
  wide.addEventListener('change', () => placeHero(state.page));
  // En-tête qui change de largeur (fenêtre, Assistant ouvert ou fermé), police chargée : le titre se réajuste
  const hero = $('.hero');
  if (hero && 'ResizeObserver' in window) new ResizeObserver(fitTitle).observe(hero);
  document.fonts?.ready.then(() => fitTitle(true));
  // Titre d'une réunion modifié : le titre de la page (lu par les lecteurs d'écran) le suit
  $('#result-title')?.addEventListener('input', (e) => heroText('doc', { title: e.target.value.trim() || state.doc?.title || '' }));
}
