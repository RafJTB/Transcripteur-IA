// Espaces collaboratifs (interface).

import { emptyState } from './empty.js';
import { Audios, History } from '../history.js';
import { pickPhoto, photoImg, safePhoto } from '../photo.js';
import { Auth } from '../cloud.js';
import { SharedDocs, Spaces, normalizeUrl, sanitizeSharedDoc, spacesError } from '../spaces.js';
import { canEncodeOpus, encodeOggOpus } from '../opus-ogg.js';
import { decodeToMono16k } from '../audio.js';
import { avatarHtml } from './account.js';
import { $, ask, askText, esc, fmtBytes, fmtShortDur, lsGet, lsSet, relDay, toast, writeClipboard } from './core.js';
import { tool } from './diagnostic.js';
import { openDoc, renderHistory } from './history.js';
import { getAudio, isMine, myDocs } from './transcription.js';
import { setView } from './views.js';
import { createRoundTable } from './round-table.js';
import { paintSpaceAudio, playSpaceDoc, stopSpaceAudio } from './space-audio.js';
import { chatAuthorName, chatCardHtml, colorOf, faceHtml, lastAuthor, mountChat, refreshBadges, renderStatus, setAvatarOrder, setAvatarPhotos, setChatView, startChat, stopChat, unmountChat } from './space-chat.js';

// ======================================================================
// Espaces collaboratifs (Supabase)
// ======================================================================
// pick : place choisie à la table ('' : tout le monde ; une adresse : cette personne ; '+' : inviter)
// mode : 'table' (table ronde), 'docs' (toutes les réunions) ou 'chat' (conversation agrandie) ; la table se met alors à plat
const spState = { me: null, spaces: [], current: lsGet('spaces.current', ''), members: [], docs: [], pick: '', mode: 'table' };
let table = null; // table ronde (voir round-table.js)
const spErr = (e) => toast(spacesError(e), 'err', 7000);

/** Compte des espaces différent du compte Google Drive actif : on le dit, et on propose de changer. */
function renderMismatch() {
  const box = $('#spc-mismatch');
  if (!box) return;
  const drive = Auth.user()?.email?.toLowerCase() || '';
  const me = spState.me?.email || '';
  const key = `${me}|${drive}`;
  if (!me || !drive || me === drive || sessionStorage.getItem('transcripteur.spaces.keep') === key) { box.hidden = true; return; }
  box.hidden = false;
  box.innerHTML = `<span class="r-ico amber"><svg viewBox="0 0 24 24"><path d="M12 3 2 20h20L12 3z"/><path d="M12 10v4M12 17.5v.01"/></svg></span>
    <div><b>Espaces ouverts avec un autre compte</b><p>Tu es connecté(e) aux espaces avec <b>${esc(me)}</b>, alors que ton compte Google Drive actif est <b>${esc(drive)}</b>. Tu vois donc les espaces de ${esc(me)}.</p></div>
    <div class="spc-mismatch-btns"><button class="btn primary sm" type="button" data-mm="switch">Passer à ${esc(drive)}</button><button class="btn sm" type="button" data-mm="keep">Garder</button></div>`;
  box.querySelector('[data-mm="keep"]').onclick = () => { try { sessionStorage.setItem('transcripteur.spaces.keep', key); } catch { } box.hidden = true; };
  box.querySelector('[data-mm="switch"]').onclick = async () => {
    await Spaces.signOut().catch(() => {});
    spState.me = null; SharedDocs.clear(); stopChat();
    Spaces.signIn(drive).catch(spErr);
  };
}

export async function renderSpaces() {
  const setup = $('#spc-setup'), login = $('#spc-login'), main = $('#spc-main');
  if (!setup) return;
  setup.hidden = login.hidden = main.hidden = true;
  if ($('#spc-mismatch')) $('#spc-mismatch').hidden = true;
  if (!Spaces.configured() && !window.__spacesClient) { setup.hidden = false; renderSpacesSetup(); return; }
  // Pas de session : rien à demander au serveur (hors ligne, ça affichait une erreur inutile)
  if (!Spaces.hasSession()) spState.me = null;
  else try { spState.me = await Spaces.user(); } catch (e) { spState.me = null; spErr(e); }
  if (!spState.me) { stopChat(); login.hidden = false; return; }
  main.hidden = false;
  renderMismatch();
  await loadSpaces();
  startChat(spState.me, () => spState.spaces);
}

function renderSpacesSetup() {
  $('#spc-url').value = Spaces.url();
  $('#spc-key').value = Spaces.key() ? '••••••••••••' : '';
  $('#spc-redirect').textContent = location.origin + location.pathname;
}

/** Réunions que j'ai partagées : elles quittent « Mes projets » (ou y reviennent, si elles ne sont plus dans un espace). */
let sharedSync = Promise.resolve();
function syncShared() {
  sharedSync = SharedDocs.refresh(spState.me.id).then((changed) => { if (changed) renderHistory(); }).catch((e) => console.warn('réunions partagées', e));
}

async function loadSpaces() {
  syncShared();
  try { spState.spaces = await Spaces.list(); } catch (e) { spState.spaces = []; spErr(e); }
  if (!spState.spaces.some((s) => s.id === spState.current)) spState.current = spState.spaces[0]?.id || '';
  lsSet('spaces.current', spState.current);
  renderSpaceList();
  await loadSpace();
}

// Couleur et initiales propres à chaque espace (stables : calculées sur son identifiant)
const SPACE_TONES = [['#ec4899', '#9d174d'], ['#6366f1', '#3730a3'], ['#d97706', '#92400e'], ['#0d9488', '#115e59'], ['#3b82f6', '#1e40af'], ['#a855f7', '#6b21a8'], ['#059669', '#065f46'], ['#ea580c', '#9a3412']];
const SMALL = new Set(['de', 'du', 'des', 'la', 'le', 'les', 'et', 'en', 'un', 'une', 'au', 'aux', 'l', 'd']);
const toneOf = (s) => SPACE_TONES[[...String(s.id)].reduce((n, c) => n + c.charCodeAt(0), 0) % SPACE_TONES.length];
function spaceIco(s, cls = '') {
  const words = (String(s.name).match(/[\p{L}\p{N}]+/gu) || []).filter((w) => !SMALL.has(w.toLowerCase()));
  const ini = (words.length > 1 ? words[0][0] + words[1][0] : (words[0] || '?')[0]).toUpperCase();
  const [a, b] = toneOf(s);
  const photo = safePhoto(s.photo);
  return `<span class="spc-ico${cls ? ` ${cls}` : ''}${photo ? ' has-photo' : ''}" style="--g1:${a};--g2:${b}" aria-hidden="true">${photo ? photoImg(photo) : esc(ini)}</span>`;
}
const plural = (n, w) => `${n} ${w}${n > 1 ? 's' : ''}`;
/** Date courte : « aujourd’hui », « hier », « 5 déc. » (l'année seulement si ce n'est pas l'année en cours). */
function shortDay(iso) {
  const d = new Date(iso), t = new Date();
  const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(t) - day(d)) / 86400000);
  if (diff === 0) return 'aujourd’hui';
  if (diff === 1) return 'hier';
  return d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', ...(d.getFullYear() !== t.getFullYear() ? { year: 'numeric' } : {}) });
}
/** Nom affiché d'un membre : son nom s'il a déjà écrit ou partagé quelque chose, sinon le début de son adresse. */
function memberName(email) {
  if (email === spState.me?.email) return spState.me?.name || email.split('@')[0];
  const d = spState.docs.find((x) => x.author_email === email && x.author_name);
  return d?.author_name || chatAuthorName(email) || email.split('@')[0];
}
/** Prénom affiché sous l'avatar ; avec l'initiale du nom si deux membres ont le même prénom. */
function seatName(email) {
  if (email === spState.me?.email) return 'Toi';
  const [word, ...rest] = memberName(email).split(/[\s.]+/);
  const first = word[0].toUpperCase() + word.slice(1); // « julie.martin@… » sans message : « Julie »
  const twin = spState.members.some((m) => m.email !== email && memberName(m.email).split(/[\s.]+/)[0].toLowerCase() === first.toLowerCase());
  return twin && rest.length ? `${first} ${rest.at(-1)[0].toUpperCase()}.` : first;
}
const space = () => spState.spaces.find((x) => x.id === spState.current);
const isOwn = (s = space()) => !!s && s.owner === spState.me?.id;

/** Mes autres espaces, en raccourcis dans l'en-tête (l'espace ouvert y est déjà, en grand). */
function renderSpaceList() {
  $('#spc-list').innerHTML = spState.spaces.filter((s) => s.id !== spState.current)
    .map((s) => `<button type="button" class="spc-item" data-space="${esc(s.id)}" title="${esc(s.name)}" aria-label="Ouvrir l’espace ${esc(s.name)}">${spaceIco(s)}</button>`).join('');
  refreshBadges();
}

async function loadSpace() {
  const card = $('#spc-content');
  const s = space();
  const none = $('#spc-none');
  card.classList.toggle('is-empty', !s);
  none.hidden = !!s;
  for (const id of ['top', 'table', 'who', 'docs', 'talk']) $(`#spc-${id}`).hidden = !s;
  if (!s) {
    unmountChat();
    stopSpaceAudio();
    spState.loadingId = '';
    none.innerHTML = emptyState({ art: 'people', title: 'Crée ton premier espace', text: `Un espace\u00a0= un groupe de personnes qui partagent des réunions\u00a0: un projet, une équipe, la famille… Tu peux aussi demander à quelqu’un de t’inviter avec ton adresse${spState.me?.email ? ` (${spState.me.email})` : ''}.`, actions: [{ label: 'Nouvel espace', attrs: 'data-spc="new"', primary: true }] });
    return;
  }
  table ||= createRoundTable($('#spc-table'), { onPick: pickSeat });
  const fresh = spState.loadingId !== s.id; // changement d'espace : on vide ; simple relecture : on garde l'affichage
  spState.loadingId = s.id;
  if (fresh) {
    stopSpaceAudio();
    spState.members = [];
    spState.docs = [];
    renderHead(s);
    table.fill('');
    $('#spc-who').innerHTML = $('#spc-docs').innerHTML = '';
    $('#spc-talk').innerHTML = '<p class="dash-empty">Chargement…</p>';
  }
  applyMode(); // avant le chargement : la place de chaque bloc ne bouge plus ensuite
  let photos = {};
  try { [spState.members, spState.docs, photos] = await Promise.all([Spaces.members(s.id), Spaces.docs(s.id), Spaces.photos(s.id)]); } catch (e) { spErr(e); spState.members = []; spState.docs = []; }
  if (spState.current !== s.id) return;
  setAvatarOrder(spState.members.map((m) => m.email));
  // La mienne est connue sans demander au serveur
  setAvatarPhotos({ ...(spState.me?.picture ? { [spState.me.email]: spState.me.picture } : {}), ...photos });
  if (spState.pick && !seatIds().includes(spState.pick)) spState.pick = ''; // personne partie ou retirée
  renderHead(s);
  $('#spc-talk').innerHTML = chatCardHtml(s, spState.members);
  applyMode();
  renderPick();
  await mountChat(s, {
    docs: spState.docs, own: isOwn(s), openDoc: openSpaceDoc, nameOf: memberName,
    onMessage: (msg) => table.ping(msg.author_email),
    onSend: () => { if (spState.pick) pickSeat(''); }, // un message part à tout le monde : on revient à la conversation entière
  });
  if (spState.current !== s.id) return;
  // Après les messages : ils donnent les noms, et la dernière personne à avoir écrit s'assoit devant
  table.fill(tableHtml(s), { front: lastAuthor() || spState.me?.email, pick: spState.pick, enter: fresh });
  renderPick();
}

/** En-tête : logo, nom, direct, et couleur de la table. */
function renderHead(s) {
  const own = isOwn(s);
  const logo = own
    ? `<button class="spc-logo-btn" type="button" data-spc="photo" title="${s.photo ? 'Changer la photo' : 'Ajouter une photo'}" aria-label="${s.photo ? 'Changer la photo de l’espace' : 'Ajouter une photo à l’espace'}">${spaceIco(s, 'lg')}<i class="logo-cam" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg></i></button>`
    : spaceIco(s, 'lg');
  const m = spState.members.length || s.members;
  const d = spState.docs.length || (spState.members.length ? 0 : s.docs);
  $('#spc-head').innerHTML = `${logo}<div class="spc-title"><h3 id="spc-name" title="${esc(s.name)}">${esc(s.name)}</h3><small><span class="chat-live" id="chat-live"><i></i><span class="sr-only"></span></span>${plural(m, 'membre')}${d ? ` · ${plural(d, 'réunion')}` : ''}</small></div>`;
  $('#spc-content').style.setProperty('--g1', toneOf(s)[0]);
  renderStatus();
}

const seatIds = () => [...spState.members.map((m) => m.email), ...(isOwn() ? ['+'] : [])];
const PLUS = '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>';

/** Le centre (l'espace : tout le monde) et une place par membre ; la propriétaire a une place libre pour inviter. */
function tableHtml(s) {
  return `<button type="button" class="rt-core" aria-label="Tous les membres" title="Tous les membres">${spaceIco(s, 'rt-ico')}<b aria-hidden="true">Tous</b><em class="spc-n alert" id="spc-core-unread" hidden></em></button>
    ${spState.members.map(({ email }) => `<button type="button" class="rt-seat" data-seat="${esc(email)}" style="--k:${colorOf(email)}" title="${esc(memberName(email))}" aria-label="${esc(memberName(email))}${email === spState.me?.email ? ' (toi)' : ''}"><i class="rt-av" aria-hidden="true">${faceHtml(email, memberName(email))}</i><b>${esc(seatName(email))}</b></button>`).join('')}
    ${isOwn(s) ? `<button type="button" class="rt-seat add" data-seat="+"><i class="rt-av" aria-hidden="true">${PLUS}</i><b>Inviter</b></button>` : ''}`;
}

/** Choisit une place à la table : ses réunions et ses messages s'affichent dessous. */
function pickSeat(id) {
  spState.pick = id;
  // Conversation agrandie : le formulaire d'invitation n'y est pas affiché
  if (id === '+' && spState.mode !== 'table') { spState.mode = 'table'; applyMode(); }
  renderPick();
  if (id === '+') $('#spc-email').focus({ preventScroll: true });
}

/** Table ronde, toutes les réunions, ou conversation agrandie. */
function setMode(mode) {
  spState.mode = mode;
  if (mode !== 'table' && spState.pick === '+') spState.pick = '';
  applyMode();
  renderPick();
}
function applyMode() {
  const card = $('#spc-content');
  for (const m of ['docs', 'chat']) card.classList.toggle(`mode-${m}`, spState.mode === m);
  table.setFlat(spState.mode !== 'table');
  const big = $('#chat-big');
  if (!big) return;
  const on = spState.mode === 'chat';
  big.setAttribute('aria-pressed', String(on));
  big.title = on ? 'Revenir à la table' : 'Agrandir la conversation';
}

/** Tout ce qui dépend de la place choisie : la table, la ligne d'information, les réunions et la conversation. */
function renderPick() {
  const { pick, mode } = spState;
  const invite = pick === '+';
  table.pick(pick);
  const docs = invite ? [] : pick ? spState.docs.filter((d) => d.author_email === pick) : spState.docs;
  $('#spc-who').innerHTML = whoHtml(docs);
  const box = $('#spc-docs');
  // Invitation déjà ouverte : une relecture de l'espace n'efface pas l'adresse en cours de saisie
  if (!(invite && $('#spc-invite'))) box.innerHTML = invite ? inviteHtml() : docs.length ? docs.map(spaceDocCard).join('') : `<p class="spc-nothing">${nothing()}</p>`;
  if (docs.length) box.setAttribute('role', 'list'); else box.removeAttribute('role');
  box.scrollLeft = box.scrollTop = 0;
  paintSpaceAudio();
  if (!box.querySelector('.listening, .busy')) stopSpaceAudio(); // la réunion écoutée n'est plus à l'écran
  setChatView({ shown: mode !== 'docs', only: invite ? '' : pick });
}

function nothing() {
  if (!spState.pick) return 'Aucune réunion partagée pour l’instant : «\u00a0Partager\u00a0» envoie le texte d’une de tes transcriptions et, si tu veux, l’audio.';
  return spState.pick === spState.me?.email ? 'Tu n’as pas encore partagé de réunion ici.' : `${esc(memberName(spState.pick))} n’a pas encore partagé de réunion.`;
}

/** Ligne au-dessus des réunions : de qui on parle, et ce qu'on peut faire. */
function whoHtml(docs) {
  const { pick, mode } = spState;
  if (pick === '+') return '<label class="spc-who-t" for="spc-email">Inviter quelqu’un</label><button class="btn xs" type="button" data-spc="everyone">Annuler</button>';
  const all = mode === 'docs' ? '<button class="btn xs" type="button" data-spc="table">Revenir à la table</button>'
    : docs.length > 2 ? '<button class="btn xs" type="button" data-spc="docs">Tout voir</button>' : '';
  if (!pick) return `<b class="spc-who-t">Réunions partagées</b>${docs.length ? `<em class="spc-n">${docs.length}</em>` : ''}<span class="spc-who-r">${all}</span>`;
  const m = spState.members.find((x) => x.email === pick);
  const me = pick === spState.me?.email;
  return `<b class="spc-who-t">${esc(memberName(pick))}${me ? ' (toi)' : ''}</b><small title="${esc(pick)}">${esc(pick)}</small>${m?.role === 'owner' ? '<em class="spc-role">Propriétaire</em>' : ''}
    <span class="spc-who-r">${isOwn() && m?.role !== 'owner' ? `<button type="button" class="btn xs danger" data-remove="${esc(pick)}" aria-label="Retirer ${esc(memberName(pick))} de l’espace">Retirer</button>` : ''}${all}<button class="btn xs" type="button" data-spc="everyone">Voir tous</button></span>`;
}

const inviteHtml = () => `<form class="spc-invite" id="spc-invite"><input type="email" class="text-input" id="spc-email" placeholder="adresse@gmail.com" aria-describedby="spc-hint" required autocomplete="off" /><button class="btn primary sm" type="submit">${PLUS}Inviter</button></form>
  <p class="spc-hint" id="spc-hint">La personne voit l’espace dès qu’elle se connecte ici avec cette adresse Google. Aucun e-mail n’est envoyé : préviens-la avec « Copier l’invitation ».</p>`;

/** Une réunion partagée, à la couleur de la personne qui l'a partagée : écoute sur place, ou ouverture. */
function spaceDocCard(d) {
  const mine = d.created_by === spState.me?.id;
  const who = mine ? 'toi' : d.author_name || d.author_email || 'un membre';
  const info = [spState.pick ? '' : who, shortDay(d.created_at), d.audio_path ? '' : 'texte seul'].filter(Boolean).join(' · ');
  return `<div class="spc-doc" role="listitem" data-sdoc="${esc(d.id)}" style="--k:${colorOf(d.author_email || who)}">
    ${d.audio_path
    ? `<button type="button" class="spc-play" data-play="${esc(d.id)}" data-len="${Number(d.duration_s) || 0}" data-title="${esc(d.title)}" title="Audio : ${fmtBytes(d.audio_bytes || 0)}"><svg viewBox="0 0 24 24" class="pl"><path d="M8 5v14l11-7z"/></svg><svg viewBox="0 0 24 24" class="pa"><path d="M7 5h4v14H7zM13 5h4v14h-4z"/></svg></button>`
    : '<span class="spc-play txt" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/></svg></span>'}
    <button type="button" class="spc-open" title="${esc(d.title)}"><b>${esc(d.title)}</b><small>${esc(info)}${d.duration_s ? ` · <span class="spc-at"></span>${fmtShortDur(d.duration_s)}` : ''}</small></button>
    ${mine || isOwn() ? `<button class="icon-btn danger spc-del" type="button" data-unshare="${esc(d.id)}" title="Retirer de l’espace" aria-label="Retirer « ${esc(d.title)} » de l’espace"><svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg></button>` : ''}
  </div>`;
}

/** L'espace à afficher : on y arrive toujours sur la table ronde, avec tout le monde. */
function openAt(id) {
  spState.current = id;
  spState.pick = '';
  spState.mode = 'table';
}

/** Ouvre un espace précis (par exemple depuis une notification de message). */
export function openSpace(id) {
  openAt(id);
  lsSet('spaces.current', id);
  setView('spaces');
}

/** Partage : choix d'une transcription, compression de l'audio, envoi. */
async function shareToSpace() {
  const s = space();
  if (!s) return;
  const docs = (await myDocs()).filter((d) => d.segments?.length && d.status !== 'running' && d.status !== 'live' && !d.fromSpace);
  if (!docs.length) return toast('Aucune transcription à partager pour l’instant.', 'warn');
  tool.open(`Partager dans « ${s.name} »`);
  const pick = await tool.show({
    step: 'Choix de la transcription',
    html: `<p>Les membres de l’espace verront le texte, les intervenants et, si tu le coches, l’audio. Ces données seront stockées sur le serveur de l’espace. La réunion quitte « Mes projets » : tu la retrouves ici.</p>
      <div class="cl-types spc-pick">${docs.slice(0, 40).map((d, i) => `<label class="cl-type"><input type="radio" name="spc-doc" value="${esc(d.id)}"${i ? '' : ' checked'} /><span><strong>${esc(d.title)}</strong><small>${relDay(d.createdAt)}${d.durationS ? ` · ${fmtShortDur(d.durationS)}` : ''}${d.audioId ? '' : ' · sans audio'}</small></span></label>`).join('')}</div>
      <label class="modal-check"><input type="checkbox" id="spc-with-audio" checked /><span>Inclure l’audio, compressé en qualité voix (≈ 11 Mo par heure)</span></label>`,
    actions: [{ label: 'Annuler', value: null }, { label: 'Partager', value: true, primary: true }],
  });
  if (!pick) return;
  const id = document.querySelector('input[name="spc-doc"]:checked')?.value;
  const withAudio = $('#spc-with-audio').checked;
  const d = docs.find((x) => x.id === id);
  if (!d) return tool.close();
  const step = (t) => tool.show({ step: 'Envoi', html: `<p>${esc(t)}</p>` });
  try {
    let blob = null;
    if (withAudio && d.audioId) {
      step('Préparation de l’audio…');
      const rec = await getAudio(d.audioId);
      if (rec?.blob) {
        if (canEncodeOpus()) {
          const pcm = await decodeToMono16k(rec.blob);
          blob = await encodeOggOpus(pcm, { onProgress: (v) => ($('#tool-body').innerHTML = `<p>Compression de l’audio… ${Math.round(v * 100)} %</p>`) });
        } else if (rec.blob.size < 45e6) blob = rec.blob;
        else toast('Audio trop lourd pour ce navigateur : seul le texte est partagé.', 'warn', 6000);
      }
    }
    if (blob && blob.size > 50 * 1048576) { toast('Audio trop lourd même compressé (> 50 Mo) : seul le texte est partagé.', 'warn', 6000); blob = null; }
    step(blob ? `Envoi (${fmtBytes(blob.size)})…` : 'Envoi du texte…');
    await Spaces.share(s.id, d, blob, spState.me);
    tool.close();
    toast(`« ${d.title} » partagée dans « ${s.name} ».`, 'ok', 4000);
    spState.pick = ''; // la réunion partagée est la première de la liste
    if (spState.mode === 'chat') spState.mode = 'table';
    await loadSpaces();
  } catch (e) {
    tool.close();
    spErr(e);
  }
}

/** Ouvre une transcription d'un espace. Gardée en mémoire le temps de la session : pas de copie dans « Mes projets ». */
async function openSpaceDoc(id) {
  // Ma réunion : on ouvre l'original gardé sur ce PC, pour que mes corrections soient enregistrées
  await sharedSync;
  const mine = SharedDocs.localOf(id);
  const original = mine && (await History.get(mine).catch(() => null));
  if (original && isMine(original)) return openDoc(original);
  const localId = `sp-${id}`;
  let local = await History.get(localId).catch(() => null);
  if (!local) {
    try {
      const row = await Spaces.doc(id);
      const s = spState.spaces.find((x) => x.id === row.space_id);
      let audioId = null;
      if (row.audio_path) {
        const blob = await Spaces.audio(row.audio_path);
        audioId = `sp-aud-${id}`;
        await Audios.put({ id: audioId, blob, name: `${row.title}.ogg`, durationS: row.duration_s || undefined, createdAt: Date.now() });
      }
      const clean = sanitizeSharedDoc(row.doc);
      local = {
        ...clean, id: localId, audioId, folderId: null, owner: Auth.user()?.email || undefined,
        fromSpace: { spaceId: row.space_id, name: s?.name || 'Espace', by: String(row.author_name || row.author_email || '').slice(0, 120) },
        title: String(row.title || clean.title).slice(0, 200), createdAt: clean.createdAt || new Date(row.created_at).getTime() || Date.now(), status: 'done',
      };
      await History.put(local);
    } catch (e) { return spErr(e); }
  }
  openDoc(local);
}

function bindSpaces() {
  // Configuration
  $('#spc-save').onclick = () => {
    const url = normalizeUrl($('#spc-url').value);
    $('#spc-url').value = url;
    const key = $('#spc-key').value.trim();
    if (!/^https:\/\/[a-z0-9-]+\.supabase\.(co|in)$/i.test(url)) return toast('Adresse attendue : https://xxxx.supabase.co', 'warn', 5000);
    if (!key.startsWith('•') && key.length < 20) return toast('Clé publique (anon / publishable) attendue.', 'warn', 5000);
    // Clé secrète (accès total à la base, sans règles d'accès) : refusée, quel que soit son format
    let role = '';
    try { role = JSON.parse(atob(key.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).role || ''; } catch { /* pas un jeton JWT */ }
    if (/service_role|^sb_secret_/i.test(key) || role === 'service_role') return toast('Ne mets jamais la clé secrète (« service_role » ou « sb_secret_… ») ici : utilise la clé « anon » / « publishable ».', 'err', 8000);
    Spaces.setConfig(url, key.startsWith('•') ? Spaces.key() : key);
    toast('Projet Supabase enregistré.', 'ok', 2500);
    renderSpaces();
  };
  $('#spc-copy-sql').onclick = async () => {
    try {
      const sql = await (await fetch('supabase/schema.sql', { cache: 'no-cache' })).text();
      await writeClipboard(sql);
      toast('Script SQL copié : colle-le dans Supabase → SQL Editor, puis « Run ».', 'ok', 6000);
    } catch { toast('Copie impossible : ouvre supabase/schema.sql sur GitHub.', 'err', 5000); }
  };
  $('#spc-copy-redirect').onclick = () => writeClipboard($('#spc-redirect').textContent).then(() => toast('Adresse copiée.', 'ok', 2000));
  $('#spc-signin').onclick = () => Spaces.signIn(Auth.user()?.email || '').catch(spErr);
  $('#spc-new').onclick = () => newSpace();
  $('#spc-list').addEventListener('click', (e) => {
    const b = e.target.closest('[data-space]');
    if (!b) return;
    openAt(b.dataset.space);
    lsSet('spaces.current', spState.current);
    renderSpaceList();
    loadSpace();
  });
  $('#spc-content').addEventListener('click', async (e) => {
    const act = e.target.closest('[data-spc]');
    if (act) return spaceAction(act.dataset.spc, act);
    const s = space();
    const play = e.target.closest('button[data-play]');
    if (play) return playSpaceDoc(spState.docs.find((d) => d.id === play.dataset.play));
    const rm = e.target.closest('[data-remove]');
    if (rm) {
      if (!(await ask('Retirer ce membre ?', `${rm.dataset.remove} ne verra plus « ${s.name} ».`, 'Retirer', { danger: true }))) return;
      await Spaces.removeMember(s.id, rm.dataset.remove).catch(spErr);
      return loadSpaces();
    }
    const un = e.target.closest('[data-unshare]');
    if (un) {
      const row = spState.docs.find((d) => d.id === un.dataset.unshare);
      if (!(await ask('Retirer cette réunion de l’espace ?', `« ${row.title} » et son audio seront effacés du serveur.${SharedDocs.count(SharedDocs.localOf(row.id)) === 1 ? ' Ta transcription d’origine revient dans « Mes projets ».' : ''}`, 'Retirer', { danger: true }))) return;
      await Spaces.unshare(row).catch(spErr);
      return loadSpaces();
    }
    const card = e.target.closest('[data-sdoc]');
    if (card) openSpaceDoc(card.dataset.sdoc);
  });
  $('#spc-content').addEventListener('submit', async (e) => {
    if (e.target.id !== 'spc-invite') return;
    e.preventDefault();
    const s = space();
    const email = $('#spc-email').value.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return toast('Adresse e-mail invalide.', 'warn');
    try {
      await Spaces.invite(s.id, email);
      const msg = `Je t’ai invité(e) dans l’espace « ${s.name} » sur Transcripteur IA : ${location.origin + location.pathname} — onglet « Espaces », connecte-toi avec ${email}.`;
      toast(`${email} invité(e).`, 'ok', 3000);
      $('#spc-email').value = '';
      await loadSpaces();
      const ok = await ask('Prévenir la personne ?', msg, 'Copier l’invitation');
      if (ok) { await writeClipboard(msg); toast('Invitation copiée : colle-la dans un message.', 'ok', 4000); }
    } catch (err) { spErr(err); }
  });
}

/** Actions sur l'espace ouvert : boutons de la carte et menu « ⋯ ». */
async function spaceAction(act, el) {
  const s = space();
  if (act === 'new') return newSpace();
  if (act === 'signout') { await Spaces.signOut().catch(() => {}); spState.me = null; SharedDocs.clear(); stopChat(); return renderSpaces(); }
  if (!s) return;
  if (act === 'share') return shareToSpace();
  if (act === 'menu') return openSpaceMenu(el, s);
  if (act === 'big') return setMode(spState.mode === 'chat' ? 'table' : 'chat');
  // Ces boutons disparaissent avec la ligne qu'ils changent : le clavier repart du bouton qui les remplace, ou du centre
  if (act === 'docs' || act === 'table') { setMode(act); return ($('#spc-who [data-spc="docs"], #spc-who [data-spc="table"]') || $('.rt-core'))?.focus(); }
  if (act === 'everyone') { pickSeat(''); return $('.rt-core')?.focus(); }
  if (act === 'rename') {
    const n = await askText('Renommer l’espace', 'Nom', s.name, 'Renommer');
    if (n) { await Spaces.rename(s.id, n).catch(spErr); loadSpaces(); }
    return;
  }
  if (act === 'photo' || act === 'nophoto') {
    let photo = null;
    if (act === 'photo') {
      try { photo = await pickPhoto(); } catch (e) { return toast(e.message, 'warn', 4000); }
      if (!photo) return;
    }
    try { await Spaces.setPhoto(s.id, photo); } catch (e) { return e.kind === 'schema' ? toast(e.message, 'warn', 9000) : spErr(e); }
    s.photo = photo;
    renderSpaceList();
    renderHead(s);
    table.fill(tableHtml(s), { front: lastAuthor() || spState.me?.email, pick: spState.pick });
    refreshBadges();
    return toast(photo ? 'Photo ajoutée.' : 'Photo retirée.', 'ok');
  }
  if (act === 'delete') {
    if (!(await ask(`Supprimer « ${s.name} » ?`, 'Les réunions partagées et leur audio seront effacés du serveur pour tous les membres. Les tiennes reviennent dans « Mes projets ».', 'Supprimer', { danger: true }))) return;
    await Spaces.remove(s.id).catch(spErr);
    spState.current = '';
    return loadSpaces();
  }
  if (act === 'leave') {
    if (!(await ask(`Quitter « ${s.name} » ?`, 'Tu ne verras plus cet espace, sauf si on t’invite à nouveau. Les réunions que tu y as partagées reviennent dans « Mes projets ».', 'Quitter', { danger: true }))) return;
    await Spaces.removeMember(s.id, spState.me.email).catch(spErr);
    spState.current = '';
    return loadSpaces();
  }
}

/** Menu « ⋯ » de l'espace : renommer, supprimer ou quitter, et le compte utilisé pour les espaces. */
function openSpaceMenu(btn, s) {
  const old = $('#spc-pop');
  old?.close();
  if (old?.dataset.for === s.id) return; // second clic sur « ⋯ » : on referme
  const own = isOwn(s);
  const used = spState.docs.reduce((a, d) => a + (d.audio_bytes || 0), 0);
  const pop = document.createElement('div');
  pop.id = 'spc-pop';
  pop.className = 'recent-pop spc-pop';
  pop.dataset.for = s.id;
  pop.setAttribute('role', 'menu');
  pop.setAttribute('aria-label', `Options de « ${s.name} »`);
  const item = (act, label, icon, danger = false) => `<button type="button" role="menuitem" data-spc="${act}"${danger ? ' class="danger"' : ''}><svg viewBox="0 0 24 24">${icon}</svg>${label}</button>`;
  pop.innerHTML = `${own
    ? item('rename', 'Renommer l’espace', '<path d="M4 20h4L19 9l-4-4L4 16z"/>')
      + item('photo', s.photo ? 'Changer la photo' : 'Ajouter une photo', '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>')
      + (s.photo ? item('nophoto', 'Retirer la photo', '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><path d="M3 3l18 18"/>') : '')
      + item('delete', 'Supprimer l’espace', '<path d="M4 7h16M10 11v6M14 11v6M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/>', true)
    : item('leave', 'Quitter l’espace', '<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l-5-5 5-5M5 12h11"/>', true)}
    <div class="spc-pop-me" role="presentation">${avatarHtml(spState.me)}<span><b>${esc(spState.me?.name || '')}</b><small>${esc(spState.me?.email || '')}</small><small>${own ? 'Tu es propriétaire' : 'Tu es membre'}${used ? ` · ${fmtBytes(used)} d’audio partagé` : ''}</small></span></div>
    ${item('signout', 'Se déconnecter des espaces', '<path d="M9 20H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h3M16 17l5-5-5-5M21 12H9"/>')}`;
  (btn.closest('main') || document.body).appendChild(pop); // dans la zone principale, comme le reste de la page
  const r = btn.getBoundingClientRect();
  pop.style.top = `${Math.min(innerHeight - pop.offsetHeight - 12, r.bottom + 6)}px`;
  pop.style.left = `${Math.max(12, r.right - pop.offsetWidth)}px`;
  const close = () => { pop.remove(); document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', key, true); };
  pop.close = close;
  const outside = (e) => { if (!pop.contains(e.target) && !btn.contains(e.target)) close(); };
  const key = (e) => {
    const items = [...pop.querySelectorAll('[role="menuitem"]')];
    const i = items.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.preventDefault(); close(); btn.focus(); }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus(); }
    else if (e.key === 'Tab') close();
  };
  setTimeout(() => { document.addEventListener('pointerdown', outside, true); document.addEventListener('keydown', key, true); });
  pop.querySelector('[role="menuitem"]').focus();
  pop.onclick = (e) => {
    const a = e.target.closest('[data-spc]')?.dataset.spc;
    if (!a) return;
    close();
    spaceAction(a, btn);
  };
}

async function newSpace() {
  const n = await askText('Nouvel espace', 'Nom (ex. « Projet Ledona », « Famille »)', '', 'Créer');
  if (!n) return;
  try {
    const s = await Spaces.create(n);
    openAt(s.id);
    lsSet('spaces.current', s.id);
    await loadSpaces();
  } catch (e) { spErr(e); }
}

/** Au démarrage : retour de la connexion Google de l'espace collaboratif. */
export async function initSpaces() {
  bindSpaces();
  const q = new URLSearchParams(location.search);
  if (lsGet('transcripteur.spaces.pending', '') === '1' && q.has('error')) {
    localStorage.removeItem('transcripteur.spaces.pending');
    toast(`Connexion à l’espace collaboratif refusée : ${q.get('error_description') || q.get('error')}`, 'err', 8000);
    history.replaceState(null, '', location.pathname);
    return;
  }
  if (Spaces.configured() && Spaces.isAuthReturn()) {
    try { await Spaces.finishSignIn(); setView('spaces'); toast('Connecté à l’espace collaboratif.', 'ok', 3000); } catch (e) { spErr(e); }
    return;
  }
  if ((Spaces.configured() || window.__spacesClient) && Spaces.hasSession()) {
    try {
      const me = await Spaces.user();
      if (!me) return;
      spState.me = me;
      syncShared();
      if (!spState.spaces.length) spState.spaces = await Spaces.list();
      startChat(me, () => spState.spaces);
    } catch (e) { console.warn('espaces au démarrage', e); }
  }
}

/** Déconnexion de Google Drive : on ferme aussi la session des espaces (PC partagé). */
export async function signOutSpaces() {
  if (!Spaces.configured() && !window.__spacesClient) return;
  await Spaces.signOut().catch(() => {});
  spState.me = null;
  SharedDocs.clear();
  stopChat();
  if ($('#spc-setup')) renderSpaces();
}
