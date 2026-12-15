// Carrousel de la page Modèles : la carte choisie au centre, ses voisines en perspective de chaque côté.
// On le parcourt avec les flèches, les points, le clavier (← →, Début, Fin, Espace), en glissant
// (doigt ou souris) ou avec la molette horizontale d'un pavé tactile.
// Le mouvement ne passe que par des transformations (carte graphique), sans boucle d'animation permanente.

let box = null; // conteneur (#models-page)
let cur = 0; // carte au centre
let bound = false;

const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const cards = () => [...(box?.querySelectorAll('.mcar-stage > .mcar-card') || [])];
const FOCUSABLE = 'button, a[href], input, select, textarea, summary, [tabindex]';

/** Ce qui est sous la souris ou le doigt est un élément de la carte du centre avec lequel on interagit. */
const interactive = (t) => !!t.closest('.mcar-card.is-center :is(button, a, input, select, textarea, label, form)');

/**
 * Place chaque carte selon son écart avec celle du centre : la carte du centre droite et en avant,
 * les voisines plus petites, tournées vers le centre et en retrait ; au-delà, masquées.
 */
function layout(animate = true) {
  const list = cards();
  if (!list.length) return;
  const stage = box.querySelector('.mcar-stage');
  const W = stage.clientWidth;
  // Grand écran : la carte du centre et 2 voisines de chaque côté (comme une rangée qui tourne).
  // Moins de place : 1 voisine de chaque côté, cartes plus larges ; téléphone : la carte seule.
  let side, cw, step;
  if (W / 3.25 >= 270) {
    side = 2; cw = Math.min(330, W / 3.25); step = [0, 0.83, 1.4];
  } else if (W / 2.25 >= 250) {
    side = 1; cw = Math.min(330, W / 2.25);
    step = [0, Math.min(0.83, (W / 2 - 0.45 * cw - 4) / cw), 1.4]; // la voisine s'arrête au bord
  } else {
    side = 0; cw = Math.min(330, W - 16); step = [0, 1.1, 1.4];
  }
  cw = Math.round(cw);
  stage.style.setProperty('--cw', `${cw}px`);
  stage.classList.toggle('still', !animate || reduce());
  list.forEach((c, i) => {
    const d = i - cur, a = Math.abs(d), s = Math.sign(d);
    const shown = a <= side;
    const k = Math.min(a, 2);
    const x = s * cw * (a <= 2 ? step[k] : 1.8);
    const scale = [1, 0.9, 0.78][k] - (a > 2 ? 0.1 : 0);
    const turn = s * [0, 11, 17][k];
    c.style.transform = `translateX(${x.toFixed(1)}px) translateZ(${-[0, 90, 170][k]}px) rotateY(${turn}deg) scale(${scale})`;
    c.style.zIndex = String(10 - a);
    c.style.opacity = shown ? '1' : '0';
    c.classList.toggle('is-center', a === 0);
    c.classList.toggle('is-side', a > 0);
    c.classList.toggle('is-gone', !shown);
    // Seule la carte du centre se lit et s'utilise au clavier ; les autres se choisissent d'un clic
    if (a === 0) c.removeAttribute('aria-hidden'); else c.setAttribute('aria-hidden', 'true');
    c.querySelectorAll(FOCUSABLE).forEach((el) => {
      if (a === 0) { if (el.dataset.mcarTab != null) { el.setAttribute('tabindex', el.dataset.mcarTab); delete el.dataset.mcarTab; } else if (el.dataset.mcarNoTab) { el.removeAttribute('tabindex'); delete el.dataset.mcarNoTab; } return; }
      if (el.dataset.mcarTab != null || el.dataset.mcarNoTab) return;
      if (el.hasAttribute('tabindex')) el.dataset.mcarTab = el.getAttribute('tabindex'); else el.dataset.mcarNoTab = '1';
      el.setAttribute('tabindex', '-1');
    });
  });
  // Points, flèches et annonce pour les lecteurs d'écran
  box.querySelectorAll('.mcar-dot').forEach((b) => {
    const on = Number(b.dataset.go) === cur;
    if (on) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
  });
  box.querySelectorAll('[data-grp]').forEach((g) => g.classList.toggle('on', cards()[cur]?.dataset.group === g.dataset.grp));
  const prev = box.querySelector('.mcar-arrow.prev'), next = box.querySelector('.mcar-arrow.next');
  if (prev) prev.disabled = cur === 0;
  if (next) next.disabled = cur === list.length - 1;
  const live = box.querySelector('.mcar-live');
  const label = list[cur]?.dataset.name || '';
  if (live && live.dataset.last !== label) { live.dataset.last = label; live.textContent = `${label}, ${cur + 1} sur ${list.length}`; }
  const note = box.querySelector('.mcar-note');
  if (note) note.textContent = list[cur]?.dataset.note || '';
}

/** Met la carte i au centre. */
export function go(i, { wrap = false } = {}) {
  const n = cards().length;
  if (!n) return;
  const to = wrap ? (i + n) % n : Math.max(0, Math.min(n - 1, i));
  if (to === cur) return;
  // Le clavier était dans la carte qui quitte le centre : il revient sur le carrousel
  const had = box.querySelector('.mcar-card.is-center')?.contains(document.activeElement);
  cur = to;
  layout(true);
  if (had) box.querySelector('.mcar')?.focus({ preventScroll: true });
}

/** Après un nouveau rendu : la carte demandée au centre, sans animation. */
export function mountCarousel(container, active) {
  box = container;
  const n = cards().length;
  cur = Math.max(0, Math.min(n - 1, active ?? cur));
  layout(false);
  if (!bound) bind();
}

/** Carte au centre (pour la garder quand la page se redessine). */
export const carouselIndex = () => cur;

/** Le carrousel est à l'écran et le clavier n'est pas dans un champ ou sur un autre bouton. */
function spaceTarget(t) {
  if (!box?.offsetParent || !box.querySelector('.mcar')) return false;
  if (t === document.body || t === document.documentElement) return true;
  if (t.closest?.('.mcar') && !t.closest('button, a, input, select, textarea, form, [contenteditable]')) return true;
  return !!t.closest?.('[data-nav="models"]'); // on vient de cliquer « Modèles » dans le menu
}

function bind() {
  bound = true;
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
  // Glisser : au doigt ou à la souris, vers la gauche pour la carte suivante
  let drag = null;
  box.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('.mcar-stage') || interactive(e.target) || (e.pointerType === 'mouse' && e.button !== 0)) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
  });
  box.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    if (Math.abs(e.clientX - drag.x) > 8 && Math.abs(e.clientX - drag.x) > Math.abs(e.clientY - drag.y)) drag.moved = true;
  });
  const end = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x, moved = drag.moved;
    drag = null;
    if (!moved || Math.abs(dx) < 40) return;
    go(cur + (dx < 0 ? 1 : -1));
    dragged = true;
    setTimeout(() => { dragged = false; }, 0);
  };
  box.addEventListener('pointerup', end);
  box.addEventListener('pointercancel', () => { drag = null; });
  // Molette horizontale (pavé tactile) : une carte par geste
  let acc = 0, lock = 0;
  box.addEventListener('wheel', (e) => {
    if (!e.target.closest('.mcar-stage') || Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
    e.preventDefault();
    if (performance.now() < lock) return;
    acc += e.deltaX;
    if (Math.abs(acc) < 50) return;
    go(cur + (acc > 0 ? 1 : -1));
    acc = 0;
    lock = performance.now() + 380;
  }, { passive: false });
  // La largeur disponible change (fenêtre, menu réduit, Assistant agrandi) : on replace sans animer
  new ResizeObserver(() => { if (box.querySelector('.mcar-stage')) layout(false); }).observe(box);
}
