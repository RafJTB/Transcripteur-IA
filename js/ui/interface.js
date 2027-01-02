// Choix de l'interface (Paramètres → Interface) : « simple » (un seul écran, js/ui/phone-home.js), « complète » (tous les onglets),
// ou automatique (simple sur téléphone, complète ailleurs). Propre à l'appareil : pas synchronisé avec le compte.
// js/boot.js lit ce choix avant le premier affichage ; en changer recharge donc la page.
import { History } from '../history.js';
import { $$, isPhone, state, store, toast } from './core.js';
import { openDoc } from './history.js';
import { micBusy } from './recording.js';
import { mobile } from './sound.js';

const OPEN = 'transcripteur.ui.open', NEW = 'transcripteur.ui.new'; // (le temps du rechargement)
const small = () => Math.min(screen.width, screen.height) <= 500;

/** Téléphone ou tablette : on y enregistre, l'ordinateur écrit le texte. */
export const handheld = () => mobile() || matchMedia('(pointer: coarse)').matches;
/** « ce téléphone », « cette tablette », « cet ordinateur » */
export const thisDevice = () => (!handheld() ? 'cet ordinateur' : small() ? 'ce téléphone' : 'cette tablette');

const choice = () => { const v = store.get('ui', 'auto'); return v === 'simple' || v === 'full' ? v : 'auto'; };
const wantsSimple = (v) => v === 'simple' || (v === 'auto' && matchMedia('(any-pointer: coarse)').matches && small()); // (même règle que js/boot.js)

/** Change d'interface. `doc` : réunion à ouvrir en arrivant dans l'interface complète. Faux si ce n'est pas le moment. */
export function setInterface(v, { doc = null } = {}) {
  const change = wantsSimple(v) !== isPhone();
  // Recharger la page couperait ce qui est en cours
  if (change && (micBusy() || state.phase !== 'idle' || state.audio)) {
    toast('Termine d’abord l’enregistrement ou la transcription en cours.', 'warn', 5000);
    return false;
  }
  store.set('ui', v);
  if (!change) return true;
  try { sessionStorage.setItem(NEW, '1'); if (doc) sessionStorage.setItem(OPEN, doc); } catch { /* ignore */ }
  location.reload();
  return true;
}

export function bindInterface() {
  const radios = $$('#ui-pick input');
  const show = () => radios.forEach((r) => { r.checked = r.value === choice(); });
  radios.forEach((r) => { r.onchange = () => { if (!setInterface(r.value)) show(); }; });
  show();
  let fresh = null, id = null;
  try { fresh = sessionStorage.getItem(NEW); id = sessionStorage.getItem(OPEN); sessionStorage.removeItem(NEW); sessionStorage.removeItem(OPEN); } catch { /* ignore */ }
  if (fresh && isPhone()) {
    const close = toast('Interface simple. Pour revenir : touche ton compte, en haut à droite.', 'ok', 6000);
    document.addEventListener('pointerdown', close, { once: true }); // (dès qu'on s'en sert, il laisse la place)
  }
  if (id && !isPhone()) History.get(id).then((d) => d && openDoc(d)).catch(() => {});
}
