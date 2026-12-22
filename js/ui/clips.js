// Réécouter un passage cité par l'Assistant, sans quitter la conversation : lecture à partir du moment cité,
// une seule à la fois. L'audio vient de ce navigateur (ou du Google Drive de l'utilisateur), comme pour la réunion.

import { fmtClock } from '../exporters.js';
import { $$, toast } from './core.js';
import { stopSpaceAudio } from './space-audio.js';
import { getAudio, myDocs } from './transcription.js';

const now = { key: '', busy: false, audio: null, url: '' };
const keyOf = (b) => `${b.dataset.clip}@${b.dataset.t}`;

/** Remet à jour les boutons affichés (aussi après un réaffichage de la conversation). */
function paint() {
  for (const b of $$('#chat [data-clip]')) {
    const me = keyOf(b) === now.key;
    const playing = me && !!now.audio && !now.audio.paused;
    b.classList.toggle('playing', playing);
    b.classList.toggle('busy', me && now.busy);
    b.setAttribute('aria-pressed', String(playing));
    b.querySelector('time').textContent = fmtClock(me && now.audio?.currentTime ? now.audio.currentTime : Number(b.dataset.t));
  }
}

export function stopClip() {
  if (!now.key) return;
  now.audio?.pause();
  if (now.url) URL.revokeObjectURL(now.url);
  Object.assign(now, { key: '', busy: false, audio: null, url: '' });
  paint();
}

/** Conversation réaffichée : l'écoute continue si son bouton est toujours là, sinon elle s'arrête. */
export function syncClip() {
  if (!now.key) return;
  if ($$('#chat [data-clip]').some((b) => keyOf(b) === now.key)) paint();
  else stopClip();
}

/** Les autres lecteurs de l'appli se taisent. */
export function hush() {
  stopSpaceAudio();
  for (const m of document.querySelectorAll('audio, video')) if (!m.paused && !m.muted) m.pause();
}

/** Lecture ou pause du passage. */
export async function playClip(b) {
  const key = keyOf(b);
  if (now.key === key) {
    if (!now.audio) return;
    if (!now.audio.paused) return now.audio.pause();
    hush();
    return now.audio.play().catch(() => {});
  }
  stopClip();
  Object.assign(now, { key, busy: true });
  paint();
  const doc = (await myDocs()).find((d) => d.id === b.dataset.clip);
  const rec = await getAudio(doc?.audioId).catch(() => null);
  if (now.key !== key) return; // un autre passage a été choisi pendant le chargement
  if (!rec?.blob) {
    stopClip();
    return toast('L’audio de cette réunion n’est pas disponible sur cet appareil.', 'warn');
  }
  now.url = URL.createObjectURL(rec.blob);
  now.audio = new Audio(now.url);
  now.busy = false;
  for (const ev of ['play', 'pause', 'timeupdate']) now.audio.addEventListener(ev, paint);
  now.audio.addEventListener('ended', stopClip);
  now.audio.currentTime = Number(b.dataset.t) || 0;
  hush();
  try {
    await now.audio.play();
  } catch (e) {
    if (now.key !== key || e?.name === 'AbortError') return;
    stopClip();
    toast('Ce navigateur ne sait pas lire cet audio.', 'err', 5000);
  }
}

// Et l'inverse : un autre lecteur de la page démarre, le passage s'arrête
document.addEventListener('play', (e) => { if (!e.target.muted) stopClip(); }, true);
