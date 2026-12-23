// Réécouter un passage sans quitter la page (Assistant, tableau de bord) : lecture à partir du moment cité,
// une seule à la fois. L'audio vient de ce navigateur (ou du Google Drive de l'utilisateur), comme pour la réunion.

import { fmtClock } from '../exporters.js';
import { $$, toast } from './core.js';
import { stopSpaceAudio } from './space-audio.js';
import { getAudio, myDocs } from './transcription.js';

const now = { key: '', busy: false, audio: null, url: '' };
const keyOf = (b) => `${b.dataset.clip}@${b.dataset.t}`;

/** Remet à jour les boutons affichés (aussi après un réaffichage de la conversation). */
function paint() {
  for (const b of $$('[data-clip]')) {
    const me = keyOf(b) === now.key;
    const playing = me && !!now.audio && !now.audio.paused;
    b.classList.toggle('playing', playing);
    b.classList.toggle('busy', me && now.busy);
    b.setAttribute('aria-pressed', String(playing));
    // Réunion entière (tableau de bord) : l'onde se remplit, et la durée totale s'affiche au repos
    const box = b.closest('[data-clip-box]'), at = me && now.audio ? now.audio.currentTime || Number(b.dataset.t) || 0 : null;
    box?.style.setProperty('--p', String(Math.min(1, (at || 0) / Number(box.dataset.clipBox))));
    (box || b).querySelector('time').textContent = fmtClock(at ?? Number(box ? box.dataset.clipBox : b.dataset.t));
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
  if ($$('[data-clip]').some((b) => keyOf(b) === now.key)) paint();
  else stopClip();
}

/** Page quittée : l'écoute lancée dans ce bloc s'arrête (son bouton n'est plus à l'écran). */
export function stopClipIn(root) {
  if (now.key && [...(root?.querySelectorAll('[data-clip]') || [])].some((b) => keyOf(b) === now.key)) stopClip();
}

/** Les autres lecteurs de l'appli se taisent. */
export function hush() {
  stopSpaceAudio();
  for (const m of document.querySelectorAll('audio, video')) if (!m.paused && !m.muted) m.pause();
}

/** Lecture ou pause du passage ; at : aller à cet instant (secondes) et lire. */
export async function playClip(b, at = null) {
  const key = keyOf(b);
  if (now.key === key) {
    if (!now.audio) return;
    if (at != null) now.audio.currentTime = at;
    if (!now.audio.paused) return at == null ? now.audio.pause() : undefined;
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
  now.audio.currentTime = at ?? (Number(b.dataset.t) || 0);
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
