// En-tête « Bonjour » en haut des onglets marqués data-hero (ordinateur) : l'en-tête de l'Accueil (vocal, ondes, logo
// en orbite, filament de l'aura et filament vers l'Assistant) y passe et porte le titre de l'onglet, sous le salut.
// Il est déplacé, pas copié : un seul en-tête dans la page, avec les mêmes animations, mesures et filaments.

import { $, state } from './core.js';
import { helloText } from './dashboard.js';

const wide = matchMedia('(min-width: 761px)');
/** Titre d'onglet logé dans l'en-tête : { view, head }, ou null (l'en-tête est sur l'Accueil). */
let lent = null;

/**
 * Place l'en-tête sur la page qui va s'afficher (appelé avant son affichage) : sur un onglet marqué data-hero (écran
 * large), il prend la tête de l'onglet et accueille son titre ; partout ailleurs, il reste sur l'Accueil.
 */
export function placeHero(page) {
  const hero = $('.hero');
  const tab = wide.matches ? $(`.view[data-hero][data-page="${page}"]`) : null;
  const head = tab?.querySelector(':scope > .home-head') || (tab && lent?.view === tab ? lent.head : null);
  const view = head ? tab : null;
  if (!hero || (view ? lent?.view === view : !lent)) return;
  // Titre de l'onglet précédent : rendu à sa page
  if (lent) lent.view.prepend(lent.head);
  lent = null;
  const txt = hero.querySelector('.hero-txt'), hi = hero.querySelector('.hero-hi');
  if (view) {
    hi.textContent = helloText();
    txt.insertBefore(head, txt.querySelector('.hero-eq'));
    view.prepend(hero);
    lent = { view, head };
  } else $('.view[data-page="home"]').prepend(hero);
  hero.classList.toggle('on-page', !!lent);
  // Déplacé, il repart de zéro : remesuré (hauteur du vocal, filaments) et recalé sur l'aura
  document.dispatchEvent(new Event('hero-placed'));
}

/** Salut de l'en-tête quand il est sur un onglet (compte qui change, Bonjour → Bonsoir). */
export function refreshHeroHello() {
  if (lent) $('.hero-hi').textContent = helloText();
}

export function bindPageHero() {
  // Fenêtre qui passe sous la largeur d'un ordinateur (ou au-dessus) : l'en-tête revient sur l'Accueil (ou repart)
  wide.addEventListener('change', () => placeHero(state.page));
}
