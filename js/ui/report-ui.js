// Compte rendu Word (.docx) de la réunion ouverte, après une fenêtre d'options. (Le PDF de la transcription a son
// onglet : pdf-tab.js.)

import { Folders } from '../cloud.js';
import { download, safeFilename } from '../exporters.js';
import { loadPerso } from '../perso.js';
import { DEFAULT_ACCENT, DOCX_URL, buildReport, reportDocx } from '../report.js';
import { $, lsGet, lsSet, state, toast } from './core.js';
import { shownSegments } from './doc.js';
import { docActions } from './doc-tabs.js';

const KEY = 'transcripteur.report';
const OPTIONS = [
  ['summary', 'Résumé', 'le résumé gardé avec cette réunion'],
  ['actions', 'Décisions et actions', 'relevé de l’onglet Actions (qui, quoi, pour quand)'],
  ['transcript', 'Transcription en annexe', 'tout le texte, avec les intervenants'],
  ['timestamps', 'Heures dans la transcription', 'repères 00:12:30 devant chaque intervention'],
];
const loadOpts = () => { try { return { summary: true, actions: true, transcript: true, timestamps: false, ...JSON.parse(lsGet(KEY, '{}')) }; } catch { return {}; } };
const accent = () => loadPerso().accent || DEFAULT_ACCENT;

/** Contenu du compte rendu de la réunion ouverte. */
function currentReport(include) {
  const d = state.doc;
  return buildReport(d, { segments: shownSegments(), actions: docActions(d), folder: Folders.get(d.folderId)?.name || '', include });
}

let docxLib = null;
async function makeDocx(include) {
  docxLib ??= await import(DOCX_URL);
  const r = currentReport(include);
  const blob = await reportDocx(r, docxLib, { accent: accent() });
  download(`${safeFilename(`Compte rendu ${r.title}`)}.docx`, blob, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
}

/** Fenêtre d'options, puis le fichier Word. */
export function openReport() {
  const d = state.doc;
  if (!d || !state.segments.length) return;
  const opts = loadOpts();
  const hasSummary = !!d.summary?.trim();
  const m = document.createElement('div');
  m.className = 'modal';
  m.innerHTML = `<div class="modal-box report-box" role="dialog" aria-modal="true" aria-labelledby="rep-h">
    <h3 id="rep-h">Compte rendu Word</h3>
    <p>Un document propre à envoyer après la réunion, fabriqué sur ton appareil.</p>
    <div class="rep-opts">${OPTIONS.filter(([k]) => k !== 'summary' || hasSummary).map(([k, label, sub]) =>
      `<label class="rep-opt"><input type="checkbox" data-opt="${k}"${opts[k] ? ' checked' : ''} /><span><b>${label}</b><small>${sub}</small></span></label>`).join('')}</div>
    <div class="modal-actions"><button class="btn" type="button" data-x>Annuler</button><button class="btn primary" type="button" data-fmt="docx">Télécharger (.docx)</button></div>
  </div>`;
  const close = () => m.remove();
  const read = () => Object.fromEntries(OPTIONS.map(([k]) => [k, !!m.querySelector(`[data-opt="${k}"]`)?.checked]));
  const sync = () => { m.querySelector('[data-opt="timestamps"]').disabled = !m.querySelector('[data-opt="transcript"]').checked; };
  m.addEventListener('change', sync);
  m.addEventListener('click', async (e) => {
    if (e.target === m || e.target.closest('[data-x]')) return close();
    const b = e.target.closest('[data-fmt]');
    if (!b) return;
    const include = read();
    if (!hasSummary) include.summary = opts.summary; // garder le choix pour la prochaine fois
    lsSet(KEY, JSON.stringify(include));
    if (!hasSummary) include.summary = false;
    b.disabled = true;
    b.textContent = 'Préparation…';
    try {
      await makeDocx(include);
      close();
      toast('Compte rendu Word téléchargé.', 'ok', 3000);
    } catch (err) {
      console.warn(err);
      b.disabled = false;
      b.textContent = 'Télécharger (.docx)';
      toast(/fetch|import|network/i.test(String(err?.message || err)) ? 'Impossible de charger l’outil Word (connexion ?). L’onglet PDF fonctionne sans connexion.' : `Le compte rendu Word n’a pas pu être créé : ${err?.message || err}`, 'err', 6000);
    }
  });
  m.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  document.body.append(m);
  sync();
  m.querySelector('[data-fmt="docx"]').focus();
}

export function bindReport() {
  $('#btn-report')?.addEventListener('click', openReport);
}
