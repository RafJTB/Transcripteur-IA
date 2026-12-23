// Page « Tableau de bord » (l'Accueil dans les commentaires du code).

import { extractActions } from '../actions.js';
import { auraRest, refreshAiAura } from './ai-aura.js';
import { bindAssistantSize } from './assistant-size.js';
import { askAssistant, askClaudeAbout, askOnDoc, asstAbort, asstBusy, bindAssistantSettings, bindConvs, bindScope, copyAnswer, lastQuestion, newConversation, renderChat } from './assistant.js';
import { playClip } from './clips.js';
import { bindDictation, dictating, finishDictation } from './dictation.js';
import { refreshHoverGlow } from './hover-glow.js';
import { bindOrb } from './orb.js';
import { $, $$, autosize, modelById, store, toast } from './core.js';
import { openDoc } from './history.js';
import { bindPerso, renderModelsPage, showModel } from './pages.js';
import { ASR_CLOUD } from '../cloud-asr.js';
import { cloudKey, setCloudEngine } from './cloud-engine.js';
import { renderModels } from './engine.js';
import { selectTab } from './recording.js';
import { renderAutoInfo } from './sound.js';
import { initSpaces } from './spaces.js';
import { bindToday, renderToday } from './today.js';
import { myDocs } from './transcription.js';
import { setView, toggleSheet } from './views.js';
import { scrollMode } from './motion.js';

export const STAT_ICONS = {
  docs: '<svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
  people: '<svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><circle cx="17" cy="9" r="2.5"/><path d="M16 14.2a5 5 0 0 1 5.5 5.8"/></svg>',
};

/** Icône d'un projet, d'après les mots de son titre. */
export function docIcon(title) {
  const t = String(title).toLowerCase();
  if (/chantier|gros|œuvre|oeuvre|visite|opr|réception/.test(t)) return ['amber', '<svg viewBox="0 0 24 24"><path d="M4 18h16M6 18v-3a6 6 0 0 1 12 0v3M12 9V6M9.5 9.5 8 7M14.5 9.5 16 7"/></svg>'];
  if (/formation|cours|tuto|webinaire|conférence/.test(t)) return ['blue', '<svg viewBox="0 0 24 24"><path d="m2 9 10-5 10 5-10 5z"/><path d="M6 11v5c3 2 9 2 12 0v-5M22 9v6"/></svg>'];
  if (/bim|maquette|synthèse|coordination|revit|ifc|modèle|clash/.test(t)) return ['violet', '<svg viewBox="0 0 24 24"><path d="M4 21V5l8-3v19M12 9l8 3v9M2 21h20M7 8h2M7 12h2M7 16h2M15 14h2M15 17h2"/></svg>'];
  if (/équipe|point|réunion|meeting|call|visio|daily/.test(t)) return ['indigo', STAT_ICONS.people];
  return ['slate', '<svg viewBox="0 0 24 24"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/></svg>'];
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

function setVar(el, name, value) { if (el && el.style.getPropertyValue(name) !== value) el.style.setProperty(name, value); }

/**
 * Phrase de l'en-tête de l'Accueil sur une seule ligne : si elle dépasse, la taille du texte est réduite juste ce qu'il
 * faut (12 px au minimum). Mesure coûteuse (toute la page est recalculée) : refaite seulement si la place disponible a
 * changé (force : polices chargées).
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
  renderToday(docs);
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
  bindToday();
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
    ro.observe($('.hero-txt')); // la phrase passe sur deux lignes (ou revient sur une) : le vocal monte ou descend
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
    if (a === 'spaces' || a === 'calendar') setView(a);
    if (a === 'record') setView('record'); // (la scène s'ouvre sur le fichier en attente, sinon sur le bouton du micro)
    if (a === 'import') { setView('record'); selectTab('file'); $('#file-input').click(); }
  });
  $('#chat-form').addEventListener('submit', (e) => {
    e.preventDefault();
    if (asstBusy) return asstAbort?.();
    if (dictating()) return finishDictation({ send: true }); // la question part dès qu'elle est écrite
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
  $('#chat-input').addEventListener('input', (e) => { autosize(e.target); refreshHoverGlow(); }); // le champ a grandi : sa lueur aussi
  $('#chat-new').addEventListener('click', newConversation);
  bindOrb($('#chat'), $('#chat-input'));
  bindDictation();
  $('#chat').addEventListener('click', async (e) => {
    const s = e.target.closest('[data-q]');
    if (s) return s.dataset.onDoc ? askOnDoc(s.dataset.onDoc, s.dataset.q) : askAssistant(s.dataset.q);
    if (e.target.closest('[data-claude]')) return askClaudeAbout(lastQuestion);
    const clip = e.target.closest('[data-clip]');
    if (clip) return playClip(clip);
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
      row?.scrollIntoView({ behavior: scrollMode(), block: 'center' });
      row?.classList.add('flash');
      setTimeout(() => row?.classList.remove('flash'), 1300);
    });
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
