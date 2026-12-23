// Page Analyses : bascule « Mes réunions / Les IA », et duel entre deux IA, test par test (chiffres : js/benchmarks.js).

import { $, $$, aiMark, lsGet, lsSet } from './core.js';
import { heroText } from './page-hero.js';
import { LOCAL, ONLINE, ONLINE_URL, SILENCES, TESTS, UNTESTED, ai, duel } from '../benchmarks.js';
import { ASR_CLOUD } from '../cloud-asr.js';

const KEY = 'transcripteur.analyses';
const HERO = { meet: 'Ton temps en réunion : combien, avec qui, sur quoi.', ai: 'La fiabilité de chaque IA, test par test.' };
const ico = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const ICONS = {
  read: ico('<path d="M4 5.5C6.5 4 9.5 4 12 6c2.5-2 5.5-2 8-.5V19c-2.5-1.5-5.5-1.5-8 .5-2.5-2-5.5-2-8-.5zM12 6v13.5"/>'),
  meet: ico('<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><circle cx="17" cy="9" r="2.5"/><path d="M16 14.2a5 5 0 0 1 5.5 5.8"/>'),
  far: ico('<rect x="3" y="4" width="6" height="10" rx="3"/><path d="M6 17v3M14 8a6 6 0 0 1 0 8M18 5a11 11 0 0 1 0 14"/>'),
  name: ico('<rect x="3" y="5" width="18" height="14" rx="3"/><circle cx="8.5" cy="11" r="2"/><path d="M5.5 16a3 3 0 0 1 6 0M14.5 10h3.5M14.5 14h3.5"/>'),
  mute: ico('<path d="M5 9.5v5h3.5L13 18V6L8.5 9.5zM17 10l4 4M21 10l-4 4"/>'),
};
const pct = (x) => `${String(x).replace('.', ',')} %`;
const plural = (n, w) => `${n} ${w}${n > 1 ? 's' : ''}`;

let pair = ['cohere-max', 'turbo'];
let side = 1; // côté du duel que le prochain choix remplace
let open = null; // test dont l'explication est ouverte

/** Écrit une fois ; ensuite seules les valeurs changent, pour que les barres glissent au lieu d'être refaites. */
function build() {
  const row = (id, label) => `<li data-test="${id}"><button type="button" class="duel-row" aria-expanded="false" aria-controls="duel-m-${id}">
      <b class="duel-v"></b><span class="duel-bar a"><i></i></span>
      <span class="duel-t">${ICONS[id]}<span>${label}</span><small>à égalité</small></span>
      <span class="duel-bar b"><i></i></span><b class="duel-v"></b></button>
    <p class="duel-more" id="duel-m-${id}" hidden></p></li>`;
  const sideBtn = (s) => `<button type="button" class="duel-side ${s ? 'b' : 'a'}" data-side="${s}"><span class="duel-logo"></span><b></b><small></small></button>`;
  $('#duel').innerHTML = `<div class="duel-vs">${sideBtn(0)}<div class="duel-score" aria-hidden="true"><b></b><span>VS</span><b></b></div>${sideBtn(1)}</div>
    <p class="sr-only" id="duel-say" aria-live="polite"></p>
    <ul class="duel-rows">${TESTS.map((t) => row(t.id, t.label)).join('')}${row('mute', 'Silences')}</ul>`;
  $('#duel-pick').innerHTML = LOCAL.map((m) => `<button type="button" data-ai="${m.id}"><span class="duel-logo">${aiMark(m.logo)}</span><b>${m.name}</b></button>`).join('')
    + UNTESTED.map((m) => `<button type="button" disabled><span class="duel-logo">${aiMark(m.logo)}</span><span><b>${m.name}</b><small>Pas encore testé</small></span></button>`).join('');
  $('#duel-web').innerHTML = ONLINE.map((o) => `<li><span class="duel-logo">${aiMark(o.id)}</span><b>${pct(o.score)}</b><small>${ASR_CLOUD[o.id].label}</small></li>`).join('');
  $('#duel-src').href = ONLINE_URL;
}

function moreText(id, r) {
  if (id === 'mute') return `${SILENCES} extraits où personne ne parle : l’IA ne doit rien écrire. Trop peu d’extraits pour compter dans le score. IA testées seules, sans les protections de l’appli.`;
  const gap = Math.round(Math.abs(r.v[0] - r.v[1]) * 10) / 10;
  return `${r.about} ${r.win === null ? 'Écart trop petit pour les départager.' : `Écart : ${String(gap).replace('.', ',')} ${gap >= 2 ? 'points' : 'point'}.`}`;
}

function render() {
  if (!$('#duel').firstChild) build();
  const [a, b] = pair.map(ai);
  const { rows, score } = duel(...pair);
  $$('#duel .duel-side').forEach((el, s) => {
    const m = [a, b][s];
    el.setAttribute('aria-pressed', String(s === side));
    el.setAttribute('aria-label', `${m.name}, ${s ? 'à droite' : 'à gauche'} : changer cette IA`);
    if (el.dataset.ai === m.id) return;
    el.dataset.ai = m.id;
    el.querySelector('.duel-logo').innerHTML = aiMark(m.logo);
    el.querySelector('b').textContent = m.name;
    el.querySelector('small').textContent = m.sub;
  });
  $$('#duel .duel-score b').forEach((el, s) => { el.textContent = String(score[s]); });
  const ties = rows.length - score[0] - score[1];
  $('#duel-say').textContent = `${a.name} gagne ${plural(score[0], 'test')}, ${b.name} ${plural(score[1], 'test')}${ties ? `, ${plural(ties, 'égalité')}` : ''}.`;
  $$('#duel [data-test]').forEach((li) => {
    const id = li.dataset.test;
    const r = rows.find((x) => x.id === id);
    const vals = li.querySelectorAll('.duel-v');
    if (r) {
      li.dataset.win = r.win === null ? 'tie' : String(r.win);
      li.querySelectorAll('.duel-bar').forEach((bar, s) => bar.style.setProperty('--v', r.v[s]));
      vals.forEach((el, s) => { el.textContent = pct(r.v[s]); });
    } else vals.forEach((el, s) => { const n = [a, b][s].invented; el.textContent = n ? `${plural(n, 'phrase')} inventée${n > 1 ? 's' : ''}` : 'Rien inventé'; });
    li.querySelector('button').setAttribute('aria-expanded', String(open === id));
    const more = li.querySelector('.duel-more');
    more.hidden = open !== id;
    more.textContent = moreText(id, r);
  });
  $$('#duel-pick [data-ai]').forEach((el) => {
    const s = pair.indexOf(el.dataset.ai);
    el.classList.toggle('a', s === 0);
    el.classList.toggle('b', s === 1);
    el.setAttribute('aria-pressed', String(s >= 0));
  });
  $('#duel-tip').textContent = `Touche une IA pour la mettre à la place de ${[a, b][side].name}.`;
}

/** Met une IA du côté choisi ; si elle est déjà en face, les deux échangent leur place. */
function pick(id) {
  if (pair[side] === id) return;
  if (pair[1 - side] === id) pair[1 - side] = pair[side];
  pair[side] = id;
  render();
}

function show(view) {
  $$('#an-view [data-an]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.an === view)));
  $$('.view[data-page="analytics"] [data-an-for]').forEach((el) => { el.hidden = el.dataset.anFor !== view; });
  heroText('analytics', { sub: HERO[view] });
  if (view === 'ai') render();
}

export function bindDuel() {
  $('#an-view').addEventListener('click', (e) => {
    const b = e.target.closest('[data-an]');
    if (!b) return;
    lsSet(KEY, b.dataset.an);
    show(b.dataset.an);
  });
  $('#duel').addEventListener('click', (e) => {
    const s = e.target.closest('[data-side]');
    if (s) { side = Number(s.dataset.side); return render(); }
    const id = e.target.closest('.duel-row')?.parentElement.dataset.test;
    if (id) { open = open === id ? null : id; render(); }
  });
  $('#duel-pick').addEventListener('click', (e) => {
    const b = e.target.closest('[data-ai]');
    if (b) pick(b.dataset.ai);
  });
  show(lsGet(KEY, 'meet') === 'ai' ? 'ai' : 'meet');
}
