// Stockage local (IndexedDB). Copié dans le Google Drive de l'utilisateur seulement s'il se connecte (voir cloud.js).
//  - transcriptions : textes + état d'avancement (pour la reprise)
//  - audios         : fichiers audio d'origine (pour reprendre, réécouter, retranscrire)
//  - recchunks      : morceaux d'un enregistrement micro en cours (sauvés chaque seconde)
const DB_NAME = 'transcripteur';
const DB_VERSION = 2;
const T = 'transcriptions';
const A = 'audios';
const C = 'recchunks';

let dbPromise;
function open() {
  if (dbPromise) return dbPromise;
  const p = dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(T)) db.createObjectStore(T, { keyPath: 'id' }).createIndex('createdAt', 'createdAt');
      if (!db.objectStoreNames.contains(A)) db.createObjectStore(A, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(C)) db.createObjectStore(C, { autoIncrement: true }).createIndex('recId', 'recId');
    };
    req.onsuccess = () => {
      const db = req.result;
      // Firefox ferme la base de lui-même (ex. après « plus de place ») : on la rouvrira à la prochaine opération
      db.onclose = () => { if (dbPromise === p) dbPromise = null; };
      resolve(db);
    };
    req.onerror = () => { dbPromise = null; reject(req.error); };
  });
  return dbPromise;
}

async function tx(stores, mode, fn, retry = true) {
  const db = await open();
  let t, res;
  try {
    t = db.transaction(stores, mode);
    res = fn(...[].concat(stores).map((s) => t.objectStore(s)));
  } catch (e) {
    if (!retry || e?.name !== 'InvalidStateError') throw e;
    // Firefox laisse la connexion inutilisable après « plus de place » : on en rouvre une neuve
    try { db.close(); } catch { /* déjà fermée */ }
    dbPromise = null;
    return tx(stores, mode, fn, false);
  }
  return new Promise((resolve, reject) => {
    t.oncomplete = () => resolve(res instanceof IDBRequest ? res.result : res);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

// Réunions ouvertes depuis un espace partagé : gardées en mémoire le temps de la session seulement,
// jamais dans « Mes projets » (ni recherche, ni assistant, ni sauvegarde Drive). Leur audio aussi.
const SHARED = 'sp-';
const memDocs = new Map();
const memAudios = new Map();
const isShared = (id) => String(id).startsWith(SHARED);

export const History = {
  async list() {
    const all = await tx(T, 'readonly', (st) => st.getAll());
    return all.sort((a, b) => b.createdAt - a.createdAt);
  },
  get: (id) => (memDocs.has(id) ? Promise.resolve(memDocs.get(id)) : tx(T, 'readonly', (st) => st.get(id))),
  put: (item) => (item?.fromSpace || isShared(item?.id) ? (memDocs.set(item.id, item), Promise.resolve(item.id)) : tx(T, 'readwrite', (st) => st.put(item))),
  remove: (id) => { memDocs.delete(id); return tx(T, 'readwrite', (st) => st.delete(id)); },
};

export const Audios = {
  get: (id) => (memAudios.has(id) ? Promise.resolve(memAudios.get(id)) : tx(A, 'readonly', (st) => st.get(id))),
  put: (item) => (isShared(item?.id) ? (memAudios.set(item.id, item), Promise.resolve(item.id)) : tx(A, 'readwrite', (st) => st.put(item))),
  /** Supprime l'audio et, s'il y en a une, la vidéo de l'écran qui l'accompagne (« <id>.video »). */
  remove: (id) => { memAudios.delete(id); return tx(A, 'readwrite', (st) => { st.delete(id); st.delete(`${id}.video`); }); },
  /** Supprime un seul élément (par exemple la vidéo seule). */
  removeOnly: (id) => tx(A, 'readwrite', (st) => st.delete(id)),
  /** Retrouve un audio déjà stocké (même fichier : nom, taille, date) pour ne pas le dupliquer. */
  async findByKey(key) {
    let found = null;
    await tx(A, 'readonly', (st) => {
      const req = st.openCursor();
      req.onsuccess = () => {
        const c = req.result;
        if (!c || found) return;
        if (c.value.key === key) found = c.value.id;
        else c.continue();
      };
    });
    return found;
  },
  /** Métadonnées sans charger les blobs en mémoire inutilement. */
  async sizes() {
    const out = {};
    await tx(A, 'readonly', (st) => {
      const req = st.openCursor();
      req.onsuccess = () => {
        const c = req.result;
        if (!c) return;
        out[c.value.id] = c.value.blob?.size || 0;
        c.continue();
      };
    });
    return out;
  },
};

export const RecChunks = {
  add: (recId, idx, blob) => tx(C, 'readwrite', (st) => st.add({ recId, idx, blob })),
  async blob(recId, type) {
    const rows = await tx(C, 'readonly', (st) => st.index('recId').getAll(recId));
    if (!rows?.length) return null;
    rows.sort((a, b) => a.idx - b.idx);
    return new Blob(rows.map((r) => r.blob), { type: type || rows[0].blob.type || 'audio/webm' });
  },
  async remove(recId) {
    await tx(C, 'readwrite', (st) => {
      const req = st.index('recId').openKeyCursor(IDBKeyRange.only(recId));
      req.onsuccess = () => {
        const c = req.result;
        if (!c) return;
        st.delete(c.primaryKey);
        c.continue();
      };
    });
  },
};

/** Efface absolument tout : textes, audios, enregistrements en cours. */
export const clearAll = () => tx([T, A, C], 'readwrite', (t, a, c) => { t.clear(); a.clear(); c.clear(); });

export const newId = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2));
