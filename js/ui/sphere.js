// La sphère, à la place du bouton micro : du métal liquide (js/ui/metal.js) qui ondule en permanence, réagit à la voix pendant
// l'enregistrement et se laisse toucher (js/ui/metal-touch.js). Sans puce graphique capable de le dessiner : une sphère de points.
// Dessinée à deux endroits, jamais en même temps : la page « Nouvelle transcription » et l'écran d'enregistrement (js/ui/focus.js).
// Elle ne s'arrête que si on ne la voit pas (autre page, Assistant ouvert, appli en arrière-plan) ou si les animations sont coupées.
// Pour ne pas chauffer l'appareil, elle est dessinée deux fois moins souvent pendant un long enregistrement : dans le direct,
// quand plus personne ne parle (HUSH) ; avec « Transcrire plus tard », au bout de 20 s (AWAKE). Un toucher lui rend sa cadence.
import { isPhone } from './core.js';
import { calm, onMotion } from './motion.js';
import { metalGL } from './metal.js';
import { bindTouch, touchReset, touchState, touchStep, touching } from './metal-touch.js';

const N = 560, BOX = 340, R = 118, TAU = Math.PI * 2; // (dessin fait pour un carré de 340 ; mis à l'échelle ensuite)
const GOLD = Math.PI * (3 - Math.sqrt(5));
const DEPTHS = 6; // paliers de luminosité : un seul tracé par palier, bien plus léger qu'un tracé par point
const AWAKE = 20_000, HUSH = 4000, VOICE = 0.08; // (VOICE : niveau au-dessus duquel quelqu'un parle)
const PTS = Array.from({ length: N }, (_, i) => {
  const y = 1 - (2 * (i + 0.5)) / N, q = Math.sqrt(1 - y * y), f = i * GOLD;
  return { x: Math.cos(f) * q, y, z: Math.sin(f) * q, k: (f * 3 + y * 7) % TAU };
});
const RINGS = [[152, 0.3, 1], [162, -0.34, -0.76]]; // rayon, inclinaison, sens et vitesse
const X = new Float32Array(N), Y = new Float32Array(N), Z = new Float32Array(N);

const views = []; // { c, css, px, focus } puis { gl } (métal) ou { ctx } (points)
let t = 1.3, lvl = 0, target = 0, awake = 0, heard = 0, raf = 0, last = 0; // (raf : une image est déjà prévue)
let col = '124 108 255', light = false;
const coarse = matchMedia('(pointer: coarse)');

const shown = () => {
  const { classList: b } = document.body, focus = b.contains('focus-on');
  if (isPhone() && b.contains('sheet-open') && b.contains('sheet-full') && !focus) return null; // (l'Assistant la recouvre)
  return views.find((v) => v.focus === focus && v.px > 0);
};
const slow = () => {
  const { classList: b } = document.body, now = performance.now();
  return b.contains('focus-on') && (b.contains('rec-eco') ? now > awake : now > heard + HUSH);
};

function draw(v) {
  if (v.gl) { v.gl({ px: v.px, t, lvl, col: col.split(/\s+/).map(Number), day: light && !v.focus, touch: touchState() }); return; }
  const { ctx: x, px } = v, day = light && !v.focus;
  const ink = day ? col.split(/\s+/).map((c) => Math.round(c * 0.72)).join(' ') : col;
  const A = (a) => `rgb(${ink} / ${a})`;
  const bright = day ? A : (a) => `rgb(255 255 255 / ${a})`;
  const disc = (r, stops) => {
    const g = x.createRadialGradient(0, 0, 0, 0, 0, r);
    stops.forEach(([o, c]) => g.addColorStop(o, c));
    x.fillStyle = g;
    x.beginPath(); x.arc(0, 0, r, 0, TAU); x.fill();
  };
  x.setTransform(px / BOX, 0, 0, px / BOX, px / 2, px / 2);
  x.clearRect(-BOX / 2, -BOX / 2, BOX, BOX);
  // Lueur derrière
  const h = 0.4 + lvl * 0.35;
  disc(BOX / 2, [[0, A(h)], [0.45, A(h * 0.38)], [1, A(0)]]);
  // Les points, tournés puis projetés
  const cy = Math.cos(t * 0.35), sy = Math.sin(t * 0.35), rx = 0.42 + Math.sin(t * 0.3) * 0.12, cx = Math.cos(rx), sx = Math.sin(rx);
  const r = R + lvl * 12, amp = 0.025 + 0.13 * lvl;
  for (let i = 0; i < N; i++) {
    const p = PTS[i], w = 1 + amp * Math.sin(p.k + t * 3);
    const px1 = (p.x * cy + p.z * sy) * w, pz1 = (p.z * cy - p.x * sy) * w, y0 = p.y * w;
    const y1 = y0 * cx - pz1 * sx, z1 = y0 * sx + pz1 * cx, k = (1.75 / (1.9 - z1 * 0.42)) * r;
    X[i] = px1 * k; Y[i] = y1 * k; Z[i] = z1;
  }
  // Les fils entre voisins, devant seulement
  x.lineWidth = day ? 0.9 : 0.7;
  for (const near of [false, true]) {
    x.strokeStyle = A(near ? 0.34 : 0.18);
    x.beginPath();
    for (let i = 0; i < N; i++) {
      if (Z[i] < -0.1 || (Z[i] > 0.45) !== near) continue;
      for (const d of [13, 21, 34]) {
        const j = i + d;
        if (j >= N || Z[j] < -0.1 || Math.hypot(X[i] - X[j], Y[i] - Y[j]) > 27) continue;
        x.moveTo(X[i], Y[i]); x.lineTo(X[j], Y[j]);
      }
    }
    x.stroke();
  }
  for (let b = 0; b < DEPTHS; b++) {
    const d = (b + 0.5) / DEPTHS, s = 0.7 + 1.8 * d;
    x.fillStyle = d > 0.74 ? bright(day ? 1 : 0.35 + 0.6 * d) : A(0.18 + 0.8 * d);
    x.beginPath();
    for (let i = 0; i < N; i++) {
      if (Math.min(DEPTHS - 1, Math.max(0, Math.floor(((Z[i] + 1) / 2) * DEPTHS))) !== b) continue;
      if (b < 2) { x.rect(X[i] - s, Y[i] - s, s * 1.8, s * 1.8); continue; } // (au fond, minuscules : un carré suffit)
      x.moveTo(X[i] + s, Y[i]); x.arc(X[i], Y[i], s, 0, TAU);
    }
    x.fill();
  }
  // Le cœur, qui grossit avec la voix
  disc(56 + lvl * 24, [[0, day ? A(0.6) : `rgb(255 255 255 / ${0.75 + lvl * 0.2})`], [0.3, A(0.6)], [1, A(0)]]);
  // Les deux orbites et leur point
  for (const [ro, tilt, sp] of RINGS) {
    const a = t * sp, ox = Math.cos(a) * ro, oy = Math.sin(a) * ro * 0.3, c = Math.cos(tilt), s = Math.sin(tilt);
    x.lineWidth = 1; x.strokeStyle = A(day ? 0.6 : 0.42);
    x.beginPath(); x.ellipse(0, 0, ro, ro * 0.3, tilt, 0, TAU); x.stroke();
    x.save(); x.translate(ox * c - oy * s, ox * s + oy * c);
    disc(9, [[0, A(0.8)], [1, A(0)]]);
    x.fillStyle = bright(0.95); x.beginPath(); x.arc(0, 0, 2.8, 0, TAU); x.fill();
    x.restore();
  }
}

function tick(now) {
  raf = 0;
  const v = shown();
  if (!v || calm()) return;
  // Métal : à la vitesse de l'écran dès qu'on le touche ou que quelqu'un parle, 30 images par seconde le reste du temps.
  // Points : 20 images par seconde en tactile, pour ménager la batterie ; 30 sur ordinateur.
  const quick = v.gl && (touching() || lvl > 0.03), gap = quick ? 12 : slow() ? 90 : !v.gl && coarse.matches ? 48 : 31;
  if (now - last >= gap) {
    const dt = Math.min(0.15, (now - last) / 1000);
    last = now;
    lvl += (target - lvl) * (1 - Math.exp(-dt * 9));
    if (v.gl) { touchStep(dt); if (quick) pace(v, dt); }
    t += dt;
    draw(v);
  }
  next(gap);
}
/** Puce graphique trop lente pour suivre (moins de 30 images par seconde) : le métal est dessiné un peu moins fin. */
function pace(v, dt) {
  v.late = dt > 0.034 ? (v.late || 0) + 1 : Math.max(0, (v.late || 0) - 1);
  if (v.late < 20 || v.fine < 0.6) return;
  v.late = 0; v.fine *= 0.75;
  fit(v);
}
/** Prochaine image : on dort entre deux, au lieu de se réveiller à chaque rafraîchissement de l'écran. */
function next(gap) {
  raf = 1;
  setTimeout(() => requestAnimationFrame(tick), Math.max(0, gap - 20));
}

/** Redessine, et relance le mouvement si la sphère est affichée (l'écran a changé, les animations reviennent…). */
export function wakeSphere() {
  const v = shown();
  if (!v || raf) return;
  draw(v);
  if (calm()) return;
  last = performance.now();
  next(0);
}
/** En cours d'enregistrement (elle suit la voix), en pause ou au repos (elle tourne seulement). */
export function sphereLive(on) {
  if (!on) target = 0;
  if (on) { heard = performance.now(); awake = heard + AWAKE; }
  wakeSphere();
}
/** Niveau de la voix, de 0 à 1. */
export function sphereLevel(l) {
  target = l;
  if (l >= VOICE) heard = performance.now();
}
/** Couleur de la sphère (« r g b »), pour les grains qui en sortent (js/ui/grains.js). */
export const sphereInk = () => col;

function readTheme() {
  const root = document.documentElement, c = getComputedStyle(root).getPropertyValue('--sel-a').trim() || col, d = root.dataset.theme === 'light';
  if (c === col && d === light) return;
  col = c; light = d;
  wakeSphere();
}

/** Choisit le dessin la première fois qu'on voit la sphère : métal si la puce graphique suit, points sinon. */
function prepare(v) {
  try { v.gl = metalGL(v.c); } catch (e) { console.warn(e); }
  if (v.gl) return true;
  v.ctx = v.c.getContext('2d');
  if (v.ctx) return true;
  // (le métal a échoué en cours de route : ce canvas ne peut plus servir à autre chose, un neuf prend sa place)
  const c = v.c.cloneNode();
  ro.unobserve(v.c); v.c.replaceWith(c); v.c = c; v.ctx = c.getContext('2d'); ro.observe(c);
  return false;
}
/** Taille du dessin, en pixels de l'écran. */
function fit(v) {
  const dpr = devicePixelRatio || 1, was = v.px;
  v.px = v.gl ? Math.min(960, Math.round(v.css * Math.min(dpr, v.focus ? 2 : 3) * v.fine)) : Math.round(v.css * Math.min(dpr, v.focus ? 1.5 : 2));
  if (!v.px || v.px === was) return;
  v.c.width = v.c.height = v.px;
  draw(v);
  wakeSphere();
}
const ro = new ResizeObserver((list) => list.forEach(({ target: c, contentRect }) => {
  const v = views.find((o) => o.c === c);
  if (!v) return;
  v.css = contentRect.width;
  if (v.css && !v.gl && !v.ctx && !prepare(v)) return;
  fit(v);
}));

export function bindSphere() {
  for (const [id, focus] of [['#rec-sphere', false], ['#fx-sphere', true]]) {
    const c = document.querySelector(id);
    if (!c) continue;
    const v = { c, css: 0, px: 0, fine: 1, focus };
    views.push(v);
    ro.observe(c);
    bindTouch(focus ? c : c.parentElement, c, () => !!v.gl && !calm(), wakeSphere);
    // L'appareil a repris la mémoire de la puce graphique (appli longtemps en arrière-plan) : on refait le dessin à son retour
    c.addEventListener('webglcontextlost', (e) => e.preventDefault());
    c.addEventListener('webglcontextrestored', () => { v.gl = metalGL(c); if (v.gl) { draw(v); wakeSphere(); } });
  }
  readTheme();
  new MutationObserver(readTheme).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'style'] });
  document.querySelector('#focus').addEventListener('pointerdown', () => { heard = performance.now(); awake = heard + AWAKE; });
  onMotion(() => { lvl = target = 0; touchReset(); wakeSphere(); });
}
