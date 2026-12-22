// Table ronde (Espaces partagés) : des personnes assises autour d'une table en perspective.
// Choisir quelqu'un (clic, glisser ou flèches) fait tourner la table jusqu'à amener sa place devant.
// À plat, les mêmes places se rangent sur une ligne, pour laisser la hauteur à ce qu'il y a dessous.
// Tant que personne n'est choisi, la table tourne toute seule, doucement. Elle s'arrête quand on passe la souris dessus,
// qu'on y navigue au clavier, qu'on choisit quelqu'un, à plat, hors de l'écran, et si le système demande moins d'animations :
// la boucle d'animation est alors coupée, pas seulement ralentie.

const calm = matchMedia('(prefers-reduced-motion: reduce)');
const reduce = () => calm.matches;
const TURN = 700; // durée du mouvement qui amène quelqu'un devant (ms)
const LAP = 48000; // tour complet quand la table tourne toute seule (ms)
const SOFT = 450; // départ et arrêt en douceur de cette rotation (ms)
const FLAT = 420; // durée du passage à plat (ms)
const AV = 78; // taille de l'avatar mis en avant, à pleine échelle (px)
const UP = 0.3; // plus au fond que ça, le prénom passe au-dessus de l'avatar
const STEPS = 180; // étapes du trajet calculé d'avance (moins de 0,1 px d'écart avec l'ellipse)
const ease = (t) => 1 - (1 - t) ** 3;
const clamp = (a, x, b) => Math.max(a, Math.min(b, x));
const depth = (d) => Math.round(d * 100) + 2;

/**
 * @param {HTMLElement} el  conteneur (`.rt`)
 * @param {{onPick: (id: string) => void}} o  appelé quand une place, ou le centre (''), est choisie
 */
export function createRoundTable(el, { onPick }) {
  let seats = []; // { id, el }
  let picked = ''; // place mise en avant ('' : tout le monde)
  let home = ''; // qui est devant quand personne n'est choisi
  let rot = 0; // place à l'avant (nombre décimal pendant le mouvement)
  let flat = 0; // 0 : table ronde ; 1 : à plat
  let turn = null, fold = null, raf = 0;
  let W = 0, H = 0, roundH = 0;
  let drag = null, justDragged = false;
  let speed = 0, last = 0; // rotation automatique : vitesse (0 à 1) et heure de la dernière image
  let over = false, seen = false; // souris sur la table ; table à l'écran
  let grown = '', lift = 0; // personne agrandie, et de combien (0 à 1) : elle rapetisse en douceur quand on la quitte

  const core = () => el.querySelector('.rt-core');
  const n = () => seats.length || 1;
  const index = (id) => seats.findIndex((s) => s.id === id);

  function measure() {
    W = el.clientWidth;
    H = el.clientHeight;
    if (!el.classList.contains('flat') && H) roundH = H;
  }

  /** Mesures de la table à sa taille actuelle. */
  function geometry() {
    const h = roundH || H;
    // Beaucoup de monde, ou petit écran : tout rétrécit ensemble
    const k = clamp(0.62, Math.min(h / 262, W / 520), 1) * clamp(0.45, 9 / n(), 1);
    const top = (40 * k) / 2 + 24, bottom = (AV * k) / 2 + 26;
    const rx = Math.min(W / 2 - Math.max(34, 44 * k), 330);
    const ry = Math.max(26, Math.min((h - top - bottom) / 2, rx * 0.36));
    return { k, rx, ry, cx: W / 2, cy: top + ry + Math.max(0, (h - top - bottom - 2 * ry) / 2) };
  }
  /** Place à l'angle `a` : position, taille, profondeur (0 : au fond, 1 : devant) et prénom (au-dessus au fond, en dessous devant). */
  function spot(g, a, near = 0) {
    const d = (Math.sin(a) + 1) / 2;
    return { x: g.cx + g.rx * Math.cos(a), y: g.cy + g.ry * Math.sin(a), s: (0.49 + 0.33 * d + 0.18 * near) * g.k, d, up: d < UP };
  }
  const nameY = (s, up) => (up ? -AV / 2 * s - 23 : AV / 2 * s + 7);
  /** Le prénom s'efface en passant d'un côté à l'autre, au lieu de sauter. */
  const fade = (d) => clamp(0, Math.abs(d - UP) / 0.09, 1);
  const crowded = (d) => n() > 10 && d < 0.6;

  function layout() {
    if (!W || !H) return;
    const g = geometry();
    const m = flat;
    const gap = Math.min(70, (W - 30) / (n() + 1));
    const small = Math.min(0.49, (gap * 0.88) / AV); // à plat, sans se chevaucher
    el.classList.toggle('tight', m > 0.5 && gap < 60); // serrés : seul le prénom de la personne choisie reste
    const x0 = (W - gap * n()) / 2;
    el.style.setProperty('--cx', `${g.cx}px`);
    el.style.setProperty('--cy', `${g.cy}px`);
    el.style.setProperty('--rx', `${g.rx}px`);
    el.style.setProperty('--ry', `${g.ry}px`);
    el.style.setProperty('--m', m.toFixed(3));
    const lineY = 24;
    const place = (node, x, y, s, z) => {
      node.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0)`;
      node.style.zIndex = z;
      node.style.setProperty('--s', s.toFixed(4));
    };
    const mix = (a, b) => a + (b - a) * m;
    const c = core();
    if (c) place(c, mix(g.cx, x0), mix(g.cy - g.ry * 0.12, lineY), mix(clamp(0.5, (g.ry * 1.02) / 84, 1), small * 0.94), 60);
    seats.forEach((s, i) => {
      // La personne choisie grandit en arrivant devant
      const near = s.id === grown ? lift * clamp(0, 1 - Math.abs(((((i - rot) % n()) + n() * 1.5) % n()) - n() / 2), 1) : 0;
      const p = spot(g, Math.PI / 2 + ((i - rot) * 2 * Math.PI) / n(), near);
      const size = mix(p.s, small), up = m < 0.5 && p.up;
      place(s.el, mix(p.x, x0 + gap * (i + 1)), mix(p.y, lineY), size, depth(p.d));
      s.el.style.setProperty('--ny', `${nameY(size, up).toFixed(2)}px`);
      s.el.style.setProperty('--lo', speed && m < 0.5 ? fade(p.d).toFixed(2) : 1);
      s.el.classList.toggle('quiet', crowded(p.d) && s.id !== picked);
    });
  }

  // ---------- Rotation automatique ----------
  // Une fois lancée, elle est confiée au navigateur : le trajet complet est calculé d'avance (transform, scale et opacity),
  // et la carte graphique le joue. Aucun recalage sur les pixels, donc pas de tremblement, même si la page est occupée.
  let ride = null; // { anims, timer } pendant qu'elle tourne
  function rideOn() {
    const g = geometry(), seat = [], face = [], name = [];
    const key = (u, up) => {
      const p = spot(g, Math.PI / 2 - u * 2 * Math.PI);
      seat.push({ offset: u, transform: `translate3d(${p.x.toFixed(3)}px, ${p.y.toFixed(3)}px, 0)` });
      face.push({ offset: u, scale: p.s.toFixed(5) });
      name.push({ offset: u, transform: `translateY(${nameY(p.s, up ?? p.up).toFixed(3)}px)`, opacity: crowded(p.d) ? 0 : fade(p.d) });
    };
    // Le prénom change de côté quand il est effacé : deux étapes au même instant
    const flip = Math.acos(1 - 2 * UP) / (2 * Math.PI);
    const cuts = [[0.5 - flip, true], [0.5 + flip, false]];
    for (let i = 0; i <= STEPS; i++) {
      const u = i / STEPS;
      while (cuts.length && cuts[0][0] <= u) { const [at, up] = cuts.shift(); key(at, !up); key(at, up); }
      key(u);
    }
    const anims = [];
    seats.forEach((s, i) => {
      const at = ((((rot - i) / n()) % 1) + 1) % 1;
      for (const [node, frames] of [[s.el, seat], [s.el.querySelector('.rt-av'), face], [s.el.querySelector('b'), name]]) {
        const a = node.animate(frames, { id: 'rt-spin', duration: LAP, iterations: Infinity });
        a.currentTime = at * LAP;
        anims.push(a);
      }
    });
    // Qui passe devant qui : quelques fois par seconde suffisent
    const timer = setInterval(() => {
      const now = rideAt();
      seats.forEach((s, i) => {
        const z = String(depth(spot(g, Math.PI / 2 + ((i - now) * 2 * Math.PI) / n()).d));
        if (s.el.style.zIndex !== z) s.el.style.zIndex = z;
      });
    }, 250);
    ride = { anims, timer };
  }
  const rideAt = () => ((ride.anims[0].currentTime / LAP) * n()) % n();
  /** Reprend la main sur la rotation, exactement là où elle en est. */
  function rideOff() {
    if (!ride) return;
    rot = rideAt();
    clearInterval(ride.timer);
    const { anims } = ride;
    ride = null;
    layout(); // d'abord la place exacte, puis la fin de l'animation : rien ne saute
    anims.forEach((a) => a.cancel());
  }

  /** La table tourne-t-elle toute seule en ce moment ? */
  const free = () => seen && W > 0 && !picked && !over && !drag && !turn && !fold && !flat && n() > 1 && !reduce() && !el.querySelector(':focus-visible');

  function tick(now) {
    raf = 0;
    const dt = Math.min(250, now - (last || now)); // même vitesse sur un PC lent ; pas de saut au retour sur l'onglet
    last = now;
    if (turn) {
      const t = clamp(0, (now - turn.t0) / TURN, 1);
      rot = turn.from + (turn.to - turn.from) * ease(t);
      if (t >= 1) { rot = ((turn.to % n()) + n()) % n(); turn = null; }
    }
    if (fold) {
      const t = clamp(0, (now - fold.t0) / FLAT, 1);
      flat = fold.from + (fold.to - fold.from) * ease(t);
      if (t >= 1) fold = null;
    }
    const go = free();
    if (turn || fold || drag) speed = 0;
    else {
      speed = clamp(0, speed + (go ? dt : -dt) / SOFT, 1);
      rot = (rot + (speed * dt * n()) / LAP) % n();
    }
    if (!picked) lift = reduce() ? 0 : Math.max(0, lift - dt / 300);
    // Lancée à pleine vitesse, plus rien à animer d'autre : le navigateur prend le relais
    if (go && speed === 1 && !lift) { rideOn(); last = 0; el.classList.remove('moving'); return; }
    layout();
    const moving = !!(turn || fold);
    el.classList.toggle('moving', moving);
    el.classList.toggle('spin', go || speed > 0);
    if (moving || go || speed > 0 || (lift > 0 && !picked)) raf = requestAnimationFrame(tick);
    else last = 0;
  }
  function run() {
    rideOff();
    if (turn || fold) el.classList.add('moving');
    if (!raf) raf = requestAnimationFrame(tick);
  }
  /** Quelque chose a changé (souris, clavier, écran…) : la rotation automatique repart ou s'arrête d'elle-même. */
  const wake = () => {
    if (ride) { if (free()) return; rideOff(); }
    if (!raf && (free() || speed > 0)) run();
  };

  /** Amène une place devant, par le chemin le plus court. */
  function turnTo(i, { animate = true } = {}) {
    if (i < 0) return;
    rideOff();
    let d = (((i - rot) % n()) + n()) % n();
    if (d > n() / 2) d -= n();
    if (Math.abs(d) < 0.001 && !turn) return layout(); // déjà devant
    if (!animate || reduce() || !W || document.hidden) { turn = null; rot = i; layout(); return; }
    turn = { from: rot, to: rot + d, t0: performance.now() };
    run();
  }

  function mark() {
    for (const s of seats) {
      s.el.classList.toggle('on', s.id === picked);
      s.el.setAttribute('aria-pressed', String(s.id === picked));
    }
    const c = core();
    c?.classList.toggle('on', !picked);
    c?.setAttribute('aria-pressed', String(!picked));
  }

  /** Met quelqu'un en avant ('' : tout le monde, la table revient à sa place de départ). */
  function pick(id, o) {
    picked = index(id) >= 0 ? id : '';
    if (picked) { grown = picked; lift = 1; }
    mark();
    // Personne de choisi : la table repart de là où elle est (ou, si elle ne tourne pas seule, revient à sa place de départ)
    if (ride && !picked) return; // elle tourne déjà
    if (!picked && !reduce() && !flat) { if (!raf) layout(); if (seen) run(); } else if (index(picked || home) >= 0) turnTo(index(picked || home), o); else layout();
  }

  /** Remplit la table : `html` contient le centre et les places (`[data-seat]`). `front` : qui est devant au départ. */
  function fill(html, { front = '', pick: id = '', enter = false } = {}) {
    rideOff();
    for (const x of el.querySelectorAll('.rt-core, .rt-seat')) x.remove();
    el.insertAdjacentHTML('beforeend', html);
    seats = [...el.querySelectorAll('[data-seat]')].map((node) => ({ id: node.dataset.seat, el: node }));
    turn = null;
    drag = null;
    speed = 0;
    picked = index(id) >= 0 ? id : '';
    grown = picked;
    lift = picked ? 1 : 0;
    home = front;
    const i = Math.max(0, index(picked || home));
    mark();
    measure();
    if (enter && W && !reduce()) { rot = i - Math.min(1.2, n() / 4); turnTo(i); layout(); } // chacun prend sa place
    else { rot = i; layout(); }
    wake();
  }

  /** À plat (une ligne) ou en rond. */
  function setFlat(on, { animate = true } = {}) {
    if (el.classList.contains('flat') === on) return;
    rideOff();
    el.classList.toggle('flat', on);
    measure();
    if (!animate || reduce() || !W || document.hidden) { fold = null; flat = on ? 1 : 0; layout(); wake(); return; }
    fold = { from: flat, to: on ? 1 : 0, t0: performance.now() };
    run();
  }

  /** Quelqu'un vient d'écrire : son avatar s'illumine un instant. */
  function ping(id) {
    const s = seats[index(id)];
    if (!s) return;
    s.el.classList.remove('ping');
    void s.el.offsetWidth; // relance l'animation si elle tournait déjà
    s.el.classList.add('ping');
  }

  el.addEventListener('animationend', (e) => { if (e.animationName === 'rt-ping') e.target.closest('.rt-seat')?.classList.remove('ping'); });
  el.addEventListener('click', (e) => {
    if (justDragged) { justDragged = false; e.preventDefault(); return; }
    const seat = e.target.closest('[data-seat]');
    if (seat) onPick(seat.dataset.seat === picked ? '' : seat.dataset.seat); // second clic : tout le monde
    else if (e.target.closest('.rt-core')) onPick('');
  });
  // Clavier : les flèches passent à la place voisine, et la table suit
  el.addEventListener('keydown', (e) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!step || !seats.length) return;
    e.preventDefault();
    const cur = index(document.activeElement?.dataset?.seat ?? '');
    // En rond, la place de droite est la précédente ; à plat, c'est la suivante
    const dir = el.classList.contains('flat') ? step : -step;
    const next = cur < 0 ? Math.round(rot) : cur + dir;
    const s = seats[((next % n()) + n()) % n()];
    onPick(s.id);
    s.el.focus({ preventScroll: true });
  });
  // Glisser : on fait tourner la table à la main ; au lâcher, la place la plus proche vient devant
  el.addEventListener('pointerdown', (e) => {
    justDragged = false;
    if (e.button || el.classList.contains('flat') || n() < 2) return;
    drag = { x: e.clientX, from: rot, on: false, id: e.pointerId };
  });
  el.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x;
    if (!drag.on) {
      if (Math.abs(dx) < 8) return;
      drag.on = true;
      rideOff();
      turn = null;
      speed = 0;
      drag.from = rot;
      drag.x = e.clientX;
      el.setPointerCapture(e.pointerId);
      el.classList.add('grab');
      return;
    }
    rot = drag.from + (dx / Math.max(120, W / 2)) * (n() / 4);
    layout();
  });
  const drop = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const was = drag.on;
    drag = null;
    el.classList.remove('grab');
    if (!was) return;
    justDragged = e.type === 'pointerup';
    setTimeout(() => { justDragged = false; }); // le clic qui suit un glisser ne compte pas
    // La personne la plus proche de l'avant (« Inviter » ne s'ouvre qu'au clic)
    const off = (i) => { const d = (((i - rot) % n()) + n()) % n(); return Math.min(d, n() - d); };
    const people = seats.map((s, i) => i).filter((i) => !seats[i].el.classList.contains('add'));
    onPick(seats[people.reduce((a, b) => (off(b) < off(a) ? b : a))].id);
  };
  el.addEventListener('pointerup', drop);
  el.addEventListener('pointercancel', drop);

  // La souris sur la table l'arrête, pour viser quelqu'un tranquillement (au doigt : elle continue, un appui suffit)
  el.addEventListener('pointerenter', (e) => { over = e.pointerType === 'mouse'; wake(); });
  el.addEventListener('focusin', wake);
  el.addEventListener('pointerleave', () => { over = false; wake(); });
  el.addEventListener('focusout', () => setTimeout(wake)); // une fois le focus parti
  calm.addEventListener('change', wake);
  // Hors de l'écran (autre page, défilement) : plus aucune image demandée
  new IntersectionObserver((l) => { seen = l.at(-1).isIntersecting; wake(); }).observe(el);
  new ResizeObserver(() => { rideOff(); measure(); layout(); wake(); }).observe(el);
  return { fill, pick, setFlat, ping };
}
