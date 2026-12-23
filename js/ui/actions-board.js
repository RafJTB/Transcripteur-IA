// Page « Suivi des actions » : toutes les actions de toutes les réunions, à cocher, filtrer et copier.

import { emptyState } from './empty.js';
import { History } from '../history.js';
import { Folders } from '../cloud.js';
import { actionPeople, actionsToText, collectActions, countActions, filterActions, groupActions, sortActions } from '../actionboard.js';
import { extractActions } from '../actions.js';
import { createCarousel } from './carousel.js';
import { folderColor } from '../projects.js';
import { $, $$, esc, initials, lsGet, lsSet, state, toast, writeClipboard } from './core.js';
import { openDoc } from './history.js';
import { myDocs, persist } from './transcription.js';
import { segmentIndexAt, showPassage } from './doc.js';

const PALETTE = ['#818cf8', '#34d399', '#f59e0b', '#f472b6', '#38bdf8', '#a78bfa', '#fb7185', '#2dd4bf'];
export const colorOf = (name) => { let h = 0; for (const c of String(name)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return PALETTE[h % PALETTE.length]; };
export const fmtDay = (t) => new Date(t).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });

export const ICON = {
  todo: '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="4"/></svg>',
  overdue: '<svg viewBox="0 0 24 24"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2M9 2h6"/></svg>',
  soon: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
  done: '<svg viewBox="0 0 24 24"><path d="M9 11l3 3 8-8"/><path d="M20 12v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h9"/></svg>',
  check: '<svg viewBox="0 0 24 24"><path d="m5 12 5 5 9-10"/></svg>',
  open: '<svg viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg>',
};

// Filtres retenus d'une visite à l'autre
const f = (() => {
  try { return { status: 'todo', who: null, folder: null, q: '', by: 'due', ...JSON.parse(lsGet('actions.filters', '{}')) }; } catch { return { status: 'todo', who: null, folder: null, q: '', by: 'due' }; }
})();
const saveFilters = () => lsSet('actions.filters', JSON.stringify({ status: f.status, who: f.who, folder: f.folder, by: f.by }));

let all = [];

// Ordinateur (sous l'en-tête) : les 4 compteurs deviennent un carrousel, comme les dossiers de Mes projets, et les
// personnes concernées par la carte du centre en sortent, en cartes rangées dessous ; une personne choisie : ses actions
// dans le panneau en verre du bas (vide sinon), à cocher. Sur téléphone, les 4 tuiles et la liste restent.
const CARDS = [
  { st: 'todo', label: 'À faire', tone: 'violet', c: '', none: 'Tout est fait. 👏' },
  { st: 'overdue', label: 'En retard', tone: 'red', c: '244 63 94', none: 'Aucune action en retard. 👏' },
  { st: 'soon', label: 'Cette semaine', tone: 'amber', c: '245 158 11', none: 'Rien de prévu cette semaine.' },
  { st: 'done', label: 'Faites', tone: 'green', c: '16 185 129', none: 'Aucune action cochée pour l’instant.' },
];
const ARROW = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
const s = (n) => (n > 1 ? 's' : '');
const MAX_WHO = 6; // cartes de personnes au plus (la dernière devient « +N autres » s'il y en a plus)
let car = null;
let carHtml = ''; // cartes affichées (pour ne pas les refaire si rien n'a changé)
let whoHtml = '';
// Personne choisie sous le carrousel : son nom, '' (sans responsable), MORE (celles de « +N autres ») ou null (tout le monde)
const MORE = '\n+';
let sel = null;
let restNames = new Set(); // les personnes regroupées dans « +N autres »
let glassKey = ''; // état et personne affichés dans le panneau (pour n'animer qu'au changement)
const sets = () => ({ todo: all.filter((x) => !x.done), overdue: all.filter((x) => x.overdue), soon: all.filter((x) => x.soon), done: all.filter((x) => x.done) });

/** Action qui ne se comprend pas seule : la phrase dite juste avant, sous l'action. */
export const aboutHtml = (x) => (x.about ? `<small class="ab-ctx" title="${esc(x.about)}"><b>Juste avant :</b> «\u00a0${esc(x.about)}\u00a0»</small>` : '');

/** Une carte : l'icône, le nombre et l'état (et, sur « À faire », combien sont en retard). */
function statusCard({ st, label, tone, c }, n, cnt) {
  return `<section class="glass mcar-card ab-scard t-${tone}${c ? ' tinted' : ''}" data-st="${st}" data-group="s" data-name="${label}" role="group" aria-roledescription="diapositive" aria-label="${label}"${c ? ` style="--c:${c}"` : ''}>
    ${st === 'todo' && cnt.overdue ? `<div class="mcar-badges"><span class="mcar-cur ab-late">${ICON.overdue}${cnt.overdue} en retard</span></div>` : ''}
    <div class="ab-face"><span class="mcar-logo ab-ic">${ICON[st]}</span><div class="ab-num"><b>${n}</b><h3>${label}</h3></div></div>
  </section>`;
}

/** Les personnes des actions d'un état, de la plus chargée à la moins chargée (« sans responsable » à la fin). */
function whoOf(items) {
  const m = new Map();
  for (const x of items) m.set(x.who || '', (m.get(x.who || '') || 0) + 1);
  return [...m].sort((a, b) => (!a[0]) - (!b[0]) || b[1] - a[1] || a[0].localeCompare(b[0], 'fr'));
}

/**
 * Sous le carrousel : une carte par personne concernée par la carte du centre. deal : elles en sortent une à une
 * (arrivée sur la page, autre carte au centre) ; sinon, elles ne sont refaites que si elles ont changé.
 */
function renderWho(deal = false) {
  const row = $('#ab-car .ab-deck');
  if (!row) return;
  const k = CARDS.find((x) => x.st === f.status) || CARDS[0];
  const ppl = whoOf(sets()[k.st]);
  const shown = ppl.length > MAX_WHO ? ppl.slice(0, MAX_WHO - 1) : ppl;
  const rest = ppl.slice(shown.length);
  const n = shown.length + (rest.length ? 1 : 0);
  restNames = new Set(rest.map((p) => p[0]));
  // (la personne choisie n'a plus d'actions ici : plus de choix)
  if (sel === MORE ? !rest.length : sel != null && !shown.some((p) => p[0] === sel)) sel = null;
  const card = (i, a, ini, name, cnt, attr, cls = '') => `<button type="button" class="ab-pc${cls}" ${attr} aria-pressed="false" style="--i:${i};--a:${a}"><span><i${cls === ' more' ? '' : ' aria-hidden="true"'}>${ini}</i><b title="${name}">${name}</b></span><small>${cnt} action${s(cnt)}</small></button>`;
  const html = ppl.length
    ? `<div role="group" style="--m:${(n - 1) / 2}" aria-label="Personnes concernées : ${k.label}">${shown.map(([name, cnt], i) => (name
      ? card(i, colorOf(name), esc(initials(name).slice(0, 2)), esc(name), cnt, `data-who="${esc(name)}"`)
      : card(i, '#94a3b8', '?', 'Sans responsable', cnt, 'data-who=""', ' none'))).join('')}${rest.length
      ? card(shown.length, '#64748b', `+${rest.length}`, `autre${s(rest.length)}`, rest.reduce((t, p) => t + p[1], 0), 'data-more', ' more') : ''}</div>`
    : `<p class="ab-deck-none">${k.none}</p>`;
  if (html !== whoHtml || deal) {
    whoHtml = html;
    row.classList.remove('deal');
    row.innerHTML = html;
    if (deal) { void row.offsetWidth; row.classList.add('deal'); } // (l'animation repart de zéro)
  }
  markWho();
}

/** La carte de la personne choisie (soulevée, les autres en retrait), sans refaire les cartes (le clavier y reste). */
function markWho() {
  $$('#ab-car .ab-pc').forEach((b) => {
    const on = sel != null && (b.dataset.more != null ? sel === MORE : b.dataset.who === sel);
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
  });
}

const DONE_LBL = { todo: 'à faire', overdue: 'en retard', soon: 'pour cette semaine', done: 'faite' };

/**
 * Le panneau en verre sous le carrousel : les actions de la personne choisie, dans l'état du centre (celles de tout le
 * monde si personne n'est choisi, avec le nom sur chaque carte). Elles arrivent en cascade quand la personne ou l'état changent ; sinon (une action cochée), sans bouger.
 */
function renderGlass() {
  const box = $('#ab-glass');
  if (!box) return;
  const k = CARDS.find((x) => x.st === f.status) || CARDS[0];
  const all = sel == null, named = all || sel === MORE; // (plusieurs personnes : le nom sur chaque carte)
  const key = `${k.st}|${all ? '*' : sel}`;
  const items = sortActions(sets()[k.st].filter((x) => (all || (sel === MORE ? restNames.has(x.who || '') : (x.who || '') === sel))));
  const n = items.length, late = items.filter((x) => x.overdue).length;
  const [ini, name, a] = all ? ['∗', 'Tout le monde', '#6366f1'] : sel === MORE ? [`+${restNames.size}`, `${restNames.size} autres personnes`, '#64748b']
    : sel ? [esc(initials(sel).slice(0, 2)), esc(sel), colorOf(sel)] : ['?', 'Sans responsable', '#94a3b8'];
  const allF = Folders.raw();
  const day = (t) => new Date(t).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
  let i = 1;
  const tile = (x) => {
    const when = x.date != null ? fmtDay(x.date) : x.due || '';
    const lbl = x.done ? 'Marquer à faire' : 'Marquer comme faite';
    return `<article class="ab-tile${x.done ? ' done' : ''}" style="--k:${Math.min(i++, 12)}" data-doc="${esc(x.docId)}" data-key="${esc(x.key)}">
      <header>${when ? `<span class="ab-due${x.overdue ? ' late' : x.soon ? ' soon' : ''}">${ICON.soon}${esc(when)}</span>` : '<span></span>'}<button type="button" class="ab-tile-chk" data-ab-done aria-pressed="${x.done}" aria-label="${lbl}" title="${lbl}">${ICON.check}</button></header>
      <p>${esc(x.text)}</p>${aboutHtml(x)}
      ${named ? `<span class="ab-tile-who"><i style="--a:${x.who ? colorOf(x.who) : '#94a3b8'}" aria-hidden="true">${x.who ? esc(initials(x.who).slice(0, 2)) : '?'}</i>${x.who ? esc(x.who) : 'Sans responsable'}</span>` : ''}
      <button type="button" class="ab-tile-doc" data-ab-open title="Ouvrir la réunion" style="--fc:${folderColor(x.folderId, allF)}"><i></i><span>${esc(x.docTitle)} · ${day(x.meetingAt)}</span></button>
    </article>`;
  };
  const had = box.contains(document.activeElement) ? [...box.querySelectorAll('[data-ab-done]')].indexOf(document.activeElement) : -2;
  // Même personne, même état (une action cochée) : les cartes restent où on les avait fait défiler
  const top = key === glassKey ? box.querySelector('.ab-tiles')?.scrollTop || 0 : 0;
  box.classList.remove('in');
  box.innerHTML = `<div class="ab-glass-head" style="--k:0"><i class="ab-glass-av" style="--a:${a}" aria-hidden="true">${ini}</i><div><h3>${name}</h3><small>${n} action${s(n)} ${DONE_LBL[k.st]}${k.st === 'done' ? s(n) : ''}${late && k.st !== 'overdue' ? ` · <em>${late} en retard</em>` : ''}</small></div></div>
    <div class="ab-tiles">${items.map(tile).join('')}</div>`;
  if (top) box.querySelector('.ab-tiles').scrollTop = top;
  glassFade(box.querySelector('.ab-tiles'));
  if (key !== glassKey) { glassKey = key; void box.offsetWidth; box.classList.add('in'); }
  // Une action cochée au clavier : le clavier passe à la suivante (ou reste dans le panneau)
  if (had > -2) (box.querySelectorAll('[data-ab-done]')[Math.max(0, had)] || box).focus({ preventScroll: true });
}

/** Fondus du panneau : en haut dès qu'on a fait défiler les actions, en bas tant qu'il en reste dessous. */
function glassFade(t) {
  if (!t) return;
  t.classList.toggle('up', t.scrollTop > 2);
  t.classList.toggle('down', t.scrollTop + t.clientHeight < t.scrollHeight - 2);
}

/** Le carrousel (refait seulement si quelque chose a changé ; l'état choisi vient au centre) et ses personnes. */
function renderStatusCarousel(cnt, deal) {
  const box = $('#ab-car');
  if (!box) return;
  box.hidden = !all.length;
  const at = Math.max(0, CARDS.findIndex((k) => k.st === f.status));
  const by = sets();
  const html = `<div class="mcar" role="region" aria-roledescription="carrousel" aria-label="Actions par état" tabindex="0">
      <div class="mcar-stage">${CARDS.map((k) => statusCard(k, by[k.st].length, cnt)).join('')}</div>
      <div class="ab-deck"></div>
      <div class="mcar-nav pc-nav">
        <button class="mcar-arrow prev glass-btn" type="button" aria-label="État précédent">${ARROW('m15 6-6 6 6 6')}</button>
        <div class="mcar-dots"><span class="mcar-grp on" data-grp="s"><span class="mcar-glabel">Actions</span>${CARDS.map((k, i) => `<button class="mcar-dot" type="button" data-go="${i}" aria-label="${k.label}"></button>`).join('')}</span></div>
        <button class="mcar-arrow next glass-btn" type="button" aria-label="État suivant">${ARROW('m9 6 6 6-6 6')}</button>
      </div>
      <p class="mcar-live sr-only" aria-live="polite"></p>
    </div>`;
  if (!car) {
    // Une autre carte au centre : ses personnes en sortent (et, sur téléphone, ses actions dans la liste)
    car = createCarousel(box, { navKey: 'actions', onSettle: (i, card) => { if (card && card.dataset.st !== f.status) { f.status = card.dataset.st; saveFilters(); renderActionBoard({ deal: true }); } } });
  }
  if (html !== carHtml) { carHtml = html; whoHtml = ''; box.innerHTML = html; car.mount(at); }
  else if (car.index() !== at) car.mount(at);
  if (!box.hidden) renderWho(deal);
  renderGlass();
}

/** Pastille du menu : nombre d'actions en retard. */
export function renderActionBadge(items = all) {
  const n = countActions(items).overdue;
  $$('#nav [data-nav="actions"]').forEach((b) => { b.classList.toggle('has-late', n > 0); b.dataset.late = n > 99 ? '99+' : String(n); });
}

/** deal : les cartes des personnes sortent de la carte du centre (arrivée sur la page, autre carte au centre). */
export async function renderActionBoard({ deal = false } = {}) {
  const list = $('#ab-list');
  if (!list) return;
  all = collectActions(await myDocs());
  list.removeAttribute('aria-busy');
  renderActionBadge();
  const c = countActions(all);
  const tiles = [['todo', 'À faire', c.todo, 'violet'], ['overdue', 'En retard', c.overdue, 'red'], ['soon', 'Cette semaine', c.soon, 'amber'], ['done', 'Faites', c.done, 'green']];
  $('#ab-stats').innerHTML = tiles.map(([k, label, n, tone]) => `<button type="button" class="ab-stat t-${tone}${f.status === k ? ' on' : ''}" data-ab-status="${k}" aria-pressed="${f.status === k}"><span class="ab-ic">${ICON[k]}</span><span><b>${n}</b><small>${label}</small></span></button>`).join('');

  // Responsables
  const people = actionPeople(all);
  if (f.who != null && !people.some((p) => p.name === f.who)) f.who = null;
  $('#ab-people').innerHTML = `<button type="button" class="ab-person${f.who == null ? ' on' : ''}" data-ab-who="*"><span class="av all">∗</span>Tout le monde</button>`
    + people.map((p) => `<button type="button" class="ab-person${f.who === p.name ? ' on' : ''}" data-ab-who="${esc(p.name)}" title="${p.todo} à faire${p.overdue ? ` · ${p.overdue} en retard` : ''}"><span class="av" style="--c:${p.name ? colorOf(p.name) : '#94a3b8'}">${p.name ? esc(initials(p.name).slice(0, 2)) : '?'}</span>${p.name ? esc(p.name) : 'Sans responsable'}<small>${p.todo}</small>${p.overdue ? '<i class="late" aria-label="en retard"></i>' : ''}</button>`).join('');

  // Dossiers
  const folders = Folders.list();
  if (f.folder && f.folder !== 'none' && !folders.some((x) => x.id === f.folder)) f.folder = null;
  $('#ab-folder').innerHTML = `<option value="">Tous les dossiers</option>${folders.map((x) => `<option value="${esc(x.id)}"${f.folder === x.id ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}<option value="none"${f.folder === 'none' ? ' selected' : ''}>Sans dossier</option>`;
  $$('#ab-by [data-ab-by]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.abBy === f.by)));

  const shown = filterActions(all, f);
  renderStatusCarousel(c, deal);
  $('#ab-copy').disabled = !shown.length;
  if (!all.length) {
    list.innerHTML = emptyState({ art: 'actions', title: 'Aucune action pour l’instant', text: 'Les actions sont relevées automatiquement dans tes réunions : « Julie, tu peux… », « je m’en occupe », « pour vendredi »…' });
    return;
  }
  if (!shown.length) {
    list.innerHTML = f.status === 'overdue'
      ? emptyState({ art: 'actions', title: 'Aucune action en retard', text: 'Tout est dans les temps. 👏', small: true })
      : emptyState({ art: 'search', title: f.status === 'done' ? 'Aucune action faite' : 'Rien à afficher', text: 'Change de filtre pour voir d’autres actions.', small: true });
    return;
  }
  const allF = Folders.raw();
  list.innerHTML = groupActions(shown, f.by).map((g) => `<div class="ab-group ${g.tone}"><span>${esc(g.label)}</span><em>${g.items.length}</em><hr /></div>`
    + g.items.map((x) => {
      const fc = folderColor(x.folderId, allF);
      const when = x.date != null ? fmtDay(x.date) : x.due ? x.due : '';
      return `<article class="ab-row${x.done ? ' done' : ''}${x.overdue ? ' late' : ''}" style="--fc:${fc}" data-doc="${esc(x.docId)}" data-key="${esc(x.key)}">
        <button type="button" class="ab-check" data-ab-done aria-pressed="${x.done}" aria-label="${x.done ? 'Marquer à faire' : 'Marquer comme faite'}" title="${x.done ? 'Marquer à faire' : 'Marquer comme faite'}">${ICON.check}</button>
        <span class="ab-txt"><b>${esc(x.text)}</b>${aboutHtml(x)}
          <span class="ab-meta">${x.who ? `<span class="ab-who"><i style="--c:${colorOf(x.who)}">${esc(initials(x.who).slice(0, 2))}</i>${esc(x.who)}</span>` : '<span class="ab-who none">Sans responsable</span>'}${when ? `<span class="ab-due${x.overdue ? ' late' : x.soon ? ' soon' : ''}">${ICON.soon}${esc(when)}</span>` : ''}</span></span>
        <button type="button" class="ab-doc" data-ab-open title="Ouvrir la réunion"><i></i><span>${esc(x.docTitle)}<small>${esc(new Date(x.meetingAt).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }))}</small></span>${ICON.open}</button>
      </article>`;
    }).join('')).join('');
}

/** Coche ou décoche une action ; later : la page se met à jour un peu après (le temps de voir la coche) ; quiet : sans message. */
export async function toggleDone(docId, key, later = 0, quiet = false) {
  const d = await History.get(docId).catch(() => null);
  if (!d) return;
  // (une action réunie de plusieurs phrases : cochée si l'une l'était, décochée partout)
  const x = extractActions(d.segments || [], { speakers: d.speakers || [], meetingTime: d.createdAt }).find((a) => a.key === key);
  const keys = [key, ...(x?.also || [])];
  const done = keys.some((k) => d.actionState?.[k] === 'done');
  d.actionState = { ...(d.actionState || {}) };
  if (done) keys.forEach((k) => { if (d.actionState[k] === 'done') delete d.actionState[k]; });
  else d.actionState[key] = 'done';
  await persist(d);
  // Réunion ouverte : elle reflète le changement
  if (state.doc?.id === docId) state.doc.actionState = d.actionState;
  if (!done && !quiet) toast('Action faite.', 'ok', 1800);
  if (later) setTimeout(renderActionBoard, later);
  else renderActionBoard();
}

const startOf = (docId, key) => all.find((a) => a.docId === docId && a.key === key)?.start;
/** Ouvre la réunion d'une action, au passage où elle a été dite. */
export function openPassage(d, start) {
  openDoc(d);
  if (state.page === 'doc') showPassage(segmentIndexAt(start));
}

export function bindActionBoard() {
  if (!$('#ab-list')) return;
  $('#ab-stats').addEventListener('click', (e) => {
    const b = e.target.closest('[data-ab-status]');
    if (!b) return;
    f.status = f.status === b.dataset.abStatus && b.dataset.abStatus !== 'todo' ? 'todo' : b.dataset.abStatus;
    saveFilters();
    renderActionBoard();
  });
  // Une personne sous le carrousel : ses actions dans le panneau ; la même, recliquée : retour à tout le monde
  $('#ab-car')?.addEventListener('click', (e) => {
    const b = e.target.closest('.ab-pc');
    if (!b) return;
    const who = b.dataset.more != null ? MORE : b.dataset.who;
    sel = sel === who ? null : who;
    markWho();
    renderGlass();
  });
  // (le défilement ne remonte pas : écouté à la descente, pour les cartes refaites à chaque fois)
  $('#ab-glass')?.addEventListener('scroll', (e) => { if (e.target.classList?.contains('ab-tiles')) glassFade(e.target); }, { capture: true, passive: true });
  addEventListener('resize', () => glassFade($('#ab-glass .ab-tiles')), { passive: true }); // (fenêtre agrandie : plus rien dessous)
  $('#ab-glass')?.addEventListener('click', async (e) => {
    const t = e.target.closest('.ab-tile');
    if (!t) return;
    const chk = e.target.closest('[data-ab-done]');
    if (chk) {
      const on = !t.classList.contains('done');
      t.classList.toggle('done', on);
      chk.setAttribute('aria-pressed', String(on));
      return toggleDone(t.dataset.doc, t.dataset.key, 650);
    }
    if (e.target.closest('[data-ab-open]')) {
      const d = await History.get(t.dataset.doc).catch(() => null);
      if (!d) return;
      openPassage(d, startOf(d.id, t.dataset.key));
    }
  });
  $('#ab-people').addEventListener('click', (e) => {
    const b = e.target.closest('[data-ab-who]');
    if (!b) return;
    f.who = b.dataset.abWho === '*' ? null : b.dataset.abWho;
    saveFilters();
    renderActionBoard();
  });
  $('#ab-folder').onchange = (e) => { f.folder = e.target.value || null; saveFilters(); renderActionBoard(); };
  $('#ab-by').addEventListener('click', (e) => {
    const b = e.target.closest('[data-ab-by]');
    if (!b) return;
    f.by = b.dataset.abBy;
    saveFilters();
    renderActionBoard();
  });
  let t = 0;
  $('#ab-q').addEventListener('input', (e) => { f.q = e.target.value; clearTimeout(t); t = setTimeout(renderActionBoard, 150); });
  $('#ab-list').addEventListener('click', async (e) => {
    const row = e.target.closest('.ab-row');
    if (!row) return;
    if (e.target.closest('[data-ab-done]')) return toggleDone(row.dataset.doc, row.dataset.key);
    if (e.target.closest('[data-ab-open]')) {
      const d = await History.get(row.dataset.doc).catch(() => null);
      if (!d) return;
      openPassage(d, startOf(d.id, row.dataset.key));
    }
  });
  $('#ab-copy').onclick = async () => {
    const txt = actionsToText(filterActions(all, f));
    const ok = await writeClipboard(txt);
    toast(ok ? 'Liste copiée : colle-la dans un mail ou sur Teams.' : 'Copie refusée par le navigateur.', ok ? 'ok' : 'warn', 3500);
  };
  // Pastille du menu dès le démarrage
  myDocs().then((docs) => renderActionBadge(collectActions(docs))).catch(() => {});
}
