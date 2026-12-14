// Rubik's cube de l'Assistant, à côté de sa réponse : ses couches tournent quand l'assistant réfléchit,
// plus vite quand il écrit, puis il se résout et se pose. Animations par l'API Web Animations
// (transformations calculées par la carte graphique) : rien ne tourne au repos, et rien ne bouge
// si le système demande moins d'animations.

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// Cube tout blanc : chaque face a sa nuance de blanc (triplets RVB), pour garder le relief et voir les couches
// se mélanger : avant, dessus, droite, puis arrière, dessous, gauche
const FACE = { pz: '240 240 247', ny: '255 255 255', px: '208 208 222', nz: '226 226 236', py: '196 196 212', nx: '233 233 242' };
const S = 7; // côté d'un petit cube (px)
const P = S + 0.9; // pas entre deux petits cubes
const VIEW = 'rotateX(-28deg) rotateY(-40deg)';

// ---------------------------------------------------------------------------
// Icône fixe (messages terminés) : le même cube vu de la même façon, dessiné en SVG.
// ---------------------------------------------------------------------------
function isoSvg() {
  const view = new DOMMatrix(VIEW);
  const pt = (x, y, z) => { const p = view.transformPoint(new DOMPoint(x, y, z)); return [p.x, p.y]; };
  const h = (3 * P - 0.9) / 2; // demi-côté du grand cube
  const polys = [];
  // Faces visibles : avant (+z), dessus (-y), droite (+x). u, v : position de la case sur la face
  const faces = [
    ['pz', (u, v) => [u, v, h]],
    ['ny', (u, v) => [u, -h, v]],
    ['px', (u, v) => [h, v, -u]],
  ];
  for (const [k, at] of faces) {
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
      const u0 = -h + i * P, v0 = -h + j * P, u1 = u0 + S, v1 = v0 + S;
      const xy = [at(u0, v0), at(u1, v0), at(u1, v1), at(u0, v1)].map((p) => pt(...p));
      const pts = xy.map((q) => q.map((n) => n.toFixed(2)).join(',')).join(' ');
      polys.push(`<polygon class="tc-f f-${k}" points="${pts}" style="--c:${FACE[k]}"/>`);
    }
  }
  const r = 18.5; // 1 unité = 1 pixel : même taille que le cube en 3D
  // Les joints entre les cases, comme sur le cube en 3D
  const H = h + 0.2;
  const shell = `<polygon class="tc-body" points="${[[-H, -H, H], [-H, -H, -H], [H, -H, -H], [H, H, -H], [H, H, H], [-H, H, H]].map((q) => pt(...q).map((n) => n.toFixed(2)).join(',')).join(' ')}"/>`;
  return `<svg class="tc-svg" viewBox="${-r} ${-r} ${2 * r} ${2 * r}" aria-hidden="true">${shell}${polys.join('')}</svg>`;
}
let ICON = null;
/** Icône fixe de l'assistant (HTML). */
export const cubeIcon = () => (ICON ??= isoSvg());

// ---------------------------------------------------------------------------
// Cube en 3D : ses couches tournent (il se mélange puis se résout, en boucle)
// ---------------------------------------------------------------------------
const AXES = { x: [1, 0, 0, 'rotateX', 'm41'], y: [0, 1, 0, 'rotateY', 'm42'], z: [0, 0, 1, 'rotateZ', 'm43'] };
const snap = (m) => DOMMatrix.fromFloat64Array(m.toFloat64Array().map((v, i) => (i >= 12 && i < 15 ? Math.round(v / P) * P : Math.round(v))));

/** Cube animé pour la réponse en cours : { el, set('think' | 'speak' | 'idle') }. */
export function makeCube() {
  const el = document.createElement('span');
  el.className = 'tcube';
  const view = document.createElement('span');
  view.className = 'tc-view';
  el.append(view);
  const cubies = [];
  const SLOTS = [['px', 'rotateY(90deg)'], ['nx', 'rotateY(-90deg)'], ['ny', 'rotateX(90deg)'], ['py', 'rotateX(-90deg)'], ['pz', ''], ['nz', 'rotateY(180deg)']];
  for (const x of [-1, 0, 1]) for (const y of [-1, 0, 1]) for (const z of [-1, 0, 1]) {
    if (!x && !y && !z) continue;
    const c = document.createElement('span');
    c.className = 'tc-cb';
    const out = { px: x === 1, nx: x === -1, ny: y === -1, py: y === 1, pz: z === 1, nz: z === -1 };
    c.innerHTML = SLOTS.map(([k, r]) => `<i class="f-${k}${out[k] ? '' : ' in'}" style="transform:${r} translateZ(${S / 2}px);${out[k] ? `--c:${FACE[k]}` : ''}"></i>`).join('');
    const m = new DOMMatrix().translate(x * P, y * P, z * P);
    c.style.transform = m.toString();
    view.append(c);
    cubies.push({ el: c, m });
  }
  let state = 'idle';
  let running = false;
  let spin = null;
  const turn = async ({ axis, layer, dir }, ms) => {
    const [ax, ay, az, fn, k] = AXES[axis];
    const group = cubies.filter((c) => Math.round(c.m[k] / P) === layer);
    const anims = group.map((c) => c.el.animate([{ transform: `${fn}(0deg) ${c.m}` }, { transform: `${fn}(${90 * dir}deg) ${c.m}` }], { duration: ms, easing: 'cubic-bezier(.5,0,.2,1)', fill: 'forwards' }));
    await Promise.all(anims.map((a) => a.finished.catch(() => {})));
    for (const c of group) { c.m = snap(new DOMMatrix().rotateAxisAngle(ax, ay, az, 90 * dir).multiply(c.m)); c.el.style.transform = c.m.toString(); }
    anims.forEach((a) => a.cancel());
  };
  const randomMove = (prev) => {
    const axes = ['x', 'y', 'z'].filter((a) => a !== prev?.axis);
    return { axis: axes[Math.floor(Math.random() * axes.length)], layer: [-1, 0, 1][Math.floor(Math.random() * 3)], dir: Math.random() < 0.5 ? -1 : 1 };
  };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const loop = async () => {
    if (running) return;
    running = true;
    const stack = [];
    let solving = false;
    while (state !== 'idle' || stack.length) {
      const ms = state === 'idle' ? 110 : state === 'speak' ? 230 : 360;
      if (state !== 'idle' && !solving) {
        const mv = randomMove(stack.at(-1));
        stack.push(mv);
        await turn(mv, ms);
        if (stack.length >= 4) solving = true;
      } else {
        const mv = stack.pop();
        await turn({ ...mv, dir: -mv.dir }, ms);
        if (!stack.length) solving = false;
      }
      if (state === 'think') await wait(120);
    }
    running = false;
  };
  const set = (s) => {
    if (s === state) return;
    state = s;
    el.dataset.state = s;
    if (reduced()) return;
    if (s !== 'idle') {
      spin ??= view.animate([{ transform: `${VIEW}` }, { transform: 'rotateX(-28deg) rotateY(320deg)' }], { duration: 9000, iterations: Infinity });
      spin.updatePlaybackRate(s === 'speak' ? 1.8 : 1);
      loop();
    } else if (spin) {
      // Finit le tour en cours, plus vite, pour se poser exactement dans la position de repos
      const a = spin;
      spin = null;
      a.effect.updateTiming({ iterations: Math.floor(a.effect.getComputedTiming().currentIteration || 0) + 1 });
      a.updatePlaybackRate(4);
    }
  };
  return { el, set };
}
