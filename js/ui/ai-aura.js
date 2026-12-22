// IA au travail : quand l'IA travaille (transcription…), l'aura de la barre de gauche alimente ce bloc au lieu du
// vocal de l'Accueil. Sur l'Accueil, le filament glisse jusqu'au bloc (par une allée libre entre les cartes) ; partout,
// deux lueurs font le tour du bloc au rythme de l'aura et se rejoignent en face. Le travail fini, tout revient au vocal.
// L'Assistant, lui, est relié au logo de l'en-tête : un filament part des anneaux du logo et arrive à la hauteur du
// logo de l'IA choisie. Toujours là sur l'Accueil, il envoie ses impulsions en permanence : au repos, l'Assistant garde une aura douce ;
// quand il rédige, le filament s'illumine et l'aura passe à pleine intensité.

import { $ } from './core.js';

/** Travaux en cours : nom → { target: () => Element | null, at: ordre de départ, pct, doc }. */
const jobs = new Map();
let seq = 0;
/** Filament au repos (vers le vocal), mesuré par l'Accueil : { top, w, ym }. */
let rest = null;
/** Blocs illuminés : élément → { f, w, h, anims, timer }. */
const rings = new Map();
let to = null; // bloc vers lequel part le filament (null : le vocal)
let raf = 0;

const wide = () => matchMedia('(min-width: 761px)').matches;
/** L'en-tête (vocal, logo) est sur la page affichée : l'Accueil, ou un onglet qui l'accueille (page-hero.js). */
const heroShown = () => !!$('.hero')?.parentElement?.classList.contains('active');

/** Démarre (ou relance) un travail de l'IA ; `target` renvoie le bloc où il se voit dans la page affichée. */
export function aiStart(name, target, meta = {}) {
  jobs.set(name, { target, at: ++seq, pct: null, ...meta });
  refreshAiAura();
}
export function aiStop(name) {
  if (jobs.delete(name)) refreshAiAura();
}
export const aiJob = (name) => jobs.get(name) || null;

/** Avancement (0 à 100, ou null si inconnu), affiché par les éléments [data-ai-pct] et [data-ai-bar] du travail. */
export function aiProgress(name, pct) {
  const j = jobs.get(name);
  if (!j) return;
  j.pct = pct == null || !Number.isFinite(pct) ? null : Math.max(0, Math.min(100, pct));
  paintProgress(name, j);
}

function paintProgress(name, j) {
  const txt = j.pct == null ? '' : ` · ${Math.floor(j.pct)} %`;
  for (const el of document.querySelectorAll(`[data-ai-pct="${name}"]`)) if (el.textContent !== txt) el.textContent = txt;
  for (const el of document.querySelectorAll(`[data-ai-bar="${name}"]`)) el.style.width = `${j.pct ?? 0}%`;
}

/** Position du filament quand aucun travail n'est visible : le début du vocal (Accueil). */
export function auraRest(g) {
  rest = g;
  update();
}

/** À rappeler quand la page change (autre vue, liste réaffichée, défilement, taille de la fenêtre). */
export function refreshAiAura() {
  if (!raf) raf = requestAnimationFrame(() => { raf = 0; update(); });
}

/** Partie visible d'un bloc (fenêtre et zones qui défilent), ou null s'il n'est pas à l'écran. */
function shown(el) {
  if (!el?.isConnected || !el.getClientRects().length) return null;
  const r = el.getBoundingClientRect();
  let top = Math.max(r.top, 0), bottom = Math.min(r.bottom, innerHeight);
  if (r.right <= 0 || r.left >= innerWidth) return null;
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    if (getComputedStyle(p).overflowY === 'visible') continue;
    const c = p.getBoundingClientRect();
    top = Math.max(top, c.top);
    bottom = Math.min(bottom, c.bottom);
  }
  return bottom - top > 8 ? { r, top, bottom } : null;
}

/**
 * Hauteur où le filament peut aller de la barre jusqu'au bloc sans traverser une autre carte : en face du bloc
 * si c'est libre, sinon l'allée entre deux cartes la plus proche de son milieu. null si aucune n'est libre.
 */
function lane(el, vis, x0) {
  const r = vis.r, x1 = r.left;
  if (x1 - x0 < 8) return null;
  const m = Math.min(28, r.height / 2); // pas dans les coins arrondis
  const lo = Math.max(vis.top, r.top + m), hi = Math.min(vis.bottom, r.bottom - m);
  if (hi < lo) return null;
  const obs = [...document.querySelectorAll('.glass')]
    .filter((o) => o !== el && !o.contains(el) && !el.contains(o))
    .map((o) => o.getBoundingClientRect())
    .filter((b) => b.width && b.height && b.right > x0 + 1 && b.left < x1 - 1);
  const free = (y) => obs.every((b) => y < b.top - 3 || y > b.bottom + 3);
  const mid = (lo + hi) / 2;
  const ys = [mid];
  for (const b of obs) {
    const below = obs.filter((o) => o.top >= b.bottom).map((o) => o.top);
    if (below.length) ys.push((b.bottom + Math.min(...below)) / 2);
  }
  const ok = ys.filter((y) => y >= lo && y <= hi && free(y)).sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid));
  return ok.length ? ok[0] : null;
}

/** Blocs suivis : un bloc qui apparaît (barre d'avancement affichée), change de taille ou disparaît relance le calcul. */
const watched = new Set();
let ro = null;
function watch(els) {
  ro ??= window.ResizeObserver ? new ResizeObserver(refreshAiAura) : null;
  if (!ro) return;
  for (const el of watched) if (!els.has(el)) { ro.unobserve(el); watched.delete(el); }
  for (const el of els) if (!watched.has(el)) { ro.observe(el); watched.add(el); }
}

function update() {
  const home = document.body.dataset.page === 'home';
  // Blocs où l'IA travaille et qui sont à l'écran, du plus récent au plus ancien
  const all = [...jobs.entries()].sort((a, b) => b[1].at - a[1].at).map(([name, j]) => ({ name, j, el: j.target?.() }));
  // (l'en-tête et l'Assistant aussi : le filament du logo suit leur taille, menu réduit compris)
  watch(new Set([...all.map((x) => x.el), $('.hero'), $('.pcard.assistant')].filter(Boolean)));
  const live = all.map((x) => ({ ...x, vis: shown(x.el) })).filter((x) => x.vis);
  for (const [name, j] of jobs) paintProgress(name, j);
  // L'Assistant est alimenté par le logo de l'en-tête, pas par la barre (Accueil, ou onglet qui accueille l'en-tête)
  const asst = live.find((x) => x.name === 'assistant');
  const logo = logoLink(heroShown(), asst);

  // Filament (Accueil, écran large) : vers le bloc le plus récent qu'il peut rejoindre, sinon vers le vocal
  const sidebar = $('.sidebar'), link = $('.aura-link'), main = $('.main');
  let goal = null, f = 0.5;
  if (live.length && home && wide() && sidebar && link && main && $('.side-aura .sa-run')) {
    const sb = sidebar.getBoundingClientRect();
    for (const x of live) {
      if (x === asst) continue;
      const y = lane(x.el, x.vis, sb.right);
      if (y == null) continue;
      const m = main.getBoundingClientRect();
      goal = { el: x.el, top: y - m.top + main.scrollTop - 12, w: Math.max(0, x.vis.r.left - m.left - 2), ym: ((y - sb.top) / sb.height) * 100 };
      f = (y - x.vis.r.top) / x.vis.r.height;
      break;
    }
  }
  const g = goal || rest;
  const moved = (goal?.el || null) !== to;
  to = goal?.el || null;
  if (g && link && sidebar) {
    // Changement de bloc : le filament glisse ; sinon (remesure, défilement) il suit sans délai
    moveTo({ top: g.top, w: g.w, ym: g.ym }, moved);
    link.classList.toggle('ai-away', !!goal);
    $('.hero')?.classList.toggle('ai-away', !!goal);
  }

  // Contour lumineux des blocs (écran large : là où l'aura existe)
  const want = new Map(wide() ? live.map((x) => [x.el, x.el === to ? f : x === asst && logo ? logo.f : 0.5]) : []);
  // Au repos aussi, l'Assistant garde son aura (plus douce), alimentée par le logo ; gardée hors de l'Accueil : rien à
  // refaire au retour
  const card = $('.pcard.assistant');
  if (wide() && logo && card && !want.has(card)) want.set(card, logo.f);
  card?.classList.toggle('ai-calm', !asst);
  for (const el of [...rings.keys()]) if (!want.has(el)) unring(el);
  for (const [el, fr] of want) ring(el, fr, (moved && el === to) || (el === asst?.el && !!logo?.fresh));
}

// ---------------------------------------------------------------------------
// Filament du logo vers l'Assistant (Accueil, écran large)
// ---------------------------------------------------------------------------
const ringPts = new WeakMap(); // anneau (path SVG) → points le long de son tracé, dans son repère
/** Segments visibles des anneaux du logo, en coordonnées de la fenêtre : [[a, b], …]. */
function ringSegments(hero, tile, ty) {
  const segs = [];
  const h = hero.getBoundingClientRect(), t = tile.getBoundingClientRect();
  const ok = (q) => q.x < h.right - 3 && q.x > h.left && q.y > h.top + 2 && q.y < h.bottom - 2
    && !(q.x > t.left && q.x < t.right && q.y > t.top && q.y < t.bottom); // pas caché par le logo
  for (const p of hero.querySelectorAll('.hero-scene .hs-back .hs-ring, .hero-scene .hs-front .hs-ring')) {
    const m = p.getScreenCTM();
    if (!m) continue;
    let pts = ringPts.get(p);
    if (!pts) {
      const L = p.getTotalLength();
      pts = Array.from({ length: 121 }, (_, i) => p.getPointAtLength((L * i) / 120));
      ringPts.set(p, pts);
    }
    const xy = pts.map((q) => ({ x: m.a * q.x + m.c * q.y + m.e, y: m.b * q.x + m.d * q.y + m.f }));
    for (let i = 1; i < xy.length; i++) if (ok(xy[i - 1]) && ok(xy[i])) segs.push([xy[i - 1], xy[i]].map((q) => ({ x: q.x, y: q.y - ty })));
  }
  return segs;
}

/** Hauteur du logo de l'IA dans l'Assistant (réponse en cours, sinon le dernier), gardée dans la zone visible de la conversation. */
function aiIconY(card) {
  const chat = card.querySelector('#chat');
  if (!chat) return null;
  const c = chat.getBoundingClientRect();
  const icons = chat.querySelectorAll('.bot-ico.ai');
  const ico = chat.querySelector('.msg.ai-live .bot-ico.ai') || icons[icons.length - 1];
  const r = ico?.getBoundingClientRect();
  const y = r?.height ? r.top + r.height / 2 : c.top + 20;
  return Math.min(c.bottom - 12, Math.max(c.top + 12, y));
}

let llPath = '', llPts = [], llOn = false, llAnims = [], llRun = null, llLast = null;
/**
 * Place le filament : départ sur un anneau du logo, arrivée sur le bord de l'Assistant à la hauteur du logo de l'IA.
 * Tout droit s'il croise un anneau à cette hauteur ; sinon il part du point d'anneau le plus proche et rejoint la
 * hauteur du logo de l'IA par l'allée entre l'en-tête et l'Assistant. Renvoie { f, fresh } quand l'Assistant travaille.
 */
function logoLink(withHero, job) {
  const ll = $('.logo-link'), main = $('.main'), hero = $('.hero'), card = $('.pcard.assistant');
  const tile = hero?.querySelector('.hs-tile');
  const off = () => {
    ll?.classList.remove('ready', 'on');
    stopLink();
    llOn = false;
    llLast = null;
    return null;
  };
  // Page sans l'en-tête : le filament est seulement masqué (par le CSS), prêt pour le retour sans rien recalculer
  if (!withHero) return ll?.classList.contains('ready') ? llLast && { ...llLast, fresh: false } : null;
  // Le logo doit être à l'écran (pas défilé hors de la page)
  if (!ll || !main || !hero || !card || !tile || !wide() || !shown(tile)) return off();
  // L'en-tête arrive en montant avec la page : on le mesure à sa place finale (sans ce décalage provisoire)
  const ty = new DOMMatrixReadOnly(getComputedStyle(hero).transform).m42;
  const mv = (r) => ({ left: r.left, right: r.right, width: r.width, top: r.top - ty, bottom: r.bottom - ty });
  const h = mv(hero.getBoundingClientRect()), c = card.getBoundingClientRect(), t = mv(tile.getBoundingClientRect());
  const yt = aiIconY(card);
  // L'Assistant doit être à côté de l'en-tête (pas dessous, comme sur tablette en portrait)
  if (yt == null || c.left < h.right || c.top > h.bottom || yt < 0 || yt > innerHeight) return off();
  const segs = ringSegments(hero, tile, ty).filter(([a, b]) => Math.max(a.x, b.x) > t.left + t.width / 2);
  if (!segs.length) return off();
  // Point d'anneau à la hauteur du logo de l'IA (le plus à droite), sinon le plus proche de l'arrivée
  let s = null;
  for (const [a, b] of segs) {
    if ((a.y - yt) * (b.y - yt) > 0 || a.y === b.y) continue;
    const x = a.x + ((yt - a.y) / (b.y - a.y)) * (b.x - a.x);
    if (!s || x > s.x) s = { x, y: yt };
  }
  const e = { x: c.left, y: yt };
  if (!s) for (const [a] of segs) if (!s || Math.hypot(a.x - e.x, a.y - e.y) < Math.hypot(s.x - e.x, s.y - e.y)) s = { ...a };
  // Repère du filament : la boîte qui contient le tracé (avec une marge pour les lueurs)
  const m = main.getBoundingClientRect(), st = main.scrollTop, pad = 14;
  const x0 = Math.min(s.x, e.x) - pad, y0 = Math.min(s.y, e.y) - pad;
  const w = Math.max(s.x, e.x) - x0 + pad, hh = Math.abs(s.y - e.y) + 2 * pad;
  const P = (q) => `${(q.x - x0).toFixed(1)} ${(q.y - y0).toFixed(1)}`;
  let d, pts = [s, e];
  if (Math.abs(s.y - e.y) < 1) d = `M${P(s)} L${P(e)}`;
  else {
    const gx = (h.right + c.left) / 2, dy = e.y - s.y, k = Math.sign(dy);
    const r = Math.max(0, Math.min(10, Math.abs(dy) / 2, gx - s.x, e.x - gx));
    const a1 = { x: gx - r, y: s.y }, c1 = { x: gx, y: s.y }, b1 = { x: gx, y: s.y + k * r };
    const a2 = { x: gx, y: e.y - k * r }, c2 = { x: gx, y: e.y }, b2 = { x: gx + r, y: e.y };
    d = `M${P(s)} L${P(a1)} Q${P(c1)} ${P(b1)} L${P(a2)} Q${P(c2)} ${P(b2)} L${P(e)}`;
    // Le même tracé en points (virages découpés), que l'impulsion suit
    const turn = (a, c, b) => [0.25, 0.5, 0.75, 1].map((t) => ({ x: (1 - t) ** 2 * a.x + 2 * t * (1 - t) * c.x + t * t * b.x, y: (1 - t) ** 2 * a.y + 2 * t * (1 - t) * c.y + t * t * b.y }));
    pts = [s, a1, ...turn(a1, c1, b1), a2, ...turn(a2, c2, b2), e];
  }
  set(ll, 'left', `${(x0 - m.left).toFixed(1)}px`);
  set(ll, 'top', `${(y0 - m.top + st).toFixed(1)}px`);
  set(ll, 'width', `${w.toFixed(1)}px`);
  set(ll, 'height', `${hh.toFixed(1)}px`);
  const svg = ll.querySelector('svg'), grad = ll.querySelector('#ll-g');
  attr(svg, 'viewBox', `0 0 ${w.toFixed(1)} ${hh.toFixed(1)}`);
  attr(grad, 'x1', (s.x - x0).toFixed(1));
  attr(grad, 'x2', (e.x - x0).toFixed(1));
  if (d !== llPath) {
    llPath = d;
    ll.querySelector('.ll-line').setAttribute('d', d);
    llPts = pts.map((q) => ({ x: q.x - x0, y: q.y - y0 }));
    llRun?.cancel();
    llRun = null;
  }
  set(ll, '--ll-sx', `${(s.x - x0).toFixed(1)}px`);
  set(ll, '--ll-sy', `${(s.y - y0).toFixed(1)}px`);
  set(ll, '--ll-ex', `${(e.x - x0).toFixed(1)}px`);
  set(ll, '--ll-ey', `${(e.y - y0).toFixed(1)}px`);
  ll.classList.add('ready');
  const fresh = !!job && !llOn;
  llOn = !!job;
  // Le filament s'illumine quand l'Assistant rédige ; ses impulsions, elles, partent tout le temps
  if (ll.classList.contains('on') !== llOn) ll.classList.toggle('on', llOn);
  startLink(ll);
  llLast = { f: Math.min(0.95, Math.max(0.05, (yt - c.top) / c.height)), fresh };
  return llLast;
}

/** Impulsions du logo vers l'Assistant, au rythme de l'aura de la barre (comme le filament du vocal). */
function startLink(ll) {
  if (llAnims.length && llRun) return;
  const ref = $('.side-aura .sa-run')?.getAnimations()[0];
  if (!ref || ref.currentTime == null || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const T = { duration: ref.effect.getTiming().duration, iterations: Infinity };
  const fresh = [];
  // L'impulsion part de l'anneau juste avant chaque cycle et arrive sur l'Assistant quand ses lueurs partent
  const run = !llRun && runFrames(llPts);
  if (run) fresh.push(llRun = ll.querySelector('.ll-run').animate(run, T));
  if (!llAnims.length) fresh.push(...(llAnims = [
    ll.querySelector('.ll-src').animate([
      { offset: 0, transform: 'scale(1)', opacity: 0.75 }, { offset: 0.8, transform: 'scale(1)', opacity: 0.75 },
      { offset: 0.88, transform: 'scale(1.6)', opacity: 1 }, { offset: 1, transform: 'scale(1)', opacity: 0.75 }], T),
    ll.querySelector('.ll-dst i').animate([
      { offset: 0, transform: 'scale(1.7)', opacity: 1 }, { offset: 0.14, transform: 'scale(1)', opacity: 0.75 }, { offset: 1, transform: 'scale(1)', opacity: 0.75 }], T),
  ]));
  const anims = fresh;
  const sync = () => { const t = ref.currentTime; if (t != null) anims.forEach((a) => { if (a.playState !== 'idle') a.currentTime = t; }); };
  sync();
  Promise.all(anims.map((a) => a.ready)).then(sync, () => {});
}
function stopLink() {
  [...llAnims, llRun].forEach((a) => a?.cancel());
  llAnims = [];
  llRun = null;
}

/**
 * Images clés de l'impulsion le long du tracé (points dans le repère du filament). Elle avance par « transform »
 * (déplacement et orientation), que la carte graphique anime seule : un tracé « offset-path » ferait recalculer les
 * styles à chaque image, en permanence puisque le logo alimente l'Assistant même au repos.
 */
function runFrames(pts) {
  const segs = [];
  let L = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 0.01) continue;
    segs.push({ a, b, at: L, len, deg: (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI });
    L += len;
  }
  if (!segs.length) return null;
  const S = 0.88; // l'impulsion court de 88 % du cycle à la fin
  const T = (q, deg) => `translate(${(q.x - 6).toFixed(1)}px, ${(q.y - 1.5).toFixed(1)}px) rotate(${deg.toFixed(1)}deg)`;
  const frames = [{ offset: 0, opacity: 0, transform: T(segs[0].a, segs[0].deg) }, { offset: S, opacity: 0 }, { offset: 0.895, opacity: 1 }, { offset: 0.99, opacity: 1 }, { offset: 1, opacity: 0 }];
  const at = (d) => Math.min(1, S + ((1 - S) * d) / L);
  for (const g of segs) frames.push({ offset: at(g.at), transform: T(g.a, g.deg) }, { offset: at(g.at + g.len), transform: T(g.b, g.deg) });
  return frames.sort((x, y) => x.offset - y.offset);
}

function set(el, name, value) { if (el.style.getPropertyValue(name) !== value) el.style.setProperty(name, value); }
function attr(el, name, value) { if (el.getAttribute(name) !== value) el.setAttribute(name, value); }

/** Filament affiché : { top, w, ym } (haut dans .main, longueur, hauteur du départ dans la barre en %). */
let cur = null;
let glide = null;
function apply(v) {
  cur = v;
  const link = $('.aura-link'), sidebar = $('.sidebar');
  if (!link || !sidebar) return;
  set(link, '--al-top', `${Math.round(v.top)}px`);
  set(link, '--al-w', `${Math.round(v.w)}px`);
  set(sidebar, '--ym', `${v.ym.toFixed(2)}%`);
}
const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const phase = (t, a, b) => ease(Math.min(1, Math.max(0, (t - a) / (b - a))));
const mix = (a, b, k) => a + (b - a) * k;

/**
 * Le filament change de bloc en trois temps, sans jamais passer par-dessus une carte : il se rétracte dans l'allée
 * le long de la barre, y glisse jusqu'à la bonne hauteur, puis s'allonge jusqu'au bloc. Les lueurs de la barre
 * suivent son point de départ.
 */
function moveTo(g, animate) {
  if (glide && !animate) { glide.to = g; return; } // glissement en cours : nouvelle arrivée (remesure)
  if (glide) cancelAnimationFrame(glide.raf);
  glide = null;
  if (!animate || !cur || matchMedia('(prefers-reduced-motion: reduce)').matches) { apply(g); return; }
  const sb = $('.sidebar').getBoundingClientRect();
  const lefts = [...document.querySelectorAll('.view.active .glass')].map((e) => e.getBoundingClientRect()).filter((r) => r.width && r.left > sb.right).map((r) => r.left);
  const alley = Math.max(8, (lefts.length ? Math.min(...lefts) : sb.right + 20) - sb.right - 4); // largeur libre le long de la barre
  const from = { ...cur };
  const same = Math.abs(from.top - g.top) < 4; // même hauteur : il suffit de l'allonger ou de le raccourcir
  const D = same ? 500 : 950;
  const t0 = performance.now();
  glide = { to: g, raf: 0 };
  const step = (now) => {
    if (!glide) return;
    const t = Math.min(1, (now - t0) / D), to = glide.to;
    const mid = Math.min(alley, from.w, to.w);
    const w = same ? mix(from.w, to.w, ease(t)) : t < 0.6 ? mix(from.w, mid, phase(t, 0, 0.3)) : mix(mid, to.w, phase(t, 0.65, 1));
    const k = same ? 1 : phase(t, 0.22, 0.72);
    apply({ top: mix(from.top, to.top, k), w, ym: mix(from.ym, to.ym, k) });
    if (t < 1) glide.raf = requestAnimationFrame(step);
    else { glide = null; apply(to); }
  };
  glide.raf = requestAnimationFrame(step);
}

/**
 * Deux lueurs partent du point d'arrivée du filament (bord gauche, à la hauteur f) et font le tour du bloc, l'une par
 * le haut, l'autre par le bas, sur des trajets de même longueur, pour se rejoindre en face (bord droit, hauteur 1 - f),
 * avec un éclair. Même rythme que l'aura : l'impulsion du filament arrive au début de chaque cycle.
 */
function ring(el, f, late) {
  let s = rings.get(el);
  const { width: w, height: h } = el.getBoundingClientRect();
  if (s && (!w || !h)) return; // bloc masqué (autre page) : son aura l'attend telle quelle
  if (s && Math.abs(s.f - f) < 0.02 && Math.abs(s.w - w) < 2 && Math.abs(s.h - h) < 2) return;
  if (!s) {
    if (getComputedStyle(el).position === 'static') el.classList.add('ai-pos');
    el.insertAdjacentHTML('beforeend', '<span class="ai-halo" aria-hidden="true"></span><span class="ai-flash" aria-hidden="true"></span><span class="ai-ring" aria-hidden="true"><span class="ai-run"><i></i></span><span class="ai-run"><i></i></span></span>');
    s = { anims: [] };
    rings.set(el, s);
    // Le bloc s'allume quand le filament l'a rejoint
    s.timer = setTimeout(() => el.classList.add('ai-on'), late ? 750 : 0);
  }
  Object.assign(s, { f, w, h });
  s.anims.forEach((a) => a.cancel());
  s.anims = [];
  const ref = $('.side-aura .sa-run')?.getAnimations()[0];
  if (!ref || ref.currentTime == null || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const L = w + h, A = 0.02, B = 0.42; // part du cycle où les lueurs courent
  const at = (d) => A + (B - A) * (d / L);
  const P = (x, y) => ({ transform: `translate(${(x * 100).toFixed(2)}%, ${(y * 100).toFixed(2)}%)` });
  const path = (a, b) => [{ offset: 0, ...P(0, f) }, { offset: A, ...P(0, f) }, { offset: at(a), ...P(0, b) }, { offset: at(a + w), ...P(1, b) }, { offset: B, ...P(1, 1 - f) }, { offset: 1, ...P(1, 1 - f) }];
  const glow = [{ offset: 0, opacity: 0 }, { offset: A + 0.01, opacity: 1 }, { offset: B - 0.03, opacity: 1 }, { offset: B + 0.04, opacity: 0 }, { offset: 1, opacity: 0 }];
  const flash = [{ offset: 0, opacity: 0 }, { offset: B - 0.02, opacity: 0 }, { offset: B + 0.03, opacity: 0.9 }, { offset: B + 0.2, opacity: 0 }, { offset: 1, opacity: 0 }];
  const T = { duration: ref.effect.getTiming().duration, iterations: Infinity };
  const runs = el.querySelectorAll(':scope > .ai-ring > .ai-run');
  s.anims = [
    runs[0].animate(path(f * h, 0), T), runs[1].animate(path((1 - f) * h, 1), T),
    ...[...el.querySelectorAll(':scope > .ai-ring i')].map((i) => i.animate(glow, T)),
    el.querySelector(':scope > .ai-flash').animate(flash, T),
  ];
  const anims = s.anims;
  const sync = () => { const t = ref.currentTime; if (t != null) anims.forEach((a) => { if (a.playState !== 'idle') a.currentTime = t; }); };
  sync();
  // Une fois démarrées (une image plus tard), on les remet à l'heure exacte de l'aura
  Promise.all(anims.map((a) => a.ready)).then(sync, () => {});
}

function unring(el) {
  const s = rings.get(el);
  rings.delete(el);
  clearTimeout(s?.timer);
  el.classList.remove('ai-on');
  const done = () => {
    if (rings.has(el)) return; // rallumé entre-temps
    s?.anims.forEach((a) => a.cancel());
    el.querySelectorAll(':scope > .ai-ring, :scope > .ai-halo, :scope > .ai-flash').forEach((x) => x.remove());
    el.classList.remove('ai-pos');
  };
  if (el.isConnected) setTimeout(done, 600); else done();
}

export function bindAiAura() {
  addEventListener('resize', refreshAiAura);
  // Défilement (page, conversation) : le filament du logo suit le logo de l'IA dans l'Assistant
  document.addEventListener('scroll', () => { if (jobs.size || heroShown()) refreshAiAura(); }, { capture: true, passive: true });
}
