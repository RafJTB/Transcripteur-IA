// Écoute d'une réunion partagée sans l'ouvrir : l'audio est téléchargé au premier clic sur lecture,
// gardé en mémoire le temps de la page (rien n'est écrit sur l'ordinateur), une seule réunion à la fois.

import { Spaces, spacesError } from '../spaces.js';
import { stopClip } from './clips.js';
import { toast } from './core.js';

const now = { id: '', busy: false, audio: null, url: '' };

const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** Remet à jour les boutons de lecture affichés (aussi après un nouvel affichage de la liste). */
export function paintSpaceAudio() {
  for (const b of document.querySelectorAll('#spc-docs [data-play]')) {
    const me = b.dataset.play === now.id;
    const playing = me && !!now.audio && !now.audio.paused;
    const total = Number(b.dataset.len) || now.audio?.duration || 0;
    const at = me && now.audio ? now.audio.currentTime : 0;
    b.classList.toggle('playing', playing);
    b.classList.toggle('busy', me && now.busy);
    b.setAttribute('aria-label', `${playing ? 'Mettre en pause' : 'Écouter'} « ${b.dataset.title} »`);
    const card = b.closest('.spc-doc');
    card.classList.toggle('listening', me && !!now.audio);
    card.style.setProperty('--p', total ? Math.min(1, at / total).toFixed(4) : 0);
    const t = card.querySelector('.spc-at');
    if (t) t.textContent = me && now.busy ? 'Chargement… · ' : me && now.audio ? `${clock(at)} / ` : '';
  }
}

/** Arrête et oublie l'audio en cours (changement d'espace, de page, réunion ouverte). */
export function stopSpaceAudio() {
  if (!now.id) return;
  now.audio?.pause();
  if (now.url) URL.revokeObjectURL(now.url);
  Object.assign(now, { id: '', busy: false, audio: null, url: '' });
  paintSpaceAudio();
}

/** Lecture ou pause d'une réunion partagée. */
export async function playSpaceDoc({ id, audio_path: path }) {
  if (now.id === id) {
    if (now.audio) { if (now.audio.paused) now.audio.play().catch(() => {}); else now.audio.pause(); }
    return;
  }
  stopSpaceAudio();
  stopClip(); // passage écouté dans l'Assistant
  now.id = id;
  now.busy = true;
  paintSpaceAudio();
  try {
    const blob = await Spaces.audio(path);
    if (now.id !== id) return; // on a changé d'avis pendant le téléchargement
    now.url = URL.createObjectURL(blob);
    now.audio = new Audio(now.url);
    for (const ev of ['play', 'pause', 'timeupdate']) now.audio.addEventListener(ev, paintSpaceAudio);
    now.audio.addEventListener('ended', stopSpaceAudio);
    now.busy = false;
    await now.audio.play();
  } catch (e) {
    if (now.id !== id || e?.name === 'AbortError') return;
    stopSpaceAudio();
    toast(e?.name === 'NotSupportedError' ? 'Ce navigateur ne sait pas lire cet audio.' : spacesError(e), 'err', 6000);
  }
}
