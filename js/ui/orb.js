// Accueil de l'Assistant : le logo de l'IA dans une sphère de verre, et six bulles autour (des demandes toutes prêtes).
// On touche une bulle pour poser la question ; on glisse pour faire tourner l'anneau.
// Placement et rotation en CSS (--ao-turn, dans styles.css) : aucune boucle d'animation ici.

import { esc } from './core.js';

const ico = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
/** Bulles : nom, dessin, couleur, question sur toutes les réunions (ou le projet choisi), question sur la réunion ouverte. */
const IDEAS = [
  ['Décisions', '<circle cx="12" cy="12" r="9"/><path d="m8.5 12.2 2.4 2.4 4.6-4.8"/>', '22 163 74', 'Quelles décisions cette semaine ?', 'Quelles décisions ont été prises ?'],
  ['Actions', '<path d="M4 6h2M4 12h2M4 18h2M10 6h10M10 12h10M10 18h10"/>', '234 88 12', 'Quelles actions restent à faire ?', 'Qui fait quoi, et pour quand ?'],
  ['Rédiger un mail', '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m4 7 8 6 8-6"/>', '37 99 235', 'Rédige un mail qui récapitule les décisions et les actions', 'Rédige un mail de compte rendu de cette réunion'],
  ['Me questionner', '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.4a2.6 2.6 0 1 1 3.8 2.3c-.9.5-1.3 1-1.3 1.9M12 16.8h.01"/>', '219 39 119', 'Questionne-moi sur ces réunions', 'Questionne-moi sur cette réunion'],
  ['Résumer', '<path d="M6 3h9l4 4v14H6z"/><path d="M9 11h7M9 15h7"/>', '124 58 237', 'Résume mes dernières réunions', 'Résume cette réunion'],
  ['Retrouver', '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>', '8 145 178', '', ''], // on écrit ce qu'on cherche
];
const STEP = 360 / IDEAS.length;

/** Une bulle. `doc` : réunion ouverte (la question porte sur elle), sinon null. */
function satHtml([label, d, c, all, one], i, doc) {
  const act = all ? `data-q="${esc(doc ? one : all)}"${doc ? ` data-on-doc="${esc(doc)}"` : ''}` : 'data-find';
  return `<button type="button" class="ao-sat" style="--c:${c};--i:${i}" ${act}><i>${ico(d)}</i><span>${label}</span></button>`;
}

/** Accueil. `logo` : logo de l'IA choisie (HTML) ; `born` : les bulles sortent de la sphère. */
export const orbHtml = (logo, doc, born) => `<div class="chat-hello ao${born ? ' born' : ''}">
    <div class="ao-orb" role="group" aria-label="Idées de questions"><span class="ao-ring"></span><span class="ao-ring in"></span><span class="ao-ball">${logo}</span>${IDEAS.map((x, i) => satHtml(x, i, doc)).join('')}</div>
    <p class="ao-t">Que veux-tu savoir ?</p><p class="ao-s">Touche une bulle ou écris ta question.</p></div>`;

const WAVE = Array.from({ length: 22 }, (_, i) => 6 + Math.round(18 * Math.abs(Math.sin(i * 1.35) * Math.cos(i * 0.4))))
  .map((h, i) => `<u style="height:${h}px;--i:${i}"></u>`).join('');
/** En tête d'une réponse : la même sphère en petit, et une onde qui s'anime pendant que l'IA travaille. */
export const orbHead = (logo) => `<div class="ao-head"><span class="ao-ball">${logo}</span><span class="ao-wave" aria-hidden="true">${WAVE}</span></div>`;

const angle = (e, r) => (Math.atan2(e.clientY - r.top - r.height / 2, e.clientX - r.left - r.width / 2) * 180) / Math.PI;

/** Glisser sur la sphère fait tourner l'anneau ; au lâcher, il se cale sur la place la plus proche. */
export function bindOrb(chat, input) {
  let g = null, dragged = false;
  chat.addEventListener('pointerdown', (e) => {
    dragged = false;
    const orb = e.button === 0 && e.target.closest('.ao-orb');
    if (!orb) return;
    const turn = parseFloat(orb.style.getPropertyValue('--ao-turn')) || 0;
    g = { orb, r: orb.getBoundingClientRect(), id: e.pointerId, x: e.clientX, y: e.clientY, at: 0, turn, on: false };
  });
  chat.addEventListener('pointermove', (e) => {
    if (!g || e.pointerId !== g.id) return;
    if (!g.on) {
      if (Math.hypot(e.clientX - g.x, e.clientY - g.y) < 7) return;
      g.on = dragged = true;
      g.at = angle(e, g.r);
      g.orb.classList.add('drag');
      g.orb.setPointerCapture(e.pointerId);
    }
    const a = angle(e, g.r);
    g.turn += ((a - g.at + 540) % 360) - 180; // par le plus court chemin
    g.at = a;
    g.orb.style.setProperty('--ao-turn', `${g.turn.toFixed(2)}deg`);
  });
  const end = (e) => {
    if (!g || e.pointerId !== g.id) return;
    if (g.on) {
      g.orb.classList.remove('drag');
      g.orb.style.setProperty('--ao-turn', `${Math.round(g.turn / STEP) * STEP}deg`);
    }
    g = null;
  };
  chat.addEventListener('pointerup', end);
  chat.addEventListener('pointercancel', end);
  chat.addEventListener('click', (e) => {
    // Fin d'un glisser : ce n'est pas un clic sur la bulle
    if (dragged) {
      dragged = false;
      e.stopImmediatePropagation();
      e.preventDefault();
      return;
    }
    if (!e.target.closest('[data-find]')) return;
    const usual = input.placeholder;
    input.placeholder = 'Que veux-tu retrouver ?';
    input.addEventListener('blur', () => { input.placeholder = usual; }, { once: true });
    input.focus();
  }, true);
}
