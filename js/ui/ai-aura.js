// IA au travail : quand l'IA travaille (transcription, Assistant qui rédige), l'aura de la barre de gauche alimente ce
// bloc au lieu du vocal de l'Accueil. Sur l'Accueil, le filament glisse jusqu'au bloc (par une allée libre entre les
// cartes) ; partout, deux lueurs font le tour du bloc au rythme de l'aura et se rejoignent en face. Le travail fini,
// tout revient au vocal.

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
  watch(new Set(all.map((x) => x.el).filter(Boolean)));
  const live = all.map((x) => ({ ...x, vis: shown(x.el) })).filter((x) => x.vis);
  for (const [name, j] of jobs) paintProgress(name, j);

  // Filament (Accueil, écran large) : vers le bloc le plus récent qu'il peut rejoindre, sinon vers le vocal
  const sidebar = $('.sidebar'), link = $('.aura-link'), main = $('.main');
  let goal = null, f = 0.5;
  if (live.length && home && wide() && sidebar && link && main && $('.side-aura .sa-run')) {
    const sb = sidebar.getBoundingClientRect();
    for (const x of live) {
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
  const want = new Map(wide() ? live.map((x) => [x.el, x.el === to ? f : 0.5]) : []);
  for (const el of [...rings.keys()]) if (!want.has(el)) unring(el);
  for (const [el, fr] of want) ring(el, fr, moved && el === to);
}

function set(el, name, value) { if (el.style.getPropertyValue(name) !== value) el.style.setProperty(name, value); }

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
  const sync = () => { const t = ref.currentTime; if (t != null) anims.forEach((a) => { a.currentTime = t; }); };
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
  document.addEventListener('scroll', () => { if (jobs.size) refreshAiAura(); }, { capture: true, passive: true });
}
