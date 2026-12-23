// Onglet « Annonces » : la dernière annonce en grand, les autres en cartes (un clic en fait passer une en grand).
// Les personnes autorisées à publier écrivent directement dans la grande carte : ce qu'elles voient est ce qui paraîtra.
// Données et droits : js/news.js ; règles de la base : supabase/schema.sql.

import { $, $$, esc, state, store, toast } from './core.js';
import { emptyState } from './empty.js';
import { calm } from './motion.js';
import { messageHtml } from './space-chat.js';
import { actionToast } from './undo.js';
import { cleanPost, MAX_IMAGE, News, unreadCount } from '../news.js';
import { pickPhoto, widePhoto } from '../photo.js';

const svg = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
// Illustrations d'une annonce sans image : dessin et couleur
const ART = {
  spark: ['Étincelle', '124 92 255', '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/>'],
  mic: ['Micro', '219 39 119', '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3"/>'],
  phone: ['Téléphone', '14 145 170', '<rect x="4" y="3" width="9" height="18" rx="2"/><path d="M8 18h1M16 8a6 6 0 0 1 0 8M19 5.5a10 10 0 0 1 0 13"/>'],
  cube: ['Modèle', '37 99 235', '<path d="M12 3 4 7.5v9L12 21l8-4.5v-9z"/><path d="M4 7.5 12 12l8-4.5M12 12v9"/>'],
  check: ['Vérification', '22 150 84', '<path d="M12 3l7.5 3v5.5c0 4.5-3 8-7.5 9.5-4.5-1.5-7.5-5-7.5-9.5V6z"/><path d="m9 11.8 2.2 2.2L15.2 10"/>'],
  people: ['Équipe', '79 70 229', '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><circle cx="17" cy="9" r="2.5"/><path d="M16 14.2a5 5 0 0 1 5.5 5.8"/>'],
  clock: ['Bientôt', '217 90 20', '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.5 2"/>'],
  tool: ['Entretien', '100 110 140', '<path d="M14.5 6.5a4 4 0 0 0-5.3 5L3.5 17.2a2.3 2.3 0 0 0 3.3 3.3l5.7-5.7a4 4 0 0 0 5-5.3L15 12l-3-3z"/>'],
};
const KINDS = { new: 'Nouveauté', soon: 'Bientôt' };

const nw = {
  posts: null, // null : pas encore reçues
  pics: {}, // id → image
  filter: 'all',
  top: null, // annonce affichée en grand
  can: false, // droit de publier
  edit: null, // annonce en cours d'écriture { id?, kind, title, body, icon, image, at }
  loading: null,
};

const seen = () => Number(store.get('news.seen', 0)) || 0;
const shown = () => (nw.posts || []).filter((p) => nw.filter === 'all' || p.kind === nw.filter);

function dateOf(at) {
  const day = (t) => new Date(t).setHours(0, 0, 0, 0);
  const n = Math.round((day(Date.now()) - day(at)) / 864e5);
  if (n <= 0) return 'Aujourd’hui';
  if (n === 1) return 'Hier';
  return new Date(at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', ...(new Date(at).getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
}

// ---------- Affichage ----------
const tag = (p) => `<span class="nws-tag ${p.kind}">${KINDS[p.kind]}</span>`;
function visual(p, image = nw.pics[p.id]) {
  if (image) return `<div class="nws-vis"><img src="${esc(image)}" alt="" /></div>`;
  const [, tone, d] = ART[p.icon] || ART.spark;
  return `<div class="nws-vis art" style="--c:${tone}"><i></i><i></i><i></i><b>${svg(d)}</b></div>`;
}
const topCard = (p) => `<article class="nws-top" data-post="${p.id}" aria-labelledby="nws-h">${visual(p)}<div class="nws-txt">
  <p class="nws-meta">${tag(p)}<time datetime="${new Date(p.at).toISOString()}">${dateOf(p.at)}</time></p>
  <h3 id="nws-h" tabindex="-1">${esc(p.title)}</h3>
  ${p.body ? `<p class="nws-x">${messageHtml(p.body)}</p>` : ''}
  <div class="nws-foot">${p.author ? `<span class="nws-by"><i aria-hidden="true">${esc([...p.author][0].toUpperCase())}</i>${esc(p.author)}</span>` : ''}
  ${nw.can ? '<span class="nws-acts"><button type="button" class="btn sm" data-nw="edit">Modifier</button><button type="button" class="btn sm" data-nw="del">Supprimer</button></span>' : ''}</div></div></article>`;
const smallCard = (p) => `<article class="nws-card" data-post="${p.id}">${visual(p)}<div class="nws-txt">
  <p class="nws-meta">${tag(p)}<time datetime="${new Date(p.at).toISOString()}">${dateOf(p.at)}</time></p>
  <h3><button type="button" data-nw="open">${esc(p.title)}</button></h3>
  ${p.body ? `<p class="nws-x">${esc(p.body)}</p>` : ''}</div></article>`;

function editor(e) {
  return `<form class="nws-top nws-edit" aria-label="${e.id ? 'Modifier l’annonce' : 'Nouvelle annonce'}">
  <div class="nws-side"><div id="nws-prev">${visual(e, e.image)}</div>
    <div class="nws-tools"><div class="nws-arts" role="group" aria-label="Illustration">${Object.entries(ART).map(([k, [name, tone, d]]) => `<button type="button" data-art="${k}" aria-pressed="${!e.image && e.icon === k}" aria-label="${name}" title="${name}" style="--c:${tone}">${svg(d)}</button>`).join('')}</div>
    <button type="button" class="btn sm" data-nw="image">${e.image ? 'Changer l’image' : 'Mettre une image'}</button></div></div>
  <div class="nws-txt">
    <div class="seg" role="tablist" aria-label="Type d’annonce">${Object.entries(KINDS).map(([k, n]) => `<button type="button" role="tab" data-kind="${k}" aria-selected="${e.kind === k}">${n}</button>`).join('')}</div>
    <input id="nws-title" maxlength="120" placeholder="Titre de l’annonce" aria-label="Titre de l’annonce" autocomplete="off" value="${esc(e.title)}" />
    <textarea id="nws-text" maxlength="4000" rows="5" placeholder="Explique en quelques lignes ce qui change ou ce qui arrive." aria-label="Texte de l’annonce">${esc(e.body)}</textarea>
    <div class="nws-foot"><small>Visible par tout le monde</small><span class="nws-acts"><button type="button" class="btn sm" data-nw="cancel">Annuler</button><button type="submit" class="btn primary sm">${e.id ? 'Enregistrer' : 'Publier'}</button></span></div></div></form>`;
}

const skeleton = () => '<div class="nws-top" aria-hidden="true"><span class="sk nws-sk"></span><div class="nws-txt"><span class="sk sk-pill"></span><span class="sk sk-line"></span><span class="sk sk-line"></span></div></div>';

function render() {
  const box = $('#nws-body');
  if (!box) return;
  $('#nws-new').hidden = !nw.can || !!nw.edit;
  const list = shown();
  const top = list.find((p) => p.id === nw.top) || list[0];
  const rest = list.filter((p) => p !== top || nw.edit).filter((p) => p.id !== nw.edit?.id);
  // Rien à trier : pas de filtres
  $('#nws-filter').hidden = !nw.posts?.length;
  if (nw.edit) box.innerHTML = editor(nw.edit);
  else if (!nw.posts) box.innerHTML = skeleton();
  else if (!top) {
    box.innerHTML = nw.posts.length ? emptyState({ art: 'search', title: nw.filter === 'soon' ? 'Rien d’annoncé pour bientôt' : 'Pas encore de nouveauté' })
      : emptyState({ art: 'meetings', title: 'Pas encore d’annonce', text: 'Les nouveautés de l’appli s’afficheront ici.', actions: nw.can ? [{ label: 'Écrire la première', attrs: 'data-nw="new"', primary: true }] : [] });
  } else box.innerHTML = topCard(top);
  if (nw.posts && rest.length) box.insertAdjacentHTML('beforeend', `<div class="nws-grid">${rest.map(smallCard).join('')}</div>`);
  loadPics([top, ...rest]);
}

/** Images des annonces affichées, chargées après le texte. */
async function loadPics(list) {
  const ids = list.filter((p) => p?.has_image && !(p.id in nw.pics)).map((p) => p.id);
  if (!ids.length) return;
  ids.forEach((id) => { nw.pics[id] = null; }); // demandée une seule fois
  try {
    // Par petits lots : la première, en grand, n'attend pas les autres
    for (const lot of [ids.slice(0, 1), ids.slice(1, 7), ids.slice(7)]) {
      Object.assign(nw.pics, await News.images(lot));
      for (const id of lot) if (nw.pics[id]) $(`#nws-body [data-post="${id}"] .nws-vis`)?.replaceWith(node(visual({ id })));
    }
  } catch { ids.forEach((id) => { if (!nw.pics[id]) delete nw.pics[id]; }); } // retentées au prochain affichage
}
const node = (html) => { const t = document.createElement('template'); t.innerHTML = html; return t.content.firstElementChild; };

// ---------- Non lues ----------
function badge() {
  const n = state.page === 'news' ? 0 : unreadCount(nw.posts || [], seen());
  for (const b of $$('[data-nav="news"]')) {
    b.classList.toggle('has-unread', n > 0);
    b.dataset.unread = n > 9 ? '9+' : String(n || '');
  }
}
function markSeen() {
  if (nw.posts) store.set('news.seen', String(Math.max(seen(), nw.posts[0]?.at || 1)));
  badge();
}

// ---------- Chargement ----------
const fromCache = () => { try { return JSON.parse(store.get('news.last', 'null'))?.map((p) => cleanPost({ ...p, author_name: p.author, created_at: new Date(p.at).toISOString() })).filter(Boolean) || null; } catch { return null; } };

async function load() {
  nw.loading ||= (async () => {
    try {
      nw.posts = await News.list();
      store.set('news.last', JSON.stringify(nw.posts.slice(0, 20)));
    } catch (e) {
      console.info('Annonces :', e.message);
      nw.posts ||= fromCache() || []; // hors connexion : les dernières reçues
    } finally { nw.loading = null; }
  })();
  return nw.loading;
}

/** Ouverture de l'onglet. */
export async function renderNews() {
  if (nw.edit) return markSeen(); // annonce en cours d'écriture : on n'y touche pas
  nw.top = null;
  render();
  await Promise.all([load(), News.canPublish().then((ok) => { nw.can = ok; }, () => {})]);
  if (!nw.edit && state.page === 'news') render();
  if (state.page === 'news') markSeen();
}

// ---------- Passer une annonce en grand ----------
function open(id) {
  const from = $(`#nws-body .nws-card[data-post="${id}"]`)?.getBoundingClientRect();
  nw.top = id;
  render();
  const el = $('#nws-body .nws-top');
  $('#nws-h')?.focus({ preventScroll: true });
  el.scrollIntoView({ block: 'nearest', behavior: calm() ? 'auto' : 'smooth' });
  if (!from || calm() || !el.animate) return;
  const to = el.getBoundingClientRect();
  el.style.transformOrigin = '0 0';
  el.animate([{ transform: `translate(${from.x - to.x}px, ${from.y - to.y}px) scale(${from.width / to.width}, ${from.height / to.height})`, opacity: 0.35 }, { transform: 'none', opacity: 1 }],
    { duration: 420, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' });
  $$('#nws-body .nws-card').forEach((c, i) => c.animate([{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], { duration: 320, delay: 60 + i * 35, easing: 'ease-out', fill: 'backwards' }));
}

// ---------- Écrire, modifier, supprimer ----------
const saveErr = (e) => toast(e.status === 401 || e.status === 403 ? 'Ton compte n’a pas (ou plus) le droit de publier. Reconnecte-toi dans Espaces partagés.' : 'Pas enregistré : vérifie ta connexion, puis réessaie.', 'err', 7000);

function edit(post) {
  nw.edit = post ? { ...post, image: nw.pics[post.id] || null } : { kind: 'new', title: '', body: '', icon: 'spark', image: null };
  render();
  $('#nws-title').focus();
}
/** Reporte ce qui est tapé avant de redessiner le formulaire. */
function keep() {
  nw.edit.title = $('#nws-title').value;
  nw.edit.body = $('#nws-text').value;
}
/** Illustration ou image changée : seules les parties concernées changent (le texte tapé et le curseur restent). */
function preview() {
  $('#nws-prev').innerHTML = visual(nw.edit, nw.edit.image);
  $$('.nws-arts button').forEach((b) => b.setAttribute('aria-pressed', String(!nw.edit.image && b.dataset.art === nw.edit.icon)));
  $('[data-nw="image"]').textContent = nw.edit.image ? 'Changer l’image' : 'Mettre une image';
}

async function submit(form) {
  keep();
  const e = nw.edit;
  const title = e.title.trim();
  if (!title) { toast('Donne un titre à ton annonce.', 'warn'); return $('#nws-title').focus(); }
  const btn = form.querySelector('[type="submit"]');
  btn.disabled = true;
  const old = e.id && nw.posts.find((p) => p.id === e.id);
  try {
    const post = await News.save({
      ...(e.id ? { id: e.id } : {}), kind: e.kind, title, body: e.body.trim(), icon: e.icon, image: e.image,
      // « Bientôt » devenu « Nouveauté » : c'est arrivé aujourd'hui, l'annonce repasse en tête
      ...(old?.kind === 'soon' && e.kind === 'new' ? { created_at: new Date().toISOString() } : {}),
    });
    nw.pics[post.id] = e.image;
    nw.posts = [post, ...nw.posts.filter((p) => p.id !== post.id)].sort((a, b) => b.at - a.at);
    Object.assign(nw, { edit: null, top: post.id, filter: 'all' });
    syncFilter();
    render();
    markSeen();
    toast(old ? 'Annonce modifiée.' : 'Annonce publiée.', 'ok', 3000);
  } catch (err) { btn.disabled = false; saveErr(err); }
}

async function remove(id) {
  const p = nw.posts.find((x) => x.id === id);
  if (!p) return;
  try {
    // L'image, pour pouvoir annuler
    if (p.has_image && !nw.pics[id]) Object.assign(nw.pics, await News.images([id]));
    await News.remove(id);
  } catch (e) { return saveErr(e); }
  nw.posts = nw.posts.filter((x) => x !== p);
  nw.top = null;
  render();
  actionToast('Annonce supprimée.', 'Annuler', async () => {
    try {
      const back = await News.save({ kind: p.kind, title: p.title, body: p.body, icon: p.icon, image: nw.pics[id] || null, created_at: new Date(p.at).toISOString() });
      nw.pics[back.id] = nw.pics[id];
      nw.posts = [back, ...nw.posts].sort((a, b) => b.at - a.at);
      nw.top = back.id;
      if (!nw.edit) render();
    } catch (e) { saveErr(e); }
  });
}

function syncFilter() {
  $$('#nws-filter button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.filter === nw.filter)));
}

export function bindNews() {
  const view = $('.view[data-page="news"]');
  view.addEventListener('click', async (ev) => {
    const b = ev.target.closest('button');
    if (!b) return;
    if (b.dataset.filter) { nw.filter = b.dataset.filter; nw.top = null; syncFilter(); if (nw.edit) keep(); return render(); }
    if (b.dataset.art) { Object.assign(nw.edit, { icon: b.dataset.art, image: null }); return preview(); }
    if (b.dataset.kind) { nw.edit.kind = b.dataset.kind; return $$('.nws-edit [data-kind]').forEach((x) => x.setAttribute('aria-selected', String(x === b))); }
    const id = b.closest('[data-post]')?.dataset.post;
    const act = b.dataset.nw;
    if (act === 'open') open(id);
    else if (act === 'new') edit();
    else if (act === 'edit') {
      const p = nw.posts.find((x) => x.id === id);
      // Sans son image, l'enregistrer l'effacerait : on l'attend
      if (p.has_image && !nw.pics[id]) { try { Object.assign(nw.pics, await News.images([id])); } catch (e) { return saveErr(e); } }
      edit(p);
    } else if (act === 'del') remove(id);
    else if (act === 'cancel') { nw.edit = null; render(); } else if (act === 'image') {
      try {
        const img = await pickPhoto((f) => widePhoto(f, { chars: MAX_IMAGE }));
        if (img && nw.edit) { nw.edit.image = img; preview(); }
      } catch (e) { toast(e.message, 'warn', 7000); }
    }
  });
  view.addEventListener('submit', (ev) => { ev.preventDefault(); submit(ev.target); });
  // Au calme, une fois l'appli ouverte : y a-t-il du nouveau ?
  setTimeout(() => { if (navigator.onLine !== false && !nw.posts) load().then(() => { if (state.page !== 'news') badge(); }); }, 2500);
}
