// Animations : une seule question pour toute l'appli, « faut-il bouger ? ». Non si le système demande moins
// d'animations, ou si l'utilisateur les a coupées (Paramètres → Moteur de calcul, pour un ordinateur peu puissant).
// Le CSS suit l'attribut data-motion="off" de la page, posé avant le premier affichage par js/boot.js.
import { store } from './core.js';

const root = document.documentElement;
const system = matchMedia('(prefers-reduced-motion: reduce)');
const listeners = [];

/** Animations coupées dans l'appli (le verre liquide et la lueur au survol s'arrêtent aussi). */
export const motionOff = () => root.dataset.motion === 'off';
/** Moins d'animations : coupées dans l'appli ou par le système. */
export const calm = () => motionOff() || system.matches;
/** Défilement vers un passage : direct si les animations sont coupées. */
export const scrollMode = () => (calm() ? 'auto' : 'smooth');
/** Appelée quand le réglage change (appli ou système). */
export const onMotion = (fn) => { listeners.push(fn); };
const tell = () => listeners.forEach((fn) => fn());
system.addEventListener('change', tell);

export function setMotion(on) {
  store.set('motion', on ? '1' : '0'); // propre à cet ordinateur : pas synchronisé avec le compte
  if (on) delete root.dataset.motion;
  else {
    root.dataset.motion = 'off';
  }
  tell(); // chacun s'arrête proprement, là où il en est
  // Ce qui bouge encore : terminé tout de suite (ou arrêté si c'est sans fin)
  if (!on) for (const a of document.getAnimations()) { try { a.finish(); } catch { a.cancel(); } }
}

export function bindMotion() {
  const t = document.querySelector('#toggle-motion');
  if (!t) return;
  t.checked = !motionOff();
  t.onchange = () => setMotion(t.checked);
}
