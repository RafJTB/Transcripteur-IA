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
const ease = (t) => 1 - (1 - t) ** 3;
const clamp = (a, x, b) => Math.max(a, Math.min(b, x));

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

  function layout() {
    if (!W || !H) return;
    const h = roundH || H;
    // Beaucoup de monde, ou petit écran : tout rétrécit ensemble
    const k = clamp(0.62, Math.min(h / 262, W / 520), 1) * clamp(0.45, 9 / n(), 1);
    const front = AV * k;
    const back = 40 * k;
    const pad = Math.max(34, 44 * k);
    const top = back / 2 + 24, bottom = front / 2 + 26;
    const rx = Math.min(W / 2 - pad, 330);
    const ry = Math.max(26, Math.min((h - top - bottom) / 2, rx * 0.36));
    const cx = W / 2, cy = top + ry + Math.max(0, (h - top - bottom - 2 * ry) / 2);
    const m = flat;
    const gap = Math.min(70, (W - 30) / (n() + 1));
    const small = Math.min(0.49, (gap * 0.88) / AV); // à plat, sans se chevaucher
    el.classList.toggle('tight', m > 0.5 && gap < 60); // serrés : seul le prénom de la personne choisie reste
    const x0 = (W - gap * n()) / 2;
    el.style.setProperty('--cx', `${cx}px`);
    el.style.setProperty('--cy', `${cy}px`);
    el.style.setProperty('--rx', `${rx}px`);
    el.style.setProperty('--ry', `${ry}px`);
    el.style.setProperty('--m', m.toFixed(3));
    const lineY = 24;
    const place = (node, x, y, s, z) => {
      node.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
      node.style.zIndex = z;
      node.style.setProperty('--s', s.toFixed(3));
    };
    const mix = (a, b) => a + (b - a) * m;
    const c = core();
    if (c) place(c, mix(cx, x0), mix(cy - ry * 0.12, lineY), mix(clamp(0.5, (ry * 1.02) / 84, 1), small * 0.94), 60);
    seats.forEach((s, i) => {
      const a = Math.PI / 2 + ((i - rot) * 2 * Math.PI) / n();
      const d = (Math.sin(a) + 1) / 2; // 0 : au fond, 1 : devant
      // La personne choisie grandit en arrivant devant
      const near = s.id === grown ? lift * clamp(0, 1 - Math.abs(((((i - rot) % n()) + n() * 1.5) % n()) - n() / 2), 1) : 0;
      const size = (0.49 + 0.33 * d + 0.18 * near) * k;
      place(s.el, mix(cx + rx * Math.cos(a), x0 + gap * (i + 1)), mix(cy + ry * Math.sin(a), lineY), mix(size, small), Math.round(d * 100) + 2);
      s.el.classList.toggle('up', m < 0.5 && d < 0.3);
      // Prénom au-dessus au fond, en dessous devant : il s'efface au passage au lieu de sauter
      s.el.style.setProperty('--lo', speed && m < 0.5 ? clamp(0, Math.abs(d - 0.3) / 0.09, 1).toFixed(2) : 1);
      s.el.classList.toggle('quiet', n() > 10 && d < 0.6 && s.id !== picked);
    });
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
    layout();
    const moving = !!(turn || fold);
    el.classList.toggle('moving', moving);
    el.classList.toggle('spin', go || speed > 0);
    if (moving || go || speed > 0 || (lift > 0 && !picked)) raf = requestAnimationFrame(tick);
    else last = 0;
  }
  function run() {
    if (turn || fold) el.classList.add('moving');
    if (!raf) raf = requestAnimationFrame(tick);
  }
  /** Quelque chose a changé (souris, clavier, écran…) : la rotation automatique repart ou s'arrête d'elle-même. */
  const wake = () => { if (!raf && (free() || speed > 0)) run(); };

  /** Amène une place devant, par le chemin le plus court. */
  function turnTo(i, { animate = true } = {}) {
    if (i < 0) return;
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
    if (!picked && !reduce() && !flat) { if (!raf) layout(); if (seen) run(); } else if (index(picked || home) >= 0) turnTo(index(picked || home), o); else layout();
  }

  /** Remplit la table : `html` contient le centre et les places (`[data-seat]`). `front` : qui est devant au départ. */
  function fill(html, { front = '', pick: id = '', enter = false } = {}) {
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
  el.addEventListener('pointerenter', (e) => { over = e.pointerType === 'mouse'; });
  el.addEventListener('pointerleave', () => { over = false; wake(); });
  el.addEventListener('focusout', () => setTimeout(wake)); // une fois le focus parti
  calm.addEventListener('change', wake);
  // Hors de l'écran (autre page, défilement) : plus aucune image demandée
  new IntersectionObserver((l) => { seen = l.at(-1).isIntersecting; wake(); }).observe(el);
  new ResizeObserver(() => { measure(); layout(); wake(); }).observe(el);
  return { fill, pick, setFlat, ping };
}
