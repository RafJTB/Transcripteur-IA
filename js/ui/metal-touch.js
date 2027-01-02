// Toucher le métal liquide (js/ui/metal.js) : il se creuse sous le doigt, s'étire quand on le tire, puis revient en tremblant.
// Chaque contact fait des ronds à la surface, et les petites gouttes viennent vers le doigt. À la souris, il se soulève sous le pointeur.
// Un toucher bref garde son rôle (lancer ou arrêter l'enregistrement) ; dès qu'on tire ou qu'on appuie longuement, c'est un jeu :
// il ne déclenche rien.
import { RADIUS } from './metal.js';

const MOVE = 10, HOLD = 450, REACH = 0.55; // (MOVE en pixels, HOLD en ms ; REACH : étirement maximal, en rayons)
const grab = [0, 0, 1], to = [0, 0, 1], pull = [0, 0, 0], speed = [0, 0, 0], goal = [0, 0, 0], rings = new Float32Array(12).fill(-1);
let bump = 0, bumpSpeed = 0, near = 0, ring = 0;
let held = null, over = false; // doigt posé { id, x, y, at, play } ; souris au-dessus

/** État à dessiner. */
export const touchState = () => ({ grab, pull, bump, rings, near });
/** Quelque chose bouge encore à cause du doigt : la sphère passe en pleine cadence. */
export const touching = () => !!held || over || near > 0.02 || Math.abs(bump) + Math.abs(bumpSpeed) > 0.01 || Math.hypot(...pull) + Math.hypot(...speed) > 0.01 || rings.some((v, i) => i % 4 === 3 && v >= 0);

/** Fait avancer les ressorts de `dt` secondes. */
export function touchStep(dt) {
  const drag = !!held?.play, far = Math.min(1, Math.hypot(...pull) / 0.25), rest = drag ? 0.14 + 0.1 * far : held ? -0.17 : over ? 0.075 : 0;
  for (let left = Math.min(dt, 0.1); left > 0; left -= 1 / 120) { // (petits pas : le ressort reste stable même si l'image tarde)
    const h = Math.min(left, 1 / 120), [k, slow] = drag ? [320, 26] : [150, 6.5];
    for (let i = 0; i < 3; i++) { speed[i] += ((drag ? goal[i] : 0) - pull[i]) * k * h - speed[i] * slow * h; pull[i] += speed[i] * h; }
    bumpSpeed += (rest - bump) * 190 * h - bumpSpeed * (held || over ? 16 : 8) * h;
    bump += bumpSpeed * h;
  }
  const c = 1 - Math.exp(-dt * (held?.play ? 16 : held ? 40 : 10)); // (le point touché glisse vers le doigt, sans sauter)
  for (let i = 0; i < 3; i++) grab[i] += (to[i] - grab[i]) * c;
  const l = Math.hypot(...grab) || 1;
  for (let i = 0; i < 3; i++) grab[i] /= l;
  near += ((held ? 1 : 0) - near) * (1 - Math.exp(-dt * 4));
  for (let i = 3; i < 12; i += 4) if (rings[i] >= 0 && (rings[i] += dt) > 2.2) rings[i] = -1;
}
/** Tout s'arrête net (animations coupées). */
export function touchReset() {
  held = null; over = false; bump = bumpSpeed = near = 0;
  for (const a of [pull, speed, goal]) a.fill(0);
  rings.fill(-1);
}

const drop = () => { rings.set([...to, 0], ring * 4); ring = (ring + 1) % 3; };
/** Position du doigt, en rayons de la goutte depuis son centre (y vers le haut). */
const place = (c, e) => { const r = c.getBoundingClientRect(), k = (r.width / 2) * RADIUS; return [(e.clientX - r.left - r.width / 2) / k, -(e.clientY - r.top - r.height / 2) / k]; };
const aim = ([x, y]) => { const l = Math.hypot(x, y), k = l > 0.94 ? 0.94 / l : 1; to[0] = x * k; to[1] = y * k; to[2] = Math.sqrt(1 - to[0] ** 2 - to[1] ** 2); };

/** `el` reçoit les gestes, `c` est le canvas dessiné dedans ; `on()` : faux si la sphère ne peut pas suivre (dessin simple, animations coupées). */
export function bindTouch(el, c, on, wake) {
  let skip = false;
  el.addEventListener('pointerdown', (e) => {
    if (held || e.button || !on()) return;
    skip = false;
    held = { id: e.pointerId, x: e.clientX, y: e.clientY, at: e.timeStamp, play: false };
    aim(place(c, e));
    goal.fill(0);
    drop();
    el.setPointerCapture(e.pointerId); // (le doigt peut sortir de la goutte)
    wake();
  });
  el.addEventListener('pointermove', (e) => {
    if (!on()) return;
    if (!held) { // souris au-dessus
      if (e.pointerType !== 'mouse') return;
      over = true; aim(place(c, e)); wake();
      return;
    }
    if (e.pointerId !== held.id) return;
    if (Math.hypot(e.clientX - held.x, e.clientY - held.y) > MOVE) held.play = true;
    if (!held.play) return;
    const [x, y] = place(c, e);
    aim([x, y]); // le point touché suit le doigt ; au-delà du bord, le métal s'étire vers lui
    const dx = x - to[0], dy = y - to[1], l = Math.hypot(dx, dy) || 1, k = (REACH * Math.tanh(l / REACH)) / l;
    goal[0] = dx * k; goal[1] = dy * k;
  });
  const end = (e) => {
    if (e.pointerId !== held?.id) return;
    skip = held.play || e.timeStamp - held.at > HOLD;
    if (skip) drop();
    held = null;
    if (skip) setTimeout(() => { skip = false; }, 60); // (le clic éventuel arrive juste après)
  };
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(type, end);
  el.addEventListener('pointerleave', () => { over = false; });
  el.addEventListener('click', (e) => { if (skip && e.detail) { skip = false; e.preventDefault(); e.stopImmediatePropagation(); } }, true); // (clavier : jamais bloqué)
  el.addEventListener('contextmenu', (e) => { if (e.pointerType === 'touch') e.preventDefault(); }); // (appui long)
}
