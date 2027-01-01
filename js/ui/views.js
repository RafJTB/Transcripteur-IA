// Navigation entre les pages et les onglets.

import { refreshAiAura } from './ai-aura.js';
import { $, $$, isPhone, state } from './core.js';
import { stopClipIn } from './clips.js';
import { renderDashboard } from './dashboard.js';
import { renderDuel } from './duel.js';
import { renderInsights } from './doc-tabs.js';
import { refreshHello } from './assistant.js';
import { renderHistory } from './history.js';
import { renderModelsPage, renderPerso } from './pages.js';
import { placeHero } from './page-hero.js';
import { renderPdf } from './pdf-tab.js';
import { freshSource, monitor, player, recorder } from './recording.js';
import { onlyInSpace } from '../spaces.js';
import { renderSpaces } from './spaces.js';
import { stopSpaceAudio } from './space-audio.js';
import { renderCalendar, renderNext } from './calendar-ui.js';
import { renderSettings } from './settings-ui.js';
import { renderActionBoard } from './actions-board.js';
import { renderNews } from './news.js';

// ======================================================================
// Interface v3 : vues, onglets du document, panneau d'analyse
// ======================================================================
const PAGE_OF = { home: 'home', record: 'record', doc: 'doc', projects: 'history', history: 'history', settings: 'settings', analytics: 'analytics', models: 'models', help: 'help', custom: 'custom', spaces: 'spaces', calendar: 'calendar', actions: 'actions', news: 'news' };

/** Affiche une vue (accueil, document, projets / historique, paramètres). */
/** Téléphone : le panneau de droite (l'Assistant) s'ouvre en plein écran. */
export function toggleSheet(open = !document.body.classList.contains('sheet-open')) {
  document.body.classList.toggle('sheet-open', open);
  $('#nav [data-nav="panel"]').classList.toggle('active', open);
  if (open) {
    $$('#nav [data-nav]').forEach((b) => b.dataset.nav !== 'panel' && b.classList.remove('active'));
    requestAnimationFrame(() => monitor?.draw());
  } else setView(state.page === 'history' ? 'projects' : state.page);
}

const phone = matchMedia('(max-width: 760px)');
/**
 * Le menu allume la page ouverte, ou sa page parente : une réunion → Mes projets (Espaces partagés, si elle l'est) ; Nouvelle transcription → le bouton
 * « Transcrire » ; sur téléphone, une page absente de la barre du bas (Actions, Calendrier…) → Paramètres, d'où on l'ouvre.
 */
function markNav(page = state.page) {
  let key = page === 'doc' && onlyInSpace(state.doc) ? 'spaces' : page === 'doc' || page === 'history' ? 'projects' : page === 'record' ? null : page;
  const btn = key && $(`#nav [data-nav="${key}"]`);
  if (key && phone.matches && (!btn || !btn.getClientRects().length)) key = 'settings';
  $$('#nav [data-nav]').forEach((b) => {
    const on = b.dataset.nav === key;
    b.classList.toggle('active', on);
    if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  const rec = $('#nav-rec');
  rec?.classList.toggle('active', page === 'record');
  if (page === 'record') rec?.setAttribute('aria-current', 'page'); else rec?.removeAttribute('aria-current');
}
// Passage ordinateur ↔ téléphone (fenêtre redimensionnée, tablette tournée) : la page parente peut changer
phone.addEventListener('change', () => { if (!document.body.classList.contains('sheet-open')) markNav(); });

export function setView(name) {
  if (isPhone()) name = 'record'; // un seul écran : rien d'autre à ouvrir
  // « Historique » a rejoint Mes projets (même liste, plus les dossiers) : tous les projets
  if (name === 'history') { name = 'projects'; state.folder = 'all'; }
  if (document.body.classList.contains('sheet-open')) { document.body.classList.remove('sheet-open'); $('#nav [data-nav="panel"]')?.classList.remove('active'); }
  const page = PAGE_OF[name] || 'home';
  if (page === 'record' && state.page !== 'record') freshSource();
  state.page = page;
  document.body.dataset.page = page;
  placeHero(page, name); // en-tête « Bonjour » : en tête de l'onglet s'il est marqué data-hero, sinon sur l'Accueil
  $$('.view').forEach((v) => v.classList.toggle('active', v.dataset.page === page));
  markNav(page);
  if (page === 'history') renderHistory();
  if (page === 'home') { renderDashboard(); renderNext(); }
  else stopClipIn($('.view-dash')); // réunion écoutée depuis le tableau de bord
  if (page === 'analytics') renderDuel();
  if (page === 'models') renderModelsPage();
  if (page === 'custom') renderPerso();
  if (page === 'spaces') renderSpaces(); else stopSpaceAudio();
  if (page === 'calendar') renderCalendar();
  if (page === 'settings') renderSettings();
  if (page === 'actions') renderActionBoard({ deal: true });
  if (page === 'news') renderNews();
  if (page === 'record') requestAnimationFrame(() => monitor?.draw());
  if (page === 'doc') requestAnimationFrame(() => player?.draw());
  else {
    // Hors du document : lecture en pause et panneau d'analyse vierge (sauf micro en cours d'utilisation)
    if (player?.loaded && !player.audio.paused) player.audio.pause();
    // (déjà vierge : rien à faire ; le redessiner obligeait le navigateur à recalculer toute la nouvelle page d'un coup)
    if (monitor && recorder.state === 'idle' && page !== 'record' && !monitor.blank) { monitor.clearPlayback(); monitor.reset(); }
  }
  renderInsights();
  refreshHello(); // accueil de l'Assistant : questions sur la réunion ouverte, ou sur toutes
  refreshAiAura(); // autre page : l'aura rejoint le bloc où l'IA travaille, s'il y est
}

export function setDocTab(tab) {
  state.dtab = tab;
  $$('[data-dtab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.dtab === tab)));
  $$('[data-dpanel]').forEach((p) => (p.hidden = p.dataset.dpanel !== tab));
  if (tab === 'pdf') renderPdf(); // refait à chaque visite : il suit les corrections
}

// ======================================================================
// Tiroirs
// ======================================================================
export function openDrawer(id) {
  const d = $(id);
  d.classList.add('open');
  d.setAttribute('aria-hidden', 'false');
  d.inert = false;
  $('.drawer-panel button, .drawer-panel input', d)?.focus();
}
export function closeDrawers() {
  $$('.drawer.open').forEach((d) => { d.classList.remove('open'); d.setAttribute('aria-hidden', 'true'); d.inert = true; });
}
