// Pages Personnalisation et Modèles.

import { ACCENTS, BACKGROUNDS, BG_CATS, DEFAULTS as PERSO_DEFAULTS, accentVars, applyPerso, customImage, loadPerso, saveCustomImage, savePerso, shrinkImage } from '../perso.js';
import { MODELS, isStreaming, pickVariant } from '../config.js';
import { $, $$, caps, esc, state, store, toast } from './core.js';
import { ASR_CLOUD, ASR_IDS } from '../cloud-asr.js';
import { claudeModel } from '../ai-providers.js';
import { cloudEngine, cloudKey } from './cloud-engine.js';
import { keyForm } from './engine.js';
import { Auth, Sync } from '../cloud.js';
import { Look } from '../presentation.js';
import { monitor, player } from './recording.js';
import { initHoverGlow, refreshHoverGlow } from './hover-glow.js';
import { initLiquidTabs } from './liquid-tabs.js';
import { initGlassGL } from './glass-gl.js';
import { autoModelFor } from './sound.js';
import { createCarousel } from './carousel.js';

// ---------- Page Personnalisation ----------
// Les fonds en carrousel (comme la page Modèles), un groupe de points par famille ; la couleur, les effets,
// la lueur au survol et la synchronisation dans un dock en bas. Le fond qui se pose au centre s'applique tout seul.
const PLUS_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
const FAMILIES = [...BG_CATS, ['mine', 'Ton image']];
let bgCar = null;
let carKey = ''; // cartes du dernier rendu : le carrousel n'est refait que si elles changent (image importée)
let applyT = 0; // fond posé au centre, appliqué une fois la carte posée (l'animation reste fluide)
let shownBg = null; // fond utilisé au dernier rendu : s'il change ailleurs (réinitialisation, autre navigateur), il vient au centre

/** Enregistre les réglages, avec ce que le petit script en tête de page applique avant l'affichage. */
function persist(p) {
  p.css = (BACKGROUNDS.find((b) => b.id === p.bg) || BACKGROUNDS[0]).css;
  p.accentVars = p.accent ? accentVars(p.accent) : null;
  savePerso(p);
  return p;
}

/** Changement fait par l'utilisateur : appliqué, et marqué pour la synchronisation entre navigateurs. */
function setPerso(patch) {
  const p = persist({ ...loadPerso(), ...patch });
  applyPerso(p);
  applyThemeColors();
  renderPerso();
  Look.touch();
}

/** Présentation importée depuis le Drive (autre navigateur) : appliquée sans être renvoyée. */
export function applyRemoteLook() {
  const t = store.get('theme');
  if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
  persist(loadPerso());
  applyPerso();
  applyThemeColors();
  renderPerso();
  refreshHoverGlow();
  toast('Ta présentation a été importée depuis ton Google Drive.', 'ok', 4000);
}

/** Fenêtre « Sur tous mes navigateurs » du dock. */
export function renderLookSync() {
  const el = $('#look-sync-info');
  if (!el) return;
  const u = Auth.user();
  const st = Look.status();
  const at = st ? new Date(st.at).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
  const stEl = $('#look-status');
  stEl.className = `look-status ${st?.kind || ''}`;
  stEl.textContent = !u || !Look.enabled() ? '' : !st ? 'Pas encore synchronisée.'
    : { out: `Envoyée dans ton Drive le ${at}.`, in: `Importée depuis ton Drive le ${at}.`, same: `À jour (vérifiée le ${at}).`, error: `Échec le ${at} : ${st.extra}` }[st.kind] || '';
  $('#look-actions').hidden = !u || !Look.enabled();
  el.textContent = !Look.enabled() ? 'Désactivé : cette présentation reste propre à ce navigateur.'
    : u ? `Thème, fond, couleurs et effets suivent le compte ${u.email} sur tes autres navigateurs.`
      : 'Connecte-toi à Google (en bas à gauche) : ta présentation te suivra sur tes autres navigateurs.';
  $('#pd-sync > summary')?.classList.toggle('on', !!u && Look.enabled());
}

/** Les fonds dans l'ordre des familles, puis « Ton image ». */
function bgItems() {
  const img = customImage();
  return [
    ...BG_CATS.flatMap(([cat, fam]) => BACKGROUNDS.filter((b) => b.cat === cat).map((b) => ({ ...b, fam }))),
    { id: 'custom', label: 'Ton image', cat: 'mine', fam: img ? 'Importée' : 'Depuis ton ordinateur', img },
  ];
}

/** Une carte : l'aperçu du fond (la vignette, puis l'image en grand une fois au centre), son nom et sa famille. */
function bgCard(b) {
  let pic;
  if (b.id === 'custom') {
    pic = b.img
      ? `<span class="pb-img" style="--img:url('${b.img}')"></span>`
      : `<button class="pb-img add" type="button" data-import>${PLUS_ICON}<span>Choisir une image</span></button>`;
  } else if (b.id === 'uni') pic = '<span class="pb-img uni"></span>';
  else if (b.thumb) pic = `<span class="pb-img hd" style="--img:url('${esc(b.thumb)}');--hd:${esc(b.css)}"></span>`;
  else pic = `<span class="pb-img" style="--img:${esc(b.css)}"></span>`;
  const sub = b.id === 'custom' && b.img
    ? `<span class="mcar-sub">${esc(b.fam)} · <button class="link-btn" type="button" data-import>Changer</button></span>`
    : `<span class="mcar-sub">${esc(b.fam)}</span>`;
  return `<section class="glass mcar-card pb-card" data-bg="${b.id}" data-group="${b.cat}" data-name="${esc(b.label)}" role="group" aria-roledescription="diapositive" aria-label="${esc(b.label)}">
    ${pic}<h3>${esc(b.label)}</h3>${sub}</section>`;
}

/** Badge « Actuel » sur la carte du fond utilisé. */
function markCurrent(bg) {
  const box = $('#bg-car');
  box.querySelectorAll('.pb-card').forEach((c) => {
    const on = c.dataset.bg === bg;
    c.classList.toggle('current', on);
    const badge = c.querySelector('.mcar-badges');
    if (on && !badge) c.insertAdjacentHTML('afterbegin', `<span class="mcar-badges"><span class="mcar-cur">${svg('check')}Actuel</span></span>`);
    if (!on) badge?.remove();
  });
}

/** Carrousel des fonds : refait seulement si les cartes changent ; sinon, le fond utilisé vient au centre. */
function renderBgCarousel(p) {
  const box = $('#bg-car');
  const items = bgItems();
  const idx = Math.max(0, items.findIndex((b) => b.id === p.bg));
  const key = items.map((b) => b.id).join() + (items.at(-1).img || '').length;
  if (key !== carKey) {
    carKey = key;
    bgCar ??= createCarousel(box, { navKey: 'custom', onSettle: (i, c) => chooseBg(c) });
    const dot = (b, i) => `<button class="mcar-dot" type="button" data-go="${i}" aria-label="${esc(b.label)}"></button>`;
    const groups = FAMILIES.map(([g, label]) => {
      const from = items.findIndex((b) => b.cat === g);
      return `<span class="mcar-grp" data-grp="${g}"><button class="mcar-glabel" type="button" data-group-go="${from}">${esc(label)}</button>${items.filter((b) => b.cat === g).map((b, k) => dot(b, from + k)).join('')}</span>`;
    }).join('');
    box.innerHTML = `<div class="mcar" role="region" aria-roledescription="carrousel" aria-label="Fonds d’écran" tabindex="0">
        <div class="mcar-stage">${items.map(bgCard).join('')}</div>
        <div class="mcar-nav">
          <button class="mcar-arrow prev glass-btn" type="button" aria-label="Fond précédent"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg></button>
          <div class="mcar-dots">${groups}</div>
          <button class="mcar-arrow next glass-btn" type="button" aria-label="Fond suivant"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg></button>
        </div>
        <p class="mcar-live sr-only" aria-live="polite"></p>
      </div>`;
    bgCar.mount(idx);
  } else if (p.bg !== shownBg && bgCar.index() !== idx) bgCar.go(idx);
  shownBg = p.bg;
  markCurrent(p.bg);
}

/** Le fond posé au centre devient le fond de l'appli (« Ton image » vide : rien à appliquer). */
function chooseBg(c) {
  clearTimeout(applyT);
  applyT = 0;
  const bg = c?.dataset.bg;
  if (!bg || (bg === 'custom' && !customImage()) || loadPerso().bg === bg) return;
  applyT = setTimeout(() => { applyT = 0; setPerso({ bg }); }, 320);
}

/** Pastille de couleur (accent ou lueur). */
const swatch = (hex, label, attr, on) => {
  const v = accentVars(hex).dark;
  return `<button type="button" class="acc-sw${on ? ' active' : ''}" ${attr}="${hex}" title="${esc(label)}" aria-label="${esc(label)}" aria-pressed="${on}" style="--a:rgb(${v['--sel-a']});--b:${hex}"><i></i></button>`;
};

export function renderPerso() {
  renderLookSync();
  if (!$('#bg-car')) return;
  const p = loadPerso();
  renderBgCarousel(p);
  // Couleur d'accent : les couleurs proposées, puis la tienne
  const cur = (p.accent || ACCENTS[0].hex).toLowerCase();
  const known = ACCENTS.find((a) => a.hex === cur);
  $('#accent-row').innerHTML = ACCENTS.map((a) => swatch(a.hex, a.label, 'data-accent', a.hex === cur)).join('')
    + `<label class="acc-sw custom${known ? '' : ' active'}" title="${esc(known ? 'Couleur personnalisée' : `Couleur personnalisée (${cur})`)}"><i></i><input type="color" id="accent-custom" value="${cur}" aria-label="Couleur personnalisée" /></label>`;
  // Lueur au survol : blocs concernés et couleur
  const hm = ['all', 'click', 'off'].includes(p.hover) ? p.hover : 'all';
  document.querySelectorAll('#hover-mode [data-hover]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.hover === hm)));
  $('#pd-glow > summary').classList.toggle('on', hm !== 'off');
  const hc = p.hoverColor === 'accent' ? '' : (p.hoverColor || '').toLowerCase();
  const hAuto = !p.hoverColor, hAcc = p.hoverColor === 'accent';
  const hKnown = ACCENTS.find((a) => a.hex === hc);
  const accV = accentVars(cur).dark;
  $('#hover-row').classList.toggle('off', hm === 'off');
  $('#hover-row').innerHTML = `<button type="button" class="acc-sw auto${hAuto ? ' active' : ''}" data-hcolor="" title="Automatique : la couleur du bloc survolé" aria-label="Automatique : la couleur du bloc survolé" aria-pressed="${hAuto}"><i></i></button>`
    + `<button type="button" class="acc-sw same${hAcc ? ' active' : ''}" data-hcolor="accent" title="Comme la couleur d’accent" aria-label="Comme la couleur d’accent" aria-pressed="${hAcc}" style="--a:rgb(${accV['--sel-a']});--b:${cur}"><i></i></button>`
    + ACCENTS.map((a) => swatch(a.hex, a.label, 'data-hcolor', a.hex === hc)).join('')
    + `<label class="acc-sw custom${hc && !hKnown ? ' active' : ''}" title="Couleur personnalisée"><i></i><input type="color" id="hover-custom" value="${hc || cur}" aria-label="Couleur personnalisée de la lueur" /></label><span class="accent-name">${esc(hAuto ? 'Automatique : la couleur du bloc survolé' : hAcc ? 'Comme la couleur d’accent' : hKnown ? hKnown.label : `Personnalisée (${hc})`)}</span>`;
  // Effets : le nom et la valeur au survol (le fond s'éclaircit en thème clair)
  const light = document.documentElement.dataset.theme === 'light';
  const veil = light ? 'Éclaircir le fond' : 'Assombrir le fond';
  const panel = Math.min(100, Math.round((light ? 28 : 16) * (p.panel / 100))); // opacité réelle dans le thème affiché
  const slider = (id, value, label, shown) => {
    $(id).value = value;
    $(id).setAttribute('aria-label', label);
    $(`${id}-w`).title = `${label} : ${shown}`;
  };
  slider('#perso-blur', p.blur, 'Flou du fond', `${p.blur} px`);
  slider('#perso-veil', p.veil, veil, `${p.veil} %`);
  slider('#perso-panel', p.panel, 'Opacité des panneaux', `${panel} %`);
}

/** Ferme les fenêtres du dock (lueur, synchronisation), sauf celle donnée. */
function closePops(keep = null) {
  document.querySelectorAll('.pd-pop[open]').forEach((d) => { if (d !== keep) d.open = false; });
}

export function bindPerso() {
  applyPerso();
  initHoverGlow();
  initLiquidTabs();
  initGlassGL();
  Sync.onLook = applyRemoteLook;
  $('#look-sync').checked = Look.enabled();
  $('#look-sync').onchange = (e) => { Look.setEnabled(e.target.checked); renderLookSync(); };
  Look.onStatus = renderLookSync;
  $('#look-push').onclick = async () => {
    if (!Sync.enabled()) return toast('Connecte-toi d’abord à Google (en bas à gauche).', 'warn', 5000);
    Look.touch();
    $('#look-push').disabled = true;
    try { await Sync.run(); toast(Look.status()?.kind === 'error' ? `Envoi impossible : ${Look.status().extra}` : 'Présentation envoyée dans ton Google Drive.', Look.status()?.kind === 'error' ? 'err' : 'ok', 4500); } catch (e) { toast(e.message, 'err', 6000); } finally { $('#look-push').disabled = false; renderLookSync(); }
  };
  // « Ton image » : choisir ou changer l'image (sur la carte du centre)
  $('#bg-car').addEventListener('click', (e) => {
    if (e.target.closest('.mcar-card.is-center [data-import]')) $('#bg-file').click();
  });
  $('#bg-file').onchange = async (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    try {
      const url = await shrinkImage(f);
      if (!saveCustomImage(url)) return toast('Stockage du navigateur plein : impossible de garder cette image.', 'err', 6000);
      setPerso({ bg: 'custom' });
      toast('Fond d’écran mis à jour.', 'ok', 2500);
    } catch (err) {
      toast(err.message || 'Image illisible.', 'err', 6000);
    }
  };
  const live = (id, key) => {
    $(id).addEventListener('input', (e) => {
      const p = { ...loadPerso(), [key]: Number(e.target.value) };
      applyPerso(p);
      savePerso({ ...p, css: (BACKGROUNDS.find((b) => b.id === p.bg) || BACKGROUNDS[0]).css });
      renderPerso();
      Look.touch();
    });
  };
  live('#perso-blur', 'blur');
  live('#perso-veil', 'veil');
  live('#perso-panel', 'panel');
  $('#perso-reset').onclick = () => { closePops(); setPerso({ ...PERSO_DEFAULTS }); };
  $('#accent-row').addEventListener('click', (e) => {
    const b = e.target.closest('[data-accent]');
    if (b) setPerso({ accent: b.dataset.accent === ACCENTS[0].hex ? null : b.dataset.accent });
  });
  // Sélecteur libre : aperçu en direct, enregistré à la fermeture
  $('#accent-row').addEventListener('input', (e) => {
    if (e.target.id !== 'accent-custom') return;
    applyPerso({ ...loadPerso(), accent: e.target.value });
  });
  $('#accent-row').addEventListener('change', (e) => {
    if (e.target.id === 'accent-custom') setPerso({ accent: e.target.value.toLowerCase() });
  });
  // Lueur au survol : blocs concernés et couleur
  $('#hover-mode').addEventListener('click', (e) => {
    const b = e.target.closest('[data-hover]');
    if (b) setPerso({ hover: b.dataset.hover });
  });
  $('#hover-row').addEventListener('click', (e) => {
    const b = e.target.closest('[data-hcolor]');
    if (b) { setPerso({ hoverColor: b.dataset.hcolor || null }); refreshHoverGlow(); }
  });
  $('#hover-row').addEventListener('input', (e) => {
    if (e.target.id === 'hover-custom') applyPerso({ ...loadPerso(), hoverColor: e.target.value });
  });
  $('#hover-row').addEventListener('change', (e) => {
    if (e.target.id === 'hover-custom') setPerso({ hoverColor: e.target.value.toLowerCase() });
  });
  // Fenêtres du dock : une seule ouverte ; un clic ailleurs ou Échap les ferme
  document.querySelectorAll('.pd-pop').forEach((d) => d.addEventListener('toggle', () => { if (d.open) closePops(d); }));
  document.addEventListener('click', (e) => { if (!e.target.closest('.pd-pop')) closePops(); });
  document.addEventListener('keydown', (e) => {
    const d = e.key === 'Escape' && document.querySelector('.pd-pop[open]');
    if (!d) return;
    d.open = false;
    d.querySelector('summary').focus({ preventScroll: true });
  });
  // Le libellé et l'opacité affichée dépendent du thème
  $('#btn-theme').addEventListener('click', () => setTimeout(() => { applyPerso(); applyThemeColors(); renderPerso(); }));
  renderPerso();
}

// ---------- Page Modèles ----------
// Un carrousel : le moteur utilisé au centre, les autres de chaque côté (sur ton appareil, puis en ligne, puis Claude).
let keyOpen = null; // carte en ligne dont le champ de clé est ouvert
let want = null; // carte à mettre au centre au prochain rendu
let shownIds = []; // cartes du dernier rendu, dans l'ordre

/** Met une carte au centre (« small », « cloud:gemini »…), avec son champ de clé ouvert si demandé. */
export function showModel(id, { key = false } = {}) {
  keyOpen = key && id.startsWith('cloud:') ? id.slice(6) : null;
  want = id;
  renderModelsPage();
}

const I = {
  check: '<path d="m5 12 5 5 9-10"/>',
  chev: '<path d="m9 6 6 6-6 6"/>',
};
const svg = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true">${I[k]}</svg>`;

// Vrais logos des IA (assets/logos, provenance dans assets/logos/LISEZMOI.md). Chaque carte prend la couleur de son
// logo ; les logos noir et blanc (OpenAI, ElevenLabs, Gladia) donnent une carte neutre (.mono : noire en thème clair,
// blanche en thème sombre).
const LOGO_COLOR = { cohere: '255 119 89', gemini: '49 134 255', microsoft: '0 120 212', claude: '217 119 87', mistral: '250 80 15', groq: '244 62 1' };
/** Nom lisible d'un modèle (« whisper-large-v3-turbo » → « Large v3 Turbo » sous « Whisper »), sans répéter le nom de l'IA. */
const modelLabel = (id, ai) => String(id).replace(/^.*\//, '').replace(/-ONNX$/i, '').replace(/-\d{4}(?=-|$)/, '')
  .split(/[-_]/).map((w) => (/^gpt$/i.test(w) ? 'GPT' : /^v\d/.test(w) ? w : w[0].toUpperCase() + w.slice(1))).join(' ')
  .replace(/(\d) (?=\d)/g, '$1.').replace(new RegExp(`^${ai} `, 'i'), '');

/** Couleur de bouton à texte blanc lisible (contraste ≥ 4,6:1) : celle du logo, assombrie s'il le faut. */
export function ink(rgb) {
  const lin = (c) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const base = String(rgb).trim().split(/\s+/).map(Number);
  for (let f = 1; f > 0.3; f -= 0.04) {
    const [r, g, b] = base.map((c) => Math.round(c * f));
    if (1.05 / (0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b) + 0.05) >= 4.6) return `${r} ${g} ${b}`;
  }
  return '0 0 0';
}

/** Carte d'une IA : son logo, son nom, le modèle utilisé et son bouton ; un motif d'ondes discret derrière le logo. */
function card(it) {
  const c = LOGO_COLOR[it.logo];
  return `<section class="glass mcar-card mdl-card ${c ? 'tinted' : 'mono'}${it.current ? ' current' : ''}${it.off ? ' off' : ''}" data-id="${it.id}" data-group="${it.group}" data-name="${esc(it.name)}" data-note="${esc(it.note)}"${it.reco ? ' data-reco' : ''} role="group" aria-roledescription="diapositive" aria-label="${esc(it.name)}"${c ? ` style="--c:${c};--kb:${ink(c)}"` : ''}>
    <span class="mdl-mark"><img class="mdl-logo" src="assets/logos/${it.logo}.svg" alt="" width="120" height="120" draggable="false"></span>
    <h3>${esc(it.ai || it.name)}</h3>
    <small class="mdl-model">${esc(it.model)}</small>
    <div class="mcar-act">${it.act}</div>
  </section>`;
}

/** Bouton principal : « Sélectionner », ou l'état du moteur quand il ne peut pas l'être. */
const goBtn = (use, { current = false, off = false, label = 'Sélectionner' } = {}) => current
  ? `<button class="btn mcar-go is-cur" type="button" disabled>${svg('check')}Modèle actuel</button>`
  : `<button class="btn primary mcar-go" type="button" data-use="${use}"${off ? ' disabled' : ''}>${label}${off ? '' : svg('chev')}</button>`;

function modelItems() {
  const auto = state.autoTune && store.get('model.manual') !== '1';
  const cloud = cloudEngine();
  const reco = state.caps ? autoModelFor(caps()).id : null;
  const local = MODELS.map((m) => {
    const v = state.caps ? pickVariant(m, caps()) : m.variants.webgpu;
    const off = !!state.caps && !v;
    const current = !cloud && m.id === state.modelId;
    const slow = m.heavy && state.caps && !caps().webgpu && !off;
    return {
      // Whisper (OpenAI), Cohere et Voxtral (Mistral) : le nom de l'IA en titre, le modèle dessous ; name (points, lecteur
      // d'écran) garde les deux, pour distinguer les deux Whisper
      id: m.id, group: 'local', name: m.name.replace(/\s*\(.*\)$/, ''), ai: m.name.split(' ')[0], model: modelLabel(m.repo, m.name.split(' ')[0]),
      logo: m.logo,
      current, off, reco: m.id === reco,
      act: goBtn(m.id, { current, off, label: off ? 'Carte graphique requise' : 'Sélectionner' })
        + (state.cache[m.id] && !off ? `<button class="mc-clear" type="button" data-clear="${m.id}">Supprimer du cache</button>` : ''),
      note: `${m.note ? `${m.note} ` : ''}${slow ? 'Lent sans carte graphique. ' : ''}Ton audio reste sur ton appareil.${state.autoTune && !m.note ? (auto ? ' Choisir un modèle met en pause le réglage automatique.' : ' Réglage automatique en pause : c’est ton choix qui compte.') : ''}`,
    };
  });
  const online = ASR_IDS.map((p) => {
    const c = ASR_CLOUD[p];
    const current = cloud === p;
    const key = !!cloudKey(p);
    const open = keyOpen === p || (current && !key);
    return {
      id: `cloud:${p}`, group: 'cloud', name: c.label, model: modelLabel(c.model, c.label), logo: p, current,
      act: open && !key ? keyForm(p, { id: `mc-key-${p}` }) : goBtn(`cloud:${p}`, { current, label: key ? 'Sélectionner' : 'Ajouter ma clé' }) + (key ? `<button class="mc-clear" type="button" data-forget="${p}">Retirer la clé</button>` : ''),
      note: `Ton audio part chez ${c.company} avec ta clé, sans passer par l’appli${c.erased ? ', qui l’y fait ensuite effacer.' : `${c.unkept ? ', et n’y est pas gardé' : ''}. Facturé par ${c.company}.`}`,
    };
  });
  const claude = {
    id: 'claude', group: 'cloud', name: 'Claude', model: modelLabel(claudeModel(localStorage.getItem('assistant.model') || '').id, 'Claude'), logo: 'claude',
    act: '<button class="btn mcar-go" type="button" data-asst-settings>Réglages de l’Assistant</button>',
    note: 'Claude ne transcrit pas : il lit le texte dans l’Assistant. Les clés de Gemini et de ChatGPT y servent aussi.',
  };
  return [...local, ...online, claude];
}

let modelCar = null;
export function renderModelsPage() {
  const box = $('#models-page');
  if (!box) return;
  modelCar ??= createCarousel(box, { navKey: 'models' });
  const items = modelItems();
  // Carte au centre : celle demandée, sinon celle qui y était, sinon le moteur utilisé
  const curId = items.find((it) => it.current)?.id;
  const target = want || (shownIds.length ? shownIds[modelCar.index()] : curId);
  want = null;
  let active = items.findIndex((it) => it.id === target);
  if (active < 0) active = Math.max(0, items.findIndex((it) => it.id === curId));
  shownIds = items.map((it) => it.id);
  // Points groupés : sur ton appareil (rien n'est envoyé), puis en ligne
  const dot = (it, i) => `<button class="mcar-dot" type="button" data-go="${i}" aria-label="${esc(it.name)}"></button>`;
  const nl = items.filter((it) => it.group === 'local').length;
  const group = (grp, label, from, list) => `<span class="mcar-grp" data-grp="${grp}"><button class="mcar-glabel" type="button" data-group-go="${from}">${label}</button>${list.map((it, i) => dot(it, from + i)).join('')}</span>`;
  // Clé en cours de saisie : gardée telle quelle si la page se redessine
  const typing = box.querySelector('.eng-key input');
  const keep = typing?.value ? { p: typing.closest('.eng-key').dataset.p, v: typing.value } : null;
  box.innerHTML = `<div class="mcar" role="region" aria-roledescription="carrousel" aria-label="Modèles de transcription" tabindex="0">
      <div class="mcar-stage">${items.map(card).join('')}</div>
      <div class="mcar-nav">
        <button class="mcar-arrow prev glass-btn" type="button" aria-label="Modèle précédent"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg></button>
        <div class="mcar-dots">${group('local', 'Sur ton appareil', 0, items.slice(0, nl))}${group('cloud', 'En ligne', nl, items.slice(nl))}</div>
        <button class="mcar-arrow next glass-btn" type="button" aria-label="Modèle suivant"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg></button>
      </div>
      <p class="mcar-live sr-only" aria-live="polite"></p>
    </div>
    <p class="mcar-note"></p>`;
  modelCar.mount(active);
  if (keep) { const i = box.querySelector(`.eng-key[data-p="${keep.p}"] input`); if (i) i.value = keep.v; }
  if (keyOpen) box.querySelector(`.mcar-card.is-center .eng-key[data-p="${keyOpen}"] input`)?.focus({ preventScroll: true });
}

// ======================================================================
// Démarrage
// ======================================================================
export function applyThemeColors() {
  monitor?.refreshColors();
  player?.refreshColors();
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', getComputedStyle(document.documentElement).getPropertyValue('--bg').trim());
}
