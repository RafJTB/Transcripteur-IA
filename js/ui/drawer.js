// Une feuille qui monte du bas et se rabat au doigt (interface simple : l'Assistant). On la tient par sa poignée ou son en-tête.
// `back` recule pendant qu'elle monte, `veil` l'assombrit (la feuille est en verre : on devine ce qu'il y a derrière). Rien ne tourne une fois la feuille posée.
import { calm } from './motion.js';

const EASE = 'cubic-bezier(0.32, 0.72, 0, 1)'; // (part vite, se pose en douceur)
const DIM = 0.45; // voile, feuille ouverte
const MOVE = 6, FAR = 0.3, FLICK = 0.5; // px avant de suivre le doigt ; part de la hauteur, ou vitesse (px/ms), qui suffit à fermer

/** `grip` : sélecteur de ce qui se tient ; `handle` : celui de la poignée (un bouton) ; `onGrab` : on commence à tirer ; `onPull` : lâchée vers le bas. */
export function drawer({ panel, back, veil, grip, handle, onGrab, onPull }) {
  let p = 1, runs = [], drag = null, dragged = false; // p : 0 ouverte, 1 rangée en bas

  const look = (q) => [`translateY(${q * 100}%)`, `scale(${0.94 + 0.06 * q})`, DIM * (1 - q)];
  const set = (q) => {
    p = q;
    const [slide, shrink, dim] = look(q), rest = q === 0 || q === 1;
    panel.style.transform = rest ? '' : slide; // (posée : aucun effet, le texte reste net)
    back.style.transform = q === 1 ? '' : shrink;
    veil.style.opacity = dim;
  };
  /** Arrête le mouvement en cours là où il en est. */
  const hold = () => {
    if (!runs.length) return;
    const y = new DOMMatrix(getComputedStyle(panel).transform).m42 / panel.offsetHeight;
    runs.forEach((a) => a.cancel());
    runs = [];
    set(Math.min(1, Math.max(0, y)));
  };
  const glide = (to, ms, done) => {
    hold();
    const a = look(p), b = look(to);
    set(to);
    if (calm() || a[2] === b[2]) { done?.(); return; }
    const o = { duration: ms, easing: EASE, fill: 'forwards' };
    runs = [panel.animate({ transform: [a[0], b[0]] }, o), back.animate({ transform: [a[1], b[1]] }, o), veil.animate({ opacity: [a[2], b[2]] }, o)];
    const mine = runs;
    runs[0].onfinish = () => { if (runs !== mine) return; done?.(); runs = []; mine.forEach((r) => r.cancel()); };
  };

  panel.addEventListener('pointerdown', (e) => {
    dragged = false;
    const held = e.target.closest(grip), b = e.target.closest('button');
    if (drag || !e.isPrimary || e.button || !held || (b && !b.matches(handle))) return;
    drag = { id: e.pointerId, y: e.clientY, from: 0, t: e.timeStamp, last: e.clientY, v: 0 };
  });
  panel.addEventListener('pointermove', (e) => {
    if (e.pointerId !== drag?.id) return;
    if (!dragged) {
      if (Math.abs(e.clientY - drag.y) < MOVE) return;
      dragged = true;
      hold();
      panel.setPointerCapture(drag.id);
      Object.assign(drag, { from: p, y: e.clientY, last: e.clientY, t: e.timeStamp });
      onGrab?.();
      return;
    }
    const dt = e.timeStamp - drag.t;
    if (dt > 0) { drag.v = drag.v * 0.4 + ((e.clientY - drag.last) / dt) * 0.6; drag.t = e.timeStamp; drag.last = e.clientY; }
    set(Math.min(1, Math.max(0, drag.from + (e.clientY - drag.y) / panel.offsetHeight)));
  });
  const drop = (e) => {
    if (e.pointerId !== drag?.id) return;
    const v = e.timeStamp - drag.t > 90 ? 0 : drag.v; // (doigt arrêté avant de lâcher : l'élan ne compte plus)
    drag = null;
    if (!dragged) return;
    onPull(e.type === 'pointerup' && (v > FLICK || (p > FAR && v > -FLICK)), v);
  };
  panel.addEventListener('pointerup', drop);
  panel.addEventListener('pointercancel', drop);
  // Tirer la poignée n'est pas la toucher
  panel.addEventListener('click', (e) => { if (dragged && e.target.closest(grip)) { e.stopPropagation(); e.preventDefault(); } dragged = false; }, true);

  return {
    /** Monte la feuille ; `fresh` : elle n'était pas affichée, elle part du bas. */
    open(fresh, done) { if (fresh) { hold(); set(1); } glide(0, 480, done); },
    /** La range ; `v` : l'élan du doigt (px/ms), qu'elle garde. */
    shut(done, v = 0) { glide(1, v > 0 ? Math.min(360, Math.max(170, ((1 - p) * panel.offsetHeight) / v * 1.6)) : 360, done); },
  };
}
