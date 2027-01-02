// Envoi direct d'un enregistrement, du téléphone au PC, sans Google Drive (js/relay.js). D'un côté le téléphone en mode
// « Gardé sur ce téléphone » (js/ui/phone-home.js), de l'autre l'appli ouverte sur le PC, avec le même compte Google.
import { Audios, History } from '../history.js';
import { Auth, Pair, Sync } from '../cloud.js';
import { RelayReceiver, RelaySender } from '../relay.js';
import { $, state, toast } from './core.js';
import { handheld } from './interface.js';
import { renderHistory } from './history.js';
import { renderResume } from './transcription.js';

// ---------- Téléphone ----------
let tx = null, now = { phase: '', part: 0 };
/** Où en est l'envoi : { phase, part } (phases : voir RelaySender ; '' : rien en cours). */
export const directState = () => now;
export function stopDirect() { tx?.close(); tx = null; now = { phase: '', part: 0 }; }

/** Cherche le PC et lui envoie ce que donne `next`. Déjà en route : rien à refaire. `changed` : l'écran est à redire. */
export function startDirect({ next, sent, changed }) {
  const secret = Pair.get();
  if (tx && !tx.closed && tx.secret === secret) return;
  stopDirect();
  const mine = (tx = new RelaySender({ secret, next, sent, onState: (phase, part) => {
    const same = now.phase === phase && Math.round(now.part * 100) === Math.round(part * 100);
    if (tx !== mine || same) return;
    now = { phase, part };
    changed();
  } }));
  mine.open().catch(() => {});
}
/** L'appli revient au premier plan, ou un nouvel enregistrement est prêt : on rappelle le PC sans attendre. */
export const callPc = () => { if (['off', 'refused'].includes(now.phase)) stopDirect(); else tx?.call(); };

// ---------- PC ----------
/** Range l'enregistrement reçu ; le téléphone n'efface le sien que si tout ceci a réussi. */
async function keep({ meta, blob }) {
  const { doc, audio } = meta || {}, email = Auth.user()?.email, id = /^[\w.-]{1,80}$/;
  if (!email || doc?.owner !== email || !id.test(doc.id) || !id.test(doc.audioId)) throw new Error('fiche illisible');
  await Audios.put({ id: doc.audioId, blob, name: String(audio?.name || 'Enregistrement').slice(0, 200), durationS: Number(audio?.durationS) || 0, createdAt: Number(audio?.createdAt) || Date.now() });
  if ((await Audios.get(doc.audioId))?.blob?.size !== blob.size) throw new Error('audio incomplet');
  const had = await History.get(doc.id); // (sa fiche a pu arriver avant, par la synchronisation)
  if (!had) await History.put(doc);
  renderHistory();
  if (state.doc?.id === doc.id) renderResume();
  toast(`« ${had?.title || doc.title} » est arrivé sur ce PC, prêt à transcrire.`, 'ok', 8000);
}

let secret = '', stop = null;
/** À l'écoute de ses téléphones, dès que le compte a déjà servi à un envoi direct. Un seul onglet écoute. */
function listen() {
  const s = Pair.get();
  if (s === secret) return;
  secret = s;
  stop?.();
  stop = null;
  if (!s) return;
  const ac = new AbortController();
  let rx = null, done;
  const over = new Promise((r) => { done = r; });
  stop = () => { ac.abort(); rx?.close(); done(); };
  navigator.locks.request('transcripteur.direct', { signal: ac.signal }, async () => {
    while (!ac.signal.aborted) {
      rx = new RelayReceiver({ secret: s, save: keep });
      try { await rx.open(); return await over; } catch { rx.close(); }
      await Promise.race([over, new Promise((r) => setTimeout(r, 60_000)), new Promise((r) => addEventListener('online', r, { once: true }))]);
    }
  }).catch(() => {});
}

export function bindDirect() {
  if (handheld() || typeof RTCPeerConnection === 'undefined' || !navigator.locks) return;
  Sync.on(listen);
  listen();
}
