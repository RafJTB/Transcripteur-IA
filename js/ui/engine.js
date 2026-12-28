// Moteur de transcription : worker, messages, modèles, cache.

import { renderSettings, renderStorageRing } from './settings-ui.js';
import { DEFAULT_MODEL, MODELS, isStreaming, pickVariant } from '../config.js';
import { fmtClock } from '../exporters.js';
import { aiProgress } from './ai-aura.js';
import { $, $$, aiMark, ask, caps, esc, fmtBytes, fmtDuration, fmtMB, fmtShortDur, modelById, progress, state, store, toast } from './core.js';
import { ASR_CLOUD, ASR_IDS, fmtRate } from '../cloud-asr.js';
import { cloudEngine, cloudKey, priceFor, renderEngineTexts } from './cloud-engine.js';
import { Vault } from '../key-vault.js';
import { applyLexiconTo, renderSegments } from './doc.js';
import { renderModelsPage } from './pages.js';
import { monitor } from './recording.js';
import { askMoreRoom, persist } from './transcription.js';

// ======================================================================
// Worker (+ détection des plantages)
// ======================================================================
export let worker;
export const listeners = new Set();

export function startWorker() {
  worker?.terminate();
  let booted = false;
  worker = new Worker(new URL('../asr-worker.js', import.meta.url), { type: 'module' });
  const boot = new Promise((resolve, reject) => {
    const l = (m) => { if (m.type === 'boot') { listeners.delete(l); booted = true; resolve(); } };
    listeners.add(l);
    worker.onerror = (e) => {
      e.preventDefault?.();
      if (!booted) reject(new Error('Impossible de charger le moteur de transcription. Recharge la page.'));
      else signalCrash(`Erreur interne du moteur : ${e.message || 'inconnue'}`);
    };
  });
  worker.onmessage = (e) => { for (const l of [...listeners]) l(e.data); onWorkerMessage(e.data); };
  state.loadedKey = null;
  state.loading = null;
  return boot;
}

/** Le worker a planté ou ne répond plus : on fait échouer les requêtes en attente. */
export function signalCrash(message) {
  for (const l of [...listeners]) {
    l({ type: 'error', during: 'transcribe', kind: 'crash', message });
    l({ type: 'error', during: 'load', kind: 'crash', message });
  }
  state.live?.fail?.(new Error(message));
}

export function request(msg, doneTypes, transfer) {
  return new Promise((resolve, reject) => {
    const l = (m) => {
      if (doneTypes.includes(m.type) && (m.jobId == null || m.jobId === msg.jobId)) { listeners.delete(l); resolve(m); }
      else if (m.type === 'error' && m.during === msg.type && (m.jobId == null || m.jobId === msg.jobId)) {
        listeners.delete(l);
        const err = new Error(m.message);
        err.kind = m.kind;
        reject(err);
      }
    };
    listeners.add(l);
    worker.postMessage(msg, transfer || []);
  });
}

// Chien de garde : un bloc qui ne finit jamais = moteur bloqué ou tué (mémoire).
setInterval(() => {
  const r = state.run;
  if (!r || state.phase !== 'transcribing') return;
  const limit = Math.max(r.heavy ? 300000 : 150000, r.maxBlockMs * 5);
  if (performance.now() - r.lastAt > limit) signalCrash('Le moteur ne répond plus.');
}, 5000);

let dl = null;
function onWorkerMessage(m) {
  switch (m.type) {
    case 'load-start': {
      const model = MODELS.find((x) => x.repo === m.repo);
      const v = pickVariant(model, { ...caps(), webgpu: m.device === 'webgpu' });
      const cached = state.cache[model.id];
      dl = { t0: performance.now(), cached };
      progress.show(cached ? `Chargement de ${model.name} depuis le cache…` : `Téléchargement de ${model.name} (${fmtMB(v.sizeMB)})`, { value: 0 });
      break;
    }
    case 'load-progress': {
      if (!dl) break;
      const el = (performance.now() - dl.t0) / 1000;
      const speed = m.loaded / Math.max(el, 0.1);
      const eta = speed > 0 ? (m.total - m.loaded) / speed : Infinity;
      const sub = m.total ? `${fmtBytes(m.loaded)} / ${fmtBytes(m.total)}${!dl.cached && el > 2 ? ` · ${fmtBytes(speed)}/s · ≈ ${fmtDuration(eta)} restantes` : ''}` : '';
      progress.show($('#progress-label').textContent, { value: m.progress, sub });
      break;
    }
    case 'tick': {
      // Voxtral (fichier) : signe de vie et progression fine à l'intérieur d'une partie
      const r = state.run;
      if (!r || m.jobId !== r.jobId) break;
      r.lastAt = performance.now();
      const pct = (m.doneS / m.totalS) * 100;
      progress.show('Transcription en cours…', { value: pct, sub: `${fmtClock(m.doneS)} / ${fmtClock(m.totalS)} d’audio traité · progression sauvegardée à chaque partie` });
      aiProgress('transcribe', pct);
      renderSegments(applyLexiconTo([...r.doc.job.baseSegments, ...m.segments]), { editable: false });
      break;
    }
    case 'stream-pos':
      if (m.conf != null && state.live?.jobId === m.jobId) monitor?.addConf(m.doneS, m.conf);
    // falls through
    case 'stream-seg':
    case 'stream-partial':
    case 'stream-done':
      state.live?.handle?.(m);
      break;
    case 'error':
      if (m.during === 'stream-start') state.live?.fail?.(new Error(m.message));
      break;
    case 'warmup':
      progress.show('Initialisation du moteur…', { sub: caps().webgpu ? 'Compilation des shaders WebGPU (quelques secondes, une seule fois par session)' : 'Préparation du moteur WASM' });
      break;
    case 'progress': {
      const r = state.run;
      if (!r || m.jobId !== r.jobId) break;
      const now = performance.now();
      r.maxBlockMs = Math.max(r.maxBlockMs, now - r.lastAt);
      r.lastAt = now;
      // Sauvegarde du bloc terminé : c'est ce qui permet de reprendre après un plantage.
      const doc = r.doc;
      doc.job.seqs[m.index] = m.seq;
      doc.job.total = m.total;
      doc.segments = [...doc.job.baseSegments, ...m.segments];
      persist(doc);
      const tailS = (state.audio?.durationS ?? 0) - doc.job.fromS;
      const rt = m.elapsed > 0 ? (tailS * ((m.done - m.first) / m.total)) / m.elapsed : 0;
      aiProgress('transcribe', (m.done / m.total) * 100);
      progress.show(`Transcription · ${isStreaming(modelById(doc.job.modelId)) ? 'partie' : 'bloc'} ${m.done} / ${m.total}`, {
        value: (m.done / m.total) * 100,
        sub: m.done < m.total ? `≈ ${fmtDuration(m.eta)} restantes${rt ? ` · ×${rt.toFixed(1).replace('.', ',')} temps réel` : ''} · progression sauvegardée` : 'Finalisation…',
      });
      renderSegments(applyLexiconTo(doc.segments), { editable: false });
      break;
    }
  }
}

// ======================================================================
// Détection matérielle & modèles
// ======================================================================
export function renderEngine() {
  const pill = $('#pill-engine');
  const c = state.caps;
  if (!c) return;
  let text;
  if (c.webgpu && !state.forceWasm) {
    pill.className = 'pill ok';
    text = `WebGPU actif${c.adapter ? ' · ' + c.adapter : ''}`;
    pill.title = `Carte graphique utilisée pour le calcul.${c.f16 ? ' Précision fp16 disponible.' : ' fp16 non disponible.'}`;
  } else {
    pill.className = 'pill warn';
    const thr = c.crossOriginIsolated ? `multithread (${Math.min(4, Math.ceil(c.threads / 2))} threads)` : '1 thread';
    text = `WASM (processeur) · ${thr}`;
    pill.title = state.forceWasm ? 'WebGPU a échoué : bascule automatique sur le processeur.'
      : c.softwareGpu ? `Seul un GPU logiciel est disponible (${c.adapter}) : plus lent que le processeur, donc ignoré.`
      : 'WebGPU indisponible dans ce navigateur : calcul sur le processeur, plus lent.';
  }
  $('span', pill).textContent = text;
  renderSettings();
}

const CHECK = '<svg class="eng-ck" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7"/></svg>';
const LOCAL_C = '139 92 246';

/** Formulaire de la clé API, sous le moteur en ligne choisi qui n'en a pas encore. */
export function keyForm(p, { id = `eng-key-${p}` } = {}) {
  const pr = ASR_CLOUD[p];
  return `<form class="eng-key" data-p="${p}" novalidate>
    <label for="${id}">Ta clé API ${pr.label}</label>
    <span class="eng-key-row"><input id="${id}" type="password" autocomplete="off" spellcheck="false" placeholder="${pr.hint}" /><button class="btn primary sm" type="submit">Ajouter</button></span>
    <small>À créer sur <a href="https://${pr.console}" target="_blank" rel="noopener">${pr.console}</a>${pr.steps ? ` : ${pr.steps}` : ''}. ${Vault.on() ? 'Elle sera enregistrée avec ton compte Google' : 'Elle reste dans ce navigateur'}${pr.shared ? ' et sert aussi à l’assistant' : ''}.</small>
    <small class="eng-key-err" role="alert"></small>
  </form>`;
}

/** Choix du moteur : modèles sur le PC (gratuits) puis IA en ligne (prix pour ce fichier). */
export function renderModels() {
  const box = $('#models');
  // Clé en cours de saisie : gardée telle quelle si la liste se redessine
  const typing = box.querySelector('.eng-key input');
  const keep = typing?.value ? { p: typing.closest('.eng-key').dataset.p, v: typing.value, focus: document.activeElement === typing } : null;
  if (state.caps && !pickVariant(modelById(state.modelId), caps())) state.modelId = DEFAULT_MODEL;
  const cloud = cloudEngine();
  const d = state.audio?.durationS || 0;
  const local = MODELS.map((m) => {
    const v = pickVariant(m, caps());
    const off = !!state.caps && !v;
    const on = !cloud && m.id === state.modelId;
    const slow = m.heavy && state.caps && !caps().webgpu && !off;
    const name = m.name.replace(/\s*\(.*\)$/, '');
    const sub = off ? 'Carte graphique requise' : `${name} · ${slow ? 'lent ici' : state.cache[m.id] ? 'prêt' : fmtMB((v || m.variants.webgpu).sizeMB)}`;
    return `<label class="eng-row${on ? ' on' : ''}${off ? ' off' : ''}" style="--c:${LOCAL_C}" title="${esc(m.description)}">
      <input class="sr-only" type="radio" name="model" value="${m.id}"${on ? ' checked' : ''}${off ? ' disabled' : ''} />
      <span class="eng-logo">${aiMark('local')}</span>
      <span class="eng-t"><b>${m.label}</b><small>${esc(sub)}</small></span>
      <span class="eng-p free">Gratuit</span>${on ? CHECK : ''}
    </label>`;
  }).join('');
  const online = ASR_IDS.map((p) => {
    const c = ASR_CLOUD[p];
    const on = cloud === p;
    const key = !!cloudKey(p);
    return `<label class="eng-row${on ? ' on' : ''}" style="--c:${c.color}" title="${esc(c.description)}">
      <input class="sr-only" type="radio" name="model" value="cloud:${p}"${on ? ' checked' : ''} />
      <span class="eng-logo">${aiMark(p)}</span>
      <span class="eng-t"><b>${c.label}</b><small>${c.sub}</small></span>
      ${key ? `<span class="eng-p">${d ? priceFor(p, d) : fmtRate(p)}</span>` : '<span class="eng-p add">Ajouter la clé</span>'}${on ? CHECK : ''}
    </label>${on && !key ? keyForm(p) : ''}`;
  }).join('');
  box.innerHTML = `<legend class="sr-only">Transcrire avec</legend>
    <p class="eng-gt">Sur ton PC <span>gratuit et privé</span></p>${local}
    <p class="eng-gt">En ligne <span>${d ? 'prix pour ce fichier' : 'prix par heure d’audio'}</span></p>${online}
    <div class="eng-foot"><button class="link-btn" type="button" data-compare>Comparer les moteurs</button><p>Claude n’écoute pas l’audio : il ne transcrit pas, mais l’assistant peut l’utiliser sur le texte.</p></div>`;
  if (keep) {
    const i = box.querySelector(`.eng-key[data-p="${keep.p}"] input`);
    if (i) { i.value = keep.v; if (keep.focus) i.focus(); }
  }
  renderModelPick();
  renderLangHint();
  renderLiveHint();
  renderEngineTexts();
  if (state.page === 'models') renderModelsPage();
}

/** Ligne résumée du moteur choisi (le détail s'ouvre au clic). */
export function renderModelPick() {
  const p = cloudEngine();
  const m = modelById(state.modelId);
  if (p) {
    const c = ASR_CLOUD[p];
    const d = state.audio?.durationS;
    $('#pk-label').textContent = c.label;
    $('#pk-name').textContent = 'en ligne';
    $('#pk-sub').textContent = !cloudKey(p) ? 'Clé API à ajouter' : d ? `${priceFor(p, d)} pour ${fmtShortDur(d)}` : `${fmtRate(p)} · facturé par ${c.company}`;
  } else {
    const v = state.caps ? pickVariant(m, caps()) : m.variants.webgpu;
    $('#pk-label').textContent = m.label;
    $('#pk-name').textContent = m.name;
    const size = v ? fmtMB(v.sizeMB) : '';
    $('#pk-sub').textContent = !state.caps ? 'Détection du matériel…'
      : !v ? 'Indisponible sur cet appareil'
      : state.cache[m.id] ? `Prêt · ${size} en cache` : `À télécharger · ${size}`;
  }
  // Bouton du dock : le vrai logo de l'IA qui transcrit, le détail au survol, un point vert si l'appli l'a choisie seule
  const logo = $('#model-pick .pk-logo');
  const file = `assets/logos/${p || m.logo}.svg`;
  if (logo && logo.getAttribute('src') !== file) logo.setAttribute('src', file);
  const sum = $('#model-pick summary');
  if (sum) {
    sum.title = `Transcrire avec ${$('#pk-label').textContent} ${$('#pk-name').textContent} · ${$('#pk-sub').textContent}`;
    sum.classList.toggle('on', !p && state.autoTune && store.get('model.manual') !== '1');
  }
}

export function renderLangHint() {
  const m = modelById(state.modelId);
  const el = $('#lang-hint');
  if (el) el.hidden = !!cloudEngine() || !isStreaming(m);
}

export function renderLiveHint() {
  const el = $('#live-hint');
  const m = modelById(state.modelId);
  // Sans carte graphique, l'avertissement général (sous « Transcrire ») suffit
  const p = cloudEngine();
  el.className = p ? 'live-hint' : 'live-hint warn';
  el.textContent = p ? `En direct, le texte est fait sur ton PC ; à la fin, ${ASR_CLOUD[p].label} retranscrit tout l’enregistrement.`
    : isStreaming(m) && state.caps && !caps().webgpu ? 'Voxtral a besoin d’une carte graphique pour suivre en direct.' : '';
}

export async function refreshCache() {
  if (!state.caps) return;
  const models = MODELS.map((m) => {
    const v = pickVariant(m, caps());
    return v && { id: m.id, repo: m.repo, kind: m.kind, device: v.device, dtype: v.dtype };
  }).filter(Boolean);
  try {
    const r = await request({ type: 'cache-status', models }, ['cache']);
    state.cache = r.status;
  } catch { /* ignore */ }
  renderModels();
  renderStorage();
}

export async function renderStorage() {
  try {
    const est = await navigator.storage?.estimate?.();
    if (est) $('#foot-storage').textContent = est.quota ? `Ce navigateur peut garder jusqu’à ${fmtBytes(est.quota)}.` : '';
  } catch { /* ignore */ }
  renderStorageRing();
}

/** Plein à ras bord, Firefox refuse parfois la suppression puis l'accepte un instant après : on réessaie. */
async function dropCache(name) {
  for (let n = 0; n < 5; n++) {
    try { await caches.delete(name); return true; } catch { await new Promise((r) => setTimeout(r, 200 * 2 ** n)); }
  }
  return false;
}

/** Efface les modèles d'IA téléchargés (caches du navigateur), sans toucher aux réunions, audios ni à l'appli. */
export async function freeModels() {
  if (state.phase !== 'idle') return toast('Attends la fin de la transcription en cours.', 'warn');
  if (!(await ask('Libérer la place des modèles ?', 'Les modèles d’IA téléchargés sont effacés de ce navigateur. Tes réunions et tes audios ne sont pas touchés. Les modèles se retéléchargeront la prochaine fois qu’ils serviront.', 'Libérer la place'))) return;
  const more = askMoreRoom(); // juste après le clic : Firefox propose alors de garder les données durablement (bien plus de place)
  const before = (await navigator.storage?.estimate?.().catch(() => null))?.usage || 0;
  // Plein à ras bord, Firefox peut refuser de lister les caches : on vise alors directement celui des modèles
  const names = await caches.keys().catch(() => ['transformers-cache']);
  let failed = false;
  for (const k of names) {
    if (k.startsWith('rjb-')) continue; // rjb-… : l'appli elle-même (hors connexion)
    // Firefox ne rend la place d'un cache supprimé qu'une fois fermé partout : on vide d'abord ses entrées si possible
    try { const c = await caches.open(k); for (const r of await c.keys()) await c.delete(r); } catch { /* on supprime quand même */ }
    if (!(await dropCache(k))) failed = true;
  }
  const after = (await navigator.storage?.estimate?.().catch(() => null))?.usage || 0;
  if (!failed && before > after) toast(`${fmtBytes(before - after)} libérés.`, 'ok');
  else if (!failed) { // Firefox ne rend la place qu'une fois le cache fermé partout : un rechargement suffit
    toast('Place libérée. La page se recharge pour la récupérer…', 'ok');
    return setTimeout(() => location.reload(), 1500);
  }
  else if (await more) toast('Le navigateur t’a donné plus de place.', 'ok');
  else toast('Le navigateur est trop plein pour libérer la place du premier coup. Réessaie dans un instant ; si ça bloque encore, ferme-le complètement puis rouvre-le.', 'warn', 10_000);
  refreshCache();
  renderStorage();
}
