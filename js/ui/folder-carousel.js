// Mes projets (ordinateur) : les dossiers en carrousel, comme la page Modèles. Le dossier au centre choisit les
// réunions affichées dessous, en frise qui défile de côté. Sur téléphone (et dans Historique), la colonne des dossiers
// et la liste restent à leur place.

import { Folders } from '../cloud.js';
import { NO_FOLDER_COLOR, dayLabel, folderColor, meetingPeople } from '../projects.js';
import { deleteFolder, newFolder, renameFolder } from './account.js';
import { createCarousel } from './carousel.js';
import { $, esc, fmtHours, state } from './core.js';
import { openActionCount, renderHistory } from './history.js';
import { ink } from './pages.js';

const ICO = {
  all: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M3 9h18"/></svg>',
  folder: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
  todo: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 11l3 3 8-8"/><path d="M20 12v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h9"/></svg>',
  chev: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>',
};
/** Au-delà, des points ne tiendraient plus sous le carrousel : « 3 / 15 » à la place. */
const MAX_DOTS = 14;

let car = null;
let shown = ''; // cartes affichées (pour ne pas les refaire si rien n'a changé)

const s = (n) => (n > 1 ? 's' : '');
/** « hier », « samedi », « aujourd’hui », « 8 déc. » */
function when(ts) {
  const d = new Date(); d.setHours(0, 0, 0, 0);
  if (ts >= d.getTime()) return 'aujourd’hui';
  const l = dayLabel(ts);
  return /^\p{Lu}\p{Ll}/u.test(l) ? l[0].toLowerCase() + l.slice(1) : l;
}

/** Un dossier (ou « Tous les projets », « Sans dossier ») et ses réunions. */
function folderCard({ id, name, color, ico, docs, tools }) {
  const n = docs.length;
  const last = docs.reduce((a, d) => (!a || d.createdAt > a.createdAt ? d : a), null);
  const acts = docs.reduce((a, d) => a + openActionCount(d), 0);
  const people = meetingPeople(docs).length;
  const secs = docs.reduce((a, d) => a + (d.durationS || 0), 0);
  const style = color ? ` style="--c:${color};--kb:${ink(color)}"` : '';
  return `<section class="glass mcar-card pc-card${color ? ' tinted' : ''}" data-fid="${esc(id)}" data-group="d" data-name="${esc(name)}" role="group" aria-roledescription="diapositive" aria-label="${esc(name)}"${style}>
    ${acts ? `<div class="mcar-badges"><span class="mcar-cur pc-todo">${ICO.todo}${acts} à faire</span></div>` : ''}
    <span class="mcar-logo mc-ico${color ? ' brand' : ''}">${ico}</span>
    <h3>${esc(name)}</h3>
    <small class="mcar-sub">${last ? `Dernière réunion : ${when(last.createdAt)}` : 'Aucune réunion pour l’instant'}</small>
    <p class="pc-last">${last ? esc(last.title) : ''}</p>
    <div class="pc-stats">
      <div><b>${n}</b><small>réunion${s(n)}</small></div>
      <div><b>${secs ? fmtHours(secs) : '0'}</b><small>d’audio</small></div>
      <div><b>${people || '–'}</b><small>personne${s(people)}</small></div>
    </div>
    <div class="mcar-act">
      <button class="btn primary mcar-go" type="button" data-pc-list${n ? '' : ' disabled'}>${n ? (n > 1 ? `Voir les ${n} réunions` : 'Voir la réunion') : 'Dossier vide'}${n ? ICO.chev : ''}</button>
      ${tools ? '<div class="pc-tools"><button class="link-btn" type="button" data-pc-rename>Renommer</button><button class="link-btn danger" type="button" data-pc-delete>Supprimer le dossier</button></div>' : ''}
      ${id === 'all' ? '<div class="pc-store"></div>' : ''}
    </div>
  </section>`;
}

/** Position affichée quand il y a trop de dossiers pour des points. */
function showPos(box) {
  const pos = box.querySelector('.pc-pos');
  if (pos && car) pos.textContent = `${car.index() + 1} / ${box.querySelectorAll('.mcar-stage > .mcar-card').length}`;
}

/**
 * Cartes des dossiers (réunions de l'utilisateur, avant le filtre du dossier choisi) et titre de la liste.
 * Refaites seulement si quelque chose a changé ; le dossier choisi (state.folder) vient au centre.
 */
export function renderFolderCarousel(items) {
  const box = $('#proj-car');
  if (!box) return;
  const fs = Folders.list();
  box.hidden = !items.length && !fs.length;
  const inFolder = (id) => items.filter((it) => (id === 'none' ? !Folders.get(it.folderId) : it.folderId === id));
  const none = fs.length ? inFolder('none') : [];
  const list = [
    { id: 'all', name: 'Tous les projets', color: '', ico: ICO.all, docs: items },
    ...fs.map((f) => ({ id: f.id, name: f.name, color: folderColor(f.id, Folders.raw()), ico: ICO.folder, docs: inFolder(f.id), tools: true })),
    ...(none.length || state.folder === 'none' ? [{ id: 'none', name: 'Sans dossier', color: NO_FOLDER_COLOR, ico: ICO.folder, docs: none }] : []),
  ];
  let at = list.findIndex((c) => c.id === state.folder);
  if (at < 0) { state.folder = 'all'; at = 0; }
  // Titre de la liste : le dossier au centre, à sa couleur
  const cur = list[at];
  const title = $('#proj-list-title');
  if (title) title.innerHTML = `<i style="--c:${cur.color || 'var(--accent-rgb)'}">${cur.id === 'all' ? ICO.all : ICO.folder}</i><span>${cur.id === 'all' ? 'Toutes les réunions' : `Réunions · ${esc(cur.name)}`}</span><em>${cur.docs.length}</em><hr />`;

  const dots = list.length <= MAX_DOTS
    ? list.map((c, i) => `<button class="mcar-dot" type="button" data-go="${i}" aria-label="${esc(c.name)}"></button>`).join('')
    : '<span class="pc-pos" aria-hidden="true"></span>';
  const html = `<div class="mcar" role="region" aria-roledescription="carrousel" aria-label="Dossiers" tabindex="0">
      <div class="mcar-stage">${list.map(folderCard).join('')}</div>
      <div class="mcar-nav pc-nav">
        <button class="mcar-arrow prev glass-btn" type="button" aria-label="Dossier précédent"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg></button>
        <div class="mcar-dots"><span class="mcar-grp on" data-grp="d"><span class="mcar-glabel">Dossiers</span>${dots}</span><button class="pc-new glass-btn" type="button" data-folder-new><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>Nouveau dossier</button></div>
        <button class="mcar-arrow next glass-btn" type="button" aria-label="Dossier suivant"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg></button>
      </div>
      <p class="mcar-live sr-only" aria-live="polite"></p>
    </div>`;
  if (!car) {
    car = createCarousel(box, {
      navKey: 'projects',
      // Un autre dossier au centre : ses réunions dessous
      onSettle: (i, card) => { showPos(box); if (card && card.dataset.fid !== state.folder) { state.folder = card.dataset.fid; renderHistory(); } },
    });
    bindFolderCarousel(box);
    bindFrise();
  }
  if (html !== shown) { shown = html; box.innerHTML = html; car.mount(at); }
  else if (car.index() !== at) car.mount(at);
  showPos(box);
}

function bindFolderCarousel(box) {
  box.addEventListener('click', (e) => {
    const card = e.target.closest('.mcar-card.is-center');
    if (e.target.closest('[data-folder-new]')) return newFolder();
    if (!card) return;
    if (e.target.closest('[data-pc-rename]')) return renameFolder(card.dataset.fid);
    if (e.target.closest('[data-pc-delete]')) return deleteFolder(card.dataset.fid);
    if (e.target.closest('[data-pc-list]')) {
      const smooth = !matchMedia('(prefers-reduced-motion: reduce)').matches;
      $('#proj-list-title')?.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' });
      // (frise : retour à la réunion la plus récente)
      const list = $('#hist-list');
      if (list && isFrise(list)) list.scrollTo({ left: 0, behavior: smooth ? 'smooth' : 'auto' });
    }
  });
}

/** La liste des réunions est en frise (ordinateur, styles.css) : elle défile de côté. */
const isFrise = (list) => getComputedStyle(list).overflowX === 'auto';

/** Fondus de la frise : à gauche dès qu'on l'a fait défiler, à droite tant qu'il reste des réunions de ce côté. */
export function friseFade(list = $('#hist-list')) {
  if (!list) return;
  const on = isFrise(list);
  list.classList.toggle('left', on && list.scrollLeft > 2);
  list.classList.toggle('right', on && list.scrollLeft + list.clientWidth < list.scrollWidth - 2);
}

/**
 * La molette fait défiler la frise de côté, en douceur ; arrivée au bout, elle rend la main à la page. Le pavé tactile
 * (geste de côté) garde son défilement normal. Fondus mis à jour au défilement, au redimensionnement et à chaque
 * nouvelle liste.
 */
function bindFrise() {
  const list = $('#hist-list');
  if (!list) return;
  let to = null, raf = 0, mine = 0;
  const step = () => {
    const was = list.scrollLeft;
    // (autre chose l'a fait défiler entre-temps : clavier, pavé, « Voir les réunions »… on la laisse là)
    if (Math.abs(was - mine) > 1) { to = null; raf = 0; return; }
    const d = to - was;
    list.scrollLeft = was + Math.sign(d) * Math.max(1, Math.abs(d) * 0.2);
    mine = list.scrollLeft;
    // (arrivé, ou bloqué au bord : l'animation s'arrête, rien ne tourne au repos)
    if (Math.abs(to - mine) <= 1 || mine === was) { list.scrollLeft = mine = to; to = null; raf = 0; return; }
    raf = requestAnimationFrame(step);
  };
  list.addEventListener('wheel', (e) => {
    if (e.ctrlKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY) || !isFrise(list)) return;
    const max = list.scrollWidth - list.clientWidth;
    const from = to ?? list.scrollLeft;
    const dy = e.deltaY * (e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? list.clientWidth : 1);
    if (max <= 0 || (dy > 0 && from >= max - 1) || (dy < 0 && from <= 1)) return;
    e.preventDefault();
    to = Math.max(0, Math.min(max, from + dy));
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { list.scrollLeft = to; to = null; return; }
    if (!raf) { mine = list.scrollLeft; raf = requestAnimationFrame(step); }
  }, { passive: false });
  list.addEventListener('scroll', () => friseFade(list), { passive: true });
  addEventListener('resize', () => friseFade(list), { passive: true });
  new MutationObserver(() => friseFade(list)).observe(list, { childList: true });
}
