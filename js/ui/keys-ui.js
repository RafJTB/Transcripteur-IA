// Clés d'IA et compte Google : où est gardée chaque clé, proposition de l'enregistrer avec le compte,
// et réglage dans Paramètres → Compte. Le rangement lui-même est dans js/key-vault.js.

import { Auth } from '../cloud.js';
import { KEY_LABELS, Vault } from '../key-vault.js';
import { signIn } from './account.js';
import { renderAssistantSettings } from './assistant.js';
import { $, ask, isPhone, state, toast } from './core.js';
import { renderModels } from './engine.js';

const TODO = 'transcripteur.cloud.keys.todo'; // clés à ajouter au retour de Google
const saidNo = () => `transcripteur.cloud.keys.no.${Auth.user()?.email}`;
const list = (names) => names.map((n) => KEY_LABELS[n]).join(', ');
const retry = () => toast('La clé marche ici, mais Google n’a pas répondu. Elle sera enregistrée avec ton compte à la prochaine synchronisation.', 'warn', 7000);

/** Où est (ou sera) gardée une clé : « Enregistrée avec ton compte Google » ou « Gardée dans ce navigateur ». */
export const keyPlace = (name, has = true) => ((has ? Vault.owned(name) : Vault.on()) ? 'Enregistrée avec ton compte Google' : 'Gardée dans ce navigateur');
/** Même chose, pour dire d'où une clé va être effacée. */
export const keyGone = (name) => (Vault.owned(name) ? 'de ton compte Google et de tous tes appareils' : 'de ce navigateur');
export const keySavedText = () => (!Vault.on() ? 'Clé enregistrée dans ce navigateur.'
  : Auth.token() ? 'Clé enregistrée avec ton compte Google : tu la retrouveras sur tes autres appareils.'
  : 'Clé enregistrée ici. Reconnecte-toi à Google pour la retrouver sur tes autres appareils.');

/** Enregistre ou efface une clé, puis l'envoie dans le compte Google (ou propose de le faire). */
export function keepKey(name, v) {
  Vault.set(name, v);
  if (Vault.on()) { if (Auth.token()) Vault.sync().then(renderKeysRow).catch(retry); }
  else if (v) offer(name);
  renderKeysRow();
}

/** Compte connecté sans l'autorisation de Google : on propose une fois d'y enregistrer les clés. */
async function offer(name) {
  if (!Auth.user() || Vault.granted() || localStorage.getItem(saidNo())) return;
  // Passer par Google recharge la page : jamais pendant un enregistrement, ni avec un audio pas encore transcrit
  if (state.phase !== 'idle' || state.audio) return;
  const others = Vault.loose().filter((n) => n !== name);
  const r = await ask('Enregistrer ta clé avec ton compte Google ?',
    `Tu la retrouveras sur tous tes appareils. Elle va dans un espace caché de ton Google Drive, que seule cette appli peut ouvrir.${others.length ? ` Tes autres clés d’ici suivront aussi (${list(others)}).` : ''} Google va te demander ton accord.`,
    'Enregistrer', { icon: 'key' });
  if (!r) { localStorage.setItem(saidNo(), '1'); return; }
  goGoogle([name]);
}

function goGoogle(typed = []) {
  sessionStorage.setItem(TODO, JSON.stringify(typed));
  signIn(false, { email: Auth.user().email });
}

/** Après la connexion : les clés du compte arrivent, et celles d'ici le rejoignent si l'utilisateur est d'accord. */
export async function afterSignIn() {
  const todo = sessionStorage.getItem(TODO);
  sessionStorage.removeItem(TODO);
  if (!Vault.on()) {
    if (todo && !Vault.granted()) toast(`Google n’a pas donné l’accord : tes clés restent dans ce navigateur.${isPhone() ? '' : ' Tu peux réessayer dans Paramètres → Compte.'}`, 'warn', 8000);
    return;
  }
  try {
    if (todo) Vault.adopt(JSON.parse(todo)); // la clé qu'il vient de taper passe avant celle du compte
    await Vault.sync();
    const rest = Vault.loose();
    if (!todo && rest.length && !localStorage.getItem(saidNo())) {
      const r = await ask('Ajouter les clés de ce navigateur à ton compte ?', `${list(rest)} : tu les retrouveras sur tous tes appareils. Si l’appareil est partagé et que ces clés ne sont pas à toi, laisse-les ici.`, 'Ajouter');
      if (!r) { localStorage.setItem(saidNo(), '1'); return; }
    } else if (!todo) return;
    Vault.adopt(rest);
    await Vault.sync();
    toast('Clés enregistrées avec ton compte Google : tu les retrouveras sur tes autres appareils.', 'ok', 5000);
  } catch { retry(); } finally { renderKeysRow(); renderAssistantSettings(); }
}

/** Paramètres → Compte : l'interrupteur, et ce qui est enregistré. */
export function renderKeysRow() {
  const row = $('#keys-sync-row');
  if (!row) return;
  row.hidden = !Auth.user();
  $('#keys-sync').checked = Vault.on();
  const n = Vault.count();
  const rest = Vault.on() ? Vault.loose() : [];
  $('#keys-sync-sub').textContent = 'Dans un espace caché de ton Drive, réservé à cette appli'
    + (n ? ` · ${n}\u00a0clé${n > 1 ? 's' : ''}` : '')
    + (rest.length ? ` · seulement ici : ${list(rest)}` : '');
}

async function toggle(on) {
  if (on) {
    localStorage.removeItem(saidNo());
    Vault.turnOn();
    if (!Vault.granted()) { goGoogle(); return renderKeysRow(); }
    sessionStorage.setItem(TODO, '[]');
    return afterSignIn();
  }
  const r = await ask('Ne plus enregistrer tes clés avec ton compte ?', 'Elles restent dans ce navigateur, mais tes changements ne suivront plus sur tes autres appareils.', 'Arrêter',
    { checkbox: 'Les effacer aussi de mon compte Google et de mes autres appareils', checked: false });
  if (r) {
    try { await Vault.turnOff({ erase: r.checked }); }
    catch { toast('Google n’a pas répondu : rien n’a changé. Réessaie dans un instant.', 'warn', 6000); }
  }
  renderKeysRow();
  renderAssistantSettings();
}

export function bindKeys() {
  Vault.onChange = () => { renderKeysRow(); renderAssistantSettings(); renderModels(); };
  Vault.guard();
  $('#keys-sync').onchange = (e) => toggle(e.target.checked);
  renderKeysRow();
}
