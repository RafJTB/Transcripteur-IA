// Fiche « Comparer » : tous les moteurs de transcription côte à côte, avec des informations vérifiées
// ou calculées par l'appli (prix pour ce fichier, prix à l'heure, lexique, à qui part l'audio).
// Ouverte depuis « Transcrire avec » ou la page Modèles ; « Choisir » fait la même chose que la liste.

import { $, AI_LOGO, esc, fmtShortDur, modelById, state, toast } from './core.js';
import { ASR_CLOUD, ASR_IDS, costFor, fmtRate } from '../cloud-asr.js';
import { cloudEngine, cloudKey, lexiconTerms, priceFor } from './cloud-engine.js';
import { setModelsTab } from './pages.js';

const LOCAL_C = '139 92 246';
let origin = 'pick'; // d'où la fiche a été ouverte : « Transcrire avec » (pick) ou page Modèles (models)
let opener = null;

const logo = (p) => `<span class="cmp-logo${p === 'gemini' ? ' fill' : ''}" style="--c:${p === 'local' ? LOCAL_C : ASR_CLOUD[p].color}" aria-hidden="true">${AI_LOGO[p]}</span>`;

function action(p, label) {
  const cur = p === 'local' ? !cloudEngine() : cloudEngine() === p;
  if (cur) return '<span class="cmp-cur">Choisi <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 5 5 9-10"/></svg></span>';
  const add = p !== 'local' && !cloudKey(p);
  return `<button class="cmp-use" type="button" data-cmp="${p}">${add ? 'Ajouter la clé' : 'Choisir'}<span class="sr-only"> ${label}</span></button>`;
}

function render() {
  const d = state.audio?.durationS || 0;
  const vocab = lexiconTerms().length;
  const m = modelById(state.modelId);
  // Le moins cher en ligne (pour ce fichier, ou à l'heure), lexique compris
  const cost = (p) => costFor(p, d || 3600, { vocab });
  const cheapest = ASR_IDS.slice().sort((a, b) => cost(a) - cost(b))[0];
  const file = d ? `<th scope="col">Pour ce fichier</th>` : '';
  const rows = [
    `<tr><th scope="row"><span class="cmp-nm">${logo('local')}<span><b>Sur ton PC</b><small>${esc(m?.label || '')} · ${esc((m?.name || '').replace(/^Whisper /, ''))}</small></span></span></th>
      ${d ? '<td><span class="cmp-big free">Gratuit</span></td><td class="cmp-sub">—</td>' : '<td><span class="cmp-big free">Gratuit</span></td>'}
      <td><span class="cmp-lx"><span>Corrigé après</span><small>remplacements du lexique</small></span></td>
      <td><span class="cmp-chip ok">Reste sur ton PC</span></td>
      <td class="cmp-act">${action('local', 'Sur ton PC')}</td></tr>`,
    ...ASR_IDS.map((p) => {
      const c = ASR_CLOUD[p];
      const [kind, lex, lexSub] = c.lex;
      const best = p === cheapest ? ' <span class="cmp-chip ac">Le moins cher</span>' : '';
      const price = d
        ? `<td><span class="cmp-big">${priceFor(p, d)}</span>${best}</td><td class="cmp-sub">${fmtRate(p).replace(' / h', '')}</td>`
        : `<td><span class="cmp-big">${fmtRate(p).replace(' / h', '')}</span>${best}</td>`;
      return `<tr class="${cloudEngine() === p ? 'on' : ''}"><th scope="row"><span class="cmp-nm">${logo(p)}<span><b>${c.label}</b><small>${c.sub}</small></span></span></th>
        ${price}
        <td><span class="cmp-lx"><span class="${kind}">${lex}</span><small>${lexSub}</small></span></td>
        <td>${c.company} · ${c.country}${c.erased ? ' <span class="cmp-chip">Effacé après</span>' : ''}</td>
        <td class="cmp-act">${action(p, c.label)}</td></tr>`;
    }),
  ];
  if (!cloudEngine()) rows[0] = rows[0].replace('<tr>', '<tr class="on">');
  const name = String(state.audio?.name || '').replace(/\.[a-z0-9]{2,4}$/i, '');
  $('#cmp-lead').textContent = d
    ? `Pour « ${name} » (${fmtShortDur(d)}). Prix publics de décembre 2026, payés au service avec ta clé.`
    : 'Prix publics de décembre 2026 pour 1 heure d’audio, payés au service avec ta clé.';
  $('#cmp-body').innerHTML = `<table class="cmp-tab${d ? '' : ' no-file'}">
    <thead><tr><th scope="col">Moteur</th>${file}<th scope="col">Pour 1 h</th><th scope="col">Ton lexique</th><th scope="col">Audio envoyé à</th><th scope="col"><span class="sr-only">Choix</span></th></tr></thead>
    <tbody>${rows.join('')}</tbody></table>`;
}

export function openCompare(from = 'pick') {
  origin = from;
  opener = document.activeElement;
  render();
  $('#cmp').hidden = false;
  $('#cmp-close').focus();
}

export function closeCompare() {
  if ($('#cmp').hidden) return;
  $('#cmp').hidden = true;
  if (opener?.isConnected) opener.focus();
  opener = null;
}

/** Même effet qu'un clic dans la liste « Transcrire avec » (clé demandée au bon endroit si besoin). */
function choose(p) {
  const v = p === 'local' ? state.modelId : `cloud:${p}`;
  const noKey = p !== 'local' && !cloudKey(p);
  closeCompare();
  if (noKey && origin === 'models') return setModelsTab('cloud', { key: p });
  if (noKey) $('#model-pick').open = true;
  const r = $(`#models input[value="${v}"]`);
  if (!r || r.disabled) return;
  r.checked = true;
  r.dispatchEvent(new Event('change', { bubbles: true }));
  if (noKey) return;
  if (state.page === 'models') setModelsTab(p === 'local' ? 'local' : 'cloud');
  toast(p === 'local' ? 'Transcription sur ton PC : rien n’est envoyé.' : `${ASR_CLOUD[p].label} choisi : les prochaines transcriptions se feront en ligne.`, 'ok', 3500);
}

export function bindCompare() {
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-compare]');
    if (b) { e.preventDefault(); openCompare(b.closest('#models') ? 'pick' : 'models'); }
  });
  $('#cmp').addEventListener('click', (e) => {
    if (e.target === $('#cmp') || e.target.closest('#cmp-close')) return closeCompare();
    const u = e.target.closest('[data-cmp]');
    if (u) choose(u.dataset.cmp);
  });
}
