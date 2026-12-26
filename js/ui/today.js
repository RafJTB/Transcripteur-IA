// Tableau de bord : les actions à faire, en pile, la dernière réunion et les chiffres.

import { emptyState } from './empty.js';
import { History } from '../history.js';
import { fmtClock } from '../exporters.js';
import { dashStats, speakerTotals } from '../insights.js';
import { photoImg, safePhoto } from '../photo.js';
import { speakerColor } from '../speakers.js';
import { onlyInSpace } from '../spaces.js';
import { actionId, actionPile, talkWave } from '../today.js';
import { ICON as AB_ICON, aboutHtml, colorOf, fmtDay, openPassage, toggleDone } from './actions-board.js';
import { aiJob } from './ai-aura.js';
import { playClip, syncClip } from './clips.js';
import { $, esc, fmtHours, fmtShortDur, initials, lsGet, lsSet, relDay } from './core.js';
import { actionSources, renderDashboard } from './dashboard.js';
import { allSharedState, openDoc } from './history.js';
import { calm } from './motion.js';
import { mobile } from './sound.js';
import { transcribeWaiting } from './transcription.js';
import { actionToast } from './undo.js';

export const ICON = {
  play: '<svg class="i-play" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>',
  pause: '<svg class="i-pause" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h4v14H7zM13 5h4v14h-4z"/></svg>',
  clock: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  later: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.5-5.8L20 8M20 3v5h-5"/></svg>',
  go: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
  flag: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 21V4h11l-2 4 2 4H6"/></svg>',
  list: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/></svg>',
};
const s = (n) => (n > 1 ? 's' : '');

// N'écrire dans la page que ce qui a changé : au retour sur le tableau de bord (données identiques), rien n'est
// réécrit ni recalculé, et l'arrivée de la page reste fluide (la pastille du menu ne « saute » plus sur iPad).
const written = new WeakMap();
export function setHtml(el, html) {
  if (!el || written.get(el) === html) return false;
  el.innerHTML = html;
  written.set(el, html);
  return true;
}

// ---------- Les actions à faire ----------
// « Plus tard » : l'action passe sous la pile, jusqu'au lendemain
const LATER = 'dash.later';
const today = () => new Date().toDateString();
const laterList = () => { try { const v = JSON.parse(lsGet(LATER, '{}')); return v.day === today() ? v.ids || [] : []; } catch { return []; } };
const saveLater = (ids) => lsSet(LATER, JSON.stringify({ day: today(), ids }));

let pile = null; // la pile affichée
let from = ''; // sens d'arrivée de la prochaine carte (après « C'est fait » ou « Plus tard »)

const RING = 2 * Math.PI * 88;
function ring({ todo, done, total }) {
  const p = total ? done / total : 0;
  return `<div class="td-ring"><svg viewBox="0 0 220 220" aria-hidden="true"><circle cx="110" cy="110" r="88"/>${p ? `<circle class="on" cx="110" cy="110" r="88" stroke-dasharray="${(RING * p).toFixed(1)} ${RING.toFixed(1)}"/>` : ''}</svg>
    <p><b>${todo}</b><span>à faire</span><small>${done} faite${s(done)} sur ${total}</small></p></div>`;
}

function card(x, n, pos, audio) {
  const when = x.date != null ? fmtDay(x.date) : x.due || '';
  return `<div class="td-stack${n > 1 ? ' n2' : ''}${n > 2 ? ' n3' : ''}" role="group" aria-label="Action à faire" aria-live="polite">
      <article class="td-act">
        <header>${when ? `<span class="ab-due${x.overdue ? ' late' : x.soon ? ' soon' : ''}">${AB_ICON.soon}${x.overdue ? 'En retard · ' : ''}${esc(when)}</span>` : '<span></span>'}
          <button type="button" class="td-from" data-td="passage" title="Ouvrir la réunion à ce passage">${esc(x.docTitle)}</button></header>
        <div class="td-say"><h3>${esc(x.text)}</h3>${aboutHtml(x)}</div>
        <div class="td-who"><span class="ab-tile-who"><i style="--a:${x.who ? colorOf(x.who) : '#94a3b8'}" aria-hidden="true">${x.who ? esc(initials(x.who).slice(0, 2)) : '?'}</i>${x.who ? esc(x.who) : 'Sans responsable'}</span>
          ${audio ? `<button type="button" class="td-listen" data-clip="${esc(x.docId)}" data-t="${x.start || 0}" aria-pressed="false">${ICON.play}${ICON.pause}Écouter le passage <time>${fmtClock(x.start || 0)}</time></button>` : ''}</div>
        <div class="td-btns"><button type="button" class="td-done" data-td="done">${AB_ICON.check}C’est fait</button><button type="button" class="td-later" data-td="later"${n < 2 ? ' disabled' : ''}>${ICON.later}Plus tard</button></div>
      </article>
    </div>
    <p class="td-pos"><span>${pos} sur ${n}</span>${n > 1 && n < 9 ? `<span class="td-dots" aria-hidden="true">${Array.from({ length: n }, (_, i) => `<i${i === pos - 1 ? ' class="on"' : ''}></i>`).join('')}</span>` : ''}</p>`;
}

function renderPile(docs) {
  const box = $('#dash-do');
  pile = actionPile(docs, laterList());
  const x = pile.items[0];
  let html;
  if (!docs.length) html = emptyState({ art: 'meetings', title: 'Ta première réunion t’attend', text: 'Enregistre une réunion ou importe un fichier : la transcription, les intervenants et les actions apparaîtront ici.', actions: [{ label: 'Nouvelle transcription', attrs: 'data-em="record"', primary: true }, { label: 'Importer un fichier', attrs: 'data-em="import"' }] });
  else if (!pile.total) html = emptyState({ art: 'actions', title: 'Aucune action pour l’instant', text: 'Les actions dites en réunion (« Julie, tu peux… », « je m’en occupe ») arriveront ici.' });
  else html = `<div class="td-do">${ring(pile)}<div class="td-next">${x ? card(x, pile.todo, pile.pos, !!docs.find((d) => d.id === x.docId)?.audioId)
    : emptyState({ art: 'actions', title: 'Tout est fait', text: 'Plus aucune action en attente dans tes réunions. 👏', small: true })}</div></div>`;
  if (setHtml(box, html) && from) box.querySelector('.td-act')?.classList.add(`in-${from}`);
  box.removeAttribute('aria-busy');
}

/** « C'est fait » ou « Plus tard » : la carte s'en va, la suivante remonte. */
async function deal(kind) {
  const x = pile?.items[0], el = $('#dash-do .td-act');
  if (!x || !el || el.classList.contains(`go-${kind}`)) return;
  const byKeyboard = el.contains(document.activeElement) && document.activeElement.matches(':focus-visible');
  el.classList.add(`go-${kind}`);
  if (!calm()) await new Promise((r) => { setTimeout(r, 260); });
  from = kind;
  if (kind === 'done') {
    await toggleDone(x.docId, x.key, 0, true);
    actionToast('Action faite.', 'Annuler', async () => { await toggleDone(x.docId, x.key, 0, true); renderDashboard(); });
  } else saveLater([...pile.later, actionId(x)]);
  await renderDashboard();
  from = '';
  if (byKeyboard) $(`#dash-do [data-td="${kind}"]:not(:disabled)`)?.focus();
}

// ---------- La dernière réunion ----------
const STATUS = { waiting: 'À transcrire', interrupted: 'Interrompue', running: 'En cours', live: 'En cours' };

function wave(doc) {
  const bars = talkWave(doc);
  if (!bars.length) return '';
  const draw = bars.map((b, i) => { const h = Math.max(3, b.h * 56); return `<rect x="${i * 6}" y="${((56 - h) / 2).toFixed(1)}" width="4" height="${h.toFixed(1)}" rx="2" fill="${b.spk == null ? 'rgb(var(--sel-a))' : speakerColor(b.spk)}"/>`; }).join('');
  const svg = (c) => `<svg class="${c}" viewBox="0 0 ${bars.length * 6 - 2} 56" preserveAspectRatio="none" aria-hidden="true">${draw}</svg>`;
  return `<div class="td-wave" data-td="seek">${svg('off')}${svg('on')}</div>`;
}

function renderLast(docs, recent) {
  const box = $('#dash-last');
  // La transcription en train de tourner passe devant, puis (sur ordinateur) un enregistrement du téléphone
  // qui attend d'être transcrit ; sinon la réunion la plus récente
  const job = aiJob('transcribe')?.doc;
  const waiting = mobile() ? [] : recent.filter((x) => x.status === 'waiting');
  const d = recent.find((x) => x.id === job) || waiting[0] || recent[0];
  const live = !!d && d.id === job;
  const todo = !!d && !live && d === waiting[0];
  box.hidden = !docs.length;
  box.classList.toggle('is-live', live);
  if (d) box.dataset.doc = d.id; else delete box.dataset.doc;
  if (!docs.length) return;
  if (!d) { setHtml($('#dash-last-in'), allSharedState()); return; }
  const n = d.speakers?.length || 0;
  const items = actionSources([d])[0].items;
  const nd = items.filter((x) => x.type === 'decision').length, na = items.length - nd;
  const meta = [relDay(d.createdAt), d.durationS ? fmtShortDur(d.durationS) : null, n > 1 ? `${n} intervenants` : null, live || todo ? null : STATUS[d.status]].filter(Boolean).join(' · ');
  const total = Math.max(1, d.durationS || d.segments?.at(-1)?.end || 0);
  const body = live
    ? '<p class="td-live">Transcription en cours<span data-ai-pct="transcribe"></span></p><span class="td-bar" aria-hidden="true"><i data-ai-bar="transcribe"></i></span>'
    : d.status === 'waiting' ? `<p class="td-told">${todo ? 'L’audio est prêt : lance la transcription.' : 'Le son est enregistré, le texte reste à faire.'}${todo && waiting.length > 1 ? ` ${waiting.length - 1} autre${s(waiting.length - 1)} en attente.` : ''}</p>`
    : `${d.segments?.length ? `<div class="td-play" data-clip-box="${total}">
        <button type="button" class="td-pl" data-clip="${esc(d.id)}" data-t="0" aria-pressed="false" aria-label="Écouter la réunion"${d.audioId ? '' : ' disabled title="Audio non gardé pour cette réunion"'}>${ICON.play}${ICON.pause}</button>
        ${wave(d)}<time>${fmtClock(total)}</time></div>` : ''}
      <p class="td-chips"><span>${ICON.flag}${nd} décision${s(nd)}</span><span>${ICON.list}${na} action${s(na)}</span></p>`;
  setHtml($('#dash-last-in'), `<p class="td-lbl">${ICON.clock}${live ? 'En ce moment' : todo ? 'À transcrire' : 'Dernière réunion'}</p>${safePhoto(d.photo) ? `<span class="r-ico has-photo td-photo">${photoImg(d.photo)}</span>` : ''}<h3>${esc(d.title)}</h3><p class="td-sub">${esc(meta)}</p>${body}
    <button type="button" class="btn${todo ? ' primary' : ''} td-go" data-td="${todo ? 'transcribe' : 'open'}">${todo ? 'Transcrire' : 'Ouvrir'}${ICON.go}</button>`);
}

// ---------- Les chiffres ----------
function renderStats(docs) {
  const st = dashStats(docs);
  const people = speakerTotals(docs).filter((p) => !p.unknown).length;
  const box = $('#dash-stats');
  box.hidden = !docs.length;
  const one = (v, l) => `<span><b>${esc(v)}</b> ${l}</span>`;
  setHtml(box, one(String(st.count), `réunion${s(st.count)}`) + one(st.seconds ? fmtHours(st.seconds) : '0 h', 'd’audio') + one(String(people), people > 1 ? 'voix connues' : 'voix connue')
    + (st.conf != null ? one(`${Math.round(st.conf * 100)} %`, 'de compréhension') : ''));
}

/** Actions et chiffres : tout ton travail. Dernière réunion : comme dans Mes projets, sans celles partagées. */
export function renderToday(docs) {
  renderPile(docs);
  renderLast(docs, docs.filter((d) => !onlyInSpace(d)));
  renderStats(docs);
  syncClip(); // la carte écoutée n'est plus là : l'écoute s'arrête
}

export function bindToday() {
  $('#dash-do').addEventListener('click', async (e) => {
    const clip = e.target.closest('[data-clip]');
    if (clip) return playClip(clip);
    const act = e.target.closest('[data-td]')?.dataset.td;
    if (act === 'done' || act === 'later') return deal(act);
    const x = pile?.items[0];
    if (act !== 'passage' || !x) return;
    const d = await History.get(x.docId).catch(() => null);
    if (d) openPassage(d, x.start);
  });
  $('#dash-last').addEventListener('click', async (e) => {
    const box = e.currentTarget;
    const clip = e.target.closest('[data-clip]');
    if (clip) return playClip(clip);
    const act = e.target.closest('[data-td]');
    if (act?.dataset.td === 'seek') { // l'onde : écouter à partir de l'endroit touché
      const b = box.querySelector('.td-pl'), r = act.getBoundingClientRect();
      if (!b.disabled) playClip(b, ((e.clientX - r.left) / r.width) * Number(act.parentElement.dataset.clipBox));
      return;
    }
    if (!['open', 'transcribe'].includes(act?.dataset.td)) return;
    const d = await History.get(box.dataset.doc).catch(() => null);
    if (d) (act.dataset.td === 'open' ? openDoc : transcribeWaiting)(d);
  });
}
