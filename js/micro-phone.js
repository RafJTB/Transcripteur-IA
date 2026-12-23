// La page ouverte en scannant le QR code « Téléphone » (micro.html) : elle prête son micro au PC.
import { PhoneMic, cleanName, isSecret } from './micro-link.js';

const $ = (id) => document.getElementById(id);
const secret = location.hash.slice(1);
let link = null;
let awake = null;
let meter = null;

const step = (s) => { $('phone').dataset.step = s; };
const alert = (t) => { $('alert').textContent = t; $('alert').hidden = !t; };

const SAY = {
  link: ['Connexion au PC…', 'Un instant.'],
  stuck: ['La connexion n’aboutit pas', 'Ce réseau bloque sûrement les liaisons directes. Mets le téléphone et le PC sur le même Wi-Fi, ou passe le téléphone en 4G/5G. Je continue d’essayer.'],
  live: ['Ton micro est actif', 'Le PC t’entend. Pose ton téléphone devant toi.'],
  lost: ['Connexion perdue', 'Je réessaie tout seul. Le PC ne t’entend pas pour l’instant.'],
};
const MIC = {
  NotAllowedError: 'Ton téléphone a refusé le micro. Autorise-le dans les réglages du navigateur pour ce site, puis réessaie.',
  NotFoundError: 'Aucun micro trouvé sur cet appareil.',
  NotReadableError: 'Ton micro est déjà pris par une autre appli (un appel, par exemple). Ferme-la, puis réessaie.',
};

function show(phase) {
  if (phase === 'end' || phase === 'full') {
    if (phase === 'full') {
      $('end-title').textContent = 'La réunion est complète';
      $('end-text').textContent = 'Trop de téléphones sont déjà connectés. Ton micro est coupé.';
    }
    stopExtras();
    return step('end');
  }
  const muted = phase === 'live' && link?.status.muted;
  $('phone-title').textContent = muted ? 'Ton micro est coupé' : SAY[phase][0];
  $('phone-text').textContent = muted ? 'Le PC ne t’entend plus.' : SAY[phase][1];
  link.phase = phase;
}

/** Écran gardé allumé : un téléphone verrouillé coupe souvent le micro d'une page web. */
async function keepAwake() {
  if (!link || link.closed || document.hidden) return;
  try { awake = await navigator.wakeLock?.request('screen'); } catch { /* refusé (batterie faible) : la consigne reste affichée */ }
}

function startMeter(stream) {
  const ctx = new AudioContext();
  const an = ctx.createAnalyser();
  ctx.createMediaStreamSource(stream).connect(an);
  const buf = new Float32Array(an.fftSize);
  const t = setInterval(() => {
    an.getFloatTimeDomainData(buf);
    const rms = Math.sqrt(buf.reduce((s, v) => s + v * v, 0) / buf.length);
    $('level').style.setProperty('--v', Math.min(1, rms * 6).toFixed(2));
  }, 100);
  meter = () => { clearInterval(t); ctx.close(); };
}

function stopExtras() {
  meter?.();
  meter = null;
  awake?.release().catch(() => {});
  awake = null;
}

$('join').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = cleanName($('name').value);
  if (!name) return $('name').focus();
  alert('');
  const b = e.submitter || $('join').querySelector('button');
  b.disabled = true;
  let stream;
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('ancien');
    // La demande d'autorisation du téléphone s'affiche ici
    // (son brut : c'est ce qui permet au PC de savoir quel téléphone est le plus près de la personne qui parle)
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  } catch (err) {
    b.disabled = false;
    return alert(MIC[err.name] || 'Ce navigateur ne permet pas d’utiliser le micro. Essaie avec Chrome ou Safari.');
  }
  link = new PhoneMic({ secret, name, stream, onState: show });
  stream.getAudioTracks()[0].addEventListener('ended', () => { if (!link.closed) { link.close(); alert('Le téléphone a coupé le micro. Scanne à nouveau le QR code.'); } });
  show('link');
  step('on');
  startMeter(stream);
  keepAwake();
  try {
    await link.open();
  } catch {
    link.close();
    step('join');
    b.disabled = false;
    alert('Impossible de joindre le PC. Vérifie ta connexion Internet, puis réessaie.');
  }
});

$('mute').addEventListener('click', () => {
  const muted = !link.status.muted;
  link.stream.getAudioTracks()[0].enabled = !muted;
  link.tell({ muted });
  $('mute').textContent = muted ? 'Réactiver mon micro' : 'Couper mon micro';
  show(link.phase);
});
$('leave').addEventListener('click', () => link.close());
window.addEventListener('pagehide', () => link?.close());
document.addEventListener('visibilitychange', () => { link?.tell({ hidden: document.hidden }); keepAwake(); });

if (!isSecret(secret)) {
  $('end-title').textContent = 'QR code introuvable';
  $('end-text').textContent = 'Scanne le QR code affiché sur le PC pour ouvrir cette page.';
  step('end');
}
