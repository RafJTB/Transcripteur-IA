// Espaces collaboratifs (interface).

import { emptyState } from './empty.js';
import { Audios, History } from '../history.js';
import { pickPhoto, photoImg, safePhoto } from '../photo.js';
import { Auth } from '../cloud.js';
import { Spaces, normalizeUrl, sanitizeSharedDoc, spacesError } from '../spaces.js';
import { canEncodeOpus, encodeOggOpus } from '../opus-ogg.js';
import { decodeToMono16k } from '../audio.js';
import { avatarHtml } from './account.js';
import { $, ask, askText, esc, fmtBytes, fmtShortDur, initials, lsGet, lsSet, relDay, toast, writeClipboard } from './core.js';
import { docIcon } from './dashboard.js';
import { tool } from './diagnostic.js';
import { openDoc } from './history.js';
import { getAudio, myDocs } from './transcription.js';
import { setView } from './views.js';
import { chatAuthorName, chatCardHtml, colorOf, mountChat, refreshBadges, setAvatarOrder, setChatShown, startChat, stopChat, unmountChat } from './space-chat.js';

// ======================================================================
// Espaces collaboratifs (Supabase)
// ======================================================================
const spState = { me: null, spaces: [], current: lsGet('spaces.current', ''), members: [], docs: [], loading: false, tab: 'chat' };
export const SP_PEOPLE = '<svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><circle cx="17" cy="9" r="2.5"/><path d="M16 14.2a5 5 0 0 1 5.5 5.8"/></svg>';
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
    spState.me = null; stopChat();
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

async function loadSpaces() {
  try { spState.spaces = await Spaces.list(); } catch (e) { spState.spaces = []; spErr(e); }
  if (!spState.spaces.some((s) => s.id === spState.current)) spState.current = spState.spaces[0]?.id || '';
  lsSet('spaces.current', spState.current);
  renderSpaceList();
  await loadSpace();
}

// Couleur et initiales propres à chaque espace (stables : calculées sur son identifiant)
const SPACE_TONES = [['#ec4899', '#9d174d'], ['#6366f1', '#3730a3'], ['#d97706', '#92400e'], ['#0d9488', '#115e59'], ['#3b82f6', '#1e40af'], ['#a855f7', '#6b21a8'], ['#059669', '#065f46'], ['#ea580c', '#9a3412']];
const SMALL = new Set(['de', 'du', 'des', 'la', 'le', 'les', 'et', 'en', 'un', 'une', 'au', 'aux', 'l', 'd']);
function spaceIco(s, cls = '') {
  const words = (String(s.name).match(/[\p{L}\p{N}]+/gu) || []).filter((w) => !SMALL.has(w.toLowerCase()));
  const ini = (words.length > 1 ? words[0][0] + words[1][0] : (words[0] || '?')[0]).toUpperCase();
  const [a, b] = SPACE_TONES[[...String(s.id)].reduce((n, c) => n + c.charCodeAt(0), 0) % SPACE_TONES.length];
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
const avatar = (email, cls = 'spc-av') => `<i class="${cls}" style="--spk:${colorOf(email)}" aria-hidden="true">${esc(initials(memberName(email)))}</i>`;

function renderSpaceList() {
  const list = $('#spc-list');
  list.innerHTML = spState.spaces.length
    ? spState.spaces.map((s) => `<button type="button" class="spc-item${s.id === spState.current ? ' active' : ''}" data-space="${esc(s.id)}"${s.id === spState.current ? ' aria-current="true"' : ''}>${spaceIco(s)}<span class="spc-txt"><b>${esc(s.name)}</b><small>${s.docs ? `${plural(s.members, 'membre')} · ${plural(s.docs, 'réunion')}` : s.members > 1 ? plural(s.members, 'membre') : 'Rien de partagé'}</small></span></button>`).join('')
    : '';
  // Aucun espace : la liste disparaît, la carte explique et propose de créer le premier
  $('#spc-main').classList.toggle('no-space', !spState.spaces.length);
  refreshBadges();
}

/** Onglet de l'espace : Conversation, Réunions ou Membres. */
function setSpaceTab(tab, { focus = false } = {}) {
  spState.tab = tab;
  for (const b of document.querySelectorAll('#spc-bar [data-stab]')) {
    const on = b.dataset.stab === tab;
    b.setAttribute('aria-selected', String(on));
    b.tabIndex = on ? 0 : -1;
    if (on && focus) b.focus();
    if (on && b.parentElement.scrollWidth > b.parentElement.clientWidth) b.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  for (const k of ['chat', 'docs', 'members']) $(`#spc-pane-${k}`).hidden = k !== tab;
  setChatShown(tab === 'chat');
}

async function loadSpace() {
  const card = $('#spc-content');
  const s = spState.spaces.find((x) => x.id === spState.current);
  const none = $('#spc-none');
  card.classList.toggle('is-empty', !s);
  none.hidden = !!s;
  for (const el of [$('#spc-head'), $('#spc-bar'), $('#spc-pane-chat'), $('#spc-pane-docs'), $('#spc-pane-members')]) el.hidden = !s;
  if (!s) {
    unmountChat();
    none.innerHTML = emptyState({ art: 'people', title: 'Crée ton premier espace', text: `Un espace\u00a0= un groupe de personnes qui partagent des réunions\u00a0: un projet, une équipe, la famille… Tu peux aussi demander à quelqu’un de t’inviter avec ton adresse${spState.me?.email ? ` (${spState.me.email})` : ''}.`, actions: [{ label: 'Nouvel espace', attrs: 'data-spc="new"', primary: true }] });
    return;
  }
  setSpaceTab(spState.tab);
  const loading = spState.loadingId !== s.id; // changement d'espace : on vide ; simple relecture : on garde l'affichage
  spState.loadingId = s.id;
  if (loading) {
    $('#spc-head').innerHTML = headHtml(s, false);
    $('#spc-pane-docs').innerHTML = $('#spc-pane-members').innerHTML = '<p class="dash-empty">Chargement…</p>';
  }
  try { [spState.members, spState.docs] = await Promise.all([Spaces.members(s.id), Spaces.docs(s.id)]); } catch (e) { spErr(e); spState.members = []; spState.docs = []; }
  if (spState.current !== s.id) return;
  setAvatarOrder(spState.members.map((m) => m.email));
  const own = s.owner === spState.me?.id;
  $('#spc-head').innerHTML = headHtml(s, own);
  $('#spc-n-docs').textContent = spState.docs.length || '';
  $('#spc-n-members').textContent = spState.members.length || '';
  $('#spc-pane-docs').innerHTML = docsHtml(own);
  $('#spc-pane-members').innerHTML = membersHtml(own);
  $('#spc-pane-chat').innerHTML = chatCardHtml(s, spState.members);
  mountChat(s, { docs: spState.docs, own, openDoc: openSpaceDoc });
  setSpaceTab(spState.tab);
}

function headHtml(s, own) {
  const used = spState.docs.reduce((a, d) => a + (d.audio_bytes || 0), 0);
  const m = spState.members;
  const shown = m.slice(0, 4);
  const logo = own
    ? `<button class="spc-logo-btn" type="button" data-spc="photo" title="${s.photo ? 'Changer la photo' : 'Ajouter une photo'}" aria-label="${s.photo ? 'Changer la photo de l’espace' : 'Ajouter une photo à l’espace'}">${spaceIco(s, 'lg')}<i class="logo-cam" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg></i></button>`
    : spaceIco(s, 'lg');
  return `${logo}
    <div class="spc-title"><h3 id="spc-name">${esc(s.name)}</h3><small>${own ? 'Tu es propriétaire' : 'Tu es membre'}${used ? ` · ${fmtBytes(used)} d’audio` : ''}</small></div>
    ${m.length ? `<button class="spc-stack" type="button" data-spc="${own ? 'invite' : 'members'}" title="${own ? 'Membres et invitations' : 'Voir les membres'}" aria-label="${plural(m.length, 'membre')}${own ? ' : inviter quelqu’un' : ''}">${shown.map((x) => avatar(x.email, '')).join('')}${m.length > shown.length ? `<i class="more" aria-hidden="true">+${m.length - shown.length}</i>` : ''}${own ? '<span><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>Inviter</span>' : ''}</button>` : ''}
    <button class="icon-btn spc-more" type="button" data-spc="menu" title="Plus d’options" aria-label="Plus d’options" aria-haspopup="menu"><svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/></svg></button>`;
}

function docsHtml(own) {
  if (!spState.docs.length) return `<div class="spc-blank">${emptyState({ art: 'meetings', title: 'Aucune réunion partagée', text: 'Le bouton «\u00a0Partager\u00a0» envoie le texte d’une de tes transcriptions et, si tu veux, l’audio compressé. Tous les membres pourront l’ouvrir.' })}</div>`;
  return `<div class="spc-docs" role="list">${spState.docs.map((d) => spaceDocRow(d, own)).join('')}</div>`;
}

function spaceDocRow(d, own) {
  const [tone, icon] = docIcon(d.title);
  const mine = d.created_by === spState.me?.id;
  const who = mine ? 'toi' : d.author_name || d.author_email || 'un membre';
  return `<div class="spc-doc" role="listitem" data-sdoc="${esc(d.id)}" tabindex="0" aria-label="${esc(d.title)}, par ${esc(who)}">
    <span class="r-ico ${tone}">${icon}</span>
    <div class="spc-doc-main"><b title="${esc(d.title)}">${esc(d.title)}</b><small>${d.author_email ? avatar(d.author_email, 'spc-av xs') : ''}<span>${esc(who)} · ${shortDay(d.created_at)}</span></small></div>
    <div class="spc-chips">${d.duration_s ? `<span><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>${fmtShortDur(d.duration_s)}</span>` : ''}${d.audio_path ? `<span class="au" title="Audio compressé : ${fmtBytes(d.audio_bytes || 0)}"><svg viewBox="0 0 24 24"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>audio</span>` : '<span><svg viewBox="0 0 24 24"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/></svg>texte seul</span>'}</div>
    ${mine || own ? `<button class="icon-btn danger spc-del" type="button" data-unshare="${esc(d.id)}" title="Retirer de l’espace" aria-label="Retirer « ${esc(d.title)} » de l’espace"><svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg></button>` : ''}
    <span class="spc-go" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6"/></svg></span>
  </div>`;
}

function membersHtml(own) {
  const rows = spState.members.map((m) => {
    const me = m.email === spState.me?.email;
    return `<div class="spc-member" role="listitem">${avatar(m.email)}<span class="spc-mtxt"><b>${esc(memberName(m.email))}${me ? ' (toi)' : ''}</b><small>${esc(m.email)}</small></span>${m.role === 'owner' ? '<em class="spc-role">Propriétaire</em>' : own ? `<button type="button" class="icon-btn danger spc-x" data-remove="${esc(m.email)}" title="Retirer de l’espace" aria-label="Retirer ${esc(m.email)}"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button>` : ''}</div>`;
  }).join('');
  return `<div class="spc-members" role="list">${rows}</div>
    ${own ? `<form class="spc-invite" id="spc-invite"><label class="sr-only" for="spc-email">Adresse Google de la personne à inviter</label><input type="email" class="text-input" id="spc-email" placeholder="adresse@gmail.com" required autocomplete="off" /><button class="btn primary sm" type="submit"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>Inviter</button></form>
    <p class="spc-hint">La personne voit l’espace dès qu’elle se connecte ici avec cette adresse Google. Aucun e-mail n’est envoyé : préviens-la avec « Copier l’invitation ».</p>` : ''}`;
}

/** Ouvre un espace précis (par exemple depuis une notification de message). */
export function openSpace(id) {
  spState.current = id;
  spState.tab = 'chat';
  lsSet('spaces.current', id);
  setView('spaces');
}

/** Partage : choix d'une transcription, compression de l'audio, envoi. */
async function shareToSpace() {
  const s = spState.spaces.find((x) => x.id === spState.current);
  if (!s) return;
  const docs = (await myDocs()).filter((d) => d.segments?.length && d.status !== 'running' && d.status !== 'live' && !d.fromSpace);
  if (!docs.length) return toast('Aucune transcription à partager pour l’instant.', 'warn');
  tool.open(`Partager dans « ${s.name} »`);
  const pick = await tool.show({
    step: 'Choix de la transcription',
    html: `<p>Les membres de l’espace verront le texte, les intervenants et, si tu le coches, l’audio. Ces données seront stockées sur le serveur de l’espace.</p>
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
    spState.tab = 'docs';
    await loadSpaces();
  } catch (e) {
    tool.close();
    spErr(e);
  }
}

/** Ouvre une transcription d'un espace. Gardée en mémoire le temps de la session : pas de copie dans « Mes projets ». */
async function openSpaceDoc(id) {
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
    if (b.dataset.space !== spState.current) spState.tab = 'chat';
    spState.current = b.dataset.space;
    lsSet('spaces.current', spState.current);
    renderSpaceList();
    loadSpace();
  });
  // Onglets : clic, et flèches / Début / Fin au clavier (motif ARIA des onglets)
  const tabs = () => [...document.querySelectorAll('#spc-bar [data-stab]')];
  $('#spc-bar').addEventListener('click', (e) => {
    const t = e.target.closest('[data-stab]');
    if (t) setSpaceTab(t.dataset.stab);
  });
  $('#spc-bar').addEventListener('keydown', (e) => {
    const all = tabs();
    const i = all.findIndex((b) => b === document.activeElement);
    if (i < 0) return;
    const j = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: all.length - 1 }[e.key];
    if (j === undefined) return;
    e.preventDefault();
    setSpaceTab(all[(j + all.length) % all.length].dataset.stab, { focus: true });
  });
  $('#spc-content').addEventListener('keydown', (e) => {
    const row = e.target.closest?.('[data-sdoc]');
    if (row && e.target === row && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openSpaceDoc(row.dataset.sdoc); }
  });
  $('#spc-content').addEventListener('click', async (e) => {
    const act = e.target.closest('[data-spc]');
    if (act) return spaceAction(act.dataset.spc, act);
    const s = spState.spaces.find((x) => x.id === spState.current);
    const rm = e.target.closest('[data-remove]');
    if (rm) {
      if (!(await ask('Retirer ce membre ?', `${rm.dataset.remove} ne verra plus « ${s.name} ».`, 'Retirer', { danger: true }))) return;
      await Spaces.removeMember(s.id, rm.dataset.remove).catch(spErr);
      return loadSpaces();
    }
    const un = e.target.closest('[data-unshare]');
    if (un) {
      const row = spState.docs.find((d) => d.id === un.dataset.unshare);
      if (!(await ask('Retirer cette réunion de l’espace ?', `« ${row.title} » et son audio seront effacés du serveur. Ta transcription d’origine ne change pas.`, 'Retirer', { danger: true }))) return;
      await Spaces.unshare(row).catch(spErr);
      return loadSpaces();
    }
    const card = e.target.closest('[data-sdoc]');
    if (card) openSpaceDoc(card.dataset.sdoc);
  });
  $('#spc-content').addEventListener('submit', async (e) => {
    if (e.target.id !== 'spc-invite') return;
    e.preventDefault();
    const s = spState.spaces.find((x) => x.id === spState.current);
    const email = $('#spc-email').value.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return toast('Adresse e-mail invalide.', 'warn');
    try {
      await Spaces.invite(s.id, email);
      const msg = `Je t’ai invité(e) dans l’espace « ${s.name} » sur Transcripteur IA : ${location.origin + location.pathname} — onglet « Espaces », connecte-toi avec ${email}.`;
      toast(`${email} invité(e).`, 'ok', 3000);
      await loadSpaces();
      const ok = await ask('Prévenir la personne ?', msg, 'Copier l’invitation');
      if (ok) { await writeClipboard(msg); toast('Invitation copiée : colle-la dans un message.', 'ok', 4000); }
    } catch (err) { spErr(err); }
  });
}

/** Actions sur l'espace ouvert : boutons de la carte et menu « ⋯ ». */
async function spaceAction(act, el) {
  const s = spState.spaces.find((x) => x.id === spState.current);
  if (act === 'new') return newSpace();
  if (act === 'signout') { await Spaces.signOut().catch(() => {}); spState.me = null; stopChat(); return renderSpaces(); }
  if (!s) return;
  if (act === 'share') return shareToSpace();
  if (act === 'menu') return openSpaceMenu(el, s);
  if (act === 'members') return setSpaceTab('members', { focus: true });
  if (act === 'invite') { setSpaceTab('members'); return $('#spc-email')?.focus(); }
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
    $('#spc-head').innerHTML = headHtml(s, true);
    return toast(photo ? 'Photo ajoutée.' : 'Photo retirée.', 'ok');
  }
  if (act === 'delete') {
    if (!(await ask(`Supprimer « ${s.name} » ?`, 'Les réunions partagées et leur audio seront effacés du serveur pour tous les membres.', 'Supprimer', { danger: true }))) return;
    await Spaces.remove(s.id).catch(spErr);
    spState.current = '';
    return loadSpaces();
  }
  if (act === 'leave') {
    if (!(await ask(`Quitter « ${s.name} » ?`, 'Tu ne verras plus cet espace, sauf si on t’invite à nouveau.', 'Quitter', { danger: true }))) return;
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
  const own = s.owner === spState.me?.id;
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
    <div class="spc-pop-me" role="presentation">${avatarHtml(spState.me)}<span><b>${esc(spState.me?.name || '')}</b><small>${esc(spState.me?.email || '')}</small></span></div>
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
    spState.current = s.id;
    spState.tab = 'chat';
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
  stopChat();
  if ($('#spc-setup')) renderSpaces();
}
