// Alertes : une bulle à l'écran, et une notification du système si l'appli est en arrière-plan (option).

import { History } from '../history.js';
import { $, isPhone, state, store, toast } from './core.js';
import { openDoc } from './history.js';
import { isMine } from './transcription.js';
import { setView } from './views.js';
import { setSettingsTab } from './settings-ui.js';
import { openSpace } from './spaces.js';
import { openCalendarNotif } from './calendar-ui.js';
import { actionToast } from './undo.js';

const shown = new Map(); // (une seule bulle par sujet : le dernier message d'un espace remplace le précédent)

/** Cette transcription est-elle ouverte sous les yeux ? (la page le montre déjà : pas de bulle) */
export const lookingAt = (docId) => !!docId && state.page === 'doc' && state.doc?.id === docId;

/**
 * Affiche une alerte.
 * docId : le bouton ouvre la transcription ; action 'account', 'space:…' ou 'cal:…' : ouvre le compte, l'espace ou l'enregistrement.
 * system : aussi une notification du système si l'appli est en arrière-plan (et si autorisé).
 */
export function notify({ kind = 'ok', title, text = '', docId = null, action = null, system = false, label = 'Ouvrir', ms = 9000 }) {
  if (isPhone()) return; // (rien à ouvrir : l'écran du téléphone dit lui-même où en est l'envoi)
  const n = { docId, action };
  if (!lookingAt(docId)) bubble(n, { kind, title, text, label, ms });
  if (system && document.hidden && systemOn()) {
    try {
      const sys = new Notification(title, { body: text, icon: 'icons/icon-192.png', tag: action || docId || title });
      sys.onclick = () => { window.focus(); openNotif(n); sys.close(); };
    } catch { /* ignore */ }
  }
}

function bubble(n, { kind, title, text, label, ms }) {
  if (!n.docId && !n.action) return toast(text ? `${title} : ${text}` : title, kind, ms);
  const key = n.action || n.docId;
  shown.get(key)?.remove();
  const el = actionToast('', label, () => openNotif(n), null, ms);
  el.classList.remove('ok');
  el.classList.add('alert', kind);
  const b = document.createElement('b'), small = document.createElement('small');
  b.textContent = title;
  small.textContent = text;
  $('.t-txt', el).append(b, small);
  const x = document.createElement('button');
  x.type = 'button';
  x.className = 't-close';
  x.setAttribute('aria-label', 'Fermer');
  x.textContent = '×';
  x.onclick = () => el.remove();
  $('.t-act', el).after(x);
  shown.set(key, el);
}

async function openNotif(n) {
  if (n.action === 'account') { setSettingsTab('compte'); return setView('settings'); }
  if (n.action?.startsWith('space:')) return openSpace(n.action.slice(6));
  if (n.action?.startsWith('cal:')) return openCalendarNotif(n.action.slice(4));
  const d = await History.get(n.docId).catch(() => null);
  if (!d || !isMine(d)) return toast('Cette transcription n’existe plus.', 'warn', 3000);
  openDoc(d);
}

const systemOn = () => 'Notification' in window && store.get('notifs.system') === '1' && Notification.permission === 'granted';

/** Paramètres → Compte : être prévenu aussi quand l'appli est en arrière-plan. */
export function bindNotifs() {
  store.del('notifs'); // (historique de l'ancienne cloche)
  const input = $('#notif-system-input');
  $('#notif-system').hidden = !('Notification' in window);
  input.checked = systemOn();
  input.onchange = async () => {
    if (!input.checked) { store.set('notifs.system', '0'); return; }
    const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission().catch(() => 'denied');
    if (perm === 'granted') {
      store.set('notifs.system', '1');
      toast('Tu seras prévenu même quand l’appli est en arrière-plan.', 'ok', 4000);
    } else {
      input.checked = false;
      toast('Notifications refusées par le navigateur : autorise-les dans la barre d’adresse (icône cadenas) pour activer l’option.', 'warn', 7000);
    }
  };
}
