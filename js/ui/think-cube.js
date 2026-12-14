// Rubik's cube de l'Assistant, à côté de sa réponse : ses couches tournent quand l'assistant réfléchit,
// plus vite quand il écrit, puis il se résout et continue de tourner doucement (accueil, dernière réponse).
// Animations par l'API Web Animations (transformations calculées par la carte graphique) : au repos, le
// mouvement est calculé d'avance et ne demande plus rien au processeur. Rien ne bouge si le système
// demande moins d'animations.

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

/**
 * Cube animé : { el, set('think' | 'speak' | 'calm' | 'idle'), settled(), stop() }.
 * - think / speak : réponse en cours ; idle : il se résout et se pose (settled() : une fois posé).
 * - calm (cube « au repos », { rest: true }) : il tourne doucement sur lui-même et ses couches horizontales font
 *   quelques quarts de tour puis reviennent, en boucle. Il ne tourne qu'autour de l'axe vertical : on ne crée que les
 *   faces qu'on peut voir (ni le dessous, ni l'intérieur sauf le dessus des couches basses), deux fois moins
 *   d'éléments à dessiner quand l'Accueil s'affiche.
 * - stop() : arrête tout (cube retiré de la page).
 */
export function makeCube({ rest = false } = {}) {
  const el = document.createElement('span');
  el.className = rest ? 'tcube rest' : 'tcube';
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
    // Cube au repos : ni le dessous, ni l'intérieur sauf le dessus des couches basses (vu quand une couche tourne).
    // Ses faces couvrent toute la case et portent elles-mêmes le joint (styles.css) : rien à voir au travers
    const seen = ([k]) => !rest || (out[k] ? k !== 'py' : k === 'ny');
    c.innerHTML = SLOTS.filter(seen).map(([k, r]) => `<i class="f-${k}${out[k] ? '' : ' in'}" style="transform:${r} translateZ(${(rest ? P : S) / 2}px);${out[k] ? `--c:${FACE[k]}` : ''}"></i>`).join('');
    const m = new DOMMatrix().translate(x * P, y * P, z * P);
    c.style.transform = m.toString();
    view.append(c);
    cubies.push({ el: c, m });
  }
  let state = 'idle';
  let running = false;
  let looping = Promise.resolve();
  let spin = null;
  let landing = Promise.resolve();
  let calm = [];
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
  const loop = () => (running ? looping : (looping = run()));
  const run = async () => {
    running = true;
    const stack = [];
    let solving = false;
    const busy = () => state === 'think' || state === 'speak';
    while (busy() || stack.length) {
      const ms = !busy() ? 110 : state === 'speak' ? 230 : 360;
      if (busy() && !solving) {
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
    if (state === 'calm') startCalm(); // cube résolu : le mouvement de repos prend le relais
  };
  // Repos : 4 quarts de tour au hasard puis leur inverse (le cube revient résolu), en boucle. Chaque petit cube reçoit
  // une seule animation infinie, calculée ici une fois pour toutes.
  const TURN = 620, PAUSE = 680;
  const startCalm = () => {
    if (calm.length || state !== 'calm' || !el.isConnected) return;
    const moves = [];
    // Couches horizontales seulement, jamais deux fois la même de suite
    while (moves.length < 4) {
      const layer = [-1, 0, 1].filter((l) => l !== moves.at(-1)?.layer)[Math.floor(Math.random() * 2)];
      moves.push({ axis: 'y', layer, dir: Math.random() < 0.5 ? -1 : 1 });
    }
    const seq = [...moves, ...moves.slice().reverse().map((m) => ({ ...m, dir: -m.dir }))];
    const total = seq.length * (TURN + PAUSE);
    for (const c of cubies) {
      let m = c.m;
      const kf = [];
      seq.forEach(({ axis, layer, dir }, i) => {
        const [ax, ay, az, fn, k] = AXES[axis];
        if (Math.round(m[k] / P) !== layer) return;
        const t0 = (i * (TURN + PAUSE) + PAUSE) / total, t1 = (i + 1) * (TURN + PAUSE) / total;
        const next = snap(new DOMMatrix().rotateAxisAngle(ax, ay, az, 90 * dir).multiply(m));
        // Même position écrite deux fois au même instant (avec et sans la rotation) : entre deux quarts de tour, le
        // petit cube reste immobile quelle que soit la façon dont le navigateur passe d'une étape à l'autre
        kf.push({ offset: t0, transform: `${fn}(0deg) ${m}`, easing: 'cubic-bezier(.5,0,.2,1)' }, { offset: t1, transform: `${fn}(${90 * dir}deg) ${m}` }, { offset: t1, transform: `${next}` });
        m = next;
      });
      if (!kf.length) continue;
      kf.unshift({ offset: 0, transform: `${c.m}` });
      kf.push({ offset: 1, transform: `${c.m}` });
      calm.push(c.el.animate(kf, { duration: total, iterations: Infinity }));
    }
  };
  const stopCalm = () => { calm.forEach((a) => a.cancel()); calm = []; };
  const set = (s) => {
    if (s === state) return;
    state = s;
    el.dataset.state = s;
    if (reduced()) return;
    if (s !== 'calm') stopCalm();
    if (s !== 'idle') {
      spin ??= view.animate([{ transform: `${VIEW}` }, { transform: 'rotateX(-28deg) rotateY(320deg)' }], { duration: 9000, iterations: Infinity });
      spin.updatePlaybackRate(s === 'speak' ? 1.8 : s === 'calm' ? 0.45 : 1);
      if (s === 'calm' && !running) startCalm();
      else loop();
    } else if (spin) {
      // Finit le tour en cours, plus vite, pour se poser exactement dans la position de repos
      const a = spin;
      spin = null;
      a.effect.updateTiming({ iterations: Math.floor(a.effect.getComputedTiming().currentIteration || 0) + 1 });
      a.updatePlaybackRate(4);
      landing = a.finished.then(() => {}, () => {});
    }
  };
  const stop = () => { state = 'idle'; stopCalm(); spin?.cancel(); spin = null; };
  const settled = () => Promise.all([looping, landing]);
  return { el, set, settled, stop };
}
