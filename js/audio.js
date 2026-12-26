// Décodage des fichiers audio/vidéo et enregistrement micro.
import { SAMPLE_RATE } from './config.js';

export const ACCEPTED_EXT = ['mp3', 'wav', 'm4a', 'mp4', 'webm', 'ogg', 'oga', 'opus', 'flac', 'aac', 'mov', 'mkv', 'weba'];
export const MAX_FILE_MB = 1500;

// ---------------------------------------------------------------------
// Détection de voix adaptative et amplification pour la transcription
// ---------------------------------------------------------------------
const FRAME = SAMPLE_RATE / 10; // 100 ms

/**
 * Seuil « il y a de la voix » adapté à la pièce : 6 dB au-dessus du bruit de fond
 * (15e centile des trames de 100 ms), borné entre −68 dBFS et −44 dBFS.
 * Un seuil fixe ignorait les voix lointaines captées par un micro de PC.
 */
export function speechThreshold(buf, from = 0, to = buf.length) {
  const n = Math.floor((to - from) / FRAME);
  if (n <= 0) return 0.006;
  const step = Math.max(1, Math.floor(n / 600));
  const fr = [];
  for (let k = 0; k < n; k += step) {
    let e = 0;
    const a = from + k * FRAME;
    for (let i = a; i < a + FRAME; i++) e += buf[i] * buf[i];
    fr.push(Math.sqrt(e / FRAME));
  }
  fr.sort((x, y) => x - y);
  const floor = fr[Math.floor(fr.length * 0.15)];
  return Math.min(0.006, Math.max(0.0004, floor * 2));
}

/**
 * Début de la parole à partir de `from` (avec 250 ms de marge), selon le seuil adaptatif.
 * `hold` : nombre de trames de 100 ms qui doivent se suivre au-dessus du seuil (1 = la première suffit).
 * Avec hold > 1, un bruit bref (clic, fin de la phrase précédente) n'est pas pris pour le début de la voix.
 * Sans voix trouvée, renvoie `to` (à 250 ms près).
 */
export function speechStart(buf, from, to, thr, { hold = 1 } = {}) {
  thr ??= speechThreshold(buf, Math.max(0, to - SAMPLE_RATE * 30), to);
  let i = from, run = 0;
  while (i + FRAME <= to) {
    let e = 0;
    for (let k = i; k < i + FRAME; k++) e += buf[k] * buf[k];
    run = Math.sqrt(e / FRAME) > thr ? run + 1 : 0;
    i += FRAME;
    if (run >= hold) { i -= run * FRAME; break; }
  }
  return Math.max(from, i - SAMPLE_RATE / 4);
}

/**
 * Cale le début de chaque phrase sur le début réel de la voix.
 * Whisper fait commencer une phrase là où finit la précédente : le silence entre deux personnes
 * était compté dans la phrase suivante (jusqu'à 4 s d'avance sur une vraie réunion).
 * On ne fait qu'avancer un début, d'au moins 0,4 s, et seulement si une voix d'au moins 0,3 s
 * est trouvée avant la fin de la phrase. Modifie `segs` en place.
 * @param {Float32Array} buf audio 16 kHz ; `offsetS` : instant (s) de son premier échantillon
 */
export function snapStarts(buf, segs, offsetS = 0, { minShift = 0.4, hold = 3 } = {}) {
  const thr = speechThreshold(buf);
  for (const s of segs) {
    const a = Math.round((s.start - offsetS) * SAMPLE_RATE), e = Math.min(buf.length, Math.round((s.end - offsetS) * SAMPLE_RATE));
    if (!(a >= 0 && e - a > SAMPLE_RATE * minShift)) continue;
    const v = speechStart(buf, a, e, thr, { hold }) / SAMPLE_RATE + offsetS;
    if (v - s.start >= minShift && v < s.end - 0.3) s.start = Math.round(v * 100) / 100;
  }
  return segs;
}

const softClip = (x) => (x > 0.9 ? 0.9 + 0.1 * Math.tanh((x - 0.9) / 0.1) : x < -0.9 ? -0.9 - 0.1 * Math.tanh((-x - 0.9) / 0.1) : x);

/**
 * Amplificateur automatique pour la transcription (n'affecte pas l'enregistrement) :
 * remonte les voix faibles vers −20 dBFS, jusqu'à +30 dB, sans jamais baisser le son.
 * Le gain ne suit que les passages de voix (pas les silences, pour ne pas gonfler le bruit),
 * et il est plafonné pour que les pointes restent sous −3 dBFS : sans ce plafond, il faisait
 * saturer le son déjà monté par le gain automatique du navigateur.
 */
export class LevelBooster {
  constructor({ target = -20, maxGain = 30 } = {}) {
    this.target = target;
    this.maxGain = maxGain;
    this.gainDb = 0;
    this.levels = []; // RMS des derniers blocs (~10 s)
    this.peaks = []; // crêtes des derniers blocs
  }

  process(pcm) {
    let e = 0;
    for (let i = 0; i < pcm.length; i++) e += pcm[i] * pcm[i];
    let pk = 0;
    for (let i = 0; i < pcm.length; i++) if (Math.abs(pcm[i]) > pk) pk = Math.abs(pcm[i]);
    this.levels.push(Math.sqrt(e / Math.max(1, pcm.length)));
    this.peaks.push(pk);
    if (this.levels.length > 120) { this.levels.shift(); this.peaks.shift(); }
    if (this.levels.length >= 12) {
      const sorted = [...this.levels].sort((a, b) => a - b);
      const thr = Math.max(0.0003, sorted[Math.floor(sorted.length * 0.15)] * 2);
      const speech = sorted.filter((x) => x > thr);
      if (speech.length >= 5) {
        const lvl = 20 * Math.log10(speech[Math.floor(speech.length * 0.75)]);
        const peaks = [...this.peaks].sort((a, b) => a - b);
        const headroom = -3 - 20 * Math.log10(Math.max(1e-6, peaks[Math.floor(peaks.length * 0.98)]));
        const want = Math.max(0, Math.min(this.maxGain, this.target - lvl, headroom));
        this.gainDb += (want - this.gainDb) * 0.15; // variation douce
      }
    }
    if (this.gainDb < 0.5) return pcm;
    const g = Math.pow(10, this.gainDb / 20);
    const out = new Float32Array(pcm.length);
    for (let i = 0; i < pcm.length; i++) out[i] = softClip(pcm[i] * g);
    return out;
  }
}

/** Version « fichier » : même principe, gain unique calculé sur tout l'audio. */
export function boostForAsr(audio, { target = -20, maxGain = 30 } = {}) {
  const n = Math.floor(audio.length / FRAME);
  if (n < 10) return audio;
  const fr = [];
  for (let k = 0; k < n; k++) {
    let e = 0;
    for (let i = k * FRAME; i < (k + 1) * FRAME; i++) e += audio[i] * audio[i];
    fr.push(Math.sqrt(e / FRAME));
  }
  fr.sort((a, b) => a - b);
  const thr = Math.max(0.0003, fr[Math.floor(fr.length * 0.15)] * 2);
  const speech = fr.filter((x) => x > thr);
  if (speech.length < 10) return audio;
  let peak = 0;
  for (let i = 0; i < audio.length; i += 4) if (Math.abs(audio[i]) > peak) peak = Math.abs(audio[i]);
  const headroom = -3 - 20 * Math.log10(Math.max(1e-6, peak)); // jamais de saturation
  const gainDb = Math.max(0, Math.min(maxGain, headroom, target - 20 * Math.log10(speech[Math.floor(speech.length * 0.75)])));
  if (gainDb < 1) return audio;
  const g = Math.pow(10, gainDb / 20);
  const out = new Float32Array(audio.length);
  for (let i = 0; i < audio.length; i++) out[i] = softClip(audio[i] * g);
  return out;
}

/** Réglages du son par défaut (identiques au comportement d'origine). */
export const DEFAULT_AUDIO_SETTINGS = Object.freeze({
  deviceId: '',
  deviceLabel: '',  // nom du micro : retrouve le micro si Windows change son identifiant
  outputId: '',     // sortie audio de la relecture ('' = sortie par défaut)
  outputLabel: '',
  gainDb: 0,
  autoGainControl: true,
  noiseSuppression: true,
  echoCancellation: true,
  highpass: false,
});

/** Liste des micros (les noms n'apparaissent qu'après la première autorisation du micro). */
export async function listMicrophones() {
  try {
    const all = await navigator.mediaDevices.enumerateDevices();
    return all.filter((d) => d.kind === 'audioinput' && d.deviceId !== 'communications');
  } catch {
    return [];
  }
}

/** Sorties audio (casque, haut-parleurs). Vide si le navigateur ne permet pas de choisir la sortie. */
export async function listSpeakers() {
  if (!canPickOutput()) return [];
  try {
    const all = await navigator.mediaDevices.enumerateDevices();
    return all.filter((d) => d.kind === 'audiooutput' && d.deviceId !== 'communications');
  } catch {
    return [];
  }
}

/** Choix de la sortie audio possible (Chrome, Edge ; pas Safari). */
export const canPickOutput = () => typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype;

/** Casque ou micro Bluetooth (AirPods, mains libres…), d'après son nom. */
export const isBluetooth = (label) => /airpods|bluetooth|hands-?free|mains libres|headset|\bbt\b|buds|wh-1000|bose|jabra|beats/i.test(label || '');

/** Capture du son d'une visio possible (Chrome, Edge sur ordinateur). */
export const canCaptureSystem = () => !!navigator.mediaDevices?.getDisplayMedia && !/Android|iPhone|iPad/i.test(navigator.userAgent);

/** Qualité « réunion » de la vidéo d'écran : 720p, 5 images/s, ~350 kbit/s (≈ 150 Mo par heure). */
export const VIDEO_QUALITY = { width: 1280, height: 720, frameRate: 5, bitrate: 350_000 };

/**
 * Son d'un onglet ou de tout l'ordinateur, via la fenêtre de partage d'écran.
 * Chrome impose de partager une image : sans `keepVideo`, elle est coupée aussitôt, seul le son est gardé.
 * Avec `keepVideo`, la piste vidéo est rendue à part ({ stream, video }).
 */
export async function captureSystemAudio({ keepVideo = false } = {}) {
  if (!canCaptureSystem()) throw new AudioError('sys-unsupported', 'Ce navigateur ne permet pas de capter le son d’une visio. Utilise Chrome ou Edge sur ordinateur.');
  let s;
  const t0 = performance.now();
  try {
    s = await navigator.mediaDevices.getDisplayMedia({
      video: keepVideo ? { width: { ideal: VIDEO_QUALITY.width }, height: { ideal: VIDEO_QUALITY.height }, frameRate: { ideal: VIDEO_QUALITY.frameRate, max: 10 } } : true,
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      systemAudio: 'include',
      selfBrowserSurface: 'exclude',
      surfaceSwitching: 'include',
      preferCurrentTab: false,
    });
  } catch (e) {
    console.warn('Partage refusé :', e.name, e.message);
    const why = e.message ? ` (réponse du navigateur : « ${e.message} »)` : '';
    // Refus du système (Windows, macOS) : le navigateur n'a pas le droit de capter l'écran
    if (e.name === 'NotAllowedError' && /system|syst[eè]me/i.test(e.message || ''))
      throw new AudioError('sys-denied', `Ton ordinateur interdit au navigateur de partager l’écran${why}. Autorise-le dans les réglages de confidentialité du système, puis réessaie. En attendant, choisis « Ma voix ».`);
    // Refus immédiat : la fenêtre de partage n'a pas pu s'afficher (personne ne ferme une fenêtre aussi vite)
    if ((e.name === 'NotAllowedError' || e.name === 'AbortError') && performance.now() - t0 < 400)
      throw new AudioError('sys-blocked', `Le navigateur a refusé d’ouvrir la fenêtre de partage${why}. Recharge la page et réessaie ; sur un PC d’entreprise, le partage d’écran peut être interdit. En attendant, choisis « Ma voix ».`);
    if (e.name === 'NotAllowedError' || e.name === 'AbortError')
      throw new AudioError('sys-cancelled', 'Partage annulé : rien n’a été enregistré. Dans la fenêtre de partage, choisis l’onglet de ta visio (ou l’écran entier), coche le partage de l’audio, puis « Partager ».');
    throw new AudioError('sys-error', `Capture du son impossible : ${e.message || e.name}`);
  }
  let video = null;
  s.getVideoTracks().forEach((t) => {
    s.removeTrack(t);
    if (keepVideo && !video) video = t;
    else t.stop();
  });
  if (!s.getAudioTracks().length) {
    s.getTracks().forEach((t) => t.stop());
    video?.stop();
    throw new AudioError('sys-no-audio', 'Aucun son partagé. Recommence et coche « Partager l’audio de l’onglet » (ou « du système » pour l’écran entier) dans la fenêtre de partage.');
  }
  return keepVideo ? { stream: s, video } : s;
}

export class AudioError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/**
 * Décode un fichier (audio ou vidéo) en Float32Array mono 16 kHz.
 * Le navigateur rééchantillonne directement grâce à l'OfflineAudioContext à 16 kHz.
 */
export async function decodeToMono16k(blob) {
  if (blob.size > MAX_FILE_MB * 1048576) {
    throw new AudioError('too-large', `Fichier trop volumineux (${Math.round(blob.size / 1048576)} Mo). Limite conseillée : ${MAX_FILE_MB} Mo.`);
  }
  const buf = await blob.arrayBuffer();
  const ctx = new OfflineAudioContext(1, 1, SAMPLE_RATE);
  let decoded;
  try {
    decoded = await ctx.decodeAudioData(buf);
  } catch {
    throw new AudioError('unsupported', 'Format non pris en charge ou fichier sans piste audio lisible par le navigateur.');
  }
  const n = decoded.length;
  if (!n) throw new AudioError('empty', 'Le fichier ne contient pas d’audio.');
  if (decoded.numberOfChannels === 1) return decoded.getChannelData(0).slice();
  const out = new Float32Array(n);
  const chans = decoded.numberOfChannels;
  for (let c = 0; c < chans; c++) {
    const d = decoded.getChannelData(c);
    for (let i = 0; i < n; i++) out[i] += d[i] / chans;
  }
  return out;
}

export function isAcceptedFile(file) {
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  return ACCEPTED_EXT.includes(ext) || /^(audio|video)\//.test(file.type);
}

/**
 * Rééchantillonneur en flux (fréquence native du micro → 16 kHz) par moyenne de blocs,
 * suffisant pour la voix et sans état compliqué.
 */
class StreamResampler {
  constructor(inRate, outRate = SAMPLE_RATE) {
    this.ratio = inRate / outRate;
    this.rest = new Float32Array(0);
  }

  push(input) {
    const data = new Float32Array(this.rest.length + input.length);
    data.set(this.rest);
    data.set(input, this.rest.length);
    const r = this.ratio;
    const n = Math.floor(data.length / r);
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const a = Math.floor(i * r);
      const b = Math.max(a + 1, Math.floor((i + 1) * r));
      let s = 0;
      for (let j = a; j < b; j++) s += data[j];
      out[i] = s / (b - a);
    }
    this.rest = data.slice(Math.floor(n * r));
    return out;
  }
}

/**
 * Enregistreur micro : démarrer / pause / reprendre / arrêter / supprimer,
 * avec niveau sonore (0..1) et durée.
 *  - onChunk(blob, idx) : morceau compressé toutes les secondes (sauvegarde anti-plantage)
 *  - onPcm(Float32Array 16 kHz) : audio brut pour la transcription en direct (si `pcm: true`)
 * Le résultat final est un Blob (webm/opus).
 */
export class Recorder {
  constructor({ onLevel, onTick, onChunk, onVideoChunk, onPcm, onDeviceLost } = {}) {
    this.onVideoChunk = onVideoChunk;
    this.onLevel = onLevel;
    this.onDeviceLost = onDeviceLost;
    this.onTick = onTick;
    this.onChunk = onChunk;
    this.onPcm = onPcm;
    this.state = 'idle';
    this._elapsed = 0;
  }

  static async isAvailable() {
    return !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined';
  }

  /** Secondes enregistrées, justes même quand l'onglet est caché (l'affichage, lui, est alors en pause). */
  get seconds() {
    return this._elapsed + (this.state === 'recording' ? (performance.now() - this._last) / 1000 : 0);
  }

  get mimeType() {
    return this.mr?.mimeType || 'audio/webm';
  }

  /**
   * Démarre le micro.
   *  - `preview: true` : test du micro (niveau seulement, rien n'est enregistré)
   *  - `settings` : réglages du son (voir DEFAULT_AUDIO_SETTINGS)
   * Chaîne audio : micro → filtre des basses (option) → gain → [enregistrement, transcription, mesure]
   * Le gain est donc appliqué à tout : ce que tu vois sur le graphique est ce que le modèle entend.
   */
  async start({ pcm = false, preview = false, settings = DEFAULT_AUDIO_SETTINGS, capture = 'mic', video = false, sys = null, eco = false, _fellBack = false } = {}) {
    this._eco = eco; // téléphone qui n'enregistre que le son : niveau du micro lu 8 fois par seconde au lieu de 60
    if (!(await Recorder.isAvailable())) throw new AudioError('mic-unsupported', 'Ce navigateur ne permet pas l’enregistrement audio.');
    if (preview) capture = 'mic'; // le test ne concerne que le micro
    // Son de la visio : demandé en premier (la fenêtre de partage de Chrome)
    this.sysStream = null;
    if (!_fellBack) this.videoTrack = null;
    if (capture !== 'mic') {
      // `sys` : partage déjà accordé (demandé au clic, voir recStart)
      const c = sys || (await captureSystemAudio({ keepVideo: video && !preview }));
      if (c.stream) { this.sysStream = c.stream; this.videoTrack = c.video; } else this.sysStream = c;
    }
    if (capture === 'system') {
      this.stream = null;
      this.deviceLabel = '';
      this.fellBack = false;
      return this._build({ pcm, preview, settings });
    }
    const audio = {
      channelCount: 1,
      echoCancellation: settings.echoCancellation,
      noiseSuppression: settings.noiseSuppression,
      autoGainControl: settings.autoGainControl,
    };
    if (settings.deviceId) audio.deviceId = { exact: settings.deviceId };
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio });
    } catch (e) {
      if (e.name === 'OverconstrainedError' && settings.deviceId) {
        // Micro choisi débranché : on reprend le micro par défaut (le partage déjà accordé est gardé)
        const sys = this.sysStream;
        this.sysStream = null;
        return this._withSys(sys, () => this.start({ pcm, preview, settings: { ...settings, deviceId: '' }, capture: 'mic', eco, _fellBack: true }));
      }
      this.sysStream?.getTracks().forEach((t) => t.stop());
      this.sysStream = null;
      this.videoTrack?.stop();
      this.videoTrack = null;
      if (e.name === 'NotAllowedError' || e.name === 'SecurityError')
        throw new AudioError('mic-denied', 'Accès au micro refusé. Autorise le micro dans la barre d’adresse (icône cadenas) puis réessaie.');
      if (e.name === 'NotFoundError' || e.name === 'OverconstrainedError')
        throw new AudioError('mic-missing', 'Aucun micro détecté. Branche un micro ou un casque puis réessaie.');
      if (e.name === 'NotReadableError')
        throw new AudioError('mic-busy', 'Le micro est déjà utilisé par une autre application (Teams, Zoom…).');
      throw new AudioError('mic-error', `Erreur micro : ${e.message || e.name}`);
    }
    const track = this.stream.getAudioTracks()[0];
    this.deviceLabel = track?.label || '';
    /** Vrai si le micro choisi était absent et que le micro par défaut a pris le relais. */
    this.fellBack = _fellBack;
    // Micro débranché en cours de route (casque Bluetooth éteint, hors de portée…)
    const stream = this.stream;
    track?.addEventListener('ended', () => { if (this.stream === stream) this.onDeviceLost?.(this.deviceLabel, 'mic'); });
    return this._build({ pcm, preview, settings });
  }

  /** Relance `fn` en gardant un partage audio déjà accordé (évite de redemander la fenêtre de partage). */
  async _withSys(sys, fn) {
    const r = await fn();
    if (sys) {
      // Ajout du son de la visio au mélange déjà construit
      this.sysStream = sys;
      this._connectSys();
    }
    return r;
  }

  /**
   * Chaîne audio : [micro → filtre des basses → gain] + [son de la visio] → mélange →
   * [enregistrement, transcription, mesure].
   */
  async _build({ pcm, preview, settings }) {
    this.ctx = new AudioContext();
    if (this.ctx.state === 'suspended') await this.ctx.resume().catch(() => {});
    this.mix = this.ctx.createGain();
    this.highpass = this.ctx.createBiquadFilter();
    this.highpass.type = 'highpass';
    this.highpass.Q.value = 0.7;
    this.gain = this.ctx.createGain();
    if (this.stream) this.ctx.createMediaStreamSource(this.stream).connect(this.highpass);
    this.highpass.connect(this.gain).connect(this.mix);
    this.setHighpass(settings.highpass);
    this.setGain(settings.gainDb);
    this._connectSys();

    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    this.mix.connect(this.analyser);
    this._buf = new Float32Array(this.analyser.fftSize);

    this.mr = null;
    if (!preview) {
      // On enregistre le son APRÈS réglages (gain, filtre)
      const dest = this.ctx.createMediaStreamDestination();
      this.mix.connect(dest);
      const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((t) => MediaRecorder.isTypeSupported(t)) || '';
      this.chunks = [];
      this.mr = new MediaRecorder(dest.stream, mime ? { mimeType: mime } : undefined);
      this.mr.ondataavailable = (e) => {
        if (!e.data.size) return;
        this.chunks.push(e.data);
        this.onChunk?.(e.data, this.chunks.length - 1);
      };
      this.mr.start(1000);
      this._startVideo();
    }

    if (pcm && !preview) {
      await this.ctx.audioWorklet.addModule(new URL('./pcm-worklet.js', import.meta.url));
      const node = new AudioWorkletNode(this.ctx, 'pcm-capture');
      const resampler = new StreamResampler(this.ctx.sampleRate);
      node.port.onmessage = (e) => {
        if (this.state !== 'recording') return; // pause : on ignore l'audio
        this.onPcm?.(resampler.push(e.data));
      };
      const mute = this.ctx.createGain();
      mute.gain.value = 0;
      this.mix.connect(node).connect(mute).connect(this.ctx.destination);
      this._worklet = node;
    }

    this.state = preview ? 'preview' : 'recording';
    this._elapsed = 0;
    this._last = performance.now();
    this._loop();
  }

  /** Branche le son de la visio sur le mélange (non affecté par le gain du micro). */
  _connectSys() {
    if (!this.sysStream || !this.ctx || this._sysNode) return;
    this._sysNode = this.ctx.createMediaStreamSource(this.sysStream);
    this._sysNode.connect(this.mix);
    const sys = this.sysStream;
    sys.getAudioTracks()[0]?.addEventListener('ended', () => {
      if (this.sysStream === sys && this.state !== 'idle') this.onDeviceLost?.('', 'system');
    });
  }

  /** Vrai si le son d'une visio (onglet, écran) est capté. */
  get capturingSystem() { return !!this.sysStream; }

  /** Gain en décibels (−12 à +24), réglable pendant l'enregistrement. */
  setGain(db) {
    if (!this.gain || this.ctx?.state === 'closed') return;
    const v = Math.pow(10, (Number(db) || 0) / 20);
    this.gain.gain.setTargetAtTime(v, this.ctx.currentTime, 0.03);
  }

  /** Filtre des basses : supprime les grondements (ventilation, chocs sur la table) sous ~90 Hz. */
  setHighpass(on) {
    if (!this.highpass || this.ctx?.state === 'closed') return;
    this.highpass.frequency.setTargetAtTime(on ? 90 : 10, this.ctx.currentTime, 0.03);
  }

  /** Fin du test du micro. */
  stopPreview() {
    if (this.state === 'preview') this._cleanup();
  }

  _loop() {
    if (this.state === 'idle') return;
    const now = performance.now();
    const active = this.state === 'recording' || this.state === 'preview';
    if (active) this._elapsed += (now - this._last) / 1000;
    this._last = now;
    this.analyser.getFloatTimeDomainData(this._buf);
    let s = 0;
    let peak = 0;
    for (let i = 0; i < this._buf.length; i++) {
      const v = this._buf[i];
      s += v * v;
      if (Math.abs(v) > peak) peak = Math.abs(v);
    }
    const rms = Math.sqrt(s / this._buf.length);
    const level = active ? Math.min(1, rms * 6) : 0;
    // level : 0..1 pour le vumètre ; rms / peak bruts (0..1) pour le graphique en décibels
    this.onLevel?.(level, active ? { rms, peak, t: this._elapsed } : null);
    this.onTick?.(this._elapsed);
    if (this._eco) this._slow = setTimeout(() => this._loop(), 125);
    else this._raf = requestAnimationFrame(() => this._loop());
  }

  /** Vidéo de l'écran (si gardée) : enregistreur à part, démarré en même temps que le son. */
  _startVideo() {
    this.vr = null;
    this.vchunks = [];
    if (!this.videoTrack || this.videoTrack.readyState !== 'live') return;
    const mime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'].find((t) => MediaRecorder.isTypeSupported(t)) || '';
    try {
      this.vr = new MediaRecorder(new MediaStream([this.videoTrack]), { ...(mime ? { mimeType: mime } : {}), videoBitsPerSecond: VIDEO_QUALITY.bitrate });
    } catch { this.vr = null; return; }
    this.vr.ondataavailable = (e) => {
      if (!e.data.size) return;
      this.vchunks.push(e.data);
      this.onVideoChunk?.(e.data, this.vchunks.length - 1);
    };
    this.vr.start(1000);
  }

  /** La vidéo de l'écran est-elle en cours d'enregistrement ? */
  get recordingVideo() { return !!this.vr && this.vr.state !== 'inactive'; }

  _stopVideo() {
    return new Promise((resolve) => {
      const vr = this.vr;
      if (!vr) return resolve(null);
      const done = () => resolve(this.vchunks.length ? new Blob(this.vchunks, { type: vr.mimeType || 'video/webm' }) : null);
      if (vr.state === 'inactive') return done();
      vr.onstop = done;
      try { vr.stop(); } catch { done(); }
    });
  }

  pause() {
    if (this.state !== 'recording') return;
    this.mr.pause();
    if (this.vr?.state === 'recording') this.vr.pause();
    this.state = 'paused';
  }

  resume() {
    if (this.state !== 'paused') return;
    this.mr.resume();
    if (this.vr?.state === 'paused') this.vr.resume();
    this.state = 'recording';
  }

  stop() {
    return new Promise((resolve) => {
      if (!this.mr || this.state === 'idle') return resolve(null);
      const videoP = this._stopVideo();
      this.mr.onstop = async () => {
        const blob = new Blob(this.chunks, { type: this.mr.mimeType || 'audio/webm' });
        const video = await videoP;
        this._cleanup();
        resolve({ blob, seconds: this._elapsed, video });
      };
      this.mr.stop();
    });
  }

  cancel() {
    if (this.mr && this.state !== 'idle') {
      this.mr.onstop = null;
      this.mr.ondataavailable = null; // plus aucune sauvegarde
      this.chunks = [];
      try { this.mr.stop(); } catch { /* ignore */ }
    }
    if (this.vr) {
      this.vr.onstop = null;
      this.vr.ondataavailable = null;
      this.vchunks = [];
      try { if (this.vr.state !== 'inactive') this.vr.stop(); } catch { /* ignore */ }
    }
    this._cleanup();
  }

  _cleanup() {
    this.state = 'idle';
    cancelAnimationFrame(this._raf);
    clearTimeout(this._slow);
    if (this._worklet) { this._worklet.port.onmessage = null; this._worklet = null; }
    this.stream?.getTracks().forEach((t) => t.stop());
    this.sysStream?.getTracks().forEach((t) => t.stop());
    this.sysStream = null;
    this.videoTrack?.stop();
    this.videoTrack = null;
    this.vr = null;
    this._sysNode = null;
    this.ctx?.close().catch(() => {});
    this.gain = null;
    this.highpass = null;
    this.onLevel?.(0);
  }
}
