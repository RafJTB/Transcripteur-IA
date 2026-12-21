// Assistant IA : conversation, historique des conversations, périmètre, moteurs (local, Claude, ChatGPT, Gemini, Mistral) et
// « Brancher une IA ».

import { Auth, Folders } from '../cloud.js';
import { LLM_MODELS } from '../config.js';
import { CLOUD, PROVIDERS, listModels, pickDefault, streamChat } from '../ai-providers.js';
import { answerPlainText, buildContext, buildMessages, citedRefs, isFollowUp, renderAnswer, splitFollowUps, stripRefs, taskOf } from '../assistant.js';
import { Convs, LOG_MAX, convMatch, convWhen, dayGroup, packConv, sortConvs } from '../conversations.js';
import { fmtClock, toTxt } from '../exporters.js';
import { newId } from '../history.js';
import { searchMeetings } from '../insights.js';
import { aiStart, aiStop, refreshAiAura } from './ai-aura.js';
import { refreshHoverGlow } from './hover-glow.js';
import { cubeIcon, makeCube } from './think-cube.js';
import { $, $$, CLAUDE_ICON, aiMark, ask, caps, esc, fmtMB, fmtShortDur, fold, lsGet, lsSet, relDay, state, toast, writeClipboard } from './core.js';
import { STAT_ICONS, actionSources, docIcon } from './dashboard.js';
import { openInClaude } from './doc.js';
import { isMine, myDocs } from './transcription.js';
import { actionToast } from './undo.js';

// ---------- Assistant (recherche locale + Claude) ----------
const chatLog = [];
function chatAdd(role, html) {
  const entry = { role, html };
  chatLog.push(entry);
  if (chatLog.length > LOG_MAX) chatLog.shift();
  histView = false;
  renderChat();
  return entry;
}
// ---------- Périmètre de l'assistant : toutes les réunions, un dossier ou une réunion ----------
let asstScope = (() => { try { return JSON.parse(lsGet('assistant.scope', 'null')) || { type: 'all' }; } catch { return { type: 'all' }; } })();
const FOLDER_SVG = '<svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';
const ALL_SVG = '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M8 4v5"/></svg>';

/** Réunions concernées par le périmètre choisi. */
function scopeDocs(docs) {
  if (asstScope.type === 'folder') return docs.filter((d) => (asstScope.id === 'none' ? !Folders.get(d.folderId) : d.folderId === asstScope.id));
  if (asstScope.type === 'doc') return docs.filter((d) => d.id === asstScope.id);
  return docs;
}

/** Le périmètre existe-t-il encore (dossier supprimé, réunion effacée…) ? Sinon : toutes les réunions. */
async function checkScope() {
  if (asstScope.type === 'folder' && asstScope.id !== 'none' && !Folders.get(asstScope.id)) setScope({ type: 'all' }, { quiet: true });
  if (asstScope.type === 'doc' && !(await myDocs()).some((d) => d.id === asstScope.id)) setScope({ type: 'all' }, { quiet: true });
}

function renderScopeChip() {
  const chip = $('#asst-scope');
  if (!chip) return;
  const icon = asstScope.type === 'folder' ? FOLDER_SVG : asstScope.type === 'doc' ? STAT_ICONS.docs.replace('M3 7a2', 'M3 7a2') : ALL_SVG;
  chip.classList.toggle('on', asstScope.type !== 'all');
  chip.innerHTML = `${asstScope.type === 'doc' ? '<svg viewBox="0 0 24 24"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/></svg>' : icon}<span><small>Sur</small>${esc(asstScope.label || 'Toutes les réunions')}</span><svg class="chev" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>`;
  $('#asst-scope-clear').hidden = asstScope.type === 'all';
}

export function setScope(sc, { quiet = false, save = true } = {}) {
  asstScope = sc.type === 'all' ? { type: 'all' } : sc;
  if (save) lsSet('assistant.scope', JSON.stringify(asstScope)); // (la portée posée d'office par une réunion ouverte n'est pas retenue)
  conv = null;
  renderScopeChip();
  if (!quiet) {
    chatAdd('sys', asstScope.type === 'all' ? 'Je réponds maintenant sur <b>toutes tes réunions</b>.' : `Je réponds maintenant sur <b>${esc(asstScope.label)}</b>${asstScope.type === 'folder' ? ` (${asstScope.n || 0} réunion${(asstScope.n || 0) > 1 ? 's' : ''})` : ''}.`);
    $('#chat-input')?.focus();
  }
}

/** Fenêtre de choix du périmètre (dossiers et réunions, avec recherche). */
async function openScopePicker() {
  const pop = $('#scope-pop');
  if (!pop.hidden) return closeScopePicker();
  const docs = (await myDocs()).filter((d) => d.segments?.length);
  const folders = Folders.list();
  const count = (id) => docs.filter((d) => (id === 'none' ? !Folders.get(d.folderId) : d.folderId === id)).length;
  const render = (q = '') => {
    const f = [...q.trim()].map(fold).join('');
    const match = (t) => !f || [...String(t)].map(fold).join('').includes(f);
    const row = (attrs, icon, title, sub, active) => `<button type="button" class="sp-row${active ? ' active' : ''}" ${attrs}><span class="sp-ico">${icon}</span><span class="sp-txt"><b>${esc(title)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</span>${active ? '<i class="sp-on"></i>' : ''}</button>`;
    let html = '';
    if (match('Toutes les réunions')) html += row('data-scope="all"', ALL_SVG, 'Toutes les réunions', `${docs.length} réunion${docs.length > 1 ? 's' : ''}`, asstScope.type === 'all');
    const fl = folders.filter((x) => match(x.name));
    if (fl.length || (folders.length && match('Sans dossier'))) {
      html += '<p class="sp-label">Projets (dossiers)</p>';
      html += fl.map((x) => row(`data-scope="folder" data-id="${esc(x.id)}" data-label="${esc(x.name)}" data-n="${count(x.id)}"`, FOLDER_SVG, x.name, `${count(x.id)} réunion${count(x.id) > 1 ? 's' : ''}`, asstScope.type === 'folder' && asstScope.id === x.id)).join('');
      if (folders.length && match('Sans dossier') && count('none')) html += row(`data-scope="folder" data-id="none" data-label="Sans dossier" data-n="${count('none')}"`, FOLDER_SVG, 'Sans dossier', `${count('none')} réunion${count('none') > 1 ? 's' : ''}`, asstScope.type === 'folder' && asstScope.id === 'none');
    }
    const dl = docs.filter((d) => match(d.title)).slice(0, 30);
    if (dl.length) {
      html += '<p class="sp-label">Réunions</p>';
      html += dl.map((d) => { const [tone, icon] = docIcon(d.title); return row(`data-scope="doc" data-id="${esc(d.id)}" data-label="${esc(d.title)}"`, `<span class="r-ico ${tone}">${icon}</span>`, d.title, `${relDay(d.createdAt)}${d.durationS ? ` · ${fmtShortDur(d.durationS)}` : ''}${Folders.get(d.folderId) ? ` · ${Folders.get(d.folderId).name}` : ''}`, asstScope.type === 'doc' && asstScope.id === d.id); }).join('');
    }
    $('#sp-list').innerHTML = html || '<p class="sp-empty">Aucun résultat.</p>';
  };
  render();
  pop.hidden = false;
  $('#sp-search').value = '';
  $('#sp-search').oninput = (e) => render(e.target.value);
  $('#sp-search').focus();
}

function closeScopePicker() {
  const pop = $('#scope-pop');
  if (pop) pop.hidden = true;
}

export function bindScope() {
  $('#asst-scope').onclick = (e) => { e.stopPropagation(); openScopePicker(); };
  $('#asst-scope-clear').onclick = (e) => { e.stopPropagation(); closeScopePicker(); setScope({ type: 'all' }); };
  $('#sp-list').addEventListener('click', (e) => {
    const b = e.target.closest('[data-scope]');
    if (!b) return;
    closeScopePicker();
    setScope({ type: b.dataset.scope, id: b.dataset.id, label: b.dataset.label, n: Number(b.dataset.n) || undefined });
  });
  $('#sp-search').addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { closeScopePicker(); $('#chat-input').focus(); }
    if (e.key === 'Enter') { e.preventDefault(); $('#sp-list [data-scope]:not(.active)')?.click() || $('#sp-list [data-scope]')?.click(); }
  });
  document.addEventListener('pointerdown', (e) => { if (!e.target.closest('#scope-pop, #asst-scope')) closeScopePicker(); });
  // « @ » au début du champ : ouvre le choix
  $('#chat-input').addEventListener('input', (e) => {
    if (e.target.value.endsWith('@') && $('#scope-pop').hidden) { e.target.value = e.target.value.slice(0, -1); openScopePicker(); }
  });
  renderScopeChip();
  checkScope();
}

export function renderChat() {
  const box = $('#chat');
  const clear = $('#chat-new');
  if (clear) clear.hidden = !chatLog.length;
  if (!chatLog.length && histView) {
    setRestCube(null);
    renderConvList(box);
    refreshAiAura();
    return;
  }
  if (!chatLog.length) {
    // Sur la page d'une réunion : des questions sur elle (le résumé et les actions passent par l'Assistant)
    helloDoc = helloDocId();
    const sugg = helloDoc
      ? [['Résume cette réunion', 'Résume cette réunion'], ['Quelles décisions ont été prises ?', 'Décisions prises'], ['Qui fait quoi, et pour quand ?', 'Qui fait quoi ?']]
      : [['Quelles décisions cette semaine ?', 'Décisions de la semaine'], ['Quelles actions restent à faire ?', 'Actions à faire'], ['Questionne-moi sur ces réunions', 'Me questionner']];
    box.innerHTML = `<div class="chat-hello"><span class="bot-ico cube">${cubeIcon()}</span><div><p>Comment je peux t’aider aujourd’hui ?</p>
      <div class="chat-sugg">${sugg.map(([q, label]) => `<button type="button" data-q="${esc(q)}"${helloDoc ? ` data-on-doc="${esc(helloDoc)}"` : ''}>${label}</button>`).join('')}</div></div></div>
      <section class="hx-recent" aria-labelledby="hx-recent-t" hidden></section>`;
    placeRestCube(box.querySelector('.chat-hello .bot-ico'));
    fillRecent(box);
    refreshAiAura(); // le filament du logo suit le cube
    return;
  }
  box.innerHTML = chatLog.map((m, k) => m.role === 'sys' ? `<p class="msg-sys" data-k="${k}">${m.html}</p>` : `<div class="msg ${m.role}" data-k="${k}">${m.role === 'bot' ? `<span class="bot-ico cube">${cubeIcon()}</span>` : ''}<div class="bubble">${m.html}</div></div>`).join('');
  // Réponse en cours : son cube reprend sa place ; sinon, celui de la dernière réponse tourne doucement
  if (relinkLive) { setRestCube(null); relinkLive(); } else placeRestCube([...box.querySelectorAll('.msg.bot .bot-ico')].at(-1));
  box.scrollTop = box.scrollHeight;
  refreshAiAura();
}

/** Réunion ouverte (et transcrite) dont l'accueil de l'Assistant propose de parler, sinon null. */
let helloDoc = null;
const helloDocId = () => (state.page === 'doc' && state.doc?.segments?.length && state.doc.status !== 'live' && state.doc.status !== 'running' ? state.doc.id : null);

/** Portée posée d'office par la page d'une réunion ({ id, prev }), pour revenir à la précédente en la quittant. */
let autoScope = null;

/** Changement de page : tant que la conversation est vide, l'Assistant suit la réunion ouverte
    (« Sur » cette réunion, questions sur elle), puis revient à sa portée d'avant en la quittant. */
export function refreshHello() {
  if (chatLog.length || histView) return;
  const id = helloDocId();
  const onAuto = autoScope && asstScope.type === 'doc' && asstScope.id === autoScope.id;
  if (id && !(asstScope.type === 'doc' && asstScope.id === id)) {
    autoScope = { id, prev: onAuto ? autoScope.prev : asstScope };
    setScope({ type: 'doc', id, label: state.doc.title || 'Cette réunion' }, { quiet: true, save: false });
  } else if (!id && autoScope) {
    const prev = autoScope.prev;
    autoScope = null;
    if (onAuto) setScope(prev, { quiet: true, save: false });
  }
  if (id !== helloDoc) renderChat();
}

/** Question d'accueil sur la réunion ouverte : l'Assistant répond sur elle seule. */
export function askOnDoc(id, q) {
  if (state.doc?.id === id && !(asstScope.type === 'doc' && asstScope.id === id)) setScope({ type: 'doc', id, label: state.doc.title || 'Cette réunion' }, { quiet: true });
  return askAssistant(q);
}

const COPY_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>';

/** Copie une réponse, mise en forme pour un mail ou un document (et en texte simple), sans les renvois [R1]. */
export async function copyAnswer(btn) {
  const text = chatLog[Number(btn.closest('[data-k]')?.dataset.k)]?.text;
  if (!text) return;
  const plain = answerPlainText(text);
  let ok = true;
  try {
    const blob = (s, type) => new Blob([s], { type });
    // Version mise en forme (mail, Word) : tableaux avec bordures, sans le cadre défilant de la bulle
    const html = renderAnswer(stripRefs(text), []).replace(/<div class="ans-table"[^>]*>|<\/div>/g, '').replace(/<table>/g, '<table border="1" cellpadding="6" style="border-collapse:collapse">');
    await navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob(plain, 'text/plain'), 'text/html': blob(html, 'text/html') })]);
  } catch {
    ok = await writeClipboard(plain);
  }
  toast(ok ? 'Réponse copiée : colle-la dans un mail ou un document.' : 'Copie impossible (presse-papiers bloqué par le navigateur).', ok ? 'ok' : 'err', 3000);
}

/** Repart d'une conversation vide (le périmètre choisi reste). « Annuler » la remet pendant quelques secondes. */
export function newConversation() {
  if (!chatLog.length) return;
  if (asstBusy) asstAbort?.();
  const saved = { log: chatLog.splice(0), conv, convId, convCreated };
  conv = null;
  convId = null;
  renderChat();
  $('#chat-input')?.focus();
  actionToast('Nouvelle conversation.', 'Annuler', () => {
    if (chatLog.length) return; // une nouvelle question a déjà été posée
    chatLog.push(...saved.log);
    ({ conv, convId, convCreated } = saved);
    histView = false;
    renderChat();
  });
}

/** Vide l'Assistant (déconnexion : la conversation affichée appartient au compte qui s'en va). */
export function resetAssistant() {
  if (asstBusy) asstAbort?.();
  chatLog.splice(0);
  conv = null;
  convId = null;
  histView = false;
  renderChat();
}

// ---------- Historique des conversations (rangées dans ce navigateur, par compte) ----------
/** Conversation affichée : son identifiant dans l'historique (null tant qu'aucune réponse n'est rangée). */
let convId = null, convCreated = 0;
/** Liste complète affichée (« Tout voir ») et sa recherche. */
let histView = false, histQuery = '';
const BUBBLE_SVG = '<svg viewBox="0 0 24 24"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/></svg>';
const TRASH_SVG = '<svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg>';

/** Conversations du compte connecté (ou, sans compte, celles faites sans compte), les plus récentes d'abord. */
async function myConvs() {
  try { return sortConvs((await Convs.list()).filter(isMine), Infinity).keep; } catch { return []; }
}

/** Range la conversation affichée (après chaque réponse) ; au-delà de 50, les plus anciennes du compte partent. */
async function saveConv() {
  if (!chatLog.some((m) => m.role === 'me')) return;
  convId ??= newId();
  convCreated ||= Date.now();
  const rec = packConv({ id: convId, owner: Auth.user()?.email, created: convCreated, now: Date.now(), scope: asstScope, log: chatLog, conv });
  try {
    await Convs.put(rec);
    for (const c of sortConvs(await myConvs()).drop) await Convs.remove(c.id);
  } catch (e) { console.warn('Historique des conversations indisponible', e); }
}

const scopeName = (c) => (c.scope?.type && c.scope.type !== 'all' ? c.scope.label : 'Toutes les réunions');
const convRow = (c) => `<div class="hx-row"><button type="button" class="hx-open" data-conv="${esc(c.id)}"><span class="sp-ico">${BUBBLE_SVG}</span><span class="sp-txt"><b>${esc(c.title)}</b><small>${esc(scopeName(c))} · ${esc(convWhen(c.updated))}</small></span></button>`
  + `<button type="button" class="icon-btn hx-del" data-conv-del="${esc(c.id)}" aria-label="Supprimer la conversation « ${esc(c.title)} »" title="Supprimer">${TRASH_SVG}</button></div>`;

/** Accueil de l'Assistant : ses 4 dernières conversations, sous les suggestions (et « Tout voir » s'il y en a plus). */
async function fillRecent(box) {
  const list = await myConvs();
  const el = box.querySelector('.hx-recent');
  if (!el?.isConnected || chatLog.length || histView || !list.length) return;
  el.innerHTML = `<div class="hx-top"><h4 class="sp-label" id="hx-recent-t">Conversations récentes</h4>${list.length > 4 ? `<button type="button" class="hx-all" data-conv-all>Tout voir (${list.length})</button>` : ''}</div>${list.slice(0, 4).map(convRow).join('')}`;
  el.hidden = false;
  refreshHoverGlow(); // la liste a bougé sous la souris immobile : la lueur suit
}

/** Toutes les conversations, par date, avec une recherche. */
function renderConvList(box) {
  box.innerHTML = `<div class="hx-head"><button type="button" class="icon-btn hx-back" data-conv-back aria-label="Revenir à l’accueil de l’Assistant" title="Retour"><svg viewBox="0 0 24 24"><path d="M15 18l-6-6 6-6"/></svg></button><h4>Conversations</h4></div>
    <label class="hx-search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input type="search" id="hx-q" placeholder="Chercher dans tes conversations…" aria-label="Chercher dans tes conversations" autocomplete="off" value="${esc(histQuery)}" /></label>
    <div class="hx-list" id="hx-list"></div>`;
  fillConvList();
}
async function fillConvList() {
  const all = await myConvs();
  const el = $('#hx-list');
  if (!el) return;
  const list = all.filter((c) => convMatch(c, histQuery));
  let group = '';
  el.innerHTML = list.map((c) => {
    const g = dayGroup(c.updated);
    const head = g !== group ? `<p class="sp-label">${g}</p>` : '';
    group = g;
    return head + convRow(c);
  }).join('') || `<p class="sp-empty">${histQuery.trim() ? 'Aucune conversation ne contient ces mots.' : 'Pas encore de conversation.'}</p>`;
  refreshHoverGlow();
}

/** Rouvre une conversation rangée, sur le même projet : on peut la continuer. */
async function openConv(id) {
  const c = await Convs.get(id).catch(() => null);
  if (!c || !isMine(c) || asstBusy) return;
  setScope(c.scope || { type: 'all' }, { quiet: true });
  chatLog.splice(0, chatLog.length, ...c.log.map((m) => ({ ...m })));
  conv = c.conv ? { ...c.conv, turns: c.conv.turns.map((t) => ({ ...t })) } : null;
  convId = c.id;
  convCreated = c.created;
  histView = false;
  renderChat();
  await checkScope(); // projet supprimé depuis : retour sur toutes les réunions
  $('#chat-input')?.focus();
}

/** Supprime une conversation ; « Annuler » la remet pendant quelques secondes. */
async function deleteConv(id) {
  const c = await Convs.get(id).catch(() => null);
  if (!c || !isMine(c)) return;
  await Convs.remove(id).catch(() => {});
  if (convId === id) convId = null;
  await refreshConvs();
  actionToast('Conversation supprimée.', 'Annuler', () => Convs.put(c).then(refreshConvs, () => {}));
}
/** Réaffiche la liste à jour (accueil ou liste complète), sans toucher à une conversation en cours. */
async function refreshConvs() {
  if (chatLog.length) return;
  if (histView) return fillConvList();
  renderChat();
  await fillRecent($('#chat'));
}

/** Clics et recherche de l'historique, dans la zone de conversation. */
export function bindConvs() {
  const box = $('#chat');
  const back = () => {
    histView = false;
    renderChat();
    (box.querySelector('[data-conv-all]') || $('#chat-input'))?.focus();
  };
  box.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-conv], [data-conv-del], [data-conv-all], [data-conv-back]');
    if (!t) return;
    if (t.dataset.conv) return openConv(t.dataset.conv);
    if (t.dataset.convDel) {
      // Le bouton supprimé disparaît : le focus passe à la conversation voisine (sinon à la zone de saisie)
      const row = t.closest('.hx-row');
      const near = [row.nextElementSibling, row.previousElementSibling].find((x) => x?.matches('.hx-row'))?.querySelector('.hx-open')?.dataset.conv;
      await deleteConv(t.dataset.convDel);
      return (near && box.querySelector(`[data-conv="${CSS.escape(near)}"]`) || $('#chat-input'))?.focus();
    }
    if (t.matches('[data-conv-back]')) return back();
    histView = true;
    histQuery = '';
    renderChat();
    $('#hx-q')?.focus();
  });
  box.addEventListener('input', (e) => {
    if (e.target.id !== 'hx-q') return;
    histQuery = e.target.value;
    fillConvList();
  });
  // Échap dans la liste complète : retour à l'accueil de l'Assistant
  box.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !histView) return;
    e.preventDefault();
    back();
  });
}

/** Réponse en cours : remet son cube animé dans la conversation réaffichée. */
let relinkLive = null;
/** Cube qui tourne doucement au repos (accueil de la conversation ou dernière réponse) : un seul à la fois. */
let restCube = null;
function setRestCube(cube) {
  if (restCube && restCube !== cube) restCube.stop();
  restCube = cube;
}
/** Met un cube au repos dans cet emplacement (dessin fixe si le système demande moins d'animations). */
function placeRestCube(slot) {
  if (!slot || matchMedia('(prefers-reduced-motion: reduce)').matches) return setRestCube(null);
  const cube = makeCube({ rest: true });
  slot.replaceChildren(cube.el);
  setRestCube(cube);
  cube.set('calm');
}
const thinking = (s) => `<p class="think-txt">${esc(s || 'Je réfléchis…')}</p>`;

export let lastQuestion = '';
/** Conversation en cours : extraits utilisés, type de demande et échanges (remise à zéro au changement de périmètre). */
let conv = null;

// ---------- Moteurs de l'assistant ----------
// SDK d'Anthropic copié dans le site (js/vendor/LICENCES.md) : rien n'est chargé d'un autre serveur
const CLAUDE_SDK_URL = '../vendor/anthropic-sdk.js';
const CLAUDE_MODELS = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5 (le plus capable)', fallbacks: true },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 (rapide)', fallbacks: true },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 (le plus économique)', fallbacks: false },
];
const asstEngine = () => lsGet('assistant.engine', 'auto');
const claudeKey = () => lsGet('assistant.key', '');
/** Clé et modèle de chaque IA en ligne. Modèle vide = automatique (le plus récent disponible avec la clé). */
const keyOf = (p) => lsGet(PROVIDERS[p].key, '');
const autoModel = (p) => lsGet(`${PROVIDERS[p].model}.auto`, '') || PROVIDERS[p].fallback?.[0] || '';
const modelOf = (p) => (p === 'claude' ? lsGet('assistant.model', CLAUDE_MODELS[0].id) : lsGet(PROVIDERS[p].model, '') || autoModel(p));
const savedModels = (p) => { try { return JSON.parse(lsGet(`assistant.models.${p}`, '[]')) || []; } catch { return []; } };
const engineName = (e) => (CLOUD.includes(e) ? PROVIDERS[e].label : e === 'search' ? 'Recherche' : 'Local');
/** Lit les modèles disponibles avec la clé, et retient le plus récent comme modèle automatique. */
async function refreshModels(p) {
  if (p === 'claude' || !keyOf(p)) return [];
  const ids = await listModels(p, keyOf(p));
  if (ids.length) {
    lsSet(`assistant.models.${p}`, JSON.stringify(ids.slice(0, 40)));
    lsSet(`${PROVIDERS[p].model}.auto`, pickDefault(p, ids));
  }
  return ids;
}
/**
 * Modèles locaux à essayer, dans l'ordre. Sur carte graphique : format q4f16 si elle gère la
 * demi-précision (shader-f16), sinon q4. Les échecs mémorisés sont sautés.
 */
function localCandidates() {
  const e = asstEngine();
  const gpu = caps().webgpu;
  const f16 = !!caps().f16;
  const failed = (k) => !!lsGet(`assistant.failed.${k}`, '');
  const big = { ...LLM_MODELS.large, dtype: f16 ? 'q4f16' : 'q4', sizeMB: f16 ? 1430 : 2150, key: `large-${f16 ? 'q4f16' : 'q4'}` };
  const smallGpu = { ...LLM_MODELS.small, device: 'webgpu', dtype: f16 ? 'q4f16' : 'q4', sizeMB: f16 ? 570 : 920, key: `small-gpu-${f16 ? 'q4f16' : 'q4'}`, light: true };
  const smallCpu = { ...LLM_MODELS.small, key: 'small-cpu', light: true };
  const xl = { ...LLM_MODELS.xl, key: 'xl-q4f16' };
  let list;
  if (e === 'local-xl') list = gpu && f16 ? [xl, big, smallGpu] : gpu ? [big, smallGpu] : [smallCpu];
  else if (e === 'local-large') list = gpu ? [big, smallGpu, smallCpu] : [smallCpu];
  else if (e === 'local-small') list = gpu ? [smallGpu, smallCpu] : [smallCpu];
  else list = gpu ? [big, smallGpu] : [];
  const ok = list.filter((m) => !failed(m.key));
  // Choix explicite : on retente au moins le dernier ; automatique : recherche simple si tout a échoué
  return ok.length || e === 'auto' ? ok : list.slice(-1);
}
/** Premier modèle local qui sera essayé (pour l'affichage). */
const localLlm = () => localCandidates()[0] || LLM_MODELS.small;

let llm = null;
let llmReady = null;
let llmSeq = 0;
const llmPending = new Map();
let llmIdle = null;
function llmWorker() {
  if (llm) return llm;
  llm = new Worker(new URL('../llm-worker.js', import.meta.url), { type: 'module' });
  // Le worker charge Transformers.js avant d'écouter : les messages attendent son signal « ready »
  let ready;
  llmReady = new Promise((r) => (ready = r));
  llm.onmessage = ({ data: m }) => {
    if (m.type === 'ready') return ready();
    if (m.type === 'progress') { for (const p of llmPending.values()) p.onProgress?.(m); return; }
    const p = llmPending.get(m.id);
    if (!p) return;
    if (m.type === 'token') return p.onToken?.(m.text);
    llmPending.delete(m.id);
    if (m.type === 'error') p.reject(new Error(m.message));
    else p.resolve(m);
  };
  llm.onerror = (e) => {
    for (const p of llmPending.values()) p.reject(new Error(e.message || 'Le modèle local s’est arrêté (mémoire insuffisante ?).'));
    llmPending.clear();
    llm?.terminate();
    llm = null;
    llmReady = null;
  };
  return llm;
}
function llmCall(msg, { onToken, onProgress } = {}) {
  const id = ++llmSeq;
  clearTimeout(llmIdle);
  return new Promise((resolve, reject) => {
    llmPending.set(id, { resolve, reject, onToken, onProgress });
    const w = llmWorker();
    llmReady.then(() => w.postMessage({ ...msg, id }));
  }).finally(() => {
    // Mémoire libérée après 15 min sans question
    llmIdle = setTimeout(() => { if (!llmPending.size && llm) { llm.terminate(); llm = null; llmReady = null; } }, 15 * 60 * 1000);
  });
}

export let asstBusy = false;
export let asstAbort = null;

/** Messages d'erreur du moteur local, en clair. */
function llmError(e) {
  const t = String(e?.message || e);
  if (e?.detail) return e;
  if (/bad_alloc|out of memory|OOM|memory/i.test(t)) return new Error('Mémoire insuffisante pour faire tourner ce modèle sur cet appareil.');
  if (/fetch|network|Failed to load/i.test(t)) return new Error('Téléchargement du modèle impossible (connexion, ou Hugging Face bloqué par le réseau).');
  return new Error(`Le modèle local a rencontré une erreur : ${t.slice(0, 160)}`);
}

async function answerLocal(messages, opts) {
  const tries = localCandidates();
  let lastErr = null;
  const errors = [];
  for (let k = 0; k < tries.length; k++) {
    const m = tries[k];
    try {
      const text = await answerLocalWith(m, messages, opts, k > 0);
      if (text != null && k > 0) opts.onNote?.(`${tries[0].label} n’a pas pu démarrer sur cet appareil : réponse de ${m.label}${m.light ? ' (modèle léger, réponses plus approximatives)' : ''}.`);
      return text;
    } catch (e) {
      lastErr = e;
      const raw = String(e?.message || e);
      if (llm) { llm.terminate(); llm = null; llmReady = null; }
      // Un problème de réseau n'est pas un échec du modèle : on s'arrête là, on pourra réessayer
      if (/fetch|network|Failed to load|ERR_|timeout/i.test(raw)) {
        const err = new Error(`Téléchargement de ${m.label} interrompu (connexion ?). Repose ta question pour reprendre.`);
        err.detail = `${m.repo} · ${m.device} · ${m.dtype} — ${raw.slice(0, 300)}`;
        throw err;
      }
      lsSet(`assistant.failed.${m.key}`, raw.slice(0, 300));
      errors.push(`${m.label} (${m.device}, ${m.dtype}) : ${raw.slice(0, 220)}`);
      if (k < tries.length - 1) opts.onStatus(`${m.label} n’a pas pu démarrer (${llmError(e).message.replace(/\.$/, '')}) : essai avec ${tries[k + 1].label}…`);
    }
  }
  const err = llmError(lastErr);
  err.message = `Aucun modèle local n’a pu démarrer sur cet appareil : je passe en recherche simple. Envoie-moi le détail ci-dessous, ou choisis Claude dans Paramètres → Assistant IA.`;
  err.detail = `${caps().adapter || 'Pas de carte graphique'} · f16 ${caps().f16 ? 'oui' : 'non'} · ${errors.join(' | ')}`;
  throw err;
}

async function answerLocalWith(m, messages, { onToken, onStatus, max = 450 }, consented = false) {
  const spec = { repo: m.repo, device: m.device, dtype: m.dtype };
  const { cached } = await llmCall({ type: 'cache-status', ...spec });
  if (!cached && !consented && lsGet('assistant.consent', '') !== `${m.repo}|${m.dtype}`) {
    const ok = await ask('Activer l’assistant IA ?', `L’assistant utilise un modèle de langage qui tourne sur ton appareil : ${m.label} (${fmtMB(m.sizeMB)}), téléchargé une seule fois. Tes réunions ne sont envoyées nulle part.`, `Télécharger (${fmtMB(m.sizeMB)})`);
    if (!ok) return null;
    lsSet('assistant.consent', `${m.repo}|${m.dtype}`);
  }
  onStatus(cached ? `Chargement de ${m.label} et lecture de tes réunions…` : `Téléchargement de ${m.label}…`);
  asstAbort = () => llm?.postMessage({ type: 'stop' });
  let first = true;
  const r = await llmCall({ type: 'chat', ...spec, messages, max }, {
    onProgress: (p) => onStatus(p.value >= 0.999 && p.total > 50e6 ? `${m.label} prêt : lecture de tes réunions…` : `Téléchargement de ${m.label}… ${Math.round(p.value * 100)} % (${fmtMB(p.loaded / 1e6)} / ${fmtMB(p.total / 1e6)})`),
    onToken: (t) => { if (first) { first = false; onStatus(''); } onToken(t); },
  });
  return r.text;
}

async function answerClaude(messages, { onToken, onStatus }) {
  const key = claudeKey();
  if (!key) throw new Error('Aucune clé API Claude : renseigne-la dans Paramètres → Assistant IA.');
  onStatus('Claude réfléchit…');
  const { default: Anthropic } = await import(CLAUDE_SDK_URL);
  const client = new Anthropic({ apiKey: key, dangerouslyAllowBrowser: true });
  const model = CLAUDE_MODELS.find((x) => x.id === lsGet('assistant.model', CLAUDE_MODELS[0].id)) || CLAUDE_MODELS[0];
  const [sys, ...rest] = messages;
  const params = {
    model: model.id,
    max_tokens: 16000,
    system: sys.content,
    messages: rest,
    // Réflexion moyenne : nettement plus pertinent que « low » pour relier des réunions, corriger un quiz…
    output_config: { effort: 'medium' },
    // Les extraits (dans la consigne système) et la conversation sont mis en cache : les questions suivantes coûtent ~10 fois moins
    cache_control: { type: 'ephemeral' },
  };
  // Si le modèle décline une demande, l'API la relance sur un autre modèle (activé par défaut)
  if (model.fallbacks) Object.assign(params, { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' });
  const stream = model.fallbacks ? client.beta.messages.stream(params) : client.messages.stream(params);
  asstAbort = () => stream.abort();
  let text = '';
  try {
    for await (const ev of stream) {
      if (ev.type === 'content_block_delta' && ev.delta.type === 'text_delta') {
        if (!text) onStatus('');
        text += ev.delta.text;
        onToken(ev.delta.text);
      }
    }
    const final = await stream.finalMessage();
    if (final.stop_reason === 'refusal') throw new Error('Claude a décliné cette demande.');
  } catch (e) {
    if (e instanceof Anthropic.APIUserAbortError) return text;
    if (e instanceof Anthropic.AuthenticationError) throw new Error('Clé API Claude refusée : vérifie-la dans Paramètres → Assistant IA.');
    if (e instanceof Anthropic.PermissionDeniedError) throw new Error('Cette clé API n’a pas accès à ce modèle.');
    if (e instanceof Anthropic.RateLimitError) throw new Error('Trop de demandes à Claude pour l’instant : réessaie dans une minute.');
    if (e instanceof Anthropic.APIConnectionError) throw new Error('Impossible de joindre Claude (connexion internet ?).');
    if (e instanceof Anthropic.APIError) throw new Error(`Erreur de l’API Claude (${e.status ?? '?'}) : ${e.message}`);
    throw e;
  }
  return text;
}

/** ChatGPT, Gemini ou Mistral, avec la clé de l'utilisateur. */
async function answerCloud(p, messages, { onToken, onStatus }) {
  const { label } = PROVIDERS[p];
  const key = keyOf(p);
  if (!key) throw new Error(`Aucune clé API ${label} : branche-la avec « Brancher une IA », sous la conversation.`);
  onStatus(`${label} réfléchit…`);
  const ctl = new AbortController();
  asstAbort = () => ctl.abort();
  try {
    return await streamChat(p, { key, model: modelOf(p), messages, signal: ctl.signal, onToken: (t) => { onStatus(''); onToken(t); } });
  } catch (e) {
    if (e instanceof TypeError) throw new Error(`Impossible de joindre ${label} (connexion internet ?).`);
    throw e;
  }
}

/** Ancienne réponse par mots-clés (moteur « Recherche simple », ou si le modèle n'est pas disponible). */
function keywordAnswer(q, sources, note = '') {
  const openOnly = /reste|à faire|a faire|en cours/i.test(q);
  if (openOnly) sources.forEach((s) => (s.items = s.items.filter((x) => !x.done)));
  const { intent, hits } = searchMeetings(q, sources, { limit: 6 });
  const task = taskOf(q);
  if (task !== 'qa' && task !== 'list') {
    if (!hits.length) hits.push(...sources.flatMap((s) => s.items.map((x) => ({ doc: s.doc, ...x }))).sort((a, b) => b.doc.createdAt - a.doc.createdAt).slice(0, 6));
    note = `<p class="chat-note">${task === 'quiz' ? 'Un quiz' : task === 'draft' ? 'Une rédaction' : 'Une synthèse'} demande un modèle de langage (Claude, ou un modèle local qui a pu démarrer). En attendant, voici les décisions et actions récentes.</p>${note}`;
  }
  const claudeBtn = `<button class="chat-claude" type="button" data-claude>${CLAUDE_ICON}Demander à Claude</button>`;
  if (!hits.length) return `<p>Je n’ai rien trouvé de net dans tes transcriptions. Essaie avec d’autres mots (un nom de projet, un lot, une personne).</p>${note}${claudeBtn}`;
  const lead = intent === 'decision' ? 'Voici les décisions trouvées' : intent === 'action' ? (openOnly ? 'Voici les actions encore à faire' : 'Voici les actions trouvées') : 'Voici les passages les plus proches';
  const li = hits.map((h) => `<li><button type="button" data-open="${esc(h.doc.id)}" data-i="${h.i}">${h.type === 'decision' ? '<i class="tag dec">Décision</i>' : h.type === 'action' ? `<i class="tag act">Action${h.who ? ` · ${esc(h.who)}` : ''}</i>` : ''}${esc(h.text.length > 150 ? h.text.slice(0, 149) + '…' : h.text)}<small>${esc(h.doc.title)} · ${relDay(h.doc.createdAt)} · ${fmtClock(h.start)}</small></button></li>`).join('');
  return `<p><svg class="ok-ico" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="m8 12.5 2.6 2.5L16 9.5"/></svg>${lead} :</p><ul class="chat-hits">${li}</ul>${note}<p class="chat-note">Recherche par mots-clés. ${claudeBtn}</p>`;
}

function setChatBusy(on) {
  asstBusy = on;
  // Pendant que l'Assistant rédige, l'aura l'alimente (ai-aura.js)
  if (on) aiStart('assistant', () => $('.pcard.assistant'));
  else aiStop('assistant');
  $('#chat-form').classList.toggle('busy', on);
  // Lecteurs d'écran : la réponse est lue une fois finie, pas à chaque mot
  $('#chat').setAttribute('aria-busy', String(on));
  $('.chat-send').setAttribute('aria-label', on ? 'Arrêter la réponse' : 'Envoyer');
  $('.chat-send').innerHTML = on ? '<svg viewBox="0 0 24 24"><rect x="7" y="7" width="10" height="10" rx="2"/></svg>' : '<svg viewBox="0 0 24 24"><path d="M4 12 20 4l-4 16-4-7z"/><path d="m12 13 8-9"/></svg>';
}

export async function askAssistant(q) {
  q = q.trim();
  if (!q || asstBusy) return;
  lastQuestion = q;
  chatAdd('me', esc(q)).text = q;
  // Réponse immédiate (sans IA) : rangée aussitôt dans l'historique
  const reply = (html) => { const e = chatAdd('bot', html); saveConv(); return e; };
  await checkScope();
  const all = (await myDocs()).filter((d) => d.status !== 'running' && d.status !== 'live' && d.segments?.length);
  if (!all.length) return reply('<p>Tu n’as encore aucune transcription : enregistre une réunion et je pourrai répondre à tes questions.</p>');
  const docs = scopeDocs(all);
  if (!docs.length) return reply(`<p>« ${esc(asstScope.label)} » ne contient aucune transcription. Choisis un autre projet avec la pastille « Sur : … » sous la conversation.</p>`);
  const sources = actionSources(docs);
  const engine = asstEngine();
  if (engine === 'search') return reply(keywordAnswer(q, sources));
  if (engine === 'auto' && (!caps().webgpu || !localCandidates().length))
    return reply(keywordAnswer(q, sources, '<p class="chat-note">Sans carte graphique compatible, je fais une recherche dans tes réunions. Pour des réponses rédigées : Claude (clé API) ou le modèle léger, dans Paramètres → Assistant IA.</p>'));
  // IA en ligne (Claude, ChatGPT, Gemini, Mistral) : extraits plus longs, historique complet
  const claude = CLOUD.includes(engine);
  const local = !claude && localLlm();
  const scopeKey = JSON.stringify(asstScope);
  const scoped = asstScope.type !== 'all';
  const budget = claude ? 60000 : local.light ? 3000 : (local.key || '').startsWith('xl') ? 7000 : 5000;
  // Suite de la conversation (réponse à un quiz, « développe », « et pour le lot 3 ? ») : mêmes extraits
  let task = taskOf(q);
  const same = conv && conv.scopeKey === scopeKey && conv.engine === engine;
  let follow = same && isFollowUp(q, conv.task, task);
  let built = follow ? null : buildContext(q, sources, { budget, task, scoped, scopeLabel: asstScope.label });
  if (!follow && same && task === 'qa' && !built.hits && conv.task !== 'qa') { follow = true; built = null; }
  if (follow) task = conv.task === 'quiz' ? 'quiz' : task;
  const { refs, context } = built || conv;
  if (!follow) conv = { scopeKey, engine, task, refs, context, turns: [] };
  // Gardée ici : changer de projet ou d'IA pendant la réponse remet `conv` à zéro
  const cv = conv;
  // Historique : complet pour Claude, court pour les modèles locaux (un petit modèle s'y perd)
  const messages = buildMessages(q, context, cv.turns, {
    task,
    contextInSystem: claude,
    keepRefs: true,
    maxTurns: claude ? 12 : local.light ? 1 : 3,
    maxChars: claude ? 4000 : local.light ? 400 : 900,
    // Questions de suite : IA en ligne seulement (un petit modèle local s'y perdrait)
    followUps: claude,
  });
  /** Réponse sans sa ligne de questions de suite (cachée dès qu'elle commence à s'écrire). */
  const split = (t) => (claude ? splitFollowUps(t) : { body: t, next: [] });
  // Bulle de réponse mise à jour au fil de l'eau
  const entry = chatAdd('bot', thinking());
  // Cube animé à côté de la réponse : il réfléchit, puis s'active quand les mots arrivent
  const cube = makeCube();
  // La conversation peut être réaffichée pendant la réponse (changement de projet…) : on retrouve alors sa bulle, et le cube la suit
  let bubble = null;
  const relink = () => {
    const row = $(`#chat [data-k="${chatLog.indexOf(entry)}"]`);
    if (!row) return;
    bubble = row.querySelector('.bubble');
    setRestCube(null); // la réponse en cours est la dernière : c'est son cube qui bouge
    row.querySelector('.bot-ico').replaceChildren(cube.el);
    row.classList.add('tc-live');
  };
  relink();
  relinkLive = relink;
  cube.set('think');
  const box = $('#chat');
  /** La conversation est-elle en bas ? Sinon, l'utilisateur est remonté lire : on ne la fait pas défiler. */
  const atBottom = () => box.scrollHeight - box.scrollTop - box.clientHeight < 40;
  const status = document.createElement('p');
  status.className = 'chat-status';
  let text = '';
  let raf = 0;
  const paint = () => {
    raf = 0;
    if (!bubble.isConnected) relink();
    const stick = atBottom();
    // Avant le premier mot : « Je réfléchis… » (ou l'étape en cours : chargement du modèle…)
    if (!text) bubble.innerHTML = thinking(status.textContent);
    else {
      bubble.innerHTML = renderAnswer(split(text).body, refs);
      if (status.textContent) bubble.append(status);
    }
    if (stick) box.scrollTop = box.scrollHeight;
  };
  const onToken = (t) => { text += t; cube.set('speak'); if (!raf) raf = requestAnimationFrame(paint); };
  const onStatus = (s) => { status.textContent = s; if (!raf) raf = requestAnimationFrame(paint); };
  let note = '';
  const onNote = (n) => { note = n; };
  setChatBusy(true);
  try {
    const max = task === 'summary' || task === 'draft' ? 800 : 500;
    const out = engine === 'claude' ? await answerClaude(messages, { onToken, onStatus })
      : claude ? await answerCloud(engine, messages, { onToken, onStatus })
      : await answerLocal(messages, { onToken, onStatus, onNote, max });
    if (!bubble.isConnected) relink();
    if (out == null) { bubble.innerHTML = entry.html = keywordAnswer(q, sources, '<p class="chat-note">Assistant IA non activé : voici une recherche par mots-clés.</p>'); return; }
    const { body, next } = split(out || text);
    text = body;
    // Un affichage « au fil de l'eau » encore en attente effacerait les sources ajoutées ci-dessous
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    if (!claude && localLlm().light && task !== 'qa' && task !== 'list' && !note) note = `Le modèle léger (0,6B) n’est pas assez puissant pour ${task === 'quiz' ? 'un quiz' : task === 'draft' ? 'rédiger un texte' : 'une synthèse'} : le résultat est souvent confus. Choisis Claude (le plus fiable) ou un modèle local plus gros dans Paramètres → Assistant IA.`;
    if (!text.trim()) text = 'Je n’ai pas pu formuler de réponse. Reformule ta question, ou demande à Claude.';
    status.textContent = '';
    // Quiz : pas de sources « par défaut » sous une question, elles donneraient la réponse
    const src = citedRefs(text, refs, 4, task === 'qa' || task === 'list' || task === 'summary');
    const engineLabel = engine === 'claude' ? (CLAUDE_MODELS.find((x) => x.id === lsGet('assistant.model', CLAUDE_MODELS[0].id)) || CLAUDE_MODELS[0]).label.replace(/ \(.*/, '')
      : claude ? `${PROVIDERS[engine].label} · ${modelOf(engine)}` : `${localLlm().label}, sur ton appareil`;
    // Les sources s'ajoutent sous la réponse sans faire défiler : on reste sur ce qu'on lisait
    const keep = box.scrollTop;
    bubble.innerHTML = renderAnswer(text, refs)
      + (src.length ? `<ul class="chat-src">${src.map((r) => `<li><button type="button" data-open="${esc(r.doc.id)}" data-i="${r.i}"><b>${r.n}</b><span>« ${esc(r.text.length > 110 ? r.text.slice(0, 109) + '…' : r.text)} »<small>${esc(r.doc.title)} · ${relDay(r.doc.createdAt)} · ${fmtClock(r.start)}</small></span></button></li>`).join('')}</ul>` : '')
      + (note ? `<p class="chat-note warn">${esc(note)}</p>` : '')
      + `<p class="chat-note chat-foot"><span>${esc(engineLabel)} · à vérifier dans les sources.${claude ? '' : ` <button class="chat-claude" type="button" data-claude>${CLAUDE_ICON}Demander à Claude</button>`}</span>`
      + `<button class="chat-copy" type="button" data-copy aria-label="Copier la réponse">${COPY_SVG}Copier</button></p>`
      // Questions de suite : un clic les pose (seules celles de la dernière réponse restent affichées)
      + (next.length ? `<div class="chat-sugg chat-next" role="group" aria-label="Questions de suite">${next.map((s) => `<button type="button" data-q="${esc(s)}">${esc(s)}</button>`).join('')}</div>` : '');
    box.scrollTop = keep;
    entry.text = text;
    cv.turns.push({ q, a: text });
    cv.task = task;
    entry.html = bubble.innerHTML;
  } catch (e) {
    console.warn(e);
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    if (!bubble.isConnected) relink();
    bubble.innerHTML = `<p class="chat-err">${esc(e.message || String(e))}</p>${e.detail ? `<details class="chat-detail"><summary>Détail technique</summary><code>${esc(e.detail)}</code></details>` : ''}` + keywordAnswer(q, sources, '');
    entry.html = bubble.innerHTML;
    if (atBottom()) box.scrollTop = box.scrollHeight;
  } finally {
    asstAbort = null;
    if (relinkLive === relink) relinkLive = null;
    $(`#chat [data-k="${chatLog.indexOf(entry)}"]`)?.classList.remove('tc-live');
    // Le cube se résout et se pose, puis laisse la place au cube « au repos » (même dessin), qui tourne doucement
    cube.set('idle');
    cube.settled().then(() => { if (cube.el.isConnected && !relinkLive && $$('#chat .msg.bot').at(-1)?.contains(cube.el)) placeRestCube(cube.el.parentElement); });
    setChatBusy(false);
    // Conversation rangée dans l'historique (sauf si elle a été vidée entre-temps : « Nouvelle conversation »)
    if (chatLog.includes(entry)) saveConv();
  }
}

/** Paramètres → Assistant IA → Tester : lance le modèle sur une question simple et produit un rapport. */
async function runAssistantTest() {
  const out = $('#asst-report');
  const lines = [];
  const log = (t) => { lines.push(t); out.hidden = false; $('#asst-report pre').textContent = lines.join('\n'); };
  const c = caps();
  log(`Navigateur : ${navigator.userAgent.match(/(Edg|Chrome|Firefox|Safari)\/[\d.]+/g)?.join(' ') || navigator.userAgent.slice(0, 80)}`);
  log(`Carte graphique : ${c.webgpu ? c.adapter || 'oui' : 'non disponible'}${c.softwareGpu ? ' (logicielle)' : ''} · demi-précision (f16) : ${c.f16 ? 'oui' : 'non'} · tampon max : ${c.maxBufferMB ?? '?'} Mo · mémoire : ${navigator.deviceMemory ?? '?'} Go · cœurs : ${navigator.hardwareConcurrency ?? '?'}`);
  const engine = asstEngine();
  log(`Moteur choisi : ${engine}`);
  if (!LOCAL_SIZES.includes(engine)) return log('Le test concerne le modèle sur ton appareil : clique d’abord sur « Sur l’appareil ».');
  const tries = localCandidates();
  if (!tries.length) return log('Pas de carte graphique compatible : en automatique, l’assistant fait une recherche simple. Choisis le modèle « Léger » pour tester sur le processeur.');
  $('#asst-test').disabled = true;
  for (const [k, m] of tries.entries()) {
    const t0 = performance.now();
    log(`→ ${m.label} · ${m.device} · ${m.dtype} (${fmtMB(m.sizeMB)})…`);
    try {
      let first = 0;
      let txt = '';
      const r = await answerLocalWith(m, [{ role: 'system', content: 'Réponds en un seul mot.' }, { role: 'user', content: 'Dis simplement : bonjour' }], {
        onToken: (t) => { if (!first) first = performance.now(); txt += t; },
        onStatus: (s) => { if (s) $('#asst-report small').textContent = s; },
      }, k > 0);
      if (r == null) { log('  annulé (téléchargement refusé).'); break; }
      log(`  ✓ OK en ${((performance.now() - t0) / 1000).toFixed(1)} s (1er mot après ${first ? ((first - t0) / 1000).toFixed(1) : '?'} s) : « ${(r || txt).trim().slice(0, 40)} »`);
      lsSet(`assistant.failed.${m.key}`, '');
      localStorage.removeItem(`assistant.failed.${m.key}`);
      break;
    } catch (e) {
      log(`  ✗ échec : ${String(e?.message || e).slice(0, 400)}`);
      if (!/fetch|network|Failed to load|ERR_|timeout/i.test(String(e?.message))) lsSet(`assistant.failed.${m.key}`, String(e?.message || e).slice(0, 300));
      if (llm) { llm.terminate(); llm = null; llmReady = null; }
    }
  }
  $('#asst-report small').textContent = '';
  $('#asst-test').disabled = false;
  renderAssistantSettings();
}

/** Paramètres → Assistant IA */
// Le rail de logos des Paramètres : l'IA de l'assistant se choisit en cliquant sur son logo
const LOCAL_SIZES = ['auto', 'local-small', 'local-large', 'local-xl'];
const SEARCH_ICO = '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>';
const RAIL = [['local', 'Sur l’appareil'], ['claude', 'Claude'], ['openai', 'ChatGPT'], ['gemini', 'Gemini'], ['mistral', 'Mistral'], ['search', 'Sans IA']];
const railOf = (p) => (LOCAL_SIZES.includes(p) ? 'local' : p);

function renderAssistantRail(p) {
  const rail = $('#asst-rail');
  const on = railOf(p);
  rail.innerHTML = RAIL.map(([id, name]) => {
    const key = CLOUD.includes(id) && !!keyOf(id);
    const mark = id === 'search' ? SEARCH_ICO : aiMark(id);
    return `<button type="button" class="ai-pick${id === on ? ' on' : ''}" data-engine="${id}" aria-pressed="${id === on}"><span class="ai-b is-${id}">${mark}</span>${key ? '<i class="ai-ok" title="Clé enregistrée"><svg viewBox="0 0 24 24"><path d="m5 12 5 5 9-10"/></svg></i>' : ''}<span class="ai-n">${name}</span></button>`;
  }).join('');
  const chip = $('#asst-chip');
  const P = PROVIDERS[p];
  chip.textContent = P ? (keyOf(p) ? `${P.label} branché` : 'Clé à ajouter') : p === 'search' ? 'Recherche simple' : 'Rien n’est envoyé';
  chip.dataset.state = P && !keyOf(p) ? 'warn' : 'ok';
  $('#asst-local').hidden = on !== 'local';
  $('#asst-size').value = LOCAL_SIZES.includes(p) ? p : 'auto';
}

function renderAssistantSettings() {
  if (!$('#asst-rail')) return;
  const p = asstEngine();
  renderAssistantRail(p);
  const isCloud = CLOUD.includes(p);
  const isClaude = p === 'claude';
  $('#asst-claude').hidden = !isCloud;
  if (isCloud) {
    const P = PROVIDERS[p];
    $('#asst-model-label').textContent = `Modèle ${P.label}`;
    $('#asst-model').setAttribute('aria-label', `Modèle ${P.label}`);
    $('#asst-key-label').textContent = `Clé API ${P.company}`;
    $('#asst-key-small').textContent = `Gardée dans ce navigateur, jamais synchronisée, envoyée seulement à ${P.company}`;
    $('#asst-key').placeholder = P.hint;
    $('#asst-key').setAttribute('aria-label', `Clé API ${P.company}`);
    $('#asst-key-note').textContent = `Clé à créer sur ${P.console} (compte API, distinct de l’abonnement ${P.label}). Payant à l’usage.`;
    $('#asst-model').innerHTML = isClaude
      ? CLAUDE_MODELS.map((m) => `<option value="${m.id}">${esc(m.label)}</option>`).join('')
      : `<option value="">Automatique : le plus récent (${esc(autoModel(p))})</option>${(savedModels(p).length ? savedModels(p) : P.fallback).map((id) => `<option value="${esc(id)}">${esc(id)}</option>`).join('')}`;
    $('#asst-model').value = isClaude ? lsGet('assistant.model', CLAUDE_MODELS[0].id) : lsGet(P.model, '');
    $('#asst-key').value = keyOf(p) ? '••••••••••••' : '';
  }
  const m = localLlm();
  const fails = Object.keys(localStorage).filter((k) => k.startsWith('assistant.failed.')).map((k) => `${k.slice(17)} : ${localStorage.getItem(k)}`);
  const failed = fails.join(' | ');
  const noGpu = !caps().webgpu;
  $('#asst-retry').hidden = !failed;
  $('#asst-fail').hidden = !failed;
  $('#asst-fail').textContent = failed ? `Échecs mémorisés : ${failed}` : '';
  $('#asst-info').textContent = p === 'search' ? 'Recherche par mots-clés dans tes réunions, sans modèle de langage.'
    : p === 'auto' && caps().webgpu && !localCandidates().length ? 'Aucun modèle local n’a pu démarrer sur cette carte graphique : recherche dans tes réunions, sans réponse rédigée. Lance le test pour voir pourquoi, ou branche une IA en ligne (Claude, ChatGPT, Gemini, Mistral).'
    : p === 'auto' && failed && m.light ? `${m.label} sur la carte graphique (le modèle plus précis n’a pas pu démarrer). Réponses plus approximatives ; réessaie ou branche une IA en ligne.`
    : p === 'auto' && noGpu ? 'Pas de carte graphique compatible détectée : recherche dans tes réunions, sans réponse rédigée. Pour des réponses rédigées, branche une IA en ligne (Claude, ChatGPT, Gemini ou Mistral) ou choisis le modèle local léger (expérimental).'
    : p === 'local-xl' && !(caps().webgpu && caps().f16) ? 'Qwen3 4B demande une carte graphique récente (WebGPU avec demi-précision) : elle n’est pas disponible ici, le modèle 1,7B sera utilisé à la place.'
    : p === 'local-xl' ? `${m.label} (${fmtMB(m.sizeMB)}), sur la carte graphique. Le plus intelligent des modèles locaux (raisonne mieux, suit mieux les consignes), mais il demande environ 4 Go de mémoire graphique et met plus de temps à répondre. Rien ne quitte ton appareil.`
    : p === 'local-small' ? `${m.label} (${fmtMB(m.sizeMB)}), sur ${m.device === 'webgpu' ? 'la carte graphique' : 'le processeur'}. Expérimental : petit modèle, réponses parfois approximatives ; vérifie dans les sources.${m.device === 'wasm' ? ' 20 s à 2 min par réponse.' : ''}`
    : isClaude ? 'Le plus intelligent : comprend les demandes complexes, relie plusieurs réunions, te fait réviser un dossier… Les extraits utiles de tes réunions (jusqu’à environ 60 000 caractères) et ta question sont envoyés à Claude (Anthropic) via ta clé API. Facturé à l’usage : de l’ordre de quelques centimes par question avec Opus, moins pour les questions suivantes d’une même conversation.'
    : isCloud ? `Les extraits utiles de tes réunions (jusqu’à environ 60 000 caractères) et ta question sont envoyés à ${PROVIDERS[p].label} (${PROVIDERS[p].company}) via ta clé API. Facturé à l’usage par ${PROVIDERS[p].company}.`
    : `${m.label} (${fmtMB(m.sizeMB)}), sur ${m.device === 'webgpu' ? 'la carte graphique' : 'le processeur'}. Rien ne quitte ton appareil.${m.device === 'wasm' ? ' Sans carte graphique, une réponse prend de 20 s à 1 min.' : ''}`;
  renderAiBadge();
}

/** Enregistre une clé API (et, pour ChatGPT / Gemini / Mistral, lit les modèles disponibles). */
function saveKey(p, v) {
  lsSet(PROVIDERS[p].key, v);
  renderAssistantSettings();
  if (v && p !== 'claude') {
    refreshModels(p).then(() => renderAssistantSettings()).catch((e) => toast(`${e.message}`, 'warn', 6000));
  }
}

export function bindAssistantSettings() {
  const rail = $('#asst-rail');
  if (!rail) return;
  // Anciens échecs (avant la chaîne de repli) : on retente avec la nouvelle logique
  localStorage.removeItem('assistant.largeFailed');
  const useEngine = (v) => { lsSet('assistant.engine', v); renderAssistantSettings(); };
  rail.addEventListener('click', (e) => {
    const id = e.target.closest('[data-engine]')?.dataset.engine;
    if (!id) return;
    useEngine(id === 'local' ? lsGet('assistant.localSize', 'auto') : id);
    if (CLOUD.includes(id) && !keyOf(id)) $('#asst-key').focus(); // pas encore de clé : on la demande tout de suite
  });
  $('#asst-size').onchange = (e) => { lsSet('assistant.localSize', e.target.value); useEngine(e.target.value); };
  $('#asst-model').onchange = (e) => { const p = asstEngine(); lsSet(p === 'claude' ? 'assistant.model' : PROVIDERS[p].model, e.target.value); };
  $('#asst-key').onfocus = (e) => { if (e.target.value.startsWith('•')) e.target.value = ''; };
  $('#asst-key').onchange = (e) => {
    const v = e.target.value.trim();
    if (v.startsWith('•')) return;
    saveKey(asstEngine(), v);
    toast(v ? 'Clé API enregistrée dans ce navigateur.' : 'Clé API effacée.', 'ok', 3000);
  };
  $('#asst-retry').onclick = () => {
    Object.keys(localStorage).filter((k) => k.startsWith('assistant.failed.') || k === 'assistant.largeFailed').forEach((k) => localStorage.removeItem(k));
    renderAssistantSettings();
    toast('Échecs oubliés : pose ta question à l’assistant (ou lance le test) pour réessayer.', 'ok', 4000);
  };
  $('#asst-test').onclick = runAssistantTest;
  $('#asst-report-copy').onclick = async () => { await writeClipboard($('#asst-report pre').textContent); toast('Rapport copié : colle-le dans la conversation.', 'ok', 3000); };
  $('#asst-key-clear').onclick = () => { const p = asstEngine(); if (CLOUD.includes(p)) lsSet(PROVIDERS[p].key, ''); renderAssistantSettings(); toast('Clé API effacée.', 'ok', 2500); };
  bindAiPicker();
  renderAssistantSettings();
}

// ---------- « Brancher une IA » : choisir l'IA de l'assistant depuis la conversation ----------
const AI_OPTS = [['claude', 'Claude', 'Anthropic'], ['openai', 'ChatGPT', 'OpenAI'], ['gemini', 'Gemini', 'Google'], ['mistral', 'Mistral', 'Mistral AI'], ['local', 'Local', '']];
const currentAi = () => (CLOUD.includes(asstEngine()) ? asstEngine() : 'local');

function renderAiBadge() {
  const b = $('#ai-badge');
  if (!b) return;
  const e = asstEngine();
  b.textContent = engineName(e);
  b.dataset.ai = currentAi();
  b.setAttribute('aria-label', `IA de l’assistant : ${engineName(e)}. Changer`);
}

function renderAiPop(expand = null) {
  const pop = $('#ai-pop');
  const cur = currentAi();
  const check = '<svg class="ai-check" viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>';
  pop.innerHTML = '<p class="ai-pop-title">Brancher une IA</p>' + AI_OPTS.map(([id, label, company]) => {
    const color = id === 'local' ? '139 92 246' : PROVIDERS[id].color;
    const sub = id === 'local' ? 'Sur ton appareil · rien n’est envoyé'
      : keyOf(id) ? `Clé ajoutée · ${modelOf(id)}` : `Clé API ${company} requise`;
    const opt = `<button type="button" class="ai-opt${cur === id ? ' on' : ''}" data-ai="${id}" style="--c:${color}" aria-pressed="${cur === id}"><span class="ai-logo">${aiMark(id)}</span><span class="ai-txt"><b>${label}</b><small>${esc(sub)}</small></span>${cur === id ? check : ''}</button>`;
    if (expand !== id) return opt;
    const P = PROVIDERS[id];
    return `${opt}<form class="ai-key" data-p="${id}"><span class="ai-key-row"><input type="password" autocomplete="off" spellcheck="false" placeholder="${esc(P.hint)}" aria-label="Clé API ${esc(P.company)}" required /><button class="btn sm primary" type="submit">Brancher</button></span><small>Clé à créer sur <b>${esc(P.console)}</b>. Gardée dans ce navigateur, envoyée seulement à ${esc(P.company)}. Payant à l’usage.</small></form>`;
  }).join('') + '<button type="button" class="ai-more" data-ai-settings>Plus de réglages</button>';
  pop.querySelector('.ai-key input')?.focus();
}

function openAiPop(expand = null) {
  const pop = $('#ai-pop');
  renderAiPop(expand);
  pop.hidden = false;
  $('#ai-connect').setAttribute('aria-expanded', 'true');
  if (!expand) (pop.querySelector('.ai-opt.on') || pop.querySelector('.ai-opt'))?.focus();
}
function closeAiPop() {
  const pop = $('#ai-pop');
  if (!pop || pop.hidden) return;
  pop.hidden = true;
  $('#ai-connect').setAttribute('aria-expanded', 'false');
}
function useAi(id) {
  if (id === 'local') { if (!/^(auto|local-)/.test(asstEngine())) lsSet('assistant.engine', 'auto'); }
  else lsSet('assistant.engine', id);
  conv = null;
  closeAiPop();
  renderAssistantSettings();
  toast(id === 'local' ? 'Assistant en local : rien ne quitte ton appareil.' : `Assistant branché sur ${PROVIDERS[id].label}.`, 'ok', 3000);
}

function bindAiPicker() {
  const pop = $('#ai-pop');
  if (!pop) return;
  $('#ai-connect').onclick = (e) => { e.stopPropagation(); pop.hidden ? openAiPop() : closeAiPop(); };
  $('#ai-badge').onclick = (e) => { e.stopPropagation(); pop.hidden ? openAiPop() : closeAiPop(); };
  pop.addEventListener('click', (e) => {
    e.stopPropagation();
    if (e.target.closest('[data-ai-settings]')) {
      closeAiPop();
      document.querySelector('#nav [data-nav="settings"]')?.click();
      document.querySelector('[data-set="ia"]')?.click();
      return;
    }
    const id = e.target.closest('[data-ai]')?.dataset.ai;
    if (!id) return;
    if (id === 'local' || keyOf(id)) return useAi(id);
    renderAiPop(id); // pas encore de clé : on la demande ici
  });
  pop.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.target.closest('.ai-key');
    const v = f.querySelector('input').value.trim();
    if (!v) return;
    saveKey(f.dataset.p, v);
    useAi(f.dataset.p);
  });
  pop.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); closeAiPop(); $('#ai-connect').focus(); } });
  document.addEventListener('pointerdown', (e) => { if (!e.target.closest('#ai-pop, #ai-connect, #ai-badge')) closeAiPop(); });
}

/** Claude : la question + les transcriptions les plus utiles (dans la limite d'une consigne raisonnable). */
export async function askClaudeAbout(q) {
  const docs = scopeDocs((await myDocs()).filter((d) => d.segments?.length));
  const { hits } = searchMeetings(q, actionSources(docs), { limit: 20 });
  const ids = [...new Set(hits.map((h) => h.doc.id))];
  const pick = [...ids.map((id) => docs.find((d) => d.id === id)), ...docs].filter((d, i, a) => d && a.indexOf(d) === i).slice(0, 5);
  let budget = 60000;
  const parts = [];
  for (const d of pick) {
    const txt = toTxt(d.segments, { timestamps: false, speakers: (d.speakers || []).map((p) => p.name) });
    if (budget <= 2000) break;
    const cut = txt.slice(0, budget);
    budget -= cut.length;
    parts.push(`<reunion titre="${d.title.replace(/"/g, "'")}" date="${new Date(d.createdAt).toLocaleDateString('fr-FR')}">\n${cut}\n</reunion>`);
  }
  const prompt = `Voici des transcriptions automatiques de mes réunions (elles peuvent contenir des erreurs de reconnaissance). Réponds à ma question en t’appuyant uniquement sur leur contenu, en citant la réunion et la date. Si l’information n’y est pas, dis-le.\n\nQuestion : ${q}\n\n${parts.join('\n\n')}`;
  await openInClaude(prompt);
}
