// Téléphone : un seul écran. La sphère enregistre, le son part sur le Google Drive, le PC écrit le texte.
// Autour : le compte Google en haut, l'Assistant en bas. Le reste de l'appli reste sur ordinateur et tablette.
// (« téléphone » est décidé au démarrage par js/boot.js : classe « phone » sur la page)
import { Audios, History } from '../history.js';
import { Auth, Sync } from '../cloud.js';
import { $, ask, isPhone, tintBar, toast } from './core.js';
import { avatarHtml, signIn } from './account.js';
import { applyAudioChoice, audioPolicy, setAudioPolicy } from './storage-ui.js';
import { recDiscard } from './recording.js';
import { isMine } from './transcription.js';
import { wakeSphere } from './sphere.js';
import { setView, toggleSheet } from './views.js';

const I = {
  logo: '<svg viewBox="0 0 40 40" aria-hidden="true"><path fill="#fff" d="M5.5 6h30.5l-1.6 7.6H23.3l-4.6 21.3c-.5 2.3-2.7 3.8-5 3.3-2.3-.5-3.8-2.7-3.3-5l4.2-19.6H3.9z"/></svg>',
  user: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg>',
  spark: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l1.8 4.6L18 9l-4.2 1.4L12 15l-1.8-4.6L6 9l4.2-1.4z"/><path d="M19 15l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z"/></svg>',
  check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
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

/** Enregistrement terminé et rangé : on reste sur l'écran, qui dit où en est l'envoi. */
export async function phoneKept(doc) {
  setLast(doc);
  if (!Sync.enabled()) return render();
  if (audioPolicy() === 'drive') { await applyAudioChoice(doc, 'drive'); Sync.schedule(0); return render(); }
  await render();
  // (une seule question à la fois ; sinon l'écran garde le bouton « Envoyer »)
  if (audioPolicy() !== 'local' && $('#modal').hidden) await offerSend();
}

async function dropLast() {
  const d = (await pending()).filter(stays).pop(); // (jamais un enregistrement en cours d'envoi)
  if (!d || !(await ask('Supprimer cet enregistrement ?', 'Il n’a pas été envoyé et sera définitivement effacé.', 'Supprimer', { danger: true }))) return;
  await History.remove(d.id);
  await Audios.remove(d.audioId).catch(() => {});
  Sync.forget(d.id, d.audioId);
  setLast(null);
  render();
}

const ACTS = {
  google: () => signIn(),
  send: () => offerSend(),
  retry: () => { Sync.schedule(0); },
  drop: dropLast,
};

/** Ce que l'écran doit dire : { title, sub, pill: [couleur, texte] | act: [action, libellé], drop } */
async function look() {
  const u = Auth.user(), list = await pending(), n = list.length, l = getLast();
  const done = l && await History.get(l.id).catch(() => null);
  const title = done ? 'C’est enregistré' : 'Touche pour parler', off = navigator.onLine === false;
  if (!n) {
    if (done && done.audioWhere === 'drive') {
      return { title, sub: `${span(l.dur)}, bien arrivée${/^1 (s|min)$/.test(span(l.dur)) ? '' : 's'} sur ton Google Drive. Ouvre l’appli sur ton PC pour lire le texte.`, pill: ['check', 'Touche la sphère pour recommencer'] };
    }
    const sub = 'Ton PC écrira le texte.';
    if (!u) return { title: 'Touche pour parler', sub, act: ['google', 'Se connecter avec Google'] };
    if (off) return { title: 'Touche pour parler', sub, pill: ['warn', 'Hors connexion : l’envoi se fera plus tard'] };
    if (Auth.expired()) return { title: 'Touche pour parler', sub, act: ['google', 'Se reconnecter à Google'] };
    return { title: 'Touche pour parler', sub, pill: ['ok', 'Relié à ton Google Drive'] };
  }
  const one = n === 1, them = one ? 'l’' : 'les ';
  const kept = one ? `Ton enregistrement (${span(list[0].durationS || 0)}) est gardé sur ce téléphone.` : `Tes ${n} enregistrements sont gardés sur ce téléphone.`;
  const drop = list.some(stays) && (one ? 'Supprimer' : 'Supprimer le dernier');
  if (!u) return { title, sub: `${kept} Connecte‑toi pour ${them}envoyer à ton PC.`, act: ['google', 'Se connecter avec Google'], drop };
  if (off) return { title, sub: kept, pill: ['warn', 'Pas de réseau : l’envoi se fera plus tard'] };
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
  b.setAttribute('aria-label', !u ? 'Se connecter avec Google' : Auth.expired() ? 'Compte Google : reconnexion nécessaire' : 'Ton compte Google');
  const sig = JSON.stringify(v);
  if (sig === shown) return; // (rien à redire : un lecteur d'écran ne relit pas la même phrase)
  shown = sig;
  $('#ph-title').textContent = v.title;
  $('#ph-sub').textContent = v.sub;
  const foot = $('#ph-foot');
  foot.replaceChildren();
  if (v.pill) {
    foot.innerHTML = `<span class="ph-pill ${v.pill[0]}">${v.pill[0] === 'check' ? I.check : '<i></i>'}<span></span></span>`;
    $('.ph-pill > span', foot).textContent = v.pill[1];
  }
  for (const [act, label, cls] of [v.act && [...v.act, 'btn primary'], v.drop && ['drop', v.drop, 'link-btn']].filter(Boolean)) {
    const x = document.createElement('button');
    Object.assign(x, { type: 'button', className: cls, textContent: label });
    x.dataset.ph = act;
    foot.append(x);
  }
}

/** L'Assistant, en plein écran ; le retour ramène à la sphère. */
function assistant(open) {
  toggleSheet(open);
  $('#ph').inert = open;
  wakeSphere();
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
  $('#um-sync').hidden = $('#um-settings').hidden = true;
  $('#modal-title').setAttribute('aria-level', '2'); // (juste sous le seul grand titre de cet écran)
  const veil = new MutationObserver(tintBar);
  for (const id of ['#modal', '#user-menu']) veil.observe($(id), { attributeFilter: ['hidden'] });
  // Écran d'enregistrement : rien derrière, donc pas de « Réduire » ; à la place, de quoi jeter un essai
  const del = document.createElement('button');
  Object.assign(del, { type: 'button', className: 'fx-min', id: 'fx-del', innerHTML: I.trash, title: 'Supprimer cet enregistrement' });
  del.setAttribute('aria-label', 'Supprimer cet enregistrement');
  del.onclick = recDiscard;
  $('#fx-min').replaceWith(del);
  setView('record');

  $('#ph-me').onclick = (e) => { e.stopPropagation(); $('#user-card').click(); };
  $('#ph-foot').onclick = (e) => ACTS[e.target.closest('[data-ph]')?.dataset.ph]?.();
  $('#ph-ask').onclick = () => assistant(true);
  $('.dash-close').onclick = () => assistant(false);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && document.body.classList.contains('sheet-open') && $('#modal').hidden && $('#ai-pop').hidden && $('#scope-pop').hidden) assistant(false); });
  $('#rec-main').addEventListener('click', () => { setLast(null); render(); });
  Sync.on(() => render());
  addEventListener('online', () => { Sync.schedule(800); render(); });
  addEventListener('offline', () => render());
  document.addEventListener('visibilitychange', () => { if (!document.hidden) render(); });
  render();
}

/** Ce que l'Assistant cite se lit en entier sur l'ordinateur. */
export const onPcOnly = (title) => toast(`« ${title} » se lit en entier sur ton PC.`, 'info', 4000);
