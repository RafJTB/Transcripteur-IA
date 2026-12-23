// Onglets d'une réunion : Analyse audio (qualité, intervenants, qui parle quand), réglages de la page.

import { CONF } from '../monitor.js';
import { extractActions } from '../actions.js';
import { defaultSpeakerName, speakerColor, speakingTime } from '../speakers.js';
import { $, $$, esc, state, store, toast } from './core.js';
import { renderSegments, saveDoc, setSpeakerName, showPassage } from './doc.js';
import { applySpeakers, closeSpeakerMenu, identifySpeakers, learnSpeaker, renderSpeakers, spkCache } from './speakers.js';
import { persist } from './transcription.js';
import { setDocTab, setView, toggleSheet } from './views.js';

/**
 * Passages à vérifier : chaque phrase peu sûre, et chaque désaccord de la seconde écoute,
 * compté une seule fois même s'il couvre plusieurs phrases (comme dans le bandeau de vérification).
 * @returns {number[]} indice de la première phrase de chaque passage
 */
function toCheck(segs) {
  const out = [];
  const seen = new Set();
  segs.forEach((s, i) => {
    if (s.vcheck) { if (!seen.has(s.vcheck)) out.push(i); seen.add(s.vcheck); }
    else if (!s.tentative && s.conf != null && s.conf < CONF.fair && !s.vok && !s.vfix) out.push(i);
  });
  return out;
}

const ICON_OK = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="m8 12.5 2.6 2.5L16 9.5"/></svg>';
const ICON_WARN = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7.5v5M12 16h.01"/></svg>';

/** Onglet Analyse audio : qualité de la transcription, répartition des intervenants, qui parle quand. */
export function renderInsights() {
  const d = state.doc;
  const segs = d ? state.segments : [];
  // Donut des intervenants
  const sp = d?.speakers;
  const donut = $('#spk-donut');
  const legend = $('#spk-legend');
  const R = 15.915; // circonférence 100
  if (sp?.length > 1) {
    const t = speakingTime(segs, sp.length);
    const tot = t.reduce((a, b) => a + b, 0) || 1;
    let off = 0;
    donut.innerHTML = `<circle cx="21" cy="21" r="${R}" stroke="rgb(var(--ov) / 0.06)"/>` + t.map((v, n) => {
      const pct = (v / tot) * 100;
      const c = `<circle cx="21" cy="21" r="${R}" stroke="${speakerColor(n)}" stroke-dasharray="${Math.max(0, pct - 0.6)} ${100 - Math.max(0, pct - 0.6)}" stroke-dashoffset="${-off}"/>`;
      off += pct;
      return c;
    }).join('');
    legend.innerHTML = ''; // (noms, modifiables, et parts : dans la liste des intervenants, à côté)
  } else {
    donut.innerHTML = `<circle cx="21" cy="21" r="${R}" stroke="rgb(var(--ov) / 0.08)"/>`;
    legend.innerHTML = `<li class="none">${!d ? 'Ouvre une transcription pour voir qui parle.' : sp?.length === 1 ? 'Une seule voix reconnue.' : 'Clique sur « Qui parle ? » pour reconnaître les voix.'}</li>`;
  }
  renderTimeline(d, segs);
  // Jauge de qualité (confiance réelle du modèle)
  const withC = segs.filter((x) => x.conf != null);
  const gauge = $('#q-gauge');
  const list = $('#q-list');
  if (!withC.length) {
    gauge.dataset.level = '';
    $('#q-fill').classList.add('empty');
    $('#q-val').textContent = '—';
    list.innerHTML = `<li class="none">${d ? 'Pas de mesure de confiance pour cette transcription.' : 'La qualité s’affiche après une transcription.'}</li>`;
    return;
  }
  const avg = withC.reduce((a, x) => a + x.conf, 0) / withC.length;
  const pct = Math.round(avg * 100);
  const level = avg >= CONF.good ? 'ok' : avg >= CONF.fair ? 'warn' : 'err';
  gauge.dataset.level = level;
  $('#q-fill').classList.remove('empty');
  $('#q-fill').style.strokeDasharray = `${(pct / 100) * 100.5} 101`;
  $('#q-val').textContent = `${pct} %`;
  const low = toCheck(segs).length;
  const edited = segs.filter((x) => x.edited).length;
  const items = [
    [level, level === 'ok' ? 'Bonne compréhension' : level === 'warn' ? 'Compréhension moyenne' : 'Compréhension faible'],
    [low ? 'warn' : 'ok', low ? `${low} passage${low > 1 ? 's' : ''} à vérifier` : 'Aucun passage à vérifier'],
    ['ok', edited ? `${edited} phrase${edited > 1 ? 's' : ''} corrigée${edited > 1 ? 's' : ''}` : `${segs.length} phrase${segs.length > 1 ? 's' : ''}`],
  ];
  // Passages à vérifier : un clic montre le suivant dans le texte (souligné)
  list.innerHTML = items.map(([lv, txt], k) => `<li class="${lv}">${lv === 'ok' ? ICON_OK : ICON_WARN}${k === 1 && low ? `<button type="button" class="link-btn" data-tocheck title="Voir le passage suivant à vérifier">${esc(txt)}</button>` : esc(txt)}</li>`).join('');
}

/** « Qui parle quand » : une ligne par intervenant, ses prises de parole sur la durée de la réunion. */
function renderTimeline(d, segs) {
  const box = $('#spk-timeline');
  const sp = d?.speakers;
  const end = Math.max(d?.durationS || 0, segs.at(-1)?.end || 0);
  box.hidden = !(sp?.length > 1) || !end;
  if (box.hidden) return;
  const turns = sp.map(() => []);
  for (const s of segs) {
    if (s.spk == null || !turns[s.spk]) continue;
    const row = turns[s.spk], last = row.at(-1);
    if (last && s.start - last[1] < 1.5) last[1] = Math.max(last[1], s.end); // (phrases qui se suivent : un seul trait)
    else row.push([s.start, s.end]);
  }
  const pct = (x) => `${Math.max(0, Math.min(100, (x / end) * 100)).toFixed(2)}%`;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => `<span>${Math.round((end * f) / 60)} min</span>`).join('');
  $('#tl-rows').innerHTML = sp.map((p, n) => `<div class="tl-row" style="--spk:${speakerColor(n)}"><span class="tl-name">${esc(p.name)}</span><span class="tl-bar">${
    turns[n].map(([a, b]) => `<i style="left:${pct(a)};width:max(3px, ${pct(b - a)})"></i>`).join('')}</span></div>`).join('') + `<div class="tl-axis">${ticks}</div>`;
}

/** Décisions et actions repérées, avec l'état choisi par l'utilisateur (fait / retiré). */
export function docActions(d = state.doc) {
  if (!d || !state.segments.length) return [];
  const st = d.actionState || {};
  return extractActions(state.segments, { speakers: d.speakers || [], meetingTime: d.createdAt })
    .map((x) => ({ ...x, done: st[x.key] === 'done', hidden: st[x.key] === 'hidden', ...(d.actionWho && x.key in d.actionWho ? { who: d.actionWho[x.key] || null, whoSet: true } : {}) }));
}

async function toggleFullscreen() {
  $('#doc-more').open = false;
  const el = $('#doc-panel');
  if (document.fullscreenElement) return document.exitFullscreen().catch(() => {});
  if (el.classList.contains('full-fallback')) return el.classList.remove('full-fallback');
  try { await el.requestFullscreen(); } catch { el.classList.add('full-fallback'); }
}

export function bindV3() {
  $$('[data-nav]').forEach((b) => (b.onclick = () => (b.dataset.nav === 'panel' ? toggleSheet() : setView(b.dataset.nav))));
  $$('[data-dtab]').forEach((b) => (b.onclick = () => setDocTab(b.dataset.dtab)));
  // Recherche du haut : transcriptions enregistrées
  const hs = $('#hist-search');
  hs.addEventListener('focus', () => { if (state.page !== 'history') setView('history'); });
  hs.addEventListener('input', () => { if (state.page !== 'history') setView('history'); });
  // Barre d'enregistrement et de progression (vue document)
  $('#rb-pause').onclick = () => $('#rec-pause').click();
  $('#rb-stop').onclick = () => $('#rec-stop').click();
  $('#pb-cancel').onclick = () => $('#btn-cancel').click();
  // Mode édition
  $('#toggle-edit').checked = state.editMode;
  $('#toggle-edit').onchange = (e) => {
    state.editMode = e.target.checked;
    store.set('edit', state.editMode ? '1' : '0');
    const st = state.doc?.status;
    renderSegments(state.segments, { editable: st !== 'running' && st !== 'live' });
  };
  // Plein écran, volume
  $('#btn-full').onclick = toggleFullscreen;
  $('#pl-vol').onclick = () => {
    const a = $('#audio-player');
    a.muted = !a.muted;
    $('#pl-vol').classList.toggle('muted', a.muted);
    $('#pl-vol').setAttribute('aria-label', a.muted ? 'Remettre le son' : 'Couper le son');
  };
  // Passages à vérifier (onglet Analyse audio) : le suivant, dans le texte
  let checkAt = -1;
  $('#q-list').addEventListener('click', (e) => {
    if (!e.target.closest('[data-tocheck]')) return;
    const low = toCheck(state.segments); // les mêmes que ceux comptés
    if (!low.length) return;
    checkAt = (checkAt + 1) % low.length;
    showPassage(low[checkAt]);
  });
  // Menu « … » : se referme en cliquant ailleurs, ou sur une commande (pas sur un interrupteur)
  document.addEventListener('pointerdown', (e) => { if (!e.target.closest('#doc-more')) $('#doc-more').open = false; });
  $('#btn-relex').addEventListener('click', () => ($('#doc-more').open = false));
  // Loupe : reste ouverte tant qu'une recherche est saisie
  $('#find').addEventListener('input', (e) => $('#find-box').classList.toggle('has-q', !!e.target.value));
  setDocTab('tr');
  setView('home');
  renderInsights();
}

export function bindSpeakers() {
  $('#btn-speakers').onclick = () => {
    const d = state.doc;
    if (!d) return;
    if (d.status === 'running' || d.status === 'live') return toast('Attends la fin de la transcription.', 'warn', 3000);
    identifySpeakers(d, { manual: true });
  };
  $('#spk-list').addEventListener('input', (e) => {
    const d = state.doc;
    const n = Number(e.target.dataset.n);
    if (!d?.speakers?.[n]) return;
    d.speakers[n].name = e.target.value.trim() || defaultSpeakerName(n);
    e.target.size = Math.max(6, Math.min(22, e.target.value.length + 1));
    for (const c of $$('#transcript .segment.spk-start .spk')) {
      const s = state.segments[Number(c.dataset.i)];
      if (s?.spk === n) setSpeakerName(c.closest('.segment'), d.speakers[n].name);
    }
    saveDoc(600);
  });
  $('#spk-list').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.blur(); });
  $('#spk-list').addEventListener('change', (e) => { const n = Number(e.target.dataset.n); if (Number.isInteger(n)) learnSpeaker(n); });
  $('#spk-count').onchange = (e) => {
    const d = state.doc;
    if (!d) return;
    const k = e.target.value ? Number(e.target.value) : null;
    const items = spkCache.get(d.id);
    if (items?.length) applySpeakers(d, items, k);
    else identifySpeakers(d, { k, manual: true });
  };
  $('#spk-clear').onclick = () => {
    const d = state.doc;
    if (!d) return;
    delete d.speakers;
    delete d.speakerCount;
    state.segments = state.segments.map(({ spk, ...rest }) => rest);
    d.segments = state.segments;
    renderSegments(state.segments, {});
    renderSpeakers();
    persist(d);
  };
  $('#toggle-autospk').checked = state.autoSpk;
  $('#toggle-autospk').onchange = (e) => {
    state.autoSpk = e.target.checked;
    store.set('autospk', state.autoSpk ? '1' : '0');
  };
  document.addEventListener('pointerdown', (e) => { if (!e.target.closest('#spk-pop, .spk')) closeSpeakerMenu(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSpeakerMenu(); });
  addEventListener('scroll', closeSpeakerMenu, true);
}
