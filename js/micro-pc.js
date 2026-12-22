// Prototype « micro d'un téléphone », page du PC (micro-pc.html) : affiche le QR code, reçoit la voix,
// l'écrit au fur et à mesure avec Whisper Base (dans l'appli), puis donne le son à réécouter.
import { Recorder } from './audio.js';
import { MODELS } from './config.js';
import { fmtClock } from './exporters.js';
import { LiveSession } from './live.js';
import { PhoneHost } from './micro-link.js';
import qrcode from './vendor/qrcode.js';

const $ = (id) => document.getElementById(id);
const ROUTES = { wifi: 'en direct, sur le même réseau', internet: 'en direct, par Internet', relais: 'par un relais', direct: 'en direct' };
const BASE = MODELS.find((m) => m.variants.wasm?.local);
let run = null; // réunion en cours

const step = (s) => { $('pc').dataset.step = s; };
const alert = (t) => { $('alert').textContent = t; $('alert').hidden = !t; };

/** QR code en SVG : une case par carré, avec la marge blanche de 4 cases exigée par la norme. */
function drawQr(text) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) d += `M${x + 4} ${y + 4}h1v1h-1z`;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${n + 8} ${n + 8}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'QR code à scanner avec le téléphone');
  svg.setAttribute('shape-rendering', 'crispEdges');
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('d', d);
  path.setAttribute('fill', '#000');
  svg.append(path);
  $('qr').replaceChildren(svg);
}

/** Moteur de transcription, à part de celui de l'appli. */
class Engine {
  constructor(onProgress) {
    this.jobs = 0;
    this.worker = new Worker(new URL('./asr-worker.js', import.meta.url), { type: 'module' });
    const v = BASE.variants.wasm;
    this.ready = this._wait('boot').then(() => {
      const p = this._wait('ready', { onProgress });
      this.worker.postMessage({ type: 'load', repo: BASE.repo, device: 'wasm', dtype: v.dtype, local: true });
      return p;
    });
  }

  _wait(done, { jobId = null, onProgress } = {}) {
    return new Promise((resolve, reject) => {
      const end = (fn, x) => { this.worker.removeEventListener('message', hear); this.worker.removeEventListener('error', crash); fn(x); };
      const crash = (e) => end(reject, new Error(e.message || 'moteur'));
      const hear = ({ data: m }) => {
        if (m.jobId != null && m.jobId !== jobId) return;
        if (m.type === done) end(resolve, m);
        else if (m.type === 'error') end(reject, new Error(m.message));
        else if (m.type === 'load-progress') onProgress?.(m.progress);
      };
      this.worker.addEventListener('message', hear);
      this.worker.addEventListener('error', crash);
    });
  }

  async write(audio, offsetS, long = false) {
    const jobId = ++this.jobs;
    const p = this._wait('result', { jobId });
    this.worker.postMessage({ type: 'transcribe', jobId, audio, language: 'fr', chunkLengthS: long ? 30 : 0, strideLengthS: long ? 5 : 0, offsetS, quiet: true }, [audio.buffer]);
    return (await p).segments || [];
  }
}

function showText(segs, wip = []) {
  const line = (s, cls) => { const p = document.createElement('p'); p.className = cls; p.textContent = `${fmtClock(s.start)}  ${s.text.trim()}`; return p; };
  $('text').replaceChildren(...segs.map((s) => line(s, '')), ...wip.map((s) => line(s, 'wip')));
  $('text').scrollTop = $('text').scrollHeight;
}

/** La voix du téléphone passe par ce mélange : après une coupure, le nouveau flux s'y rebranche sans arrêter l'enregistrement. */
function makeBus() {
  const ctx = new AudioContext();
  const out = ctx.createMediaStreamDestination();
  let node = null;
  const pull = new Audio(); // Chrome ne fait couler un son WebRTC que s'il est aussi lu par un élément audio
  pull.muted = true;
  return {
    stream: out.stream,
    plug(stream) {
      node?.disconnect();
      pull.srcObject = stream;
      pull.play().catch(() => {});
      node = ctx.createMediaStreamSource(stream);
      node.connect(out);
    },
    close() { pull.srcObject = null; ctx.close(); },
  };
}

function onState(r, s) {
  if (run !== r) return;
  if (s.phase === 'link') $('wait-text').textContent = `${s.name} se connecte…`;
  if (s.phase === 'lost') $('wait-text').textContent = `La connexion avec ${s.name} n’aboutit pas. Mets les deux appareils sur le même Wi-Fi.`;
  if (s.phase === 'live' || s.phase === 'lost') $('who').textContent = `Micro de ${s.name}`;
  $('live-text').textContent = s.phase === 'left' ? `${s.name} a quitté la réunion. Pour revenir, il suffit de recharger la page sur le téléphone.`
    : s.phase === 'lost' ? 'Connexion perdue : le téléphone réessaie tout seul.'
    : s.muted ? 'Micro coupé sur le téléphone.'
    : s.hidden ? 'La page est cachée sur le téléphone : la voix peut se couper.'
    : `Connecté ${ROUTES[s.route] || ''}.`;
}

async function onStream(r, stream) {
  if (run !== r) return;
  r.bus.plug(stream);
  if (r.started) return;
  r.started = true;
  step('live');
  r.live = new LiveSession({
    transcribeWindow: (pcm, at) => r.engine.write(pcm, at),
    onUpdate: (l) => showText(l.committed, l.tentative),
    onError: () => { $('engine').textContent = 'Le texte en direct s’est arrêté. Le son continue d’être enregistré.'; },
  });
  r.engine.ready.then(() => { r.live.ready = true; $('engine').textContent = ''; }, () => { $('engine').textContent = 'Le modèle de transcription ne s’est pas chargé. Le son est quand même enregistré.'; });
  r.rec = new Recorder({
    onPcm: (x) => r.live.push(x),
    onLevel: (v) => $('level').style.setProperty('--v', v.toFixed(2)),
    onTick: (t) => { const c = fmtClock(t); if ($('clock').textContent !== c) $('clock').textContent = c; },
  });
  try {
    await r.rec.start({ pcm: true, capture: 'system', sys: r.bus.stream });
  } catch {
    alert('L’enregistrement n’a pas démarré. Recharge la page, puis réessaie.');
  }
}

async function start() {
  alert('');
  showText([]);
  $('show').disabled = true;
  $('engine').textContent = 'Préparation de la transcription…';
  const r = (run = { bus: makeBus(), started: false });
  r.engine = new Engine((p) => { if (run === r) $('engine').textContent = `Préparation de la transcription… ${Math.round(p)} %`; });
  r.engine.ready.catch(() => {});
  r.host = new PhoneHost({ onStream: (s) => onStream(r, s), onState: (s) => onState(r, s) });
  try {
    await r.host.open();
  } catch {
    r.host.close();
    r.engine.worker.terminate();
    r.bus.close();
    run = null;
    alert('Impossible de préparer le QR code. Vérifie ta connexion Internet, puis réessaie.');
    return;
  } finally { $('show').disabled = false; }
  r.url = new URL(`micro.html#${r.host.secret}`, location.href).href;
  $('wait-text').textContent = 'En attente d’un téléphone…';
  drawQr(r.url);
  step('wait');
}

async function stop() {
  const r = run;
  $('stop').disabled = true;
  r.host.close();
  const res = await r.rec.stop();
  r.bus.close();
  $('stop').disabled = false;
  if (r.audioUrl) URL.revokeObjectURL(r.audioUrl);
  r.audioUrl = res ? URL.createObjectURL(res.blob) : '';
  $('player').src = r.audioUrl;
  $('save').href = r.audioUrl;
  $('save').download = `reunion-telephone.${/mp4/.test(res?.blob.type) ? 'm4a' : 'webm'}`;
  $('done-text').textContent = 'Je relis tout le son pour finir le texte…';
  step('done');
  await r.live.stop();
  try {
    await r.engine.ready;
    const segs = r.live.len > 8000 ? await r.engine.write(r.live.pcm, 0, true) : [];
    if (run !== r) return;
    showText(segs);
    $('done-text').textContent = segs.length ? 'Le texte est prêt.' : 'Aucune parole entendue.';
  } catch {
    if (run === r) $('done-text').textContent = 'Le texte n’a pas pu être fini, mais tu peux réécouter le son.';
  } finally { r.engine.worker.terminate(); }
}

$('show').addEventListener('click', start);
$('stop').addEventListener('click', stop);
$('again').addEventListener('click', () => { run?.engine.worker.terminate(); run = null; $('player').removeAttribute('src'); step('start'); start(); });
$('copy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(run.url); $('copy').textContent = 'Adresse copiée'; } catch { alert(run.url); }
  setTimeout(() => { $('copy').textContent = 'Copier l’adresse'; }, 2000);
});
window.addEventListener('beforeunload', (e) => { if ($('pc').dataset.step === 'live') e.preventDefault(); });
window.addEventListener('pagehide', () => run?.host.close());
window.__micro = { get run() { return run; } };
