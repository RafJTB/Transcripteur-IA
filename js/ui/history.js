// Lexique et liste des projets.

import { Audios, History } from '../history.js';
import { Folders, Sync } from '../cloud.js';
import { saveLexicon } from '../lexicon.js';
import { speakerColor } from '../speakers.js';
import { dayGroup, dayLabel, folderColor, meetingPeople, saidBy, speakerShares } from '../projects.js';
import { folderOptions, moveToFolder, renderFolderBar } from './account.js';
import { renderFolderCarousel } from './folder-carousel.js';
import { $, ask, esc, fmtBytes, fmtHours, fmtShortDur, fold, initials, relDay, state, toast } from './core.js';
import { STAT_ICONS, actionSources, docIcon, renderDashboard } from './dashboard.js';
import { clearResult, showDoc, updateButtons } from './doc.js';
import { renderStorage } from './engine.js';
import { clearAudio, micBusy, player, setAudioFromBlob, videoIdOf } from './recording.js';
import { getAudio, isMine, persist, renderResume } from './transcription.js';
import { closeDrawers, setView } from './views.js';
import { removeMeeting } from './undo.js';
import { emptyState } from './empty.js';
import { onlyInSpace } from '../spaces.js';
import { CAM_ICON, photoImg, photoMenu, pickPhoto, safePhoto } from '../photo.js';

// ======================================================================
// Lexique
// ======================================================================
export function renderLexicon() {
  const list = $('#lex-list');
  list.innerHTML = '';
  state.lexicon.forEach((e, i) => {
    const row = document.createElement('div');
    row.className = 'lex-row' + (e.enabled === false ? ' off' : '');
    row.innerHTML = `
      <input type="checkbox" ${e.enabled !== false ? 'checked' : ''} aria-label="Activer" data-k="enabled" />
      <input type="text" value="" placeholder="ex. revite" data-k="from" aria-label="Terme entendu" />
      <input type="text" value="" placeholder="ex. Revit" data-k="to" aria-label="Correction" />
      <button class="icon-btn" type="button" data-del aria-label="Supprimer"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
      ${e.note ? '<span></span><span class="note"></span>' : ''}`;
    $('[data-k=from]', row).value = e.from || '';
    $('[data-k=to]', row).value = e.to || '';
    if (e.note) $('.note', row).textContent = e.note;
    row.addEventListener('input', (ev) => {
      const k = ev.target.dataset.k;
      if (!k) return;
      e[k] = k === 'enabled' ? ev.target.checked : ev.target.value;
      row.classList.toggle('off', e.enabled === false);
      saveLexicon(state.lexicon);
    });
    $('[data-del]', row).onclick = () => { state.lexicon.splice(i, 1); saveLexicon(state.lexicon); renderLexicon(); };
    list.appendChild(row);
  });
}

// ======================================================================
// Historique
// ======================================================================
/** Rien à montrer parce que tout est partagé : on dit où sont les réunions. */
export const allSharedState = () => emptyState({ art: 'people', title: 'Tes réunions sont dans Espaces partagés', text: 'Une réunion partagée ne s’affiche que dans son espace.', actions: [{ label: 'Ouvrir Espaces partagés', attrs: 'data-em="spaces"', primary: true }, { label: 'Nouvelle transcription', attrs: 'data-em="record"' }] });

export async function renderHistory() {
  if (state.page === 'home') renderDashboard();
  const list = $('#hist-list');
  let items = [];
  let sizes = {};
  try { [items, sizes] = await Promise.all([History.list(), Audios.sizes()]); } catch { list.innerHTML = '<p class="hist-empty">Historique indisponible dans ce navigateur.</p>'; return; }
  // Réunions partagées : seulement dans leur espace, pas ici
  items = items.filter(isMine);
  const inSpaces = items.filter(onlyInSpace).length;
  items = items.filter((it) => !onlyInSpace(it));
  list.removeAttribute('aria-busy');
  renderFolderBar(items);
  renderFolderCarousel(items);
  if (state.folder !== 'all') items = items.filter((it) => (state.folder === 'none' ? !Folders.get(it.folderId) : it.folderId === state.folder));
  const total = items.reduce((a, it) => a + (it.durationS || 0), 0);
  const acts = items.reduce((a, it) => a + openActionCount(it), 0);
  // (en morceaux insécables : s'il passe sur deux lignes, il se coupe entre deux chiffres, pas au milieu de l'un)
  const parts = [`<b>${items.length} réunion${items.length > 1 ? 's' : ''}</b>`, total ? `${fmtHours(total)} d’audio` : '', acts ? `<b>${acts} action${acts > 1 ? 's' : ''}</b> à faire` : ''].filter(Boolean);
  $('#hist-count').innerHTML = items.length ? parts.map((p, i) => `<span>${p}${i < parts.length - 1 ? ' ·' : ''}</span>`).join(' ') : '';
  renderProjStorage(sizes);
  if (!items.length) {
    list.innerHTML = state.folder === 'all' && inSpaces ? allSharedState() : state.folder === 'all'
      ? emptyState({ art: 'meetings', title: 'Aucune réunion pour l’instant', text: 'Tes réunions transcrites apparaîtront ici, classées par date et par dossier.', actions: [{ label: 'Nouvelle transcription', attrs: 'data-em="record"', primary: true }, { label: 'Importer un fichier', attrs: 'data-em="import"' }] })
      : emptyState({ art: 'folder', title: 'Ce dossier est vide', text: 'Range une réunion ici avec le bouton « Dossier » de sa ligne (au survol).' });
    return;
  }
  const rawQ = $('#hist-search').value.trim();
  const q = [...rawQ].map(fold).join('');
  // Intervenant choisi : seulement ses réunions ; avec un texte cherché, seulement ce qu'il a dit
  const who = renderSpeakerPicker(items);
  if (who) items = items.filter((it) => saidBy(it, who, rawQ).length);
  const textOf = (it) => [...`${it.title} ${it.segments.map((x) => x.text).join(' ')}`].map(fold).join('');
  if (q && !who) items = items.filter((it) => textOf(it).includes(q));
  const shownN = $('#proj-list-title em'); // (titre de la liste sous les dossiers : les réunions vraiment montrées)
  if (shownN) shownN.textContent = items.length;
  if (!items.length) { list.innerHTML = emptyState({ art: 'search', title: who ? `Aucune réunion où ${who} ${rawQ ? `parle de « ${rawQ} »` : 'parle'}` : `Rien trouvé pour « ${rawQ} »`, text: 'Essaie un autre mot, ou vérifie l’orthographe : la recherche ignore les accents et les majuscules.' }); return; }
  // (frise de Mes projets, même dossier : elle reste où on l'avait fait défiler)
  const keepX = list.dataset.folder === state.folder ? list.scrollLeft : 0;
  list.dataset.folder = state.folder;
  list.innerHTML = '';
  const now = Date.now();
  let group = null;
  for (const it of items) {
    const g = dayGroup(it.createdAt, now);
    if (!group || group.key !== g.key) {
      group = { ...g, n: items.filter((x) => dayGroup(x.createdAt, now).key === g.key).length };
      const h = document.createElement('div');
      h.className = 'proj-group';
      h.innerHTML = `<span>${esc(g.label)}</span><em>${group.n}</em><hr />`;
      list.appendChild(h);
    }
    const el = document.createElement('article');
    el.className = 'hist-item proj-row' + (state.doc?.id === it.id ? ' current' : '');
    el.tabIndex = 0;
    el.dataset.doc = it.id;
    const folder = Folders.get(it.folderId);
    el.style.setProperty('--fc', folderColor(folder?.id, Folders.raw()));
    const [, icon] = docIcon(it.title);
    const shares = speakerShares(it);
    const audioSize = it.audioId ? sizes[it.audioId] : null;
    const hasVideo = it.audioId && sizes[videoIdOf(it.audioId)] != null;
    const interrupted = it.status === 'interrupted' || it.status === 'running';
    const open = openActionCount(it);
    const time = new Date(it.createdAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    const isToday = g.key === 'today';
    const sub = [isToday ? '' : time, it.durationS ? fmtShortDur(it.durationS) : ''].filter(Boolean).join(' · ');
    el.innerHTML = `<span class="pr-when"><b>${esc(dayLabel(it.createdAt, now))}</b><small>${esc(sub)}</small></span>
      <span class="pr-stripe" aria-hidden="true"></span>
      <span class="pr-title"><button class="pr-ico${safePhoto(it.photo) ? ' has-photo' : ''}" type="button" data-photo title="${it.photo ? 'Photo de la réunion' : 'Ajouter une photo'}" aria-label="${it.photo ? 'Changer ou retirer la photo' : 'Ajouter une photo'}">${safePhoto(it.photo) ? photoImg(it.photo) : icon}<i class="logo-cam" aria-hidden="true">${CAM_ICON}</i></button><span class="pr-txt"><b></b><small></small></span></span>
      <span class="pr-who">${shares.length ? `<span class="pr-av">${shares.slice(0, 4).map((x) => `<i style="--c:${speakerColor(x.spk)}" title="${esc(x.name)} · ${x.pct} %">${esc(/^Personne (\d+)$/.test(x.name) ? x.name.replace(/\D/g, '') : initials(x.name).slice(0, 1))}</i>`).join('')}${shares.length > 4 ? `<i class="more">+${shares.length - 4}</i>` : ''}</span><span class="pr-share" title="Temps de parole">${shares.map((x) => `<i style="--c:${speakerColor(x.spk)};flex:${Math.max(1, x.pct)}" title="${esc(x.name)} · ${x.pct} %"></i>`).join('')}</span>` : ''}</span>
      <span class="pr-chips">${it.status === 'waiting' ? '<span class="pr-chip todo">À transcrire</span>' : ''}${interrupted ? '<span class="pr-chip warn">Interrompue</span>' : ''}${hasVideo ? `<span class="pr-chip vid" title="Vidéo de l’écran gardée (${fmtBytes(sizes[videoIdOf(it.audioId)])})"><svg viewBox="0 0 24 24"><rect x="3" y="6" width="13" height="12" rx="2"/><path d="m16 10 5-3v10l-5-3z"/></svg></span>` : ''}${open ? `<span class="pr-chip act" title="${open} action${open > 1 ? 's' : ''} à faire"><svg viewBox="0 0 24 24"><path d="M9 11l3 3 8-8"/><path d="M20 12v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h9"/></svg>${open}</span>` : ''}</span>
      <span class="pr-end">
        <label class="pr-btn pr-folder" title="Ranger dans un dossier"><svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg><select class="hist-move" aria-label="Dossier"></select></label>
        <button class="pr-btn danger pc-del" type="button" aria-label="Supprimer" title="Supprimer la transcription et son audio"><svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg></button>
        <button class="pr-play" type="button" data-play aria-label="Écouter" title="${it.status === 'waiting' ? 'À écouter une fois transcrite' : it.audioId ? `Écouter${audioSize != null ? ` (${fmtBytes(audioSize)})` : ''}` : 'Pas d’audio gardé'}"${it.audioId && it.status !== 'waiting' ? '' : ' disabled'}><svg viewBox="0 0 24 24"><path d="M8 5.5v13l11-6.5z"/></svg></button>
        <svg class="pr-chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>
      </span>`;
    $('.pr-txt b', el).textContent = it.title;
    const mv = $('.hist-move', el);
    mv.innerHTML = folderOptions(it.folderId);
    mv.onchange = () => moveToFolder(it, mv.value);
    const all = it.segments.map((x) => x.text).join(' ');
    let preview = all.slice(0, 160);
    if (who) {
      // Ce que la personne a dit (le passage cherché, sinon sa première intervention)
      const said = saidBy(it, who, rawQ);
      const n = said.length;
      preview = `${who} : « ${said[0].text.slice(0, 150)}${said[0].text.length > 150 ? '…' : ''} »${n > 1 ? ` (+${n - 1} passage${n > 2 ? 's' : ''})` : ''}`;
      el.dataset.seek = String(said[0].start);
    } else if (q) {
      // Montre le passage qui contient le mot cherché
      const at = [...all].map(fold).join('').indexOf(q);
      if (at > 40) preview = '…' + all.slice(at - 40, at + 120);
    }
    $('.pr-txt small', el).textContent = `${folder ? `${folder.name} · ` : ''}${preview || (it.status === 'waiting' ? 'Audio enregistré, pas encore transcrit' : '(vide)')}`;
    const openIt = () => { openDoc(it); if (el.dataset.seek) seekWhenReady(it.id, Number(el.dataset.seek)); };
    el.addEventListener('click', (e) => {
      if (e.target.closest('.pr-btn, .hist-move, [data-photo]')) return;
      openIt();
      if (e.target.closest('[data-play]') && it.audioId) {
        const t0 = Date.now();
        const tick = () => {
          if (state.audio?.audioId === it.audioId && player?.loaded) player.audio.play().catch(() => {});
          else if (Date.now() - t0 < 8000) setTimeout(tick, 150);
        };
        tick();
      }
    });
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target === el) openIt(); });
    $('[data-photo]', el).onclick = (e) => editDocPhoto(it, e.currentTarget);
    $('.pc-del', el).onclick = async () => {
      if (state.run?.doc.id === it.id || state.doc?.id === it.id && state.phase !== 'idle') return toast('Cette transcription est en cours.', 'warn');
      // Disparition immédiate (la ligne se replie), « Annuler » pendant quelques secondes
      el.classList.add('leaving');
      await removeMeeting(it, ({ removed, audioId }) => {
        if (removed) {
          if (audioId && state.audio?.audioId === audioId) clearAudio();
          if (state.doc?.id === it.id) clearResult();
        }
        renderHistory();
        renderStorage();
        updateButtons();
      });
    };
    list.appendChild(el);
  }
  if (keepX) list.scrollLeft = keepX;
}

/** Liste des intervenants (en-tête de Mes projets) ; renvoie l'intervenant choisi, s'il existe encore. */
let speakerPick = '';
function renderSpeakerPicker(items) {
  const sel = $('#proj-speaker');
  if (!sel) return '';
  const people = meetingPeople(items);
  if (speakerPick && !people.some((p) => p.name === speakerPick)) speakerPick = '';
  sel.innerHTML = `<option value="">Tous les intervenants</option>${people.map((p) => `<option value="${esc(p.name)}"${p.name === speakerPick ? ' selected' : ''}>${esc(p.name)} (${p.meetings})</option>`).join('')}`;
  sel.disabled = !people.length;
  sel.closest('.proj-spk').classList.toggle('on', !!speakerPick);
  return speakerPick;
}
export function setSpeakerPick(name) { speakerPick = name || ''; renderHistory(); }

/** Ouvre la réunion au passage de l'intervenant (quand le texte est affiché). */
function seekWhenReady(docId, t) {
  const t0 = Date.now();
  const tick = () => {
    if (state.doc?.id !== docId) return;
    const segs = [...document.querySelectorAll('#transcript [data-start]')];
    const target = segs.find((s) => Math.abs(Number(s.dataset.start) - t) < 0.5)?.closest('.segment');
    if (target) { target.scrollIntoView({ block: 'center' }); target.classList.add('flash'); setTimeout(() => target.classList.remove('flash'), 1600); return; }
    if (Date.now() - t0 < 3000) setTimeout(tick, 120);
  };
  setTimeout(tick, 150);
}

/** Actions encore à faire dans une réunion (relevées dans son texte). */
export function openActionCount(d) {
  try { return actionSources([d])[0].items.filter((x) => x.type === 'action' && !x.done).length; } catch { return 0; }
}

/** Place occupée sur cet appareil (bas de la colonne des dossiers, carte « Tous les projets » du carrousel). */
async function renderProjStorage(sizes) {
  const els = document.querySelectorAll('#proj-storage, #proj-car .pc-store');
  if (!els.length) return;
  const used = Object.values(sizes || {}).reduce((a, b) => a + (b || 0), 0);
  let quota = 0;
  try { quota = (await navigator.storage?.estimate?.())?.quota || 0; } catch { /* inconnu */ }
  const pct = quota ? Math.min(100, Math.max(1, (used / quota) * 100)) : 0;
  const html = `<span>Audio gardé sur cet appareil</span><span class="bar"><i style="width:${pct.toFixed(1)}%"></i></span><small>${fmtBytes(used)}${quota ? ` sur ${fmtBytes(quota)} disponibles` : ''}</small>`;
  els.forEach((el) => { if (el.innerHTML !== html) el.innerHTML = html; });
}

export function bindSpeakerPick() {
  const sel = $('#proj-speaker');
  if (sel) sel.onchange = () => setSpeakerPick(sel.value);
}

/** Photo d'une réunion (à la place de son icône) : ajouter, changer ou retirer. Reste dans tes projets (et ton Drive). */
export async function editDocPhoto(it, anchor, act = null) {
  act ??= it.photo ? await photoMenu(anchor) : 'photo';
  if (!act) return;
  let photo = null;
  if (act === 'photo') {
    try { photo = await pickPhoto(); } catch (e) { return toast(e.message, 'warn', 4000); }
    if (!photo) return;
  }
  const d = (await History.get(it.id).catch(() => null)) || it;
  if (photo) d.photo = photo; else delete d.photo;
  if (!(await persist(d))) return renderHistory(); // pas enregistrée : le message dit pourquoi
  if (state.doc?.id === d.id) { if (photo) state.doc.photo = photo; else delete state.doc.photo; }
  renderHistory();
  if (state.page === 'home') renderDashboard();
  toast(photo ? 'Photo ajoutée.' : 'Photo retirée.', 'ok');
}

export function openDoc(it) {
  const busy = state.phase !== 'idle' || micBusy() || state.finishing;
  if (busy && state.doc?.id === it.id) { closeDrawers(); return setView('doc'); } // celle qui est en cours : on y revient
  if (busy) return toast('Attends la fin de la transcription ou de l’enregistrement en cours.', 'warn');
  showDoc(it);
  closeDrawers();
  renderHistory();
  renderResume(it);
  // Recharge l'audio associé (réécoute, horodatages cliquables, reprise)
  if (it.audioId && it.status !== 'waiting' && state.audio?.audioId !== it.audioId) { // (à transcrire : l'audio est ramené au clic sur « Transcrire »)
    const before = state.audio;
    getAudio(it.audioId).then((rec) => {
      // Ne jamais écraser un audio choisi entre-temps par l'utilisateur
      if (rec?.blob && state.doc?.id === it.id && state.phase === 'idle' && state.audio === before && !micBusy()) setAudioFromBlob(rec.blob, rec.name, { audioId: rec.id, docId: it.id }).then(() => renderResume(state.doc));
    }).catch(() => {});
  }
}
