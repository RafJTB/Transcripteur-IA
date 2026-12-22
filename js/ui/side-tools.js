// Recherche et bouton jour/nuit : dans le menu ; sur téléphone (menu en bas de l'écran), dans la barre du haut.

import { $ } from './core.js';

export function bindSideTools() {
  const search = $('.top-search'), theme = $('#btn-theme'), bar = $('.topbar');
  const phone = window.matchMedia('(max-width: 760px)');
  const place = () => {
    if (phone.matches) bar.append(search, theme);
    else { $('.side-find').append(search); $('.side-theme').append(theme); }
  };
  phone.addEventListener('change', place);
  place();
  // Échap : quitte la recherche (dans le menu réduit, le champ se referme)
  $('#hist-search').addEventListener('keydown', (e) => { if (e.key === 'Escape' && !e.target.value) e.target.blur(); });
}
