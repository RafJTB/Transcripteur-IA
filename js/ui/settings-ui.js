// Page Paramètres : un rail de 8 catégories à gauche, et à droite la « scène » de la catégorie choisie,
// où l'on manipule directement : schéma de synchro, IA choisie par son logo, jauge du moteur,
// lexique essayé en direct, anneau de la place utilisée.

import { Auth, Sync } from '../cloud.js';
import { compileLexicon, saveLexicon } from '../lexicon.js';
import { $, $$, esc, fmtBytes, lsGet, lsSet, state, toast } from './core.js';

const TABS = ['compte', 'ia', 'interface', 'voix', 'moteur', 'lexique', 'stockage', 'apropos'];
let current = TABS.includes(lsGet('set.tab', '')) ? lsGet('set.tab', '') : 'compte';

/** Affiche une catégorie (et la retient pour la prochaine visite). */
export function setSettingsTab(tab) {
  if (!TABS.includes(tab)) return;
  current = tab;
  lsSet('set.tab', tab);
  $$('#set-nav [data-set]').forEach((b) => {
    const on = b.dataset.set === tab;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', String(on));
    b.tabIndex = on ? 0 : -1;
    // Rail en bandeau (téléphone) : la catégorie choisie reste visible
    const nav = b.parentElement;
    if (on && nav.scrollWidth > nav.clientWidth) nav.scrollLeft = Math.max(0, b.offsetLeft - 8);
  });
  $$('.set-sec').forEach((s) => (s.hidden = s.dataset.sec !== tab));
  if (tab === 'stockage') renderStorageRing();
}

/** Pastilles d'état du rail et contenu vivant des scènes. */
export function renderSettings() {
  if (!$('#set-nav')) return;
  setSettingsTab(current);
  const dot = (k, cls, title = '') => { const d = $(`#set-nav [data-dot="${k}"]`); if (d) { d.className = `set-dot ${cls}`; d.title = title; } };
  const u = Auth.user();
  dot('compte', u ? (Auth.expired() ? 'warn' : 'ok') : 'off', u ? (Auth.expired() ? 'Session expirée : reconnecte-toi' : 'Connecté') : 'Pas connecté');
  const c = state.caps;
  dot('moteur', !c ? '' : c.webgpu && !state.forceWasm ? 'ok' : 'warn', !c ? '' : c.webgpu && !state.forceWasm ? 'Carte graphique (rapide)' : 'Processeur (plus lent)');
  renderAccountScene();
  renderEngineScene();
  renderLexPreview();
  const ver = $('#app-ver');
  if (ver && !ver.textContent) ver.textContent = document.querySelector('meta[name="app-version"]')?.content || '';
}

// ---------- Compte : ce navigateur ⇄ Google Drive ----------
function renderAccountScene() {
  const flow = $('#cp-flow');
  if (!flow) return;
  const u = Auth.user();
  const st = !u ? 'off' : Auth.expired() ? 'expired' : Sync.status;
  flow.dataset.sync = st;
  const chip = $('#acc-chip');
  const [txt, kind] = {
    off: ['Pas connecté', 'off'], expired: ['Reconnexion requise', 'warn'], syncing: ['Synchronisation…', 'ok'],
    error: ['Synchro en échec', 'warn'], ok: ['Synchronisé', 'ok'], idle: ['Connecté', 'ok'],
  }[st] || ['Connecté', 'ok'];
  chip.textContent = txt;
  chip.dataset.state = kind;
}

// ---------- Moteur : jauge de vitesse ----------
function renderEngineScene() {
  const g = $('#eng-gauge');
  const c = state.caps;
  if (!g || !c) return;
  const fast = c.webgpu && !state.forceWasm;
  g.dataset.level = fast ? 'fast' : 'slow';
  $('#eng-speed').textContent = fast ? 'Rapide' : 'Plus lent';
  $('#eng-where').textContent = fast ? 'Sur la carte graphique' : 'Sur le processeur';
  g.setAttribute('aria-label', `Vitesse de calcul : ${fast ? 'rapide, sur la carte graphique' : 'plus lente, sur le processeur'}`);
  const gpu = c.webgpu ? (c.adapter || 'Disponible') : c.softwareGpu ? 'Logicielle (ignorée)' : 'Non disponible';
  const rows = [
    ['Carte graphique', gpu, c.webgpu && !state.forceWasm],
    ['Processeur', `${c.threads || navigator.hardwareConcurrency || '?'} cœurs`, !fast],
    ['Mémoire', c.memoryGB ? `≈ ${c.memoryGB} Go` : 'Inconnue', false],
  ];
  $('#eng-hw').innerHTML = rows.map(([k, v, on]) => `<li${on ? ' class="on"' : ''}><span>${k}</span><b>${esc(String(v))}</b></li>`).join('');
}

// ---------- Lexique : essai en direct ----------
const activeWords = () => (state.lexicon || []).filter((e) => e.enabled !== false && (e.from || '').trim() && (e.to || '').trim());

/** La phrase, avec chaque mot corrigé surligné (et le mot entendu barré). */
export function markLexicon(text, entries) {
  let segs = [{ t: text }];
  for (const r of compileLexicon(entries)) {
    const next = [];
    for (const s of segs) {
      if (s.hit) { next.push(s); continue; }
      let last = 0;
      for (const m of s.t.matchAll(r.re)) {
        if (m.index > last) next.push({ t: s.t.slice(last, m.index) });
        next.push({ t: r.to, from: m[0], hit: true });
        last = m.index + m[0].length;
      }
      if (last < s.t.length) next.push({ t: s.t.slice(last) });
    }
    segs = next;
  }
  return segs.map((s) => (s.hit ? `<del>${esc(s.from)}</del><mark>${esc(s.t)}</mark>` : esc(s.t))).join('');
}

function renderLexTry() {
  const inp = $('#lex-try');
  if (!inp) return;
  const on = activeWords();
  // Phrase d'exemple faite avec les mots du lexique, tant que tu n'as rien tapé
  if (!inp.dataset.typed) {
    const w = on.slice(0, 3).map((e) => e.from.trim());
    inp.value = w.length ? `On fait le point avec ${w.length > 1 ? `${w.slice(0, -1).join(', ')} et ${w.at(-1)}` : w[0]}.` : '';
  }
  inp.placeholder = 'Tape une phrase avec un mot mal compris';
  const v = inp.value.trim();
  $('#lex-out').innerHTML = v ? markLexicon(inp.value, on) : '<span class="none">La phrase corrigée s’affiche ici.</span>';
}

function renderLexPreview() {
  const box = $('#lex-preview');
  if (!box) return;
  const all = state.lexicon || [];
  const on = activeWords();
  $('#lex-count').textContent = on.length ? `${on.length} mot${on.length > 1 ? 's' : ''}` : '';
  $('#lex-count').hidden = !on.length;
  const MAX = 12;
  box.innerHTML = on.slice(0, MAX).map((e) => `<span class="lx-w">${esc(e.from)}<em>→</em>${esc(e.to)}<button type="button" class="lx-x" data-lex-del="${all.indexOf(e)}" aria-label="Retirer ${esc(e.from)} du lexique" title="Retirer">×</button></span>`).join('')
    + (on.length > MAX ? `<span class="lx-w more">+${on.length - MAX}</span>` : '')
    + '<button type="button" class="lx-w lx-add" data-lex-new>+ Ajouter un mot</button>';
  renderLexTry();
}

// ---------- Stockage : anneau de la place utilisée ----------
export async function renderStorageRing() {
  const ring = $('#st-ring');
  if (!ring) return;
  let est = null;
  try { est = await navigator.storage?.estimate?.(); } catch { /* inconnu */ }
  const total = est?.usage || 0;
  const d = est?.usageDetails; // Chrome, Edge : détail par type de stockage
  const models = d ? d.caches || 0 : null;
  const docs = d ? d.indexedDB || 0 : null;
  const other = d ? Math.max(0, total - models - docs) : 0;
  $('#st-total').textContent = est ? fmtBytes(total) : '—';
  $('#st-models').textContent = models == null ? '—' : fmtBytes(models);
  $('#st-docs').textContent = docs == null ? '—' : fmtBytes(docs);
  $('#st-other-row').hidden = !d || other < 1e6;
  $('#st-other').textContent = fmtBytes(other);
  // Parts de l'anneau (un seul anneau gris si le navigateur ne détaille pas)
  const R = 80, P = 2 * Math.PI * R;
  const parts = d && total ? [[models, '139 92 246'], [docs, '16 185 129'], [other, '148 163 184']] : [];
  let off = 0;
  const arcs = parts.filter(([v]) => v / total > 0.004).map(([v, col]) => {
    const len = Math.max(2, (v / total) * P - 3);
    const a = `<circle r="${R}" cx="105" cy="105" stroke="rgb(${col})" stroke-dasharray="${len.toFixed(1)} ${P.toFixed(1)}" stroke-dashoffset="${(-off).toFixed(1)}"/>`;
    off += (v / total) * P;
    return a;
  }).join('');
  ring.querySelector('svg').innerHTML = `<circle class="st-bg" r="${R}" cx="105" cy="105"/>${arcs}`;
  ring.setAttribute('aria-label', est ? `${fmtBytes(total)} utilisés dans ce navigateur${d ? ` : modèles et appli ${fmtBytes(models)}, réunions et audios ${fmtBytes(docs)}` : ''}` : 'Place utilisée inconnue');
}

export function bindSettings() {
  const nav = $('#set-nav');
  if (!nav) return;
  nav.addEventListener('click', (e) => {
    const b = e.target.closest('[data-set]');
    if (b) setSettingsTab(b.dataset.set);
  });
  // Flèches dans le rail
  nav.addEventListener('keydown', (e) => {
    if (!['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    e.preventDefault();
    const i = TABS.indexOf(current) + (e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : -1);
    const tab = TABS[(i + TABS.length) % TABS.length];
    setSettingsTab(tab);
    $(`#set-nav [data-set="${tab}"]`)?.focus();
  });
  // Lexique : la phrase d'essai se corrige pendant la frappe
  $('#lex-try')?.addEventListener('input', (e) => { e.target.dataset.typed = '1'; renderLexTry(); });
  $('#lex-preview')?.addEventListener('click', (e) => {
    const del = e.target.closest('[data-lex-del]');
    if (del) {
      const i = Number(del.dataset.lexDel);
      const [gone] = state.lexicon.splice(i, 1);
      saveLexicon(state.lexicon);
      renderLexPreview();
      toast(`« ${gone.from} » retiré du lexique.`, 'ok', 2500);
      return;
    }
    if (e.target.closest('[data-lex-new]')) { $('#btn-lexicon').click(); $('#lex-add')?.click(); }
  });
  // Lexique modifié (dans son panneau) : l'aperçu suit
  let t = 0;
  document.addEventListener('input', (e) => { if (e.target.closest?.('#lex-list')) { clearTimeout(t); t = setTimeout(renderLexPreview, 200); } });
  document.addEventListener('click', (e) => { if (e.target.closest?.('#lex-list, #lex-add, #lex-reset, [data-close]')) setTimeout(renderLexPreview, 50); });
  setSettingsTab(current);
}
