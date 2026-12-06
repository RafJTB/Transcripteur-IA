// Onglets en « verre liquide » : une pastille de verre se pose sous l'onglet sélectionné
// et glisse vers le nouveau en s'étirant comme une goutte. Une pastille par groupe d'onglets.

import { blockColor } from './hover-glow.js';

const GROUPS = [
  // [conteneur, onglets, est sélectionné ?]
  ['#nav', '[data-nav]', (b) => b.classList.contains('active')],
  ['.dtabs', 'button', (b) => b.getAttribute('aria-selected') === 'true'],
  ['.seg', 'button', (b) => b.getAttribute('aria-selected') === 'true'],
  ['#set-nav', '[data-set]', (b) => b.classList.contains('on')],
  ['.proj-side .folder-bar', '.fchip[data-folder]', (b) => b.classList.contains('active')],
  ['#bg-cats', '.bg-cat', (b) => b.classList.contains('on')],
];

const reduce = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const hosts = new Map(); // conteneur → { item, isOn, pill, last }
const same = (a, b) => !!a && !!b && Math.abs(a.x - b.x) <= 0.5 && Math.abs(a.y - b.y) <= 0.5 && Math.abs(a.w - b.w) <= 0.5 && Math.abs(a.h - b.h) <= 0.5;
/** Arrête le mouvement en cours (ou celui qui allait partir). */
function stop(st) {
  if (st.pending) cancelAnimationFrame(st.pending);
  st.pending = 0;
  st.anim?.cancel();
  st.anim = null;
}

function place(host, st, animate) {
  if (st.dragging) return; // la pastille suit la souris : on ne la replace pas
  const items = [...host.querySelectorAll(st.item)].filter((b) => b.parentElement === host);
  const on = items.find((b) => st.isOn(b) && b.offsetParent !== null);
  items.forEach((b) => (b === on ? b.setAttribute('data-lg-on', '') : b.removeAttribute('data-lg-on')));
  if (!st.pill.isConnected) { host.prepend(st.pill); animate = false; }
  if (!on || !on.offsetWidth) { stop(st); st.pill.classList.remove('on'); st.last = null; return; }
  // Teinte : la couleur propre de l'onglet choisi (dossier, catégorie, icône colorée) ; sinon verre neutre
  const c = blockColor(on);
  if (c) st.pill.style.setProperty('--lg-a', c); else st.pill.style.removeProperty('--lg-a');
  st.pill.classList.toggle('neutral', !c);
  const to = { x: on.offsetLeft, y: on.offsetTop, w: on.offsetWidth, h: on.offsetHeight };
  const pill = st.pill, s = pill.style;
  // Déjà en route vers cet onglet (un second appel arrive pendant le mouvement) : on laisse la goutte finir
  if ((st.anim || st.pending) && same(st.last, to)) return;
  // Point de départ : là où la pastille est réellement affichée (même au milieu d'un mouvement)
  let from = st.last;
  if (st.pending) from = st.waiting; // pas encore partie : elle est toujours à son point de départ
  else if (from && st.anim && st.anim.playState !== 'idle') {
    const pr = pill.getBoundingClientRect(), hr = host.getBoundingClientRect();
    from = { x: pr.left - hr.left + host.scrollLeft - host.clientLeft, y: pr.top - hr.top + host.scrollTop - host.clientTop, w: pr.width, h: pr.height };
  }
  stop(st);
  const moved = from && !same(from, to);
  // Déplacement et étirement : une seule transformation, toujours de la même forme (translate puis scale), avec un
  // point d'ancrage fixe (en haut à gauche). Même forme à chaque étape : chaque valeur est interpolée de son côté,
  // sans recomposition, et la montée s'étire exactement comme la descente. « transform » est la propriété que
  // tous les navigateurs (Safari compris) animent sur la carte graphique, même quand la page est occupée.
  const at = (r) => ({ transform: `translate(${r.x}px, ${r.y}px) scale(${r.w / to.w}, ${r.h / to.h})` });
  const final = at(to);
  // Taille finale posée d'un coup ; le mouvement ne passe que par des transformations (carte graphique, sans recalcul de la page)
  s.width = `${to.w}px`;
  s.height = `${to.h}px`;
  s.translate = ''; s.scale = ''; // (anciennes versions)
  pill.classList.add('still');
  if (animate && moved && !reduce() && pill.animate) {
    // La goutte s'étire jusqu'au nouvel onglet (le bord de départ reste en place), puis s'y rassemble avec un léger rebond
    const x = Math.min(from.x, to.x), y = Math.min(from.y, to.y);
    const span = { x, y, w: Math.max(from.x + from.w, to.x + to.w) - x, h: Math.max(from.y + from.h, to.y + to.h) - y };
    // Tant que l'animation n'a pas démarré, la pastille reste à son point de départ (pas d'éclair à l'arrivée)
    Object.assign(s, at(from));
    st.waiting = from;
    // Départ à l'image suivante. L'image en cours affiche souvent la nouvelle page (l'Accueil : calcul lourd sur iPad).
    // Démarrée tout de suite, la goutte « avançait » pendant ce calcul et apparaissait d'un coup déjà arrivée.
    st.pending = requestAnimationFrame(() => {
      st.pending = 0;
      const anim = pill.animate([
        { ...at(from), easing: 'cubic-bezier(0.3, 0, 0.4, 1)' },
        { ...at(span), offset: 0.3, easing: 'cubic-bezier(0.3, 1.35, 0.45, 1)' },
        { ...final },
      ], { duration: 520, fill: 'both' });
      st.anim = anim;
      anim.finished.then(() => {
        if (st.anim !== anim) return;
        Object.assign(s, final);
        anim.cancel();
        st.anim = null;
      }).catch(() => {});
    });
  } else Object.assign(s, final);
  st.pill.classList.add('on');
  st.last = to;
}

function watch(host, item, isOn) {
  if (hosts.has(host)) return;
  const pill = document.createElement('span');
  pill.className = 'lg-pill';
  pill.setAttribute('aria-hidden', 'true');
  const st = { item, isOn, pill, last: null, t: 0 };
  hosts.set(host, st);
  host.classList.add('lg-host');
  host.prepend(pill);
  let raf = 0, anim = false;
  // Plusieurs demandes dans la même image : une seule mise en place, animée si l'une d'elles le demandait
  // (sinon un simple redimensionnement arrivé juste après le clic faisait sauter la pastille)
  const later = (animate) => {
    anim ||= animate;
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => { const a = anim; anim = false; place(host, st, a); });
  };
  // Sélection qui change, liste reconstruite, conteneur qui apparaît ou change de taille
  new MutationObserver((muts) => {
    const real = muts.filter((m) => m.target !== pill && !(m.type === 'childList' && [...m.addedNodes, ...m.removedNodes].every((n) => n === pill)));
    if (real.length) later(real.some((m) => m.type === 'attributes'));
  }).observe(host, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'aria-selected'] });
  new ResizeObserver(() => later(false)).observe(host);
  later(false);
  enableDrag(host, st);
}

// ---------- Glisser : rester appuyé et déplacer la souris, la pastille suit ----------
const visibleItems = (host, st) => [...host.querySelectorAll(st.item)].filter((b) => b.parentElement === host && b.offsetParent !== null && b.offsetWidth > 0);

function enableDrag(host, st) {
  let d = null;
  const pillRect = (r, s = 1) => {
    const p = st.pill.style;
    // Étirement autour du centre, avec le même point d'ancrage fixe (en haut à gauche) : on décale d'autant
    const sx = d?.vertical ? 1 : s, sy = d?.vertical ? s : 1;
    p.transform = `translate(${r.x - ((sx - 1) * r.w) / 2}px, ${r.y - ((sy - 1) * r.h) / 2}px) scale(${sx}, ${sy})`;
    p.width = `${r.w}px`;
    p.height = `${r.h}px`;
  };
  const follow = (e) => {
    const items = visibleItems(host, st);
    if (!items.length) return;
    const hr = host.getBoundingClientRect();
    const v = d.vertical;
    // Position de la souris dans le groupe (en tenant compte d'un éventuel défilement)
    const p = v ? e.clientY - hr.top + host.scrollTop : e.clientX - hr.left + host.scrollLeft;
    const start = (b) => (v ? b.offsetTop : b.offsetLeft), size = (b) => (v ? b.offsetHeight : b.offsetWidth);
    // Onglet sous la souris (ou le plus proche, entre deux rubriques)
    let under = items[0], best = Infinity;
    for (const b of items) {
      const c = start(b) + size(b) / 2, dist = Math.abs(p - c);
      if (dist < best) { best = dist; under = b; }
    }
    const len = size(under);
    const min = start(items[0]), max = start(items[items.length - 1]) + size(items[items.length - 1]) - len;
    const pos = Math.max(min, Math.min(max, p - len / 2));
    // Étirement selon la vitesse : plus on va vite, plus la goutte s'allonge
    const now = performance.now(), dt = Math.max(1, now - d.t), speed = Math.abs(p - d.p) / dt;
    d.t = now; d.p = p;
    d.s = d.s * 0.6 + Math.min(1.22, 1 + speed * 0.12) * 0.4;
    d.rect = v ? { x: under.offsetLeft, y: pos, w: under.offsetWidth, h: len } : { x: pos, y: under.offsetTop, w: len, h: under.offsetHeight };
    pillRect(d.rect, d.s);
    if (under !== d.under) {
      d.under = under;
      items.forEach((b) => (b === under ? b.setAttribute('data-lg-on', '') : b.removeAttribute('data-lg-on')));
    }
  };
  host.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || (e.pointerType === 'touch' && host.id !== 'nav')) return;
    const item = e.target.closest(st.item);
    if (!item || item.parentElement !== host || !st.pill.classList.contains('on')) return;
    d = { id: e.pointerId, x0: e.clientX, y0: e.clientY, from: item, under: null, active: false, t: performance.now(), p: 0, s: 1, touch: e.pointerType !== 'mouse' };
  });
  host.addEventListener('pointermove', (e) => {
    if (!d || e.pointerId !== d.id) return;
    if (!d.active) {
      // Simple clic ou tap : rien ne change. Au doigt, un tap glisse souvent de quelques pixels :
      // il faut un vrai mouvement (18 px) pour passer en glisser, sinon la pastille sautait sous le doigt.
      if (Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < (d.touch ? 18 : 6)) return;
      const items = visibleItems(host, st);
      d.vertical = items.length > 1 && items[1].offsetTop !== items[0].offsetTop;
      d.active = true;
      st.dragging = true;
      stop(st);
      try { host.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      host.classList.add('lg-dragging');
      st.pill.classList.remove('still');
      st.pill.classList.add('drag');
      const hr = host.getBoundingClientRect();
      d.p = d.vertical ? e.clientY - hr.top + host.scrollTop : e.clientX - hr.left + host.scrollLeft;
    }
    e.preventDefault();
    follow(e);
  });
  const finish = (e, choose) => {
    if (!d || e.pointerId !== d.id) return;
    const g = d;
    d = null;
    if (!g.active) return;
    st.dragging = false;
    host.classList.remove('lg-dragging');
    st.pill.classList.remove('drag');
    try { host.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    // Le clic natif qui suit le relâchement ne doit pas ouvrir un autre onglet
    st.swallow = true;
    setTimeout(() => { st.swallow = false; }, 0);
    if (choose && g.under && !st.isOn(g.under)) g.under.click(); // l'onglet sous la souris est ouvert
    st.last = g.rect || null; // la goutte part d'où est la souris et se pose sur l'onglet choisi
    place(host, st, true);
  };
  host.addEventListener('pointerup', (e) => finish(e, true));
  host.addEventListener('pointercancel', (e) => finish(e, false));
  // Au doigt, l'onglet touché garde d'abord le geste puis le cède au groupe : ce « lost » remonte de
  // l'onglet et ne veut pas dire que le glisser est fini. Seule la perte par le groupe lui-même compte.
  host.addEventListener('lostpointercapture', (e) => { if (e.target === host) finish(e, true); });
  host.addEventListener('click', (e) => { if (st.swallow && e.isTrusted) { e.stopPropagation(); e.preventDefault(); } }, true);
}

export function initLiquidTabs() {
  // Réfraction (le verre déforme légèrement ce qu'il y a derrière) : seulement si le navigateur sait le faire
  // (Chromium seulement : Safari accepte la syntaxe mais ne sait pas l'afficher, et le coût serait élevé sur iPad)
  try { if (window.chrome && !matchMedia('(hover: none)').matches && CSS.supports('backdrop-filter', 'url(#lg-refract) blur(2px)')) document.documentElement.classList.add('lg-refract'); } catch { /* ignore */ }
  for (const [sel, item, isOn] of GROUPS) document.querySelectorAll(sel).forEach((h) => watch(h, item, isOn));
}
