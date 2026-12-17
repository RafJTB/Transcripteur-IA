// Onglet PDF d'une réunion : le PDF de la transcription, refait chaque fois que l'onglet s'affiche (il suit les
// corrections, les noms des personnes, le titre), l'aperçu de ses pages, et le bouton pour le télécharger.
// Tout est fait sur l'appareil (js/pdf.js) : rien n'est envoyé.

import { Folders } from '../cloud.js';
import { download, safeFilename } from '../exporters.js';
import { layoutTranscript, pageSvg, pdfBytes, toTurns } from '../pdf.js';
import { speakerColor } from '../speakers.js';
import { $, state, toast } from './core.js';
import { durLabel, shownSegments } from './doc.js';
import { speakerNames } from './speakers.js';

const docTitle = () => $('#result-title').value.trim() || state.doc?.title || 'Transcription';

/** « Mercredi 17 décembre 2026, 14:51 » */
function dateText(t) {
  const d = new Date(t || Date.now());
  const day = d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  return `${day[0].toUpperCase()}${day.slice(1)}, ${d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`;
}

/** Mise en page du PDF de la réunion ouverte (le texte affiché : original, traduction ou les deux). */
export function pdfLayout() {
  const d = state.doc;
  const names = speakerNames();
  const people = names ? names.map((name, i) => ({ name, color: speakerColor(i) })) : null;
  const segs = shownSegments().map((s) => ({ ...s, text: String(s.text ?? '').replace(/\n→ /g, ' — ') }));
  const title = docTitle();
  const info = [
    ['Date', dateText(d?.createdAt)],
    ['Durée', d?.durationS ? durLabel(d.durationS) : ''],
    ['Participants', names ? names.join(', ') : ''],
    ['Dossier', Folders.get(d?.folderId)?.name || ''],
  ];
  return { title, ...layoutTranscript({ title, info, turns: toTurns(segs, people), timestamps: $('#toggle-ts').checked }) };
}

const pdfShown = () => state.page === 'doc' && state.dtab === 'pdf';
let timer = 0;

/** Redessine l'aperçu, si l'onglet PDF est affiché (tout de suite, ou après une courte pause pendant la saisie). */
export function renderPdf({ wait = 0 } = {}) {
  clearTimeout(timer);
  if (!pdfShown()) return;
  if (wait) { timer = setTimeout(() => renderPdf(), wait); return; }
  const box = $('#pdf-pages');
  if (!state.segments.length) {
    box.replaceChildren();
    $('#pdf-state').textContent = 'Le PDF se fera dès qu’il y aura du texte.';
    $('#pdf-state').classList.remove('ok');
    return;
  }
  const { pages, lost, title } = pdfLayout();
  const n = pages.length;
  box.innerHTML = pages.map((p, i) => `<div class="pdf-page">${pageSvg(p, `Page ${i + 1} sur ${n} du PDF`)}</div>`).join('');
  const busy = state.doc?.status === 'running' || state.doc?.status === 'live';
  $('#pdf-state').textContent = `${busy ? 'Transcription en cours' : 'PDF prêt'} · ${n} page${n > 1 ? 's' : ''}`
    + (lost ? ` · ${lost} caractère${lost > 1 ? 's' : ''} d’un autre alphabet remplacé${lost > 1 ? 's' : ''} par « ? »` : '');
  $('#pdf-state').classList.toggle('ok', !busy);
  $('#pdf-state').title = title;
}

/** Télécharge le PDF de la réunion ouverte. */
export function downloadPdf() {
  if (!state.segments.length) return;
  const { pages, title } = pdfLayout();
  download(`${safeFilename(title)}.pdf`, pdfBytes(pages, { title, date: new Date(state.doc?.createdAt || Date.now()) }), 'application/pdf');
  toast('PDF téléchargé.', 'ok', 2500);
}

export function bindPdfTab() {
  $('#pdf-dl').addEventListener('click', downloadPdf);
  // Ce qui change le PDF alors que l'onglet est affiché : le titre, les heures (menu « … »), le dossier (account.js)
  $('#result-title').addEventListener('input', () => renderPdf({ wait: 300 }));
  $('#toggle-ts').addEventListener('change', () => renderPdf());
  // Menu « Autres formats » : se referme après un choix, ou en cliquant ailleurs
  const more = $('#pdf-more');
  more.addEventListener('click', (e) => { if (e.target.closest('.menu-list button')) more.open = false; });
  document.addEventListener('pointerdown', (e) => { if (!e.target.closest('#pdf-more')) more.open = false; });
}
