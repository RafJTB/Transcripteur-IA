// Historique des conversations de l'Assistant : ce qu'on garde d'une conversation, son titre, son classement par date,
// la recherche, et leur rangement dans ce navigateur (IndexedDB, base à part). Rien n'est envoyé nulle part.
// L'affichage est dans ui/assistant.js.

export const CONV_MAX = 50; // conversations gardées par compte : au-delà, les plus anciennes partent
export const LOG_MAX = 40; // messages gardés (et affichés) par conversation

/** Titre : la première question, sur une ligne. */
export function convTitle(log) {
  const t = String(log.find((m) => m.role === 'me')?.text ?? '').replace(/\s+/g, ' ').trim();
  return t.length > 90 ? `${t.slice(0, 89)}…` : t;
}

/** Extraits cités : de chaque réunion, on ne garde que ce qu'affichent les renvois (pas toute la transcription). */
export const packRefs = (refs) => (refs || []).map(({ doc, ...r }) => ({ ...r, doc: doc ? { id: doc.id, title: doc.title, createdAt: doc.createdAt } : null }));

/**
 * Conversation prête à ranger : messages affichés, projet interrogé, et de quoi la continuer (extraits, échanges).
 * `owner` : le compte connecté (aucun sans compte), pour séparer les conversations de chacun sur un même navigateur.
 */
export function packConv({ id, owner, created, now, scope, log, conv }) {
  return {
    id, ...(owner ? { owner } : {}), created, updated: now,
    title: convTitle(log),
    scope: scope?.type && scope.type !== 'all' ? { ...scope } : { type: 'all' },
    log: log.slice(-LOG_MAX).map(({ role, html, text, ai }) => ({ role, html, ...(text != null ? { text } : {}), ...(ai ? { ai } : {}) })),
    conv: conv ? { scopeKey: conv.scopeKey, engine: conv.engine, task: conv.task, context: conv.context, turns: conv.turns.map((t) => ({ ...t })), refs: packRefs(conv.refs) } : null,
  };
}

const DAY = 86400000;
const dayStart = (t) => new Date(t).setHours(0, 0, 0, 0);
const daysAgo = (t, now) => Math.round((dayStart(now) - dayStart(t)) / DAY);

/** Groupe de la liste : « Aujourd’hui », « Hier », « 7 derniers jours » ou « Plus ancien ». */
export function dayGroup(t, now = Date.now()) {
  const d = daysAgo(t, now);
  return d <= 0 ? 'Aujourd’hui' : d === 1 ? 'Hier' : d < 7 ? '7 derniers jours' : 'Plus ancien';
}

/** Moment d'une conversation, court : « 14:32 », « hier, 17:48 », « lundi », « 2 déc. » (année si autre que l'actuelle). */
export function convWhen(t, now = Date.now()) {
  const d = daysAgo(t, now), date = new Date(t);
  const hm = date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  if (d <= 0) return hm;
  if (d === 1) return `hier, ${hm}`;
  if (d < 7) return date.toLocaleDateString('fr-FR', { weekday: 'long' });
  const y = date.getFullYear() !== new Date(now).getFullYear();
  return date.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', ...(y ? { year: 'numeric' } : {}) });
}

const norm = (s) => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
/** La conversation contient-elle tous les mots cherchés (titre, questions, réponses ; accents et majuscules ignorés) ? */
export function convMatch(c, query) {
  const words = norm(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = norm([c.title, c.scope?.label, ...(c.log || []).map((m) => m.text ?? String(m.html || '').replace(/<[^>]+>/g, ' '))].join(' '));
  return words.every((w) => hay.includes(w));
}

/** Les plus récentes d'abord ; celles en trop (au-delà de `max`) sont à supprimer. */
export function sortConvs(list, max = CONV_MAX) {
  const all = [...list].sort((a, b) => b.updated - a.updated);
  return { keep: all.slice(0, max), drop: all.slice(max) };
}

// ---------- Rangement (IndexedDB) ----------
// Base à part : ajouter un magasin à la base des transcriptions demanderait de changer sa version, ce qui bloque
// l'ouverture tant qu'un autre onglet garde l'ancienne.
let dbPromise = null;
function open() {
  if (dbPromise) return dbPromise;
  const p = dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open('transcripteur-conversations', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('convs', { keyPath: 'id' });
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => { if (dbPromise === p) dbPromise = null; };
      db.onversionchange = () => { db.close(); if (dbPromise === p) dbPromise = null; };
      resolve(db);
    };
    req.onerror = () => { dbPromise = null; reject(req.error); };
  });
  return dbPromise;
}
async function tx(mode, fn) {
  const t = (await open()).transaction('convs', mode);
  const res = fn(t.objectStore('convs'));
  return new Promise((resolve, reject) => {
    t.oncomplete = () => resolve(res?.result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export const Convs = {
  list: () => tx('readonly', (st) => st.getAll()),
  get: (id) => tx('readonly', (st) => st.get(id)),
  put: (c) => tx('readwrite', (st) => st.put(c)),
  remove: (id) => tx('readwrite', (st) => st.delete(id)),
};
