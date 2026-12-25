// Carrousel en 3D (page Modèles, dossiers de Mes projets) : la carte choisie au centre, ses voisines en perspective
// de chaque côté. Un carrousel par conteneur (createCarousel), chacun avec son état.
// On le parcourt avec les flèches, les points, le clavier (← →, Début, Fin, Espace), en glissant
// (doigt ou souris) ou au pavé tactile : pendant le geste, les cartes suivent le doigt en continu,
// puis la plus proche vient se poser au centre.
// Le mouvement ne passe que par des transformations (carte graphique) ; une image n'est dessinée
// que pendant un geste, jamais en boucle permanente.

import { refreshHoverGlow } from './hover-glow.js';
import { calm } from './motion.js';

const FOCUSABLE = 'button, a[href], input, select, textarea, summary, [tabindex]';

/** Ce qui est sous la souris ou le doigt est un élément de la carte du centre avec lequel on interagit. */
const interactive = (t) => !!t.closest('.mcar-card.is-center :is(button, a, input, select, textarea, label, form)');

// Écart au centre (0, 1, 2, 3 cartes) → retrait, rotation et taille ; entre deux, on interpole
const KZ = [0, 90, 170, 230], KR = [0, 11, 17, 20], KS = [1, 0.9, 0.78, 0.7];
const at = (k, a) => {
  if (a >= k.length - 1) return k[k.length - 1];
  const i = Math.floor(a);
  return k[i] + (k[i + 1] - k[i]) * (a - i);
};

/**
 * Carrousel dans le conteneur box (ses cartes : .mcar-stage > .mcar-card ; flèches, points, annonce et note
 * facultatifs). navKey : entrée du menu de sa page (la touche Espace le parcourt aussi juste après un clic dessus).
 * onSettle(i, carte) : une autre carte vient de se poser au centre (geste, flèches, points, clavier).
 * Renvoie { mount(i) : après un rendu, carte i au centre sans animation ; go(i) ; index() : carte au centre }.
 */
export function createCarousel(box, { navKey = '', onSettle = null } = {}) {
  let cur = 0; // carte choisie (au centre au repos)
  let pos = 0; // position affichée : fractionnaire pendant un geste
  let geo = { side: 2, cw: 300, X: [0, 0.83, 1.4, 1.85] };
  let shownCenter = -1; // carte dont l'état « au centre » (classes, clavier, note) est appliqué

  const stage = () => box?.querySelector('.mcar-stage');
  const cards = () => [...(box?.querySelectorAll('.mcar-stage > .mcar-card') || [])];

  /** Largeur des cartes et nombre de voisines selon la place disponible. */
  function measure() {
    const st = stage();
    if (!st) return;
    const W = st.clientWidth;
    // Grand écran : la carte du centre et 2 voisines de chaque côté (comme une rangée qui tourne).
    // Moins de place : 1 voisine de chaque côté, cartes plus larges ; téléphone : la carte seule.
    let side, cw, s1;
    if (W / 3.25 >= 270) {
      side = 2; cw = Math.min(330, W / 3.25); s1 = 0.83;
    } else if (W / 2.25 >= 250) {
      side = 1; cw = Math.min(330, W / 2.25);
      s1 = Math.min(0.83, (W / 2 - 0.45 * cw - 4) / cw); // la voisine s'arrête au bord
    } else {
      side = 0; cw = Math.min(330, W - 16); s1 = 1.1;
    }
    cw = Math.round(cw);
    geo = { side, cw, X: [0, s1, 1.4, 1.85] };
    st.style.setProperty('--cw', `${cw}px`);
  }

  /** Barre des points trop étroite (écran plus petit, police plus large) : on garde les familles, sans leurs points ; puis sans les flèches. */
  function fitNav() {
    const nav = box?.querySelector('.mcar-nav');
    if (!nav?.querySelector('.mcar-glabel')) return; // sans familles, les points sont le seul repère : on les garde
    nav.classList.remove('tight', 'bare');
    for (const c of ['tight', 'bare']) if (nav.scrollWidth > nav.clientWidth + 1) nav.classList.add(c);
  }

  /** Distance (px) d'une carte à la suivante, près du centre : un glisser de cette longueur avance d'une carte. */
  const unit = () => Math.max(120, geo.cw * geo.X[1]);

  /**
   * Place chaque carte selon son écart (éventuellement fractionnaire) avec la position affichée :
   * la carte du centre droite et en avant, les voisines plus petites, tournées vers le centre
   * et en retrait ; au-delà, elles s'effacent.
   */
  function paint(animate) {
    const list = cards(), st = stage();
    if (!list.length || !st) return;
    st.classList.toggle('still', !animate || calm());
    const { side, cw, X } = geo;
    list.forEach((c, i) => {
      const d = i - pos, a = Math.abs(d), s = Math.sign(d);
      const op = a <= side ? 1 : Math.max(0, 1 - (a - side));
      // Au repos, la carte du centre n'a aucune transformation : son texte reste net
      c.style.transform = a < 1e-3 ? 'none'
        : `translateX(${(s * cw * at(X, a)).toFixed(1)}px) translateZ(${(-at(KZ, a)).toFixed(1)}px) rotateY(${(s * at(KR, a)).toFixed(2)}deg) scale(${at(KS, a).toFixed(4)})`;
      c.style.zIndex = String(100 - Math.round(a * 10));
      c.style.opacity = String(+op.toFixed(3));
      c.classList.toggle('is-gone', op === 0);
    });
    dots(Math.max(0, Math.min(list.length - 1, Math.round(pos))));
  }

  /** Points : celui de la carte la plus proche du centre (suit le doigt pendant un geste). */
  function dots(c) {
    const list = cards();
    box.querySelectorAll('.mcar-dot').forEach((b) => {
      const on = Number(b.dataset.go) === c;
      if (on !== b.hasAttribute('aria-current')) { if (on) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current'); }
    });
    box.querySelectorAll('[data-grp]').forEach((g) => g.classList.toggle('on', list[c]?.dataset.group === g.dataset.grp));
  }

  /** La carte posée au centre : son style, le clavier, les flèches, la note et l'annonce. */
  function settleCenter() {
    const list = cards();
    list.forEach((c, i) => {
      const a = i === cur;
      c.classList.toggle('is-center', a);
      c.classList.toggle('is-side', !a);
      // Seule la carte du centre se lit et s'utilise au clavier ; les autres se choisissent d'un clic
      if (a) c.removeAttribute('aria-hidden'); else c.setAttribute('aria-hidden', 'true');
      c.querySelectorAll(FOCUSABLE).forEach((el) => {
        if (a) { if (el.dataset.mcarTab != null) { el.setAttribute('tabindex', el.dataset.mcarTab); delete el.dataset.mcarTab; } else if (el.dataset.mcarNoTab) { el.removeAttribute('tabindex'); delete el.dataset.mcarNoTab; } return; }
        if (el.dataset.mcarTab != null || el.dataset.mcarNoTab) return;
        if (el.hasAttribute('tabindex')) el.dataset.mcarTab = el.getAttribute('tabindex'); else el.dataset.mcarNoTab = '1';
        el.setAttribute('tabindex', '-1');
      });
    });
    shownCenter = cur;
    dots(cur);
    const prev = box.querySelector('.mcar-arrow.prev'), next = box.querySelector('.mcar-arrow.next');
    if (prev) prev.disabled = cur === 0;
    if (next) next.disabled = cur === list.length - 1;
    const live = box.querySelector('.mcar-live');
    const label = list[cur]?.dataset.name || '';
    if (live && live.dataset.last !== label) { live.dataset.last = label; live.textContent = `${label}, ${cur + 1} sur ${list.length}`; }
    const note = box.querySelector('.mcar-note');
    if (note) { note.textContent = list[cur]?.dataset.note || ''; note.title = note.textContent; }
  }

  // Pendant le mouvement : la lueur de survol s'efface (elle suivrait mal des cartes qui bougent)
  let restT = 0;
  function moving(on = true) {
    const st = stage();
    if (!st) return;
    clearTimeout(restT);
    if (on) {
      if (!st.classList.contains('moving')) { st.classList.add('moving'); refreshHoverGlow(); }
      return;
    }
    // Ordinateur lent : une carte peut bouger encore à ce moment-là ; la lueur, posée trop tôt, resterait à côté d'elle
    const rest = () => {
      if (cards().some((c) => c.getAnimations().some((x) => x.transitionProperty === 'transform' && x.playState === 'running'))) { restT = setTimeout(rest, 40); return; }
      st.classList.remove('moving');
      refreshHoverGlow();
    };
    restT = setTimeout(rest, calm() ? 250 : 600);
  }

  /** Pose la carte i au centre, en douceur depuis la position affichée. */
  function land(i) {
    const n = cards().length;
    if (!n) return;
    stopGesture();
    const had = box.querySelector('.mcar-card.is-center')?.contains(document.activeElement);
    const before = shownCenter;
    cur = Math.max(0, Math.min(n - 1, i));
    pos = cur;
    moving();
    paint(true);
    if (shownCenter !== cur || !cards()[cur]?.classList.contains('is-center')) settleCenter();
    moving(false);
    if (shownCenter !== before) onSettle?.(cur, cards()[cur]);
    // Le clavier était dans la carte qui a quitté le centre : il revient sur le carrousel
    if (had && !box.querySelector('.mcar-card.is-center')?.contains(document.activeElement)) box.querySelector('.mcar')?.focus({ preventScroll: true });
  }

  /** Met la carte i au centre. */
  function go(i, { wrap = false } = {}) {
    const n = cards().length;
    if (!n) return;
    const to = wrap ? ((i % n) + n) % n : Math.max(0, Math.min(n - 1, i));
    if (to === cur && pos === cur) return;
    land(to);
  }

  /** Après un nouveau rendu : la carte demandée au centre, sans animation. */
  function mount(active) {
    const n = cards().length;
    cur = Math.max(0, Math.min(n - 1, active ?? cur));
    pos = cur;
    measure();
    paint(false);
    fitNav();
    settleCenter();
  }

  /** Le carrousel est à l'écran et le clavier n'est pas dans un champ ou sur un autre bouton. */
  function spaceTarget(t) {
    if (!box?.offsetParent || !box.querySelector('.mcar')) return false;
    if (t === document.body || t === document.documentElement) return true;
    if (t.closest?.('.mcar') && !t.closest('button, a, input, select, textarea, form, [contenteditable]')) return true;
    return !!navKey && !!t.closest?.(`[data-nav="${navKey}"]`); // on vient de cliquer sur sa page dans le menu
  }

  // ---------- Gestes : glisser (souris, doigt) et pavé tactile ----------
  let drag = null; // glisser en cours
  let swipe = null; // geste au pavé tactile en cours
  let frame = 0;

  /** Au-delà de la première ou de la dernière carte, le carrousel résiste (effet élastique). */
  function elastic(p) {
    const last = cards().length - 1;
    const rb = (o) => (0.5 * o) / (1 + o);
    return p < 0 ? -rb(-p) : p > last ? last + rb(p - last) : p;
  }
  /** Une image par affichage pendant le geste (pas de boucle : rien ne tourne entre deux mouvements). */
  function follow(p) {
    pos = elastic(p);
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; paint(false); });
  }
  /** Carte où se poser après un geste : la plus proche, au moins la voisine si le geste a été franc. */
  function target(from, p, v = 0) {
    let t = Math.round(p + v);
    const start = Math.round(from);
    if (t === start && Math.abs(p - from) > 0.18) t = start + Math.sign(p - from);
    return t;
  }
  function startGesture() {
    stage()?.classList.add('dragging');
    moving();
  }
  function stopGesture() {
    if (frame) { cancelAnimationFrame(frame); frame = 0; }
    if (swipe) { clearTimeout(swipe.t); swipe = null; }
    drag = null;
    stage()?.classList.remove('dragging');
  }

  function bind() {
    let dragged = false;
    // Clic sur une carte de côté : elle vient au centre (ses boutons ne réagissent pas tant qu'elle n'y est pas)
    box.addEventListener('click', (e) => {
      // Le clic qui suit un glisser ne compte pas (sinon la carte relâchée sous la souris reviendrait au centre)
      if (dragged) { e.preventDefault(); e.stopPropagation(); return; }
      const t = e.target;
      const dot = t.closest('[data-go]');
      if (dot && box.contains(dot)) { go(Number(dot.dataset.go)); return; }
      const grp = t.closest('[data-group-go]');
      if (grp) { go(Number(grp.dataset.groupGo)); return; }
      if (t.closest('.mcar-arrow.prev')) return go(cur - 1);
      if (t.closest('.mcar-arrow.next')) return go(cur + 1);
      const side = t.closest('.mcar-card.is-side');
      if (side) {
        e.preventDefault();
        e.stopPropagation();
        go(cards().indexOf(side));
      }
    }, true);
    box.addEventListener('keydown', (e) => {
      if (!e.target.closest('.mcar') || e.target.closest('input, textarea, select')) return;
      const n = cards().length;
      const k = { ArrowLeft: cur - 1, ArrowRight: cur + 1, Home: 0, End: n - 1 }[e.key];
      if (k == null) return;
      e.preventDefault();
      go(k);
    });
    // Espace : parcourir les modèles (comme le propose l'astuce sous le carrousel)
    document.addEventListener('keydown', (e) => {
      if (e.key !== ' ' || e.repeat || e.ctrlKey || e.metaKey || e.altKey || !spaceTarget(e.target)) return;
      e.preventDefault();
      go(cur + (e.shiftKey ? -1 : 1), { wrap: true });
    });

    // Glisser (souris ou doigt) : les cartes suivent le pointeur, puis la plus proche se pose au centre.
    // Un geste rapide (lancer) porte plus loin.
    box.addEventListener('pointerdown', (e) => {
      if (!e.target.closest('.mcar-stage') || interactive(e.target) || (e.pointerType === 'mouse' && e.button !== 0)) return;
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, from: pos, on: false, pts: [[e.timeStamp, e.clientX]] };
    });
    box.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.on) {
        if (Math.abs(dx) < 6 || Math.abs(dx) <= Math.abs(dy)) {
          if (Math.abs(dy) > 12) drag = null; // geste vertical : on laisse la page défiler
          return;
        }
        drag.on = true;
        try { stage().setPointerCapture(e.pointerId); } catch { /* pointeur déjà relâché */ }
        startGesture();
      }
      e.preventDefault();
      drag.pts.push([e.timeStamp, e.clientX]);
      while (drag.pts.length > 2 && e.timeStamp - drag.pts[0][0] > 100) drag.pts.shift();
      follow(drag.from - dx / unit());
    });
    const end = (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const d = drag;
      drag = null;
      if (!d.on) return;
      // Vitesse sur les 100 dernières ms (relâcher compris : une pause avant de lâcher ne lance rien),
      // en cartes par seconde ; le lancer porte ~0,2 s
      d.pts.push([e.timeStamp, e.clientX]);
      while (d.pts.length > 2 && e.timeStamp - d.pts[0][0] > 100) d.pts.shift();
      const [t0, x0] = d.pts[0], [t1, x1] = d.pts[d.pts.length - 1];
      const v = t1 > t0 && e.type === 'pointerup' ? -((x1 - x0) / (t1 - t0)) * 1000 / unit() : 0;
      land(target(d.from, pos, Math.max(-3, Math.min(3, v * 0.2))));
      dragged = true;
      setTimeout(() => { dragged = false; }, 0);
    };
    box.addEventListener('pointerup', end);
    box.addEventListener('pointercancel', end);

    // Pavé tactile (deux doigts à l'horizontale) : même chose, les cartes suivent les doigts
    box.addEventListener('wheel', (e) => {
      if (!e.target.closest('.mcar-stage') || Math.abs(e.deltaX) <= Math.abs(e.deltaY) || drag?.on) return;
      e.preventDefault();
      if (!swipe) { swipe = { from: pos, raw: pos, t: 0 }; startGesture(); }
      swipe.raw += (e.deltaMode === 1 ? e.deltaX * 16 : e.deltaX) / unit();
      follow(swipe.raw);
      clearTimeout(swipe.t);
      // Les doigts se sont arrêtés (élan compris) : la carte la plus proche se pose
      swipe.t = setTimeout(() => { const s = swipe; swipe = null; if (s) land(target(s.from, pos)); }, 140);
    }, { passive: false });

    // La largeur disponible change (fenêtre, menu réduit, Assistant agrandi) : on replace sans animer
    new ResizeObserver(() => { if (stage()) { measure(); paint(false); fitNav(); } }).observe(box);
    document.fonts?.ready.then(fitNav); // libellés mesurés une fois la police chargée
  }

  bind();
  return { mount, go, index: () => cur };
}
