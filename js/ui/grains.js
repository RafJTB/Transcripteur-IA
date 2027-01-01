// Les mots qui sortent de la sphère : pendant le direct, des grains de lumière quittent la sphère et forment chaque mot nouveau.
// Un seul calque par-dessus l'écran d'enregistrement (js/ui/focus.js), dessiné seulement pendant un vol (moins de 3 secondes), retiré ensuite.
import { calm, onMotion } from './motion.js';
import { sphereInk } from './sphere.js';

const MAX = 24; // mots animés à la fois : au-delà (longue attente du modèle), les premiers s'affichent directement
const FLY = 560, LAND = 430, SHOW = 340, FADE = 300; // ms : vol d'un grain, arrivée du mot après son départ, apparition du mot, extinction
const coarse = matchMedia('(pointer: coarse)');
const ease = (k) => (k < 0.5 ? 2 * k * k : 1 - (2 - 2 * k) ** 2 / 2);

let flights = new Map(); // numéro du mot → { at, land, grains, el }
let next = 0, raf = 0, last = 0, c = null, x = null, glow = null, ink = '', dpr = 1;
const probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true });

/** Halo d'un grain, à la couleur du thème : une petite image, bien plus légère à poser qu'un dégradé par grain. */
function halo() {
  if (ink === sphereInk()) return;
  ink = sphereInk();
  glow = Object.assign(document.createElement('canvas'), { width: 48, height: 48 });
  const g = glow.getContext('2d'), r = g.createRadialGradient(24, 24, 0, 24, 24, 24);
  [[0, 0.9], [0.35, 0.3], [1, 0]].forEach(([o, a]) => r.addColorStop(o, `rgb(${ink} / ${a})`));
  g.fillStyle = r;
  g.fillRect(0, 0, 48, 48);
}

/** Des points pris dans le dessin du mot : là où ses grains vont se poser (par rapport à son coin). */
function pointsOf(el) {
  const s = getComputedStyle(el), { width: w, height: h } = el.getBoundingClientRect(), size = parseFloat(s.fontSize);
  const W = probe.canvas.width = Math.max(1, Math.ceil(w)), H = probe.canvas.height = Math.max(1, Math.ceil(h));
  probe.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
  probe.fillText(el.textContent, 0, h / 2 + size * 0.35, W);
  const { data } = probe.getImageData(0, 0, W, H), on = [];
  for (let j = 0; j < H; j += 2) for (let i = 0; i < W; i += 2) if (data[(j * W + i) * 4 + 3] > 130) on.push([i, j]);
  const n = Math.min(on.length, coarse.matches ? 10 + el.textContent.length * 5 : 14 + el.textContent.length * 8);
  return Array.from({ length: n }, () => on[Math.floor(Math.random() * on.length)]);
}

/** Prévoit l'arrivée des mots `from` à `to` (numéros dans la transcription) ; `wait` : délai avant le premier départ. */
export function planWords(from, to, wait = 0) {
  if (calm() || document.hidden || to <= from) return;
  const now = performance.now(), first = Math.max(from, to - MAX), gap = Math.min(130, 1100 / (to - first));
  next = Math.max(next, now + wait);
  for (let i = first; i < to; i++) {
    flights.set(i, { at: next, land: next + LAND, grains: null, el: null });
    next += gap;
  }
  if (next > now + 2200) next = now + 2200; // (le texte ne prend jamais plus de retard que ça)
}
/** Le mot doit-il encore apparaître ? Rend le délai (ms, négatif si c'est commencé), ou null s'il est déjà là. */
export function wordDelay(i) {
  const f = flights.get(i), d = f ? f.land - performance.now() : -Infinity;
  return d > -SHOW ? d : null;
}
/** Les mots viennent d'être écrits dans la page : chaque vol suit le sien, même si le texte remonte d'une ligne. */
export function trackWords(els) {
  for (const [i, f] of flights) {
    f.el = els.get(i) || (performance.now() > f.land + SHOW ? f.el : null);
    if (!f.el?.isConnected && performance.now() < f.at) flights.delete(i); // (mot retiré par le modèle avant son départ)
  }
  if (!flights.size || raf) return;
  c ??= document.querySelector('#fx-grains');
  x ??= c?.getContext('2d');
  if (!x) return;
  c.hidden = false;
  dpr = Math.min(devicePixelRatio || 1, 1.5);
  c.width = Math.round(innerWidth * dpr);
  c.height = Math.round(innerHeight * dpr);
  halo();
  raf = requestAnimationFrame(tick);
}
/** Plus aucun grain (écran quitté, animations coupées, fin de l'enregistrement). */
export function clearWords() {
  flights = new Map();
  next = 0;
  cancelAnimationFrame(raf);
  raf = 0;
  if (c) { c.hidden = true; c.width = c.height = 1; } // (mémoire rendue)
}

function tick(now) {
  raf = requestAnimationFrame(tick);
  if (now - last < (coarse.matches ? 31 : 15)) return; // (30 images par seconde au toucher, 60 à la souris)
  last = now;
  x.setTransform(dpr, 0, 0, dpr, 0, 0);
  x.clearRect(0, 0, innerWidth, innerHeight);
  let s = null;
  for (const [i, f] of flights) {
    if (now < f.at) continue;
    const end = f.land + SHOW + FADE;
    if (now > end || !f.el?.isConnected) { flights.delete(i); continue; }
    const box = f.el.getBoundingClientRect();
    if (!f.grains) {
      s ??= document.querySelector('#fx-sphere').getBoundingClientRect();
      if (!s.width || !box.width) { flights.delete(i); continue; }
      f.grains = pointsOf(f.el).map(([gx, gy]) => {
        const a = Math.random() * Math.PI * 2, r = s.width * (0.3 + Math.random() * 0.07);
        return { gx, gy, sx: s.x + s.width / 2 + Math.cos(a) * r, sy: s.y + s.height / 2 + Math.sin(a) * r, at: f.at + Math.random() * 220, bend: Math.random() * 40 - 20, r: 1.3 + Math.random() * 1.1, j: Math.random() * 6 };
      });
    }
    const out = Math.min(1, (end - now) / FADE);
    for (const g of f.grains) {
      if (now < g.at) continue;
      const q = ease(Math.min(1, (now - g.at) / FLY)), u = 1 - q, tx = box.x + g.gx, ty = box.y + g.gy;
      const mx = g.sx + (tx - g.sx) * 0.3 + g.bend, my = ty - 34 + g.bend;
      const px = u * u * g.sx + 2 * u * q * mx + q * q * tx + Math.sin(now / 110 + g.j) * 2.2 * u, py = u * u * g.sy + 2 * u * q * my + q * q * ty;
      const a = Math.min(1, (now - g.at) / 110) * out, h = g.r * 9;
      x.globalAlpha = 0.55 * a;
      x.drawImage(glow, px - h / 2, py - h / 2, h, h);
      x.globalAlpha = a;
      x.fillStyle = '#fff';
      x.beginPath(); x.arc(px, py, g.r * (1 - 0.3 * q), 0, 6.3); x.fill();
    }
  }
  x.globalAlpha = 1;
  if (!flights.size) clearWords();
}
onMotion(() => { if (calm()) clearWords(); });
