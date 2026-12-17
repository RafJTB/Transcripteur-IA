// Accueil (tableau de bord) et page Analyses.

import { emptyState } from './empty.js';
import { Auth, Folders } from '../cloud.js';
import { dashStats, periodStart, speakerTotals, topicShares, weeklyMinutes } from '../insights.js';
import { extractActions } from '../actions.js';
import { collectActions } from '../actionboard.js';
import { SLOGAN_ONLINE, heroLine } from '../hero-line.js';
import { calendarEvents } from './calendar-ui.js';
import { speakerColor } from '../speakers.js';
import { aiJob, auraRest, refreshAiAura } from './ai-aura.js';
import { bindAssistantSize } from './assistant-size.js';
import { askAssistant, askClaudeAbout, askOnDoc, asstAbort, asstBusy, bindAssistantSettings, bindConvs, bindScope, copyAnswer, lastQuestion, newConversation, renderChat, setScope } from './assistant.js';
import { $, $$, CLAUDE_ICON, DAY_MS, autosize, esc, fmtHours, fmtShortDur, modelById, relDay, state, store, toast } from './core.js';
import { segmentIndexAt, sendToClaude, showPassage } from './doc.js';
import { editDocPhoto, openDoc } from './history.js';
import { photoImg, safePhoto } from '../photo.js';
import { bindPerso, renderModelsPage, showModel } from './pages.js';
import { ASR_CLOUD } from '../cloud-asr.js';
import { cloudEngine, cloudKey, setCloudEngine } from './cloud-engine.js';
import { renderModels } from './engine.js';
import { player, selectTab } from './recording.js';
import { renderAutoInfo } from './sound.js';
import { initSpaces } from './spaces.js';
import { myDocs } from './transcription.js';
import { setView, toggleSheet } from './views.js';

/** Petite pastille d'évolution (« ↑ 3 cette sem. »). */
const trend = (txt, kind = 'up') => (txt ? `<span class="trend ${kind}">${kind === 'up' ? '↑' : kind === 'down' ? '↓' : ''} ${esc(txt)}</span>` : '');

export const STAT_ICONS = {
  docs: '<svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
  time: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  people: '<svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><circle cx="17" cy="9" r="2.5"/><path d="M16 14.2a5 5 0 0 1 5.5 5.8"/></svg>',
  star: '<svg viewBox="0 0 24 24"><path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/></svg>',
  check: '<svg viewBox="0 0 24 24"><path d="M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2"/></svg>',
};
const statTile = (cls, icon, value, label, extra = '') => `<div class="glass stat-tile ${cls}"><span class="st-ico">${icon}</span><div><b>${esc(value)}</b><small>${esc(label)}${extra}</small></div></div>`;

function statTiles(docs, st) {
  const folders = Folders.list().length;
  const people = speakerTotals(docs).filter((p) => !p.unknown).length;
  const dConf = st.confWeek != null && st.confPrev != null ? Math.round((st.confWeek - st.confPrev) * 100) : null;
  return [
    statTile('t-violet', STAT_ICONS.docs, String(st.count), 'Transcriptions', trend(st.countWeek ? `${st.countWeek} cette sem.` : '')),
    statTile('t-blue', STAT_ICONS.time, st.seconds ? fmtHours(st.seconds) : '0 h', 'Audio traité', trend(st.secondsWeek >= 60 ? `${fmtHours(st.secondsWeek)} cette sem.` : '')),
    folders
      ? statTile('t-indigo', STAT_ICONS.people, String(folders), folders > 1 ? 'Projets' : 'Projet')
      : statTile('t-indigo', STAT_ICONS.people, String(people), people > 1 ? 'Voix connues' : 'Voix connue'),
    statTile('t-amber', STAT_ICONS.star, st.conf != null ? `${Math.round(st.conf * 100)} %` : '—', 'Compréhension', dConf ? trend(`${Math.abs(dConf)} pts`, dConf > 0 ? 'up' : 'down') : ''),
  ].join('');
}

/** Icône d'un projet, d'après les mots de son titre. */
export function docIcon(title) {
  const t = String(title).toLowerCase();
  if (/chantier|gros|œuvre|oeuvre|visite|opr|réception/.test(t)) return ['amber', '<svg viewBox="0 0 24 24"><path d="M4 18h16M6 18v-3a6 6 0 0 1 12 0v3M12 9V6M9.5 9.5 8 7M14.5 9.5 16 7"/></svg>'];
  if (/formation|cours|tuto|webinaire|conférence/.test(t)) return ['blue', '<svg viewBox="0 0 24 24"><path d="m2 9 10-5 10 5-10 5z"/><path d="M6 11v5c3 2 9 2 12 0v-5M22 9v6"/></svg>'];
  if (/bim|maquette|synthèse|coordination|revit|ifc|modèle|clash/.test(t)) return ['violet', '<svg viewBox="0 0 24 24"><path d="M4 21V5l8-3v19M12 9l8 3v9M2 21h20M7 8h2M7 12h2M7 16h2M15 14h2M15 17h2"/></svg>'];
  if (/équipe|point|réunion|meeting|call|visio|daily/.test(t)) return ['indigo', STAT_ICONS.people];
  return ['slate', '<svg viewBox="0 0 24 24"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/></svg>'];
}

const STATUS = (d) => (d.status === 'running' || d.status === 'live' ? ['run', 'En cours'] : d.status === 'interrupted' ? ['warn', 'Interrompue'] : ['ok', 'Terminée']);

function recentRows(docs) {
  if (!docs.length) return emptyState({ art: 'meetings', title: 'Ta première réunion t’attend', text: 'Enregistre une réunion ou importe un fichier : la transcription, les intervenants et les actions apparaîtront ici.', actions: [{ label: 'Nouvelle transcription', attrs: 'data-em="record"', primary: true }, { label: 'Importer un fichier', attrs: 'data-em="import"' }], inline: true });
  return docs.slice(0, 12).map((d) => {
    const [tone, icon] = docIcon(d.title);
    const [sk, sl] = STATUS(d);
    const n = d.speakers?.length || 0;
    const meta = [relDay(d.createdAt), d.durationS ? fmtShortDur(d.durationS) : null, n > 1 ? `${n} intervenants` : null].filter(Boolean).join(' · ');
    // Transcription en train de tourner : avancement à la place des infos (rempli par ai-aura.js)
    const live = aiJob('transcribe')?.doc === d.id;
    return `<div class="recent-row${live ? ' is-live' : ''}" data-doc="${esc(d.id)}" tabindex="0">
      <span class="r-ico ${tone}${safePhoto(d.photo) ? ' has-photo' : ''}">${safePhoto(d.photo) ? photoImg(d.photo) : icon}</span>
      <div class="r-main"><b>${esc(d.title)}</b>${live
        ? '<small class="r-live">Transcription en cours<span data-ai-pct="transcribe"></span></small><span class="r-bar" aria-hidden="true"><i data-ai-bar="transcribe"></i></span>'
        : `<small><svg viewBox="0 0 24 24"><rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/></svg>${esc(meta)}</small>`}</div>
      <span class="r-status ${sk}">${sk === 'ok' ? '<svg viewBox="0 0 24 24"><path d="m5 12 5 5 9-10"/></svg>' : ''}${sl}</span>
      <div class="r-acts">
        <button class="r-btn" type="button" data-act="play" title="Écouter" aria-label="Écouter"${d.audioId ? '' : ' disabled'}><svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg></button>
        <button class="r-btn" type="button" data-act="open" title="Ouvrir la transcription" aria-label="Ouvrir"><svg viewBox="0 0 24 24"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/></svg></button>
        <button class="r-btn ghost" type="button" data-act="more" title="Plus" aria-label="Plus d’options"><svg viewBox="0 0 24 24"><circle cx="12" cy="5" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="12" cy="19" r="1"/></svg></button>
      </div>
    </div>`;
  }).join('');
}

const TOPIC_COLORS = ['#8b7cff', '#c4b5fd', '#6d5dfc', '#a5b4fc'];

/** Donut SVG (parts 0..1) */
function donutSvg(parts, colors, { gap = 0.8 } = {}) {
  const R = 15.915;
  let off = 0;
  return `<circle cx="21" cy="21" r="${R}" stroke="rgb(var(--ov) / 0.08)"/>` + parts.map((v, i) => {
    const pct = v * 100;
    const len = Math.max(0, pct - (parts.length > 1 ? gap : 0));
    const c = `<circle cx="21" cy="21" r="${R}" stroke="${colors[i % colors.length]}" stroke-dasharray="${len} ${100 - len}" stroke-dashoffset="${-off}"/>`;
    off += pct;
    return c;
  }).join('');
}

export function actionSources(docs) {
  return docs.map((d) => {
    const st = d.actionState || {};
    const items = extractActions(d.segments || [], { speakers: d.speakers || [], meetingTime: d.createdAt })
      .filter((x) => st[x.key] !== 'hidden')
      .map((x) => ({ ...x, done: st[x.key] === 'done', ...(d.actionWho && x.key in d.actionWho ? { who: d.actionWho[x.key] || null } : {}) }));
    return { doc: d, items };
  });
}

/** Carte « Vos insights » : sujets principaux et actions (le temps de parole, à gauche, vient de renderQuick). */
function insightsHtml(docs) {
  const now = Date.now();
  const topics = topicShares(docs.slice(0, 40));
  const week = actionSources(docs.filter((d) => d.createdAt >= now - 7 * DAY_MS));
  const prev = actionSources(docs.filter((d) => d.createdAt >= now - 14 * DAY_MS && d.createdAt < now - 7 * DAY_MS));
  const nAct = week.reduce((a, s) => a + s.items.filter((x) => x.type === 'action').length, 0);
  const nPrev = prev.reduce((a, s) => a + s.items.filter((x) => x.type === 'action').length, 0);
  const nOpen = week.reduce((a, s) => a + s.items.filter((x) => x.type === 'action' && !x.done).length, 0);
  const aDelta = nPrev > 0 ? Math.round(((nAct - nPrev) / nPrev) * 100) : null;
  return `
    <div class="ins-col">
      <h4>Sujets principaux</h4>
      ${topics.length ? `<div class="ins-topics"><svg class="mini-donut" viewBox="0 0 42 42" aria-hidden="true">${donutSvg(topics.map((t) => t.share), TOPIC_COLORS)}</svg>
        <ul class="legend">${topics.slice(0, 3).map((t, i) => `<li style="--spk:${TOPIC_COLORS[i]}"><i class="dot"></i><span>${esc(t.label)}</span><b>${Math.round(t.share * 100)} %</b></li>`).join('')}</ul></div>`
      : '<p class="dash-empty sm">Les sujets apparaissent après quelques transcriptions.</p>'}
    </div>
    <div class="ins-col">
      <h4>Actions extraites</h4>
      <div class="ins-big"><b>${nAct}</b>${aDelta != null && aDelta !== 0 ? trend(`${Math.abs(aDelta)} %`, aDelta > 0 ? 'up' : 'down') : ''}</div>
      <small class="ins-sub">ces 7 derniers jours${nAct ? ` · ${nOpen} à faire` : ''}</small>
      <button class="link-btn more-link" type="button" data-nav="actions">Voir les actions<svg viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6"/></svg></button>
    </div>`;
}

export function helloText() {
  const h = new Date().getHours();
  const name = Auth.user()?.name?.split(/[\s@]/)[0];
  return `${h >= 18 || h < 5 ? 'Bonsoir' : 'Bonjour'}${name ? ` ${name}` : ''} ! 👋`;
}

// N'écrire dans la page que ce qui a changé : au retour sur l'Accueil (données identiques), rien n'est réécrit
// ni recalculé, et l'arrivée de la page reste fluide (la pastille du menu ne « saute » plus sur iPad).
const shown = new WeakMap();
function setHtml(el, html) {
  if (!el || shown.get(el) === html) return false;
  el.innerHTML = html;
  shown.set(el, html);
  return true;
}
function setText(el, text) { if (el && el.textContent !== text) el.textContent = text; }
function setVar(el, name, value) { if (el && el.style.getPropertyValue(name) !== value) el.style.setProperty(name, value); }

/** Phrase de l'en-tête : réunion imminente, actions en retard, bilan de la semaine… (chiffres en gras, cliquables). */
let heroDocs = [];
export function renderHeroLine(docs = heroDocs) {
  heroDocs = docs;
  const el = $('#hero-sub');
  if (!el) return;
  let events = [];
  try { events = calendarEvents(); } catch { /* agenda indisponible */ }
  let { kind, parts } = heroLine({ docs, actions: collectActions(docs), events });
  if (kind === 'slogan' && cloudEngine()) parts = [SLOGAN_ONLINE];
  if (el.dataset.kind !== kind) el.dataset.kind = kind;
  const changed = setHtml(el, parts.map((p) => {
    if (typeof p === 'string') return esc(p);
    const attr = p.nav ? ` data-nav="${esc(p.nav)}"` : p.doc ? ` data-hero-doc="${esc(p.doc)}"` : p.rec ? ` data-rec-ev="${esc(p.rec)}"` : '';
    return attr ? `<button type="button" class="hero-link"${attr}>${esc(p.b)}</button>` : `<b>${esc(p.b)}</b>`;
  }).join(''));
  if (changed) fitHeroLine(true);
}

/**
 * Phrase sur une seule ligne : si elle dépasse, la taille du texte est réduite juste ce qu'il faut (12 px au minimum).
 * Mesure coûteuse (toute la page est recalculée) : refaite seulement si la phrase ou la place disponible a changé
 * (force : polices chargées, phrase réécrite).
 */
let fitted = '';
export function fitHeroLine(force = false) {
  const el = $('#hero-sub');
  if (!el || !el.offsetWidth) return;
  const key = `${el.clientWidth}|${el.innerHTML}`;
  if (!force && key === fitted) return;
  fitted = key;
  el.style.fontSize = '';
  el.classList.remove('wrap');
  if (getComputedStyle(el).whiteSpace !== 'nowrap') return;
  // Largeur réelle de la phrase (mots cliquables compris), comparée à la place disponible
  const r = document.createRange();
  r.selectNodeContents(el);
  const need = r.getBoundingClientRect().width, room = el.clientWidth;
  if (need <= room + 0.5) return;
  const base = parseFloat(getComputedStyle(el).fontSize);
  const size = Math.floor(base * (room / need) * 10) / 10;
  if (size >= 12) { el.style.fontSize = `${size}px`; return; }
  // En 12 px, dépasser un peu sa colonne est acceptable tant que la phrase finit avant le logo
  const tile = [...document.querySelectorAll('.hs-tile, .hero-art > .hero-tile')].find((t) => t.offsetWidth);
  const limit = tile ? tile.getBoundingClientRect().left - 16 - r.getBoundingClientRect().left : room;
  if (need * (12 / base) <= limit) { el.style.fontSize = '12px'; return; }
  // Sinon (iPad 1024 px, petit portable) : deux lignes plutôt que sous le logo. Si la police de secours est
  // plus large et qu'il en faudrait trois, la taille baisse un peu (13 px au minimum).
  const line = el.getBoundingClientRect().height;
  el.classList.add('wrap');
  for (let s = base; s > 13 && el.getBoundingClientRect().height > line * 2.5; s -= 0.5) el.style.fontSize = `${s - 0.5}px`;
}

let dashToken = 0;
export async function renderDashboard() {
  const t = ++dashToken;
  const docs = await myDocs();
  if (t !== dashToken) return;
  setText($('#hero-hello'), helloText());
  renderHeroLine(docs);
  setHtml($('#dash-stats'), statTiles(docs, dashStats(docs)));
  setHtml($('#dash-recent'), recentRows(docs));
  $('#dash-recent').removeAttribute('aria-busy');
  $('#dash-stats').removeAttribute('aria-busy');
  setHtml($('#dash-insights'), insightsHtml(docs));
  renderQuick(docs);
  syncAura();
  refreshAiAura(); // lignes réaffichées : l'aura retrouve le bloc où l'IA travaille
}

/**
 * L'aura de la barre de gauche tourne sans jamais s'arrêter ni repartir de zéro (toutes les pages).
 * L'en-tête de l'Accueil, lui, repart de zéro à chaque affichage : on le cale sur l'aura (impulsion, tête de lecture,
 * ondes, impact), pendant son arrivée en fondu, pour qu'il reprenne exactement là où en est l'aura.
 */
let auraRaf = 0;
export function syncAura() {
  if (auraRaf) return; // déjà prévu pour la prochaine image (retour sur l'Accueil : demandé deux fois)
  auraRaf = requestAnimationFrame(() => {
    auraRaf = 0;
    const ref = $('.side-aura .sa-run')?.getAnimations()[0];
    if (ref?.currentTime == null) return;
    const cycle = ref.effect.getTiming().duration;
    const anims = [...($('.hero')?.getAnimations({ subtree: true }) || []), ...($('.aura-link')?.getAnimations({ subtree: true }) || [])]
      .filter((a) => a.effect?.getTiming().duration === cycle);
    // Une fois les animations de l'en-tête démarrées (sinon elles prendraient du retard), on les met à l'heure de l'aura.
    // Sauf celles arrêtées entre-temps (Accueil quitté puis réaffiché : le CSS en a créé de nouvelles) : mises à l'heure,
    // elles reprendraient vie, figées, par-dessus les nouvelles (l'impulsion de l'en-tête restait bloquée, décalée).
    Promise.all(anims.map((a) => a.ready.catch(() => {}))).then(() => { const t = ref.currentTime; if (t != null) for (const a of anims) if (a.playState !== 'idle') a.currentTime = t; });
  });
}

/** « Temps de parole » (carte « Vos insights ») : temps de parole par personne sur la période choisie. */
export async function renderQuick(docs = null) {
  docs ??= await myDocs();
  const range = $('#quick-range').value;
  const from = periodStart(range);
  const list = speakerTotals(docs.filter((d) => d.createdAt >= from));
  const total = list.reduce((a, p) => a + p.seconds, 0);
  const top = list.filter((p) => !p.unknown).slice(0, 3);
  const rest = total - top.reduce((a, p) => a + p.seconds, 0);
  const rows = [...top.map((p, i) => ({ name: p.name, s: p.seconds, c: speakerColor(i) })), ...(rest > 0 ? [{ name: top.length ? 'Autres' : 'Non identifiés', s: rest, c: 'rgb(var(--ov) / 0.35)' }] : [])];
  setHtml($('#quick-donut'), total ? donutSvg(rows.map((r) => r.s / total), rows.map((r) => r.c)) : donutSvg([], []));
  setText($('#quick-total'), total ? fmtShortDur(total) : '—');
  setHtml($('#quick-legend'), total
    ? rows.map((r) => `<li style="--spk:${r.c}"><i class="dot"></i><span>${esc(r.name)}</span><b>${Math.round((r.s / total) * 100)} %</b></li>`).join('')
    : `<li class="none">${docs.length ? 'Lance « Qui parle ? » sur une réunion pour voir qui parle le plus.' : 'Rien sur cette période.'}</li>`);
}

/**
 * Forme d'onde de l'en-tête : sur un grand écran, des barres s'ajoutent pour qu'elle s'étende jusqu'aux ondes, qui
 * gardent FLOW_MIN pixels pour aller frapper les anneaux du logo. Les 52 premières barres et les 4 dernières (qui
 * s'affinent) sont celles de la page ; celles du milieu reprennent leur dessin en miroir, à d'autres rythmes.
 * Renvoie une fonction qui ajuste le nombre de barres (vrai s'il a changé).
 */
const EQ_TAIL = 4, EQ_MAX = 200, FLOW_MIN = 160;
function fitEq(hero, eq) {
  const base = [...eq.children].map((b) => ['--h', '--d', '--dl'].map((k) => b.style.getPropertyValue(k)));
  const core = base.length - EQ_TAIL; // 52
  const bar = (j, n) => {
    if (j < core) return base[j];
    if (j >= n - EQ_TAIL) return base[core + j - (n - EQ_TAIL)];
    // Hauteurs en miroir (… 51, 50 … 1, 2 … 51 …), rythmes pris ailleurs pour ne pas bouger comme leur reflet
    const r = (j - (core - 1)) % (2 * (core - 2));
    const h = base[r <= core - 2 ? core - 1 - r : r - (core - 3)][0];
    const [, d, dl] = base[(j * 17) % core];
    return [h, d, dl];
  };
  let count = base.length, width = 0;
  return () => {
    // Ne dépend que de la largeur de l'en-tête : rien à refaire au retour sur l'Accueil
    const w = hero.offsetWidth;
    if (!w || w === width) return false;
    width = w;
    const scene = hero.querySelector('.hero-scene'), txt = eq.parentElement;
    let n = base.length;
    if (scene && getComputedStyle(hero.querySelector('.hero-flow')).display !== 'none') {
      // Positions dans l'en-tête, sans les transformations (arrivée de la page en glissant). Bout des ondes (règle
      // .hero-flow de styles.css) : 282 px avant la droite de la scène, qui fait 340 px de large
      const end = scene.offsetLeft + scene.offsetWidth * (1 - 282 / 340);
      const first = txt.offsetLeft + eq.offsetLeft + eq.firstElementChild.offsetLeft;
      const step = parseFloat(getComputedStyle(eq).getPropertyValue('--step')) || 6;
      n = Math.max(base.length, Math.min(EQ_MAX, Math.floor((end - first - FLOW_MIN) / step)));
    }
    if (n === count) return false;
    count = n;
    const bars = eq.children;
    while (bars.length > n) bars[bars.length - 1].remove();
    while (bars.length < n) eq.append(document.createElement('i'));
    for (let j = core; j < n; j++) {
      const [h, d, dl] = bar(j, n), st = bars[j].style;
      st.setProperty('--i', String(j));
      st.setProperty('--h', h);
      st.setProperty('--d', d);
      st.setProperty('--dl', dl);
    }
    eq.style.setProperty('--n', String(n));
    return true;
  };
}

export function bindDashboard() {
  // Phrase de l'en-tête : lien vers une réunion, et mise à jour chaque minute (réunion qui approche…)
  document.addEventListener('click', async (e) => {
    const n = e.target.closest('.hero-link[data-nav]');
    if (n) { setView(n.dataset.nav); return; }
    const b = e.target.closest('[data-hero-doc]');
    if (!b) return;
    const d = (await myDocs()).find((x) => x.id === b.dataset.heroDoc);
    if (d) openDoc(d);
  });
  setInterval(() => { if (state.page === 'home' && document.visibilityState === 'visible') renderHeroLine(); }, 60000);
  // Économie : animations de l'en-tête en pause dès qu'il n'est plus visible (page défilée, autre vue)
  const heroEl = $('.hero');
  // (Accueil masqué par une autre page : ses animations sont déjà arrêtées par le navigateur. Le marquer « en pause »
  // obligeait, au retour, à recalculer une seconde fois toutes les animations de l'en-tête : la page arrivait en saccades.)
  if (heroEl && window.IntersectionObserver) new IntersectionObserver(([e]) => {
    if (!e.isIntersecting && !e.boundingClientRect.height) return;
    heroEl.classList.toggle('hs-off', !e.isIntersecting);
    if (e.isIntersecting) syncAura();
  }).observe(heroEl);
  // Après une pause (réduction du menu…), l'en-tête reprend calé sur l'aura
  document.addEventListener('hero-resume', syncAura);
  // Les ondes partent du bout de la forme d'onde (qui descend si la phrase passe sur deux lignes)
  const hero = $('.hero'), eq = $('.hero-eq');
  if (hero && eq && window.ResizeObserver) {
    const fitBars = fitEq(hero, eq);
    const place = () => {
      const h = hero.getBoundingClientRect();
      if (fitBars()) syncAura(); // barres ajoutées ou retirées : leur tête de lecture se recale sur l'aura
      const bars = [...eq.children].filter((b) => b.offsetWidth);
      if (!bars.length || !h.width) return;
      const e = eq.getBoundingClientRect(), last = bars.at(-1).getBoundingClientRect();
      setVar(hero, '--eq-y', `${Math.round(e.top - h.top + e.height / 2)}px`);
      setVar(hero, '--eq-x', `${Math.round(last.right - h.left + 3)}px`);
      // Filament de l'aura au repos : du bord de la barre de gauche au début du vocal, à sa hauteur ; et hauteur du
      // point de départ dans la barre, où les deux lueurs de l'aura se rejoignent (ai-aura.js l'emmène ailleurs
      // quand l'IA travaille sur un autre bloc)
      // Page qui défile (Mes projets) : le filament suit le vocal, et se rétracte dans la barre quand il sort de la page
      const main = $('.main'), sb = $('.sidebar')?.getBoundingClientRect();
      if (main && sb?.height) {
        const m = main.getBoundingClientRect(), first = bars[0].getBoundingClientRect(), v = hero.parentElement.getBoundingClientRect();
        const y = Math.min(Math.max(e.top + e.height / 2, v.top + 12), v.bottom - 12);
        auraRest({
          w: y === e.top + e.height / 2 ? Math.max(0, first.left - m.left - 3) : 0,
          top: y - m.top + main.scrollTop - 12,
          ym: ((y - sb.top) / sb.height) * 100,
        });
      }
    };
    let scrolled = 0;
    document.addEventListener('scroll', (ev) => {
      if (!scrolled && ev.target.contains?.(hero)) scrolled = requestAnimationFrame(() => { scrolled = 0; place(); });
    }, { capture: true, passive: true });
    const ro = new ResizeObserver(() => { fitHeroLine(); place(); });
    ro.observe(hero);
    ro.observe($('.hero-txt')); // la phrase change (données, taille ajustée) : le vocal monte ou descend
    // L'en-tête arrive en glissant (12 px) : on remesure une fois en place
    hero.addEventListener('animationend', (ev) => { if (ev.target === hero) place(); });
    // Passé sur un autre onglet (page-hero.js) : vocal et filaments remesurés une fois la page affichée, et ses
    // animations, reparties de zéro, recalées sur l'aura
    document.addEventListener('hero-placed', () => { requestAnimationFrame(place); syncAura(); });
    place();
    document.fonts?.ready.then(() => { fitHeroLine(true); place(); });
  }
  document.addEventListener('click', (e) => {
    const a = e.target.closest('[data-em]')?.dataset.em;
    if (a === 'record') setView('record'); // (la scène s'ouvre sur le fichier en attente, sinon sur le bouton du micro)
    if (a === 'import') { setView('record'); selectTab('file'); $('#file-input').click(); }
  });
  $('#dash-recent').addEventListener('click', async (e) => {
    const row = e.target.closest('.recent-row');
    if (!row) return;
    const act = e.target.closest('[data-act]')?.dataset.act || 'open';
    const d = (await myDocs()).find((x) => x.id === row.dataset.doc);
    if (!d) return;
    if (act === 'more') return openRecentMenu(e.target.closest('[data-act]'), d);
    openDoc(d);
    if (act === 'play' && d.audioId) {
      const t0 = Date.now();
      const tick = () => {
        if (state.audio?.audioId === d.audioId && player?.loaded) player.audio.play().catch(() => {});
        else if (Date.now() - t0 < 8000) setTimeout(tick, 150);
      };
      tick();
    }
  });
  $('#dash-recent').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.classList.contains('recent-row')) e.target.click(); });
  $('#quick-range').onchange = () => renderQuick();
  $('#chat-form').addEventListener('submit', (e) => {
    e.preventDefault();
    if (asstBusy) return asstAbort?.();
    const q = $('#chat-input').value;
    $('#chat-input').value = '';
    autosize($('#chat-input'));
    askAssistant(q);
  });
  // Entrée : envoyer ; Maj + Entrée : aller à la ligne ; Échap : arrêter la réponse en cours
  $('#chat-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('#chat-form').requestSubmit(); }
    else if (e.key === 'Escape' && asstBusy) asstAbort?.();
  });
  $('#chat-input').addEventListener('input', (e) => autosize(e.target));
  $('#chat-new').addEventListener('click', newConversation);
  $('#chat').addEventListener('click', async (e) => {
    const s = e.target.closest('[data-q]');
    if (s) return s.dataset.onDoc ? askOnDoc(s.dataset.onDoc, s.dataset.q) : askAssistant(s.dataset.q);
    if (e.target.closest('[data-claude]')) return askClaudeAbout(lastQuestion);
    const c = e.target.closest('[data-copy]');
    if (c) return copyAnswer(c);
    const o = e.target.closest('[data-open]');
    if (!o) return;
    const d = (await myDocs()).find((x) => x.id === o.dataset.open);
    if (!d) return;
    openDoc(d);
    const i = Number(o.dataset.i);
    requestAnimationFrame(() => {
      const row = $$('#transcript .segment')[i];
      row?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      row?.classList.add('flash');
      setTimeout(() => row?.classList.remove('flash'), 1300);
    });
  });
  $$('#an-range [data-range]').forEach((b) => (b.onclick = () => {
    $$('#an-range [data-range]').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
    renderAnalytics();
  }));
  $('#an-actions').addEventListener('click', async (e) => {
    const o = e.target.closest('[data-open]');
    if (!o) return;
    const d = (await myDocs()).find((x) => x.id === o.dataset.open);
    if (d) { openDoc(d); if (state.page === 'doc') showPassage(segmentIndexAt(Number(o.dataset.t))); } // (au passage où l'action a été dite)
  });
  $('#models-page').addEventListener('click', (e) => {
    const b = e.target.closest('[data-use]');
    if (!b) return;
    if (b.dataset.use.startsWith('cloud:')) {
      const p = b.dataset.use.slice(6);
      if (!cloudKey(p)) return showModel(`cloud:${p}`, { key: true }); // la clé d'abord, dans la carte
      setCloudEngine(p);
      renderModels();
      toast(`${ASR_CLOUD[p].label} choisi : les prochaines transcriptions se feront en ligne.`, 'ok', 3500);
      return;
    }
    const r = $(`#models input[value="${b.dataset.use}"]`);
    if (!r || r.disabled) return;
    r.checked = true;
    r.dispatchEvent(new Event('change', { bubbles: true }));
    store.set('model.manual', '1');
    renderAutoInfo();
    renderModelsPage();
    toast(`Modèle « ${modelById(b.dataset.use).label} » choisi pour les prochaines transcriptions.`, 'ok', 3500);
  });
  $$('.dash-close').forEach((b) => (b.onclick = () => toggleSheet(false)));
  // Ctrl + K : recherche
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); $('#hist-search').focus(); }
  });
  renderChat();
  bindConvs();
  bindAssistantSize();
  bindAssistantSettings();
  bindPerso();
  bindScope();
  initSpaces();
}

function openRecentMenu(btn, d) {
  $('#recent-pop')?.remove();
  const pop = document.createElement('div');
  pop.id = 'recent-pop';
  pop.className = 'recent-pop';
  pop.innerHTML = `<button type="button" data-m="open">Ouvrir</button><button type="button" data-m="claude">${CLAUDE_ICON}Résumer avec une IA</button><button type="button" data-m="ask">Interroger l’assistant</button><button type="button" data-m="photo">${d.photo ? 'Changer la photo' : 'Ajouter une photo'}</button>${d.photo ? '<button type="button" data-m="nophoto">Retirer la photo</button>' : ''}`;
  document.body.appendChild(pop);
  const r = btn.getBoundingClientRect();
  pop.style.top = `${Math.min(innerHeight - 140, r.bottom + 6)}px`;
  pop.style.left = `${Math.max(12, r.right - 210)}px`;
  const close = (e) => { if (!pop.contains(e.target)) { pop.remove(); document.removeEventListener('pointerdown', close, true); } };
  setTimeout(() => document.addEventListener('pointerdown', close, true));
  pop.onclick = (e) => {
    const m = e.target.closest('[data-m]')?.dataset.m;
    if (!m) return;
    pop.remove();
    if (m === 'photo' || m === 'nophoto') return editDocPhoto(d, btn, m);
    if (m === 'ask') {
      setScope({ type: 'doc', id: d.id, label: d.title });
      if (matchMedia('(max-width: 760px)').matches) toggleSheet(true);
      return;
    }
    openDoc(d);
    if (m === 'claude') setTimeout(() => sendToClaude(), 50);
  };
}

// ---------- Page Analyses ----------
export async function renderAnalytics() {
  const docs = await myDocs();
  const range = $('#an-range [aria-selected="true"]')?.dataset.range || 'month';
  const sel = docs.filter((d) => d.createdAt >= periodStart(range));
  const secs = sel.reduce((a, d) => a + (d.durationS || 0), 0);
  const src = actionSources(sel);
  const acts = src.flatMap((s) => s.items.filter((x) => x.type === 'action').map((x) => ({ ...x, doc: s.doc })));
  const decs = src.reduce((a, s) => a + s.items.filter((x) => x.type === 'decision').length, 0);
  const open = acts.filter((x) => !x.done);
  $('#an-stats').innerHTML = [
    statTile('t-violet', STAT_ICONS.docs, String(sel.length), sel.length > 1 ? 'Transcriptions' : 'Transcription'),
    statTile('t-blue', STAT_ICONS.time, secs ? fmtHours(secs) : '0 h', 'Audio traité'),
    statTile('t-indigo', STAT_ICONS.check, `${acts.length - open.length}/${acts.length}`, 'Actions faites'),
    statTile('t-amber', STAT_ICONS.star, String(decs), decs > 1 ? 'Décisions' : 'Décision'),
  ].join('');
  // Semaines
  const weeks = weeklyMinutes(docs, 8);
  const wmax = Math.max(...weeks.map((w) => w.minutes), 1);
  $('#an-weeks').innerHTML = weeks.map((w) => `<div class="an-bar" title="${w.count} transcription${w.count > 1 ? 's' : ''} · ${fmtShortDur(w.minutes * 60)}"><span style="height:${Math.max(2, (w.minutes / wmax) * 100)}%"></span><small>${new Date(w.week).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}</small><b>${w.minutes ? fmtShortDur(w.minutes * 60) : ''}</b></div>`).join('');
  // Intervenants
  const sp = speakerTotals(sel);
  const stot = sp.reduce((a, p) => a + p.seconds, 0) || 1;
  $('#an-speakers').innerHTML = sp.length
    ? `<ul class="an-list">${sp.slice(0, 8).map((p, i) => `<li style="--spk:${p.unknown ? 'rgb(var(--ov) / 0.35)' : speakerColor(i)}"><span><i class="dot"></i>${esc(p.name)}</span><div class="bar-in"><i style="width:${Math.round((p.seconds / stot) * 100)}%"></i></div><b>${fmtShortDur(p.seconds)}</b></li>`).join('')}</ul>`
    : '<p class="dash-empty">Pas encore d’intervenants reconnus sur cette période.</p>';
  // Sujets
  const tp = topicShares(sel);
  $('#an-topics').innerHTML = tp.length
    ? `<div class="ins-topics big"><svg class="mini-donut" viewBox="0 0 42 42" aria-hidden="true">${donutSvg(tp.map((t) => t.share), TOPIC_COLORS)}</svg><ul class="legend">${tp.map((t, i) => `<li style="--spk:${TOPIC_COLORS[i]}"><i class="dot"></i><span>${esc(t.label)}</span><b>${Math.round(t.share * 100)} %</b></li>`).join('')}</ul></div><p class="an-note">D’après les mots-clés entendus (BIM, technique, organisation, chantier).</p>`
    : '<p class="dash-empty">Pas assez de texte sur cette période.</p>';
  // Actions en cours
  $('#an-actions-sum').textContent = acts.length ? `${open.length} à faire sur ${acts.length}` : '';
  $('#an-actions').innerHTML = open.length
    ? `<ul class="an-acts">${open.slice(0, 30).map((x) => `<li><button type="button" data-open="${esc(x.doc.id)}" data-t="${x.start ?? ''}"><span class="a-txt">${esc(x.text)}</span><span class="a-meta">${x.who ? `<i class="act-who"><i class="dot"></i>${esc(x.who)}</i>` : ''}${x.date ? `<i class="act-due">${esc(x.date.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' }))}</i>` : ''}<small>${esc(x.doc.title)} · ${relDay(x.doc.createdAt)}</small></span></button></li>`).join('')}</ul>`
    : `<p class="dash-empty">${acts.length ? 'Tout est fait sur cette période. 👏' : 'Aucune action repérée sur cette période.'}</p>`;
}
