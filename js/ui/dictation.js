// Dicter sa question à l'Assistant. La voix est transcrite sur l'appareil (Cohere ou Whisper), jamais envoyée ni gardée :
// seul le texte arrive dans le champ, à relire avant d'envoyer.
// Moteur à part (son propre worker) : on peut dicter pendant qu'une transcription tourne. Il s'éteint après 3 min.

import { Recorder } from '../audio.js';
import { MODELS, isStreaming, pickVariant, speaks } from '../config.js';
import { hush, stopClip } from './clips.js';
import { $, caps, modelById, state, toast } from './core.js';
import { applyLexiconTo } from './doc.js';
import { micBusy, sound } from './recording.js';
import { calm } from './motion.js';

const MAX_S = 60; // une question, pas une réunion
const QUIET_S = 1.8; // on se tait : c'est fini
const NOTHING_S = 8; // rien entendu du tout
const IDLE_MS = 180_000;
const BARS = 14;

const now = { phase: '', run: 0, send: false }; // phase : '' | start | listen | write
let pcm = [];
let ear = null; // écoute du silence : { floor, loud, last, t }

/** Une dictée est-elle en cours ? */
export const dictating = () => !!now.phase;

// ---------- Moteur ----------
let engine = null; // { worker, ready }
let idleTimer = 0;
let jobs = 0;

function call(worker, msg, done, { transfer = [], onProgress } = {}) {
  return new Promise((resolve, reject) => {
    const end = (fn, x) => {
      worker.removeEventListener('message', onMsg);
      worker.removeEventListener('error', onErr);
      fn(x);
    };
    const onErr = (e) => { e.preventDefault?.(); end(reject, new Error(e.message || 'moteur arrêté')); };
    const onMsg = ({ data: m }) => {
      if (m.jobId != null && m.jobId !== msg?.jobId) return;
      if (m.type === 'load-progress') onProgress?.(m.progress);
      else if (m.type === done) end(resolve, m);
      else if (m.type === 'error') end(reject, new Error(m.message));
    };
    worker.addEventListener('message', onMsg);
    worker.addEventListener('error', onErr);
    if (msg) worker.postMessage(msg, transfer);
  });
}

/** Question courte : Cohere Nano suffit, inutile de charger le grand (3 Go de mémoire) à côté de la transcription. */
const quick = (m) => (m?.id === 'cohere-max' ? modelById('cohere') : m);

/** Modèles à essayer : celui choisi pour les transcriptions s'il est déjà là et rapide (carte graphique, ou Cohere même sans), sinon Whisper Base, livré avec l'appli. */
function candidates() {
  const mine = quick(modelById(state.modelId));
  const fast = caps().webgpu || mine?.kind === 'cohere';
  const list = fast && mine && !isStreaming(mine) && state.cache[mine.id] && speaks(mine, state.language) ? [{ repo: mine.repo, kind: mine.kind, ...pickVariant(mine, caps()) }] : [];
  const base = MODELS.find((m) => m.variants.wasm?.local);
  return [...list, { repo: base.repo, device: 'wasm', ...base.variants.wasm }];
}

function startEngine() {
  const worker = new Worker(new URL('../asr-worker.js', import.meta.url), { type: 'module' });
  const boot = call(worker, null, 'boot');
  const ready = boot.then(async () => {
    let err;
    for (const v of candidates()) {
      try {
        return await call(worker, { type: 'load', repo: v.repo, kind: v.kind, device: v.device, dtype: v.dtype, local: !!v.local }, 'ready', { onProgress: (p) => { if (engine) engine.pct = p; if (now.phase === 'write') label(); } });
      } catch (e) { err = e; }
    }
    throw err;
  });
  ready.catch(() => stopEngine()); // l'erreur est dite par `write` ; la prochaine dictée repart de zéro
  engine = { worker, ready, pct: 0, ok: false };
  const mine = engine;
  ready.then(() => { mine.ok = true; }, () => {});
}

function stopEngine() {
  clearTimeout(idleTimer);
  engine?.worker.terminate();
  engine = null;
}

// ---------- Micro ----------
const mic = new Recorder({
  onPcm: (x) => pcm.push(x),
  onDeviceLost: () => finishDictation(),
  onLevel(level, info) {
    if (now.phase !== 'listen' || !info) return;
    const { rms, t } = info;
    // Bruit de la pièce : descend tout de suite, remonte lentement (les blancs entre les mots le retiennent en bas)
    ear.floor = Math.min(0.03, rms, ear.floor * 1.002 + 1e-6);
    if (rms > Math.max(0.008, ear.floor * 2.5)) { ear.loud += t - ear.t; ear.last = t; }
    ear.t = t;
    draw(level, t);
    const heard = ear.loud > 0.2;
    if (t > MAX_S || (heard ? t - ear.last > QUIET_S : t > NOTHING_S)) finishDictation();
  },
});

// ---------- Affichage ----------
const mouse = matchMedia('(pointer: fine)');
let drawnAt = 0;
/** Niveau de la voix : les barres du champ, et la lueur de la sphère sur l'accueil. */
function draw(level, t) {
  if (t - drawnAt < 0.06 && t >= drawnAt) return;
  drawnAt = t;
  const bars = [...$('#chat-voice').querySelectorAll('u')];
  bars.forEach((b, i) => b.style.setProperty('--v', i < BARS - 1 ? bars[i + 1].style.getPropertyValue('--v') || 0 : Math.min(1, level * 1.6).toFixed(2)));
  if (!calm()) $('#chat .ao-orb .ao-ball')?.style.setProperty('--lvl', Math.min(1, level * 1.6).toFixed(2));
}

function label() {
  const wait = engine && !engine.ok && engine.pct < 99; // premier usage : le modèle arrive
  const text = { '': '', start: 'Un instant…', listen: 'Je t’écoute…', write: wait ? `Préparation… ${Math.round(engine.pct)} %` : 'J’écris ta question…' }[now.phase];
  const el = $('#chat-voice span');
  if (el.textContent !== text) el.textContent = text;
}

function setPhase(phase) {
  now.phase = phase;
  const form = $('#chat-form'), b = $('#chat-mic'), input = $('#chat-input');
  form.classList.toggle('voice', !!phase);
  form.classList.toggle('writing', phase === 'write');
  input.readOnly = !!phase;
  const text = phase ? 'Arrêter la dictée' : 'Dicter ma question';
  b.setAttribute('aria-label', text);
  b.title = phase ? text : `${text} (ta voix reste sur ton appareil)`;
  if (phase !== 'listen') {
    for (const u of $('#chat-voice').querySelectorAll('u')) u.style.removeProperty('--v');
    $('#chat .ao-orb .ao-ball')?.style.removeProperty('--lvl');
  }
  label();
}

// ---------- Dictée ----------
async function startDictation() {
  if (micBusy()) return toast('Un enregistrement est en cours : arrête-le avant de dicter.', 'warn');
  const run = ++now.run;
  now.send = false;
  pcm = [];
  ear = { floor: 0.03, loud: 0, last: 0, t: 0 };
  drawnAt = 0;
  setPhase('start');
  if (mouse.matches) $('#chat-input').focus(); // (au doigt : le clavier s'ouvrirait pour rien)
  hush(); // le micro n'entend que toi
  stopClip();
  clearTimeout(idleTimer);
  if (!engine) startEngine(); // le modèle se prépare pendant que tu parles
  try {
    await mic.start({ pcm: true, settings: sound });
  } catch (e) {
    if (now.run === run) { setPhase(''); rest(); toast(e.message, 'err', 7000); }
    return;
  }
  if (now.run !== run) return mic.cancel(); // annulé pendant la demande d'autorisation
  setPhase('listen');
}

/** Fin de la parole : on transcrit. `send` : la question part toute seule ensuite. */
export async function finishDictation({ send = false } = {}) {
  if (send) now.send = true;
  if (now.phase !== 'listen') return;
  const run = now.run;
  const heard = ear.loud > 0.2;
  mic.cancel(); // l'audio n'est gardé nulle part
  const audio = new Float32Array(pcm.reduce((n, x) => n + x.length, 0));
  let at = 0;
  for (const x of pcm) { audio.set(x, at); at += x.length; }
  pcm = [];
  if (!heard || !audio.length) { setPhase(''); rest(); return toast('Je n’ai rien entendu. Vérifie ton micro et réessaie.', 'warn'); }
  setPhase('write');
  try {
    const mine = engine;
    await mine.ready;
    if (now.run !== run) return;
    label();
    const jobId = ++jobs;
    const language = state.language === 'auto' ? 'fr' : state.language;
    const r = await call(mine.worker, { type: 'transcribe', jobId, audio, language, quiet: true }, 'result', { transfer: [audio.buffer] });
    if (now.run !== run) return;
    const text = applyLexiconTo(r.segments || []).map((s) => s.text.trim()).join(' ').trim();
    setPhase('');
    if (!text) return toast('Je n’ai pas compris. Réessaie en parlant plus près du micro.', 'warn');
    const input = $('#chat-input');
    input.value = [input.value.trim(), text].filter(Boolean).join(' ').slice(0, 4000);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    if (mouse.matches) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
    if (now.send) $('#chat-form').requestSubmit();
  } catch (e) {
    console.warn('Dictée', e);
    if (now.run !== run) return;
    setPhase('');
    stopEngine();
    toast('La dictée n’a pas pu démarrer. Vérifie ta connexion et réessaie.', 'err', 7000);
  } finally {
    if (now.run === run) rest();
  }
}

/** Abandon : rien n'est écrit. */
export function cancelDictation() {
  if (!now.phase) return;
  now.run++;
  mic.cancel();
  pcm = [];
  setPhase('');
  rest();
}

/** Plus de dictée : le moteur s'éteint au bout d'un moment, pour rendre la mémoire. */
function rest() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(stopEngine, IDLE_MS);
}

export async function bindDictation() {
  const b = $('#chat-mic');
  if (!(await Recorder.isAvailable())) return; // pas de micro dans ce navigateur : pas de bouton
  $('#chat-voice').insertAdjacentHTML('beforeend', `<i aria-hidden="true">${'<u></u>'.repeat(BARS)}</i>`);
  $('#chat-voice').querySelectorAll('u').forEach((u, i) => u.style.setProperty('--i', i));
  setPhase('');
  b.hidden = false;
  b.addEventListener('click', () => (now.phase === 'listen' ? finishDictation() : now.phase ? cancelDictation() : startDictation()));
  $('#chat-form').addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !now.phase) return;
    e.preventDefault();
    e.stopPropagation();
    cancelDictation();
  }, true);
}
