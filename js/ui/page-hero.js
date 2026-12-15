// En-tête de l'Accueil en haut des onglets marqués data-hero (ordinateur) : même bloc, même taille et même place
// (vocal, ondes, logo en orbite, filament de l'aura et filament vers l'Assistant), avec le titre et la phrase de
// l'onglet (data-hero-title, data-hero-sub) à la place du salut et de la phrase de l'Accueil. Une vue partagée par
// deux entrées du menu (Mes projets / Historique) nomme celle qui le reçoit : data-hero="projects".
// Il est déplacé, pas copié : un seul en-tête dans la page, avec les mêmes animations, mesures et filaments.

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
  if (!hero || !where || hero.parentElement === where) return;
  if (tab) {
    hero.querySelector('.hero-pt').textContent = tab.dataset.heroTitle;
    hero.querySelector('.hero-ps').textContent = tab.dataset.heroSub;
  }
  where.prepend(hero);
  hero.classList.toggle('on-page', !!tab);
  // Déplacé, il repart de zéro : remesuré (hauteur du vocal, filaments) et recalé sur l'aura
  document.dispatchEvent(new Event('hero-placed'));
}

export function bindPageHero() {
  // Fenêtre qui passe sous la largeur d'un ordinateur (ou au-dessus) : l'en-tête revient sur l'Accueil (ou repart)
  wide.addEventListener('change', () => placeHero(state.page));
}
