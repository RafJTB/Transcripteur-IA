// Interface simple : un seul écran. La sphère enregistre, le son part sur le Google Drive (pastille verte) ou reste ici et passe
// directement au PC (pastille rouge, js/ui/direct.js) ; le PC écrit le texte.
// Autour : le compte Google en haut, l'Assistant en bas. D'office sur téléphone ; ailleurs, au choix dans Paramètres → Interface.
// (décidé au démarrage par js/boot.js : classe « phone » sur la page). Sur ordinateur, le texte se fait dans l'interface complète.
import { Audios, History } from '../history.js';
import { Auth, Pair, Sync } from '../cloud.js';
import { $, ask, isPhone, toast } from './core.js';
import { avatarHtml, signIn } from './account.js';
import { handheld, setInterface, thisDevice } from './interface.js';
import { applyAudioChoice, audioPolicy, setAudioPolicy } from './storage-ui.js';
import { recDiscard } from './recording.js';
import { isMine } from './transcription.js';
import { wakeSphere } from './sphere.js';
import { setView, toggleSheet } from './views.js';
import { drawer } from './drawer.js';
import { callPc, directState, startDirect, stopDirect } from './direct.js';
import { calm } from './motion.js';

const I = {
  logo: '<svg viewBox="0 0 40 40" aria-hidden="true"><path fill="#fff" d="M5.5 6h30.5l-1.6 7.6H23.3l-4.6 21.3c-.5 2.3-2.7 3.8-5 3.3-2.3-.5-3.8-2.7-3.3-5l4.2-19.6H3.9z"/></svg>',
  user: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg>',
  spark: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l1.8 4.6L18 9l-4.2 1.4L12 15l-1.8-4.6L6 9l4.2-1.4z"/><path d="M19 15l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z"/></svg>',
  check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  full: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16M13 9h4M13 13h4"/></svg>',
  trash: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg>',
};
const FRESH = 15 * 60_000; // « C'est enregistré » reste affiché un quart d'heure au plus

// Dernier enregistrement : retenu le temps de l'onglet, pour survivre à l'aller-retour chez Google
const KEY = 'transcripteur.phone.last';
const getLast = () => { try { const l = JSON.parse(sessionStorage.getItem(KEY)); return l && Date.now() - l.at < FRESH ? l : null; } catch { return null; } };
const setLast = (doc) => { try { doc ? sessionStorage.setItem(KEY, JSON.stringify({ id: doc.id, dur: doc.durationS || 0, at: Date.now() })) : sessionStorage.removeItem(KEY); } catch { /* ignore */ } };

/** « 42 min », « 1 h 05 », « 12 s » */
function span(s) {
  if (s < 60) return `${Math.max(1, Math.round(s))} s`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
}

/** Choisi « sur cet appareil », ou fait sans compte : il ne part que si tu le demandes. */
const stays = (d) => d.audioWhere !== 'drive' || !d.owner;

/** Enregistrements dont le son est encore sur ce téléphone, du plus ancien au plus récent. */
async function pending() {
  const out = [];
  for (const d of await History.list().catch(() => [])) {
    if (!(isMine(d) || !d.owner) || !d.audioId) continue;
    if (d.status !== 'waiting' && !(d.status === 'interrupted' && (d.audioWhere === 'local' || !d.owner))) continue;
    if ((await Audios.get(d.audioId).catch(() => null))?.blob) out.push(d);
  }
  return out.sort((a, b) => a.createdAt - b.createdAt);
}

/** Combien attendent encore leur envoi ? (avant une déconnexion, qui les cacherait) */
export const unsent = async () => (await pending()).length;

/** Demande, puis envoie ce qui attend sur ce téléphone. Sans accord, rien ne part. */
export async function offerSend() {
  if (!handheld()) return; // (ordinateur : le texte se fait ici même, rien à envoyer pour ça)
  const list = Sync.enabled() ? (await pending()).filter(stays) : [];
  if (!list.length) return;
  const one = list.length === 1;
  // (une seule phrase, mais indispensable : dire oui vaut aussi pour les suivants)
  const ok = await ask(one ? 'Envoyer sur Google Drive ?' : `Envoyer tes ${list.length} enregistrements sur Google Drive ?`,
    'Les prochains partiront tout seuls.', 'Envoyer', { icon: 'drive' });
  if (ok) {
    setAudioPolicy('drive');
    for (const d of list) { d.owner ||= Auth.user().email; await applyAudioChoice(d, 'drive'); }
    Sync.schedule(0);
  }
  render();
}

/** Pastille rouge : le son reste sur cet appareil. Un téléphone ou une tablette l'envoie lui-même au PC, sans Google Drive. */
const isLocal = () => audioPolicy() === 'local';
async function direct() {
  const mine = async () => (await pending()).filter((d) => stays(d) && (!d.owner || d.owner === Auth.user()?.email));
  if (!handheld() || !isLocal() || !Sync.enabled()) return stopDirect();
  Pair.want(); // (le PC apprend ainsi, avant le premier enregistrement, qu'il doit écouter)
  if (!Pair.get() || navigator.onLine === false || !(await mine()).length) { if (directState().phase !== 'send') stopDirect(); return; }
  startDirect({
    next: async () => {
      const d = (await mine())[0], a = d && await Audios.get(d.audioId);
      if (!d) return null;
      const { job, ...doc } = { ...d, owner: Auth.user().email, status: 'waiting' };
      return { key: d.id, blob: a.blob, meta: { doc, audio: { name: a.name, durationS: a.durationS, createdAt: a.createdAt } } };
    },
    sent: async (id) => {
      const d = await History.get(id);
      if (!d) return;
      if (!d.owner) await History.put({ ...d, owner: Auth.user().email });
      await Audios.removeOnly(d.audioId); // (le PC vient de confirmer qu'il l'a, entier)
    },
    changed: render,
  });
}

/** La pastille : verte, le son part sur Google Drive ; rouge, il reste ici. */
async function swap() {
  if (!isLocal()) setAudioPolicy('local');
  else if ((await pending()).some(stays) && handheld()) return offerSend(); // (ceux d'ici partiront aussi : on demande)
  else setAudioPolicy('drive');
  render();
}

/** Enregistrement terminé et rangé : on reste sur l'écran, qui dit où en est l'envoi. */
export async function phoneKept(doc) {
  setLast(doc);
  callPc();
  if (!Sync.enabled()) return render();
  if (audioPolicy() === 'drive') { await applyAudioChoice(doc, 'drive'); Sync.schedule(0); return render(); }
  await render();
  // (une seule question à la fois ; sinon l'écran garde le bouton « Envoyer »)
  if (audioPolicy() !== 'local' && $('#modal').hidden) await offerSend();
}

async function dropLast() {
  const d = (await pending()).filter(stays).pop(); // (jamais un enregistrement en cours d'envoi)
  if (!d || !(await ask('Supprimer cet enregistrement ?', handheld() ? 'Il n’a pas été envoyé et sera définitivement effacé.' : `Il sera définitivement effacé de ${thisDevice()}.`, 'Supprimer', { danger: true }))) return;
  await History.remove(d.id);
  await Audios.remove(d.audioId).catch(() => {});
  Sync.forget(d.id, d.audioId);
  setLast(null);
  render();
}

const ACTS = {
  where: swap,
  google: () => signIn(),
  send: () => offerSend(),
  retry: () => { Sync.schedule(0); },
  drop: dropLast,
  full: async () => setInterface('full', { doc: getLast()?.id || (await pending()).pop()?.id }),
};

/** Ce que l'écran doit dire : { title, sub, pill: [couleur, texte] | where (la pastille qu'on touche) | act: [action, libellé], drop } */
async function look() {
  const u = Auth.user(), list = await pending(), n = list.length, l = getLast();
  const done = l && await History.get(l.id).catch(() => null);
  const idle = `${handheld() ? 'Touche' : 'Clique'} pour parler`, title = done ? 'C’est enregistré' : idle, off = navigator.onLine === false;
  const one = n === 1, kept = one ? `Ton enregistrement (${span(list[0]?.durationS || 0)}) est gardé sur ${thisDevice()}.` : `Tes ${n} enregistrements sont gardés sur ${thisDevice()}.`;
  const drop = list.some(stays) && (one ? 'Supprimer' : 'Supprimer le dernier');
  if (!handheld()) {
    if (n || done?.status === 'waiting') return { title, sub: n ? kept : 'Il est sur ton Google Drive.', act: ['full', 'Écrire le texte'], drop };
    return { title: idle, sub: 'Le son est gardé, le texte se fait ensuite.', ...(u ? { where: true } : { act: ['google', 'Se connecter avec Google'] }) };
  }
  const red = isLocal(), { phase, part } = directState();
  if (!n) {
    if (done && done.audioWhere === 'drive') {
      return { title, sub: `${span(l.dur)}, bien arrivée${/^1 (s|min)$/.test(span(l.dur)) ? '' : 's'} sur ton Google Drive. Ouvre l’appli sur ton PC pour lire le texte.`, pill: ['check', 'Touche la sphère pour recommencer'] };
    }
    if (done && red && u) return { title, sub: `${span(l.dur)}, bien arrivée${/^1 (s|min)$/.test(span(l.dur)) ? '' : 's'} sur ton PC, sans passer par Google Drive.`, where: true };
    const sub = red && u ? 'Le son ira directement sur ton PC.' : 'Ton PC écrira le texte.';
    if (!u) return { title: idle, sub, act: ['google', 'Se connecter avec Google'] };
    if (off) return { title: idle, sub, pill: ['warn', 'Hors connexion : l’envoi se fera plus tard'] };
    if (Auth.expired()) return { title: idle, sub, act: ['google', 'Se reconnecter à Google'] };
    return { title: idle, sub, where: true };
  }
  const them = one ? 'l’' : 'les ';
  if (!u) return { title, sub: `${kept} Connecte‑toi pour ${them}envoyer à ton PC.`, act: ['google', 'Se connecter avec Google'], drop };
  if (off) return { title, sub: kept, pill: ['warn', 'Pas de réseau : l’envoi se fera plus tard'] };
  if (red && Pair.get()) {
    if (phase === 'send') return { title, sub: `${one ? 'Il part' : `Tes ${n} enregistrements partent`} directement sur ton PC. Garde les deux applis ouvertes.`, pill: ['busy', `Envoi vers ton PC… ${Math.round(part * 100)} %`] };
    const why = phase === 'stuck' ? 'Ton PC répond, mais ce réseau bloque l’envoi direct : mets les deux appareils sur le même Wi‑Fi.'
      : phase === 'refused' ? 'Ton PC n’a pas pu le garder : vérifie qu’il lui reste de la place.'
        : `Ouvre l’appli sur ton PC : ${one ? 'il y arrivera tout seul' : 'ils y arriveront tout seuls'}.`;
    return { title, sub: `${kept} ${why}`, where: true, drop };
  }
  if (Auth.expired()) return { title, sub: `${kept} Ta connexion Google a expiré : reconnecte‑toi pour ${them}envoyer.`, act: ['google', 'Se reconnecter à Google'], drop };
  if (list.some(stays)) return { title, sub: kept, act: ['send', 'Envoyer sur ton Google Drive'], drop };
  if (Sync.status === 'error') return { title, sub: `${kept} L’envoi n’a pas marché.`, act: ['retry', 'Réessayer'] };
  return { title, sub: one ? 'Il part sur ton Google Drive. Garde l’appli ouverte.' : `Tes ${n} enregistrements partent sur ton Google Drive. Garde l’appli ouverte.`, pill: ['busy', 'Envoi en cours…'] };
}

let run = 0, shown = '';
async function render() {
  if (!$('#ph')) return;
  const me = ++run, v = await look();
  if (me !== run) return; // un affichage plus récent est déjà parti
  const u = Auth.user(), b = $('#ph-me');
  b.innerHTML = u ? `${avatarHtml(u)}<i></i>` : I.user;
  b.dataset.st = !u ? '' : Auth.expired() ? 'warn' : 'ok';
  $('#ph-link').textContent = !u ? '' : Auth.expired() ? 'Connexion expirée' : 'Relié à ton Google Drive';
  $('#ph-link').dataset.st = b.dataset.st;
  b.setAttribute('aria-label', !u ? 'Ton compte : pas connecté' : Auth.expired() ? 'Compte Google : reconnexion nécessaire' : 'Ton compte Google');
  direct().catch((e) => console.warn('Envoi direct :', e.message));
  const sig = JSON.stringify([v, isLocal()]);
  if (sig === shown) return; // (rien à redire : un lecteur d'écran ne relit pas la même phrase)
  shown = sig;
  $('#ph-title').textContent = v.title;
  $('#ph-sub').textContent = v.sub;
  const foot = $('#ph-foot');
  const again = document.activeElement?.id === 'ph-where';
  foot.replaceChildren();
  if (v.pill) {
    foot.innerHTML = `<span class="ph-pill ${v.pill[0]}">${v.pill[0] === 'check' ? I.check : '<i></i>'}<span></span></span>`;
    $('.ph-pill > span', foot).textContent = v.pill[1];
  }
  if (v.where) {
    const x = document.createElement('button'), red = isLocal();
    Object.assign(x, { type: 'button', id: 'ph-where', className: `ph-pill ${red ? 'red' : 'ok'}`, innerHTML: '<i></i><span></span>' });
    x.dataset.ph = 'where';
    x.lastChild.textContent = red ? `Gardé sur ${thisDevice()}` : 'Relié à ton Google Drive';
    x.title = red ? 'Revenir à Google Drive' : `Garder le son sur ${thisDevice()}, sans Google Drive`;
    foot.append(x);
  }
  for (const [act, label, cls] of [v.act && [...v.act, 'btn primary'], v.drop && ['drop', v.drop, 'link-btn']].filter(Boolean)) {
    const x = document.createElement('button');
    Object.assign(x, { type: 'button', className: cls, textContent: label });
    x.dataset.ph = act;
    foot.append(x);
  }
  if (again) $('#ph-where')?.focus({ preventScroll: true }); // (la pastille touchée au clavier garde la main)
}

/** La carte du compte. Pas connecté ou connexion expirée : elle propose de se connecter (et de changer d'interface). */
function card() {
  const u = Auth.user(), menu = $('#user-menu'), on = !!u && !Auth.expired();
  $('#um-logout').hidden = !u;
  if (on) return $('#user-card').click();
  $('#um-accounts').innerHTML = `<div class="um-me">${u ? avatarHtml(u) : `<span class="avatar">${I.user}</span>`}<div><b></b><small></small></div></div><button type="button" class="um-add" data-in>${I.user}${u ? 'Se reconnecter' : 'Se connecter avec Google'}</button>`;
  $('#um-accounts b').textContent = u ? u.name : 'Pas connecté';
  $('#um-accounts small').textContent = u ? u.email : 'Tes enregistrements restent sur ' + thisDevice() + '.';
  menu.hidden = !menu.hidden;
}

/** Beaucoup de comptes sur un petit écran : la carte s'arrête en bas de l'écran et défile. */
function fit() {
  const menu = $('#user-menu');
  menu.classList.remove('tall');
  menu.style.maxHeight = '';
  const room = innerHeight - 10 - $('.ph-top').getBoundingClientRect().top - menu.offsetTop;
  if (menu.offsetHeight <= room) return;
  menu.classList.add('tall');
  menu.style.maxHeight = `${room}px`;
  menu.scrollTop = 0;
}

/** Ta photo quitte son coin, glisse et grossit jusqu'en haut de la carte ; à la fermeture, elle y retourne.
 *  C'est un double qui vole, par-dessus le verre : les deux vraies photos sont cachées pendant le trajet. */
let flyer = null;
function fly() {
  const top = $('.ph-top'), me = $('#ph-me'), menu = $('#user-menu'), face = $('.um-me > .avatar'), open = !menu.hidden;
  const now = flyer && getComputedStyle(flyer).transform; // (touchée en plein vol : elle repart d'où elle est)
  const spot = face?.offsetWidth ? { x: menu.offsetLeft + face.offsetLeft, y: menu.offsetTop + face.offsetTop, size: face.offsetWidth } : flyer?.spot;
  flyer?.remove();
  flyer = null;
  top.classList.remove('flying');
  if (!spot || calm()) return;
  const mine = $('.avatar', me), half = spot.size / 2;
  const corner = `translate(${me.offsetLeft + me.offsetWidth / 2 - spot.x - half}px, ${me.offsetTop + me.offsetHeight / 2 - spot.y - half}px) scale(${(mine?.offsetWidth || me.offsetWidth) / spot.size})`;
  const el = flyer = face.cloneNode(true);
  el.spot = spot;
  el.classList.add('ph-fly');
  el.setAttribute('aria-hidden', 'true');
  Object.assign(el.style, { left: `${spot.x}px`, top: `${spot.y}px`, width: `${spot.size}px`, height: `${spot.size}px` });
  top.append(el);
  top.classList.add('flying');
  const small = { transform: corner, opacity: mine ? 1 : 0 }, big = { transform: 'none', opacity: 1 }; // (pas connecté : l'icône du coin se fond)
  const [from, to] = open ? [small, big] : [big, small];
  const a = el.animate([now ? { ...from, transform: now } : from, to], open ? { duration: 640, easing: 'cubic-bezier(0.36, 0.6, 0.2, 1.2)' } : { duration: 300, easing: 'cubic-bezier(0.5, 0, 0.2, 1)' });
  a.onfinish = () => { if (flyer !== el) return; el.remove(); flyer = null; top.classList.remove('flying'); };
}

let sheet = null;
/** La feuille est posée, en haut : la sphère se repose, floue derrière le verre ; dès qu'elle bouge, l'accueil revient. */
function covered(on) { document.body.classList.toggle('sheet-full', on); wakeSphere(); }
/** L'Assistant : une feuille qui monte du bas ; la fermer ramène à la sphère. `v` : élan du doigt qui l'a lâchée. */
function assistant(open, v = 0) {
  const { classList: b } = document.body, fresh = !b.contains('sheet-open');
  if (fresh && !open) return;
  $('#ph').inert = open;
  $('.panel').inert = !open;
  if (open) { if (fresh) toggleSheet(true); sheet.open(fresh, () => covered(true)); } else { covered(false); sheet.shut(() => toggleSheet(false), v); }
  (open ? $('.dash-close') : $('#ph-ask')).focus({ preventScroll: true });
}

export function bindPhoneHome() {
  if (!isPhone()) return;
  const el = document.createElement('main');
  el.id = 'ph';
  el.innerHTML = `<header class="ph-top"><span class="ph-logo">${I.logo}</span><button type="button" class="ph-me" id="ph-me" aria-label="Ton compte Google">${I.user}</button></header>
    <div class="ph-orb"></div>
    <div class="ph-say" aria-live="polite"><h1 id="ph-title">Touche pour parler</h1><p id="ph-sub">Ton PC écrira le texte.</p></div>
    <div class="ph-foot" id="ph-foot"></div>
    <button type="button" class="ph-ask" id="ph-ask">${I.spark}<span>Demande à l’Assistant…</span></button>`;
  $('.app').prepend(el);
  $('.ph-orb').append($('#rec-main')); // la vraie sphère, avec tout ce qu'elle sait faire
  $('.ph-top').append($('#user-menu'));
  const link = document.createElement('p');
  Object.assign(link, { id: 'ph-link', className: 'ph-link' });
  $('#um-accounts').after(link);
  const full = document.createElement('button');
  Object.assign(full, { type: 'button', id: 'um-full', innerHTML: `${I.full}Interface complète`, onclick: () => { $('#user-menu').hidden = true; setInterface('full'); } });
  $('#um-logout').before(full);
  $('#um-sync').hidden = $('#um-settings').hidden = true;
  $('#modal-title').setAttribute('aria-level', '2'); // (juste sous le seul grand titre de cet écran)
  let opened = false;
  new MutationObserver(() => { if (opened === $('#user-menu').hidden) { opened = !opened; if (opened) fit(); fly(); } }).observe($('#user-menu'), { attributeFilter: ['hidden'] });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') $('#user-menu').hidden = true; });
  // Écran d'enregistrement : rien derrière, donc pas de « Réduire » ; à la place, de quoi jeter un essai
  const del = document.createElement('button');
  Object.assign(del, { type: 'button', className: 'fx-min', id: 'fx-del', innerHTML: I.trash, title: 'Supprimer cet enregistrement' });
  del.setAttribute('aria-label', 'Supprimer cet enregistrement');
  del.onclick = recDiscard;
  $('#fx-min').replaceWith(del);
  setView('record');

  $('#ph-me').onclick = (e) => { e.stopPropagation(); card(); };
  $('#um-accounts').addEventListener('click', (e) => { if (e.target.closest('[data-in]')) signIn(!Auth.expired()); });
  $('#ph-foot').onclick = (e) => ACTS[e.target.closest('[data-ph]')?.dataset.ph]?.();
  $('#ph-ask').onclick = () => assistant(true);
  const veil = document.createElement('div'); // (l'accueil s'assombrit derrière la feuille qui monte)
  veil.className = 'ph-veil';
  $('.panel').before(veil);
  sheet = drawer({ panel: $('.panel'), back: el, veil, grip: '.dash-close, .dash-head', handle: '.dash-close',
    onGrab: () => { covered(false); if (document.activeElement?.id === 'chat-input') document.activeElement.blur(); },
    onPull: (shut, v) => assistant(!shut, v) });
  $('.dash-close').onclick = () => assistant(false);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && document.body.classList.contains('sheet-open') && $('#modal').hidden && $('#ai-pop').hidden && $('#scope-pop').hidden) assistant(false); });
  $('#rec-main').addEventListener('click', () => { setLast(null); render(); });
  Sync.on(() => render());
  addEventListener('online', () => { Sync.schedule(800); render(); });
  addEventListener('offline', () => render());
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { callPc(); render(); } });
  render();
}

/** Ce que l'Assistant cite se lit en entier sur l'ordinateur. */
export const onPcOnly = (title) => toast(`« ${title} » se lit en entier ${handheld() ? 'sur ton PC' : 'dans l’interface complète'}.`, 'info', 4000);
