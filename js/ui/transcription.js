// Transcription d’un fichier : chargement du modèle, tâche, reprise.

import { Audios, History, newId } from '../history.js';
import { Auth, Sync } from '../cloud.js';
import { CHUNKING, DEFAULT_MODEL, LANGUAGES, SAMPLE_RATE as SR, isStreaming, lighterModel, pickVariant, speaks } from '../config.js';
import { fmtClock } from '../exporters.js';
import { speechStart } from '../audio.js';
import { aiProgress, aiStart, aiStop } from './ai-aura.js';
import { $, ask, caps, fmtDuration, fmtMB, modelById, progress, state, status, store, toast } from './core.js';
import { applyLexiconTo, showDoc, showWaiting, updateButtons } from './doc.js';
import { listeners, refreshCache, renderEngine, renderModels, renderStorage, request, startWorker, worker } from './engine.js';
import { renderHistory } from './history.js';
import { lookingAt, notify } from './notifs.js';
import { ensureAudioStored, loadDocAudio, micBusy } from './recording.js';
import { mobile } from './sound.js';
import { identifySpeakers } from './speakers.js';
import { autoTranslate } from './translation.js';
import { shouldAutoVerify, stopVerify, verifyDoc } from './verify-ui.js';
import { askAudioStorage, dropAudioIfNone } from './storage-ui.js';
import { ASR_CLOUD, cloudTranscribe } from '../cloud-asr.js';
import { cloudConsent, cloudEngine, cloudKey, lexiconTerms } from './cloud-engine.js';
import { scrollMode } from './motion.js';

// ======================================================================
// Transcription (reprise + repli automatiques)
// ======================================================================
export async function ensureLoaded(model) {
  const v = pickVariant(model, caps());
  if (!v) {
    const err = new Error(`${model.name} nécessite une carte graphique compatible WebGPU.`);
    err.kind = 'unsupported';
    throw err;
  }
  const key = `${model.repo}|${v.device}|${JSON.stringify(v.dtype)}`;
  if (state.loadedKey === key) return v;
  if (state.phase === 'idle') {
    state.phase = 'loading';
    updateButtons();
  }
  // Un seul chargement à la fois : on rejoint celui en cours s'il concerne le même modèle.
  if (state.loading?.key !== key) {
    const promise = request({ type: 'load', repo: model.repo, kind: model.kind, device: v.device, dtype: v.dtype, local: !!v.local }, ['ready'])
      .finally(() => { if (state.loading?.promise === promise) state.loading = null; });
    state.loading = { key, promise };
  }
  await state.loading.promise;
  state.loadedKey = key;
  state.cache[model.id] = true;
  renderModels();
  renderStorage();
  return v;
}

/**
 * Modèle à utiliser pour cette langue : celui choisi, ou un Whisper s'il ne la connaît pas (Cohere et le russe,
 * par exemple). Le choix de l'utilisateur ne change pas : il vaut toujours pour les autres langues.
 */
export function modelFor(language = state.language, { tell = false } = {}) {
  const mine = modelById(state.modelId);
  if (speaks(mine, language)) return mine;
  const other = modelById(caps().webgpu || state.cache.turbo ? 'turbo' : 'base');
  const name = (LANGUAGES.find(([c]) => c === language)?.[1] || 'cette langue').toLowerCase();
  if (tell) toast(`${mine.name} ne connaît pas le ${name} : cette transcription se fait avec ${other.name}.`, 'info', 7000);
  return other;
}

export function newDoc(fields) {
  return {
    id: newId(),
    createdAt: Date.now(),
    title: 'Transcription',
    source: '',
    audioId: null,
    modelId: state.modelId,
    model: modelById(state.modelId).name,
    device: null,
    language: state.language,
    durationS: 0,
    processingS: null,
    status: 'done', // done | running | interrupted | live | waiting (enregistré, à transcrire plus tard)
    job: null,
    segments: [],
    ...fields,
  };
}

export async function persist(doc = state.doc) {
  if (!doc) return;
  doc.updatedAt = Date.now();
  const u = Auth.user();
  if (u && !doc.owner) doc.owner = u.email; // créée avec un compte : rangée dans ce compte
  const ok = await saveDoc(doc);
  scheduleHistory();
  if (doc.status !== 'running' && doc.status !== 'live') Sync.schedule();
  return ok;
}

/** Plus de place pour ce site dans le navigateur (Firefox en accorde nettement moins qu'Edge ou Chrome). */
export const storageFull = (e) => /QuotaExceeded|NO_DEVICE_SPACE|quota/i.test(`${e?.name} ${e?.message}`);

/** Demande au navigateur de garder les données durablement : Firefox accorde alors bien plus de place. */
export async function askMoreRoom() {
  try {
    if (await navigator.storage?.persisted?.()) return false; // déjà accordé : la place manque vraiment
    // Firefox affiche une question à l'utilisateur : on n'attend pas indéfiniment sa réponse
    return await Promise.race([navigator.storage?.persist?.() ?? false, new Promise((ok) => setTimeout(() => ok(false), 20_000))]);
  } catch { return false; }
}

let warnedAt = 0;
/** Enregistre la réunion ; en cas d'échec, le dit clairement (avant, l'erreur passait inaperçue). */
async function saveDoc(doc) {
  try { await History.put(structuredClone(doc)); return true; } catch (e) {
    let err = e;
    if (storageFull(e) && await askMoreRoom()) {
      try { await History.put(structuredClone(doc)); return true; } catch (e2) { err = e2; }
    }
    console.warn('Historique indisponible', err);
    if (Date.now() - warnedAt > 5_000) {
      warnedAt = Date.now();
      toast(storageFull(err)
        ? 'Plus de place dans ce navigateur : la modification n’est pas enregistrée. Libère de la place dans Paramètres → Stockage et confidentialité.'
        : 'Enregistrement impossible dans ce navigateur : la modification n’est pas gardée.', 'err', 10_000);
    }
    return false;
  }
}

/** Transcriptions du compte connecté (ou, sans compte, celles faites sans compte). */
export const isMine = (d) => (Auth.user() ? d.owner === Auth.user().email : !d.owner);

/** Audio d'une transcription : dans ce navigateur, sinon récupéré du Google Drive. */
export async function getAudio(id) {
  if (!id) return null;
  const a = await Audios.get(id).catch(() => null);
  if (a?.blob) return a;
  if (!Sync.enabled()) return null;
  status('Récupération de l’audio depuis Google Drive…');
  const r = await Sync.pullAudio(id).catch(() => null);
  status('');
  return r;
}

let histTimer = 0;
function scheduleHistory() {
  clearTimeout(histTimer);
  histTimer = setTimeout(renderHistory, 800);
}

/** Premier téléchargement d'un gros modèle : on prévient avant. */
export async function confirmBigDownload(model) {
  const v = pickVariant(model, caps());
  if (!v || state.cache[model.id] || v.sizeMB < 1000) return true;
  return !!(await ask(
    'Gros téléchargement',
    `${model.name} pèse ${fmtMB(v.sizeMB)}. Il sera téléchargé une seule fois puis gardé dans le navigateur. Selon ta connexion, compte de quelques minutes à plus d’un quart d’heure.`,
    'Télécharger'
  ));
}

/** Moteur en ligne choisi mais pas de clé : on ouvre le choix du moteur sur le champ de la clé. */
export function askCloudKey(p) {
  const pick = $('#model-pick');
  if (pick) {
    pick.open = true;
    setTimeout(() => $(`#models .mk-key[data-p="${p}"] input`)?.focus(), 50);
  }
  status(`Ajoute ta clé API ${ASR_CLOUD[p].label} pour transcrire en ligne, ou choisis un modèle sur ton PC.`, 'warn');
}

/** Transcription en ligne d'un fichier importé. */
async function startCloudTranscription(p) {
  const a = state.audio;
  if (!cloudKey(p)) return askCloudKey(p);
  if (!(await cloudConsent(p, a.durationS))) return;
  if (!a.where) a.where = await askAudioStorage({ name: a.name, durationS: a.durationS });
  const audioId = await ensureAudioStored();
  const doc = newDoc({
    title: a.name.replace(/\.[a-z0-9]{2,4}$/i, ''),
    source: a.name,
    audioId,
    cloud: p,
    model: `${ASR_CLOUD[p].label} (en ligne)`,
    durationS: a.durationS,
    status: 'running',
    job: cloudJob(p, state.language),
    ...(a.event ? { event: a.event, title: a.event.title } : {}),
    ...(a.phones ? { phones: a.phones } : {}),
    ...(a.where ? { audioWhere: a.where } : {}),
  });
  a.docId = doc.id;
  await persist(doc);
  await runJob(doc);
}

/** Tâche de transcription en ligne (fallback : texte du direct, gardé si l'envoi échoue). */
export const cloudJob = (p, language, fallback = null) => ({ cloud: p, modelId: state.modelId, language, fromS: 0, baseSegments: [], seqs: [], total: null, chunks: null, ...(fallback ? { fallback } : {}) });

export async function startTranscription() {
  if (!state.audio || state.phase !== 'idle' || micBusy()) return;
  if (cloudEngine()) return startCloudTranscription(cloudEngine());
  const model = modelFor(state.language, { tell: true });
  if (model.heavy && !caps().webgpu) {
    const ok = await ask(
      'Modèle lourd sans carte graphique',
      `WebGPU n’est pas disponible : ${model.name} tournera sur le processeur et peut prendre plusieurs fois la durée de l’audio (téléchargement ${fmtMB(pickVariant(model, caps()).sizeMB)}). ${speaks(modelById(DEFAULT_MODEL), state.language) ? `${modelById(DEFAULT_MODEL).name} est bien plus rapide ici.` : ''}`,
      'Continuer quand même'
    );
    if (!ok) return;
  }
  if (!(await confirmBigDownload(model))) return;
  const a = state.audio;
  if (!a.where) a.where = await askAudioStorage({ name: a.name, durationS: a.durationS });
  const audioId = await ensureAudioStored();
  const doc = newDoc({
    title: a.name.replace(/\.[a-z0-9]{2,4}$/i, ''),
    source: a.name,
    audioId,
    modelId: model.id,
    model: model.name,
    durationS: a.durationS,
    status: 'running',
    job: { modelId: model.id, language: state.language, fromS: 0, baseSegments: [], seqs: [], total: null },
    ...(a.event ? { event: a.event, title: a.event.title } : {}),
    ...(a.phones ? { phones: a.phones } : {}),
    ...(a.where ? { audioWhere: a.where } : {}),
  });
  a.docId = doc.id;
  await persist(doc);
  await runJob(doc);
}

/**
 * Lance ou reprend une transcription. Les blocs déjà faits (doc.job.seqs) ne sont pas refaits.
 * Plantage du moteur → redémarrage et reprise automatique (2 fois max).
 * go: false : lancée toute seule (fin d'un enregistrement) alors qu'on est déjà parti sur une autre page.
 */
export async function runJob(doc, { go = true } = {}) {
  if (state.phase !== 'idle' || micBusy()) return;
  hideResume();
  showDoc(doc, { editable: false, go });
  if (!(await loadDocAudio(doc))) {
    toast('L’audio de cette transcription n’est plus disponible : impossible de reprendre.', 'err');
    doc.status = 'done';
    doc.partial = true;
    doc.job = null;
    await persist(doc);
    return showDoc(doc, { go: false });
  }
  if (doc.job.cloud) return runCloudJob(doc);
  // Reprise en milieu d'audio : on démarre au début de la parole (Whisper date mal après un silence).
  if (doc.job.fromS > 0 && !doc.job.seqs.length) doc.job.fromS = skipLeadingSilence(state.audio.pcm, doc.job.fromS);
  let model = modelById(doc.job.modelId);
  if (!model) {
    // Commencée avec un modèle qui n'est plus dans l'appli (Whisper Small) : ses blocs ne servent pas à un autre
    model = modelFor(doc.job.language);
    Object.assign(doc.job, { seqs: [], total: null });
  }
  let v;
  let crashes = 0;
  showWaiting(true);
  // L'aura alimente le bloc de cette transcription : sa ligne sur l'Accueil, la barre d'avancement ailleurs
  aiStart('transcribe', () => (state.page === 'home' ? $(`#dash-last[data-doc="${CSS.escape(doc.id)}"]`) : $('#progress-block')), { doc: doc.id });

  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      v = await ensureLoaded(model);
      Object.assign(doc, { status: 'running', modelId: model.id, model: model.name, device: v.device });
      doc.job.modelId = model.id;
      await persist(doc);
      state.phase = 'transcribing';
      updateButtons();
      const done = doc.job.seqs.length;
      const unit = isStreaming(model) ? 'partie' : 'bloc';
      progress.show(done ? `Reprise ${unit === 'partie' ? 'à la partie' : 'au bloc'} ${done + 1}${doc.job.total ? ` / ${doc.job.total}` : ''}…` : 'Transcription…', {
        value: doc.job.total ? (done / doc.job.total) * 100 : 0,
        sub: done ? 'Les blocs déjà transcrits ne sont pas refaits' : 'Analyse du premier bloc',
      });
      aiProgress('transcribe', doc.job.total ? (done / doc.job.total) * 100 : null);
      const pcm = state.audio.pcm.slice(Math.round(doc.job.fromS * SR));
      const jobId = ++state.jobId;
      state.run = { doc, jobId, lastAt: performance.now(), maxBlockMs: 0, heavy: !!model.heavy && v.device === 'wasm' };
      const res = await request(
        {
          type: 'transcribe', jobId, audio: pcm, language: doc.job.language,
          chunkLengthS: CHUNKING.chunkLengthS, strideLengthS: CHUNKING.strideLengthS,
          offsetS: doc.job.fromS, resumeSeqs: doc.job.seqs,
        },
        ['result', 'cancelled'],
        [pcm.buffer]
      );
      if (res.type === 'cancelled') {
        stopByUser(doc);
      } else {
        doc.processingS = (doc.processingS || 0) + res.seconds;
        finalizeDoc(doc, res.segments);
        if (lookingAt(doc.id)) toast(`Transcription terminée en ${fmtDuration(res.seconds)}.`, 'ok'); // (ailleurs : l'alerte de finalizeDoc)
      }
      break;
    } catch (err) {
      console.error(err);
      if (err.kind === 'cancelled') { stopByUser(doc); break; }
      if (err.kind === 'crash') {
        if (++crashes > 2) {
          status('Le moteur s’est arrêté plusieurs fois. Essaie un modèle plus léger, puis « Reprendre ».', 'err');
          doc.status = 'interrupted';
          break;
        }
        toast(`Le moteur de transcription s’est arrêté. Reprise automatique ${isStreaming(model) ? 'à la partie' : 'au bloc'} ${doc.job.seqs.length + 1}…`, 'warn', 7000);
        await startWorker().catch(() => {});
        continue;
      }
      const next = fallbackFor(err, model, doc.job.language);
      if (!next) {
        const msg = err.kind === 'network'
          ? 'Téléchargement impossible : vérifie la connexion (huggingface.co et cdn.jsdelivr.net doivent être accessibles pour le premier chargement).'
          : `Erreur : ${err.message}`;
        status(msg, 'err');
        toast(msg, 'err', 8000);
        doc.status = 'interrupted';
        break;
      }
      toast(next.reason, 'warn', 8000);
      status(next.reason, 'warn');
      if (next.wasm) {
        // Même modèle sur le processeur : les blocs déjà faits restent valables.
        state.forceWasm = true;
        renderEngine();
        await startWorker();
        await refreshCache();
      }
      if (next.model) {
        // Autre modèle : on repart de zéro sur la partie restante.
        model = next.model;
        state.modelId = model.id;
        store.set('model', model.id);
        doc.job.seqs = [];
        doc.job.total = null;
        renderModels();
        await startWorker();
      }
    }
  }
  await endJob(doc);
}

async function endJob(doc) {
  state.run = null;
  aiStop('transcribe');
  if (doc.status === 'running') doc.status = 'interrupted';
  // Envoi en ligne interrompu au tout début : le texte du direct reste affiché en attendant « Reprendre »
  if (doc.status === 'interrupted' && doc.job?.fallback && !doc.job.baseSegments.length) doc.segments = doc.job.fallback;
  await persist(doc);
  state.phase = 'idle';
  showWaiting(false);
  progress.hide();
  showDoc(doc, { go: false });
  renderResume(doc);
  if (doc.status === 'interrupted' && doc.stopReason !== 'user' && !lookingAt(doc.id)) notify({ kind: 'warn', title: 'Transcription interrompue', text: `« ${doc.title} » : ouvre-la pour la reprendre`, docId: doc.id });
}

/**
 * Transcription en ligne : blocs de quelques minutes envoyés au fournisseur choisi. Chaque bloc terminé
 * est sauvegardé ; « Reprendre » repart du premier bloc manquant.
 */
async function runCloudJob(doc) {
  const p = doc.job.cloud;
  const c = ASR_CLOUD[p];
  const key = cloudKey(p);
  if (!key) {
    doc.status = 'interrupted';
    await endJob(doc);
    return askCloudKey(p);
  }
  const ctrl = new AbortController();
  const t0 = performance.now();
  const job = doc.job;
  const pending = new Map();
  let doneS = job.chunks?.[job.seqs.length]?.start ?? job.fromS;
  const total = () => job.chunks?.length || 0;
  const show = () => {
    const pct = total() ? (job.seqs.length / total()) * 100 : 0;
    progress.show(job.seqs.length ? `Transcription en ligne · bloc ${job.seqs.length} / ${total()}` : `Envoi à ${c.label}…`, {
      value: total() ? pct : null,
      sub: job.seqs.length < total() ? `${fmtClock(doneS)} / ${fmtClock(state.audio.durationS)} d’audio transcrit par ${c.label} · progression sauvegardée` : 'Finalisation…',
    });
    aiProgress('transcribe', total() ? pct : null);
  };
  Object.assign(doc, { status: 'running', cloud: p, model: `${c.label} (en ligne)`, device: null });
  await persist(doc);
  state.phase = 'transcribing';
  state.run = { doc, cloud: p, abort: ctrl, jobId: ++state.jobId, lastAt: performance.now(), maxBlockMs: 0 };
  updateButtons();
  showWaiting(true);
  aiStart('transcribe', () => (state.page === 'home' ? $(`#dash-last[data-doc="${CSS.escape(doc.id)}"]`) : $('#progress-block')), { doc: doc.id });
  show();
  try {
    await cloudTranscribe(p, {
      key,
      pcm: state.audio.pcm,
      fromS: job.fromS,
      chunks: job.chunks,
      done: job.seqs.length,
      language: job.language,
      vocab: lexiconTerms(),
      signal: ctrl.signal,
      onPlan: (chunks, model) => {
        job.chunks = chunks;
        job.total = chunks.length;
        job.cloudModel = model.id;
        persist(doc);
        show();
      },
      onChunk: (i, segs) => {
        pending.set(i, segs);
        // On ne garde que les blocs qui se suivent depuis le début : c'est ce que « Reprendre » sait refaire
        while (pending.has(job.seqs.length)) {
          const k = job.seqs.length;
          job.baseSegments.push(...pending.get(k));
          pending.delete(k);
          job.seqs.push(k);
          doneS = job.chunks[k].end;
          job.fromS = doneS;
        }
        state.run.lastAt = performance.now();
        doc.segments = job.baseSegments.slice();
        persist(doc);
        if (state.doc === doc) showDoc(doc, { editable: false, go: false });
        showWaiting(job.seqs.length < total());
        show();
      },
      onWait: (sec, e) => progress.show(`${c.label} est occupé…`, { value: total() ? (job.seqs.length / total()) * 100 : null, sub: `Nouvel essai dans ${sec} s${e?.kind === 'network' ? ' (connexion coupée)' : ''} · progression sauvegardée` }),
    });
    doc.processingS = (doc.processingS || 0) + (performance.now() - t0) / 1000;
    state.run = null;
    aiStop('transcribe');
    delete job.fallback;
    finalizeDoc(doc, []);
    if (lookingAt(doc.id)) toast(`Transcription par ${c.label} terminée en ${fmtDuration((performance.now() - t0) / 1000)}.`, 'ok');
    return;
  } catch (err) {
    console.error(err);
    if (err.kind === 'cancelled') stopByUser(doc);
    else {
      const msg = err.kind === 'key' || err.kind === 'network' || err.kind === 'quota' ? err.message : `${c.label} n’a pas pu transcrire cet audio : ${err.message}`;
      status(msg, 'err');
      toast(msg, 'err', 9000);
      doc.status = 'interrupted';
    }
  }
  await endJob(doc);
}

export function skipLeadingSilence(pcm, fromS) {
  return speechStart(pcm, Math.round(fromS * SR), pcm.length) / SR;
}

function stopByUser(doc) {
  doc.status = 'interrupted';
  doc.stopReason = 'user';
  toast('Transcription arrêtée. Le texte obtenu est conservé ; « Reprendre » continue là où elle s’est arrêtée.', 'warn', 7000);
}

export function finalizeDoc(doc, newSegments) {
  doc.segments = applyLexiconTo([...doc.job.baseSegments, ...newSegments]);
  delete doc.speakers; // nouveau texte : intervenants à recalculer
  doc.status = 'done';
  doc.job = null;
  doc.stopReason = null;
  doc.autoResumes = 0;
  persist(doc);
  state.phase = 'idle';
  showWaiting(false);
  progress.hide();
  showDoc(doc, { go: false });
  if (lookingAt(doc.id) && matchMedia('(max-width: 980px)').matches) $('#step-result').scrollIntoView({ behavior: scrollMode(), block: 'start' });
  if (!doc.segments.length) status('Aucune parole détectée dans cet audio.', 'warn');
  const next = () => {
    autoTranslate(doc);
    const spk = state.autoSpk && doc.segments.length ? identifySpeakers(doc) : null;
    Promise.resolve(spk).catch(() => {}).finally(() => dropAudioIfNone(doc));
  };
  // (la seconde écoute locale ne sert pas après une IA en ligne, plus précise qu'elle)
  if (!doc.cloud && shouldAutoVerify(doc)) verifyDoc(doc, { mode: 'quick', auto: true }).finally(next);
  else next();
  if (doc.segments.length) notify({ kind: 'ok', title: 'Transcription terminée', text: `« ${doc.title} »${doc.durationS ? ` · ${fmtClock(doc.durationS)}` : ''}`, docId: doc.id, system: true });
}

/** Décide du repli : WebGPU → WASM, ou gros modèle → modèle plus léger. */
function fallbackFor(err, model, language) {
  // Hugging Face injoignable (réseau d'entreprise, pare-feu) : Whisper Base est rangé dans l'appli
  const base = modelById('base');
  if (err.kind === 'network' && !pickVariant(model, caps())?.local && base?.variants.wasm?.local)
    return { model: model.id === base.id ? null : base, wasm: true, reason: `${model.name} n’a pas pu être téléchargé (Hugging Face ne répond pas depuis ce réseau). Bascule sur Whisper Base, rangé dans l’appli.` };
  if (err.kind === 'network' || err.kind === 'integrity') return null;
  const lighter = lighterModel(model.id, language);
  if (err.kind === 'memory' && lighter)
    return { model: lighter, reason: `Mémoire insuffisante pour ${model.name}. Bascule automatique sur ${lighter.name}.` };
  // Modèle sans version processeur : un plus léger reste sur la carte graphique
  if (model.gpuOnly && lighter && (err.kind === 'webgpu' || err.kind === 'unknown'))
    return { model: lighter, reason: `${model.name} n’a pas pu tourner sur ta carte graphique. Bascule automatique sur ${lighter.name}.` };
  if (caps().webgpu && (err.kind === 'webgpu' || err.kind === 'unknown' || err.kind === 'memory'))
    return { wasm: true, reason: 'Le calcul WebGPU a échoué sur cet appareil. Bascule automatique sur le processeur (WASM).' };
  if (lighter) return { model: lighter, reason: `${model.name} n’a pas pu être utilisé (${err.message.slice(0, 80)}). Essai avec ${lighter.name}.` };
  return null;
}

export function cancel() {
  if (state.phase === 'verifying') return stopVerify();
  if (state.phase === 'transcribing' && state.run?.abort) {
    state.run.abort.abort();
    progress.show('Arrêt…', { sub: 'Les blocs déjà transcrits sont gardés' });
  } else if (state.phase === 'transcribing') {
    worker.postMessage({ type: 'cancel' });
    progress.show('Arrêt…', { sub: 'Fin du bloc en cours' });
  } else if (state.phase === 'loading') {
    // Impossible d'interrompre proprement un téléchargement : on redémarre le worker.
    for (const l of [...listeners]) l({ type: 'error', during: 'load', kind: 'cancelled', message: 'Chargement annulé' });
    startWorker().then(refreshCache);
    status('Chargement annulé.');
  }
}

// ---------- Bloc « Reprendre » ----------
let autoTimer = null;

function isResumable(doc) {
  return !!doc && doc.status === 'interrupted' && !!doc.job && (!!doc.audioId || state.audio?.docId === doc.id);
}

export function hideResume() {
  clearInterval(autoTimer);
  autoTimer = null;
  $('#resume-block').hidden = true;
}

/** Affiche « Reprendre » ; avec `auto`, la reprise se lance seule après un compte à rebours. */
export function renderResume(doc = state.doc, { auto = false } = {}) {
  hideResume();
  $('#btn-resume-google').hidden = true;
  $('#btn-resume-dismiss').hidden = doc?.status === 'waiting';
  $('#btn-resume span').textContent = doc?.status !== 'waiting' ? 'Reprendre' : mobile() ? 'Transcrire ici' : 'Transcrire';
  if (doc?.status === 'waiting') return renderWaiting(doc);
  if (!isResumable(doc) || state.phase !== 'idle' || micBusy()) return;
  const j = doc.job;
  const done = j.seqs?.length || 0;
  const unit = !j.cloud && isStreaming(modelById(j.modelId)) ? 'partie' : 'bloc';
  const what = j.total
    ? `${unit} ${done} / ${j.total} (${Math.round((done / j.total) * 100)} %)`
    : j.fromS > 0 ? `reste à partir de ${fmtClock(j.fromS)}` : 'pas encore commencée';
  const base = `${what} · ${j.cloud ? `${ASR_CLOUD[j.cloud]?.label} (en ligne)` : modelById(j.modelId)?.name ?? ''}`;
  $('#resume-title').textContent = doc.stopReason === 'user' ? 'Transcription arrêtée' : 'Transcription interrompue';
  $('#resume-sub').textContent = base;
  $('#resume-block').hidden = false;
  $('#btn-resume').onclick = () => resumeDoc(doc);
  if (auto) {
    let n = 8;
    const tick = () => {
      if (n <= 0) return resumeDoc(doc, { auto: true });
      $('#resume-sub').textContent = `${base} · reprise automatique dans ${n--} s`;
    };
    tick();
    autoTimer = setInterval(tick, 1000);
  }
}

// ---------- Enregistrement à transcrire plus tard ----------
/** Bloc « À transcrire » : le bouton, et sur le téléphone où en est l'envoi vers le PC. */
async function renderWaiting(doc) {
  if (state.phase !== 'idle' || micBusy() || fetching) return;
  $('#resume-title').textContent = 'À transcrire';
  $('#resume-block').hidden = false;
  $('#btn-resume').onclick = () => transcribeWaiting(doc);
  const say = (t) => { $('#resume-sub').textContent = t; };
  if (!mobile()) return say(doc.durationS ? `${fmtClock(doc.durationS)} d’audio` : 'Audio enregistré');
  if (doc.audioWhere !== 'drive') return say('Audio gardé seulement sur cet appareil. Pour l’ouvrir sur ton PC, touche « Audio sur cet appareil » et choisis Google Drive.');
  // (l'audio quitte l'appareil une fois arrivé dans le Drive)
  const here = !!(await Audios.get(doc.audioId).catch(() => null))?.blob;
  if (state.doc?.id !== doc.id || $('#resume-title').textContent !== 'À transcrire') return;
  $('#btn-resume-google').hidden = !(here && Auth.expired());
  say(!here ? 'Envoyé sur ton Google Drive. Ouvre l’appli sur ton PC pour le transcrire.'
    : Auth.expired() ? 'Pas encore envoyé : ta connexion Google a expiré. L’audio est gardé ici en attendant.'
      : 'Envoi vers ton Google Drive… garde l’appli ouverte.');
}

let fetching = false;
/** Transcrit un enregistrement mis de côté : l'audio vient de cet appareil, sinon du Google Drive. */
export async function transcribeWaiting(doc) {
  if (state.phase !== 'idle' || micBusy() || fetching) return toast('Attends la fin de l’opération en cours.', 'warn');
  let p = cloudEngine();
  if (p && !cloudKey(p)) p = null;
  if (p && !(await cloudConsent(p, doc.durationS))) return;
  const model = modelFor(state.language, { tell: !p });
  if (!p && !(await confirmBigDownload(model))) return;
  fetching = true;
  try {
    showDoc(doc, { editable: false });
    hideResume();
    progress.show('Récupération de l’audio…', { sub: doc.audioWhere === 'drive' ? 'Depuis ton Google Drive' : '' });
    await loadDocAudio(doc).catch(() => {});
  } finally { fetching = false; progress.hide(); }
  if (state.audio?.docId !== doc.id) {
    // Rien n'est perdu : la réunion reste à transcrire
    renderResume(doc);
    return toast(Sync.enabled() && Auth.expired() ? 'Ta connexion Google a expiré : reconnecte-toi, puis réessaie.'
      : 'L’audio n’est pas encore arrivé. Ouvre l’appli sur l’appareil qui a enregistré, le temps de l’envoi.', 'warn', 9000);
  }
  Object.assign(doc, {
    status: 'running', language: state.language, durationS: state.audio.durationS, modelId: model.id, model: p ? `${ASR_CLOUD[p].label} (en ligne)` : model.name, ...(p ? { cloud: p } : {}),
    job: p ? cloudJob(p, state.language) : { modelId: model.id, language: state.language, fromS: 0, baseSegments: [], seqs: [], total: null },
  });
  await persist(doc);
  await runJob(doc);
}

// L'envoi vers le Drive avance ou s'arrête : le bloc « À transcrire » le dit
Sync.on(() => { if (state.doc?.status === 'waiting' && !$('#resume-block').hidden) renderResume(); });

async function resumeDoc(doc, { auto = false } = {}) {
  hideResume();
  if (auto) doc.autoResumes = (doc.autoResumes || 0) + 1;
  doc.stopReason = null;
  await runJob(doc);
}

/** Transcriptions de l'utilisateur, terminées ou non, les plus récentes d'abord (anciennes copies de réunions des autres : exclues). */
export async function myDocs() {
  try { return (await History.list()).filter((d) => isMine(d) && !d.fromSpace).sort((a, b) => b.createdAt - a.createdAt); } catch { return []; }
}
