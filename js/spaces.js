// Espaces collaboratifs : couche d'accès à Supabase (connexion, espaces, membres, transcriptions, audio).
// La base et les règles d'accès sont décrites dans supabase/schema.sql.
// Tout ce qui est partagé dans un espace est stocké sur le projet Supabase configuré (et non plus seulement ici).

import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

// supabase-js copiée dans le site (js/vendor/LICENCES.md) : rien n'est chargé d'un autre serveur
const SDK_URL = './vendor/supabase.js';
const LS = 'transcripteur.spaces.';
const lsGet = (k, d = '') => { try { return localStorage.getItem(LS + k) ?? d; } catch { return d; } };
const lsSet = (k, v) => { try { v ? localStorage.setItem(LS + k, v) : localStorage.removeItem(LS + k); } catch { /* ignore */ } };
const BUCKET = 'space-audio';
const MSG_COLS = 'id, space_id, author, author_name, author_email, body, doc_id, created_at';

/** « https://xxx.supabase.co/rest/v1/ » (adresse de l'API copiée telle quelle) → « https://xxx.supabase.co ». */
export const normalizeUrl = (u) => {
  const t = String(u || '').trim();
  const m = t.match(/^(https:\/\/[a-z0-9-]+\.supabase\.(?:co|in))(?:\/.*)?$/i);
  return m ? m[1].toLowerCase() : t.replace(/\/+$/, '');
};

let client = null;
let clientKey = '';

export const Spaces = {
  /** Adresse et clé publique du projet : config.js, sinon réglées dans l'appli. */
  url: () => normalizeUrl(SUPABASE_URL || lsGet('url')),
  key: () => (SUPABASE_ANON_KEY || lsGet('key')).trim(),
  configured: () => /^https:\/\/[a-z0-9-]+\.supabase\.(co|in)$/i.test(Spaces.url()) && Spaces.key().length > 20,
  fixed: () => !!(SUPABASE_URL && SUPABASE_ANON_KEY),
  setConfig(url, key) { lsSet('url', url.trim()); lsSet('key', key.trim()); client = null; },

  /** Client Supabase (chargé à la demande). Pour les tests, window.__spacesClient le remplace. */
  async client() {
    if (window.__spacesClient) return window.__spacesClient;
    if (!Spaces.configured()) throw new Error('Espace collaboratif pas encore configuré.');
    const k = `${Spaces.url()}|${Spaces.key()}`;
    if (client && clientKey === k) return client;
    const { createClient } = await import(SDK_URL);
    client = createClient(Spaces.url(), Spaces.key(), {
      auth: { flowType: 'pkce', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'transcripteur.spaces.auth' },
    });
    clientKey = k;
    return client;
  },

  /** Retour de Google (?code=…) : la session est créée par le client ; on nettoie l'adresse. */
  isAuthReturn: () => new URLSearchParams(location.search).has('code') && lsGet('pending') === '1',

  async user() {
    const c = await Spaces.client();
    const { data } = await c.auth.getSession();
    const u = data?.session?.user;
    if (!u) return null;
    return { id: u.id, email: (u.email || '').toLowerCase(), name: u.user_metadata?.full_name || u.user_metadata?.name || u.email, picture: u.user_metadata?.avatar_url || '' };
  },

  async signIn(loginHint = '') {
    const c = await Spaces.client();
    lsSet('pending', '1');
    const { error } = await c.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: location.origin + location.pathname, queryParams: { prompt: 'select_account', ...(loginHint ? { login_hint: loginHint } : {}) } },
    });
    if (error) { lsSet('pending', ''); throw error; }
  },

  async finishSignIn() {
    lsSet('pending', '');
    const c = await Spaces.client();
    const code = new URLSearchParams(location.search).get('code');
    // Le client échange le code tout seul (detectSessionInUrl) ; au cas où, on le fait nous-mêmes
    let { data } = await c.auth.getSession();
    if (!data?.session && code) {
      const r = await c.auth.exchangeCodeForSession(code);
      if (r.error) throw r.error;
    }
    const u = new URL(location.href);
    u.searchParams.delete('code');
    history.replaceState(null, '', u.pathname + (u.search || '') + u.hash);
  },

  async signOut() {
    const c = await Spaces.client();
    await c.auth.signOut();
  },

  // ---------- Espaces ----------
  async list() {
    const c = await Spaces.client();
    const cols = 'id, name, owner, created_at, space_members(count), space_docs(count)';
    let { data, error } = await c.from('spaces').select(`${cols}, photo`).order('created_at', { ascending: true });
    // Base pas encore mise à jour (pas de colonne « photo ») : les espaces s'affichent quand même, sans photo
    if (error && /photo/i.test(error.message || '')) ({ data, error } = await c.from('spaces').select(cols).order('created_at', { ascending: true }));
    if (error) throw error;
    return (data || []).map((s) => ({ ...s, members: s.space_members?.[0]?.count ?? 0, docs: s.space_docs?.[0]?.count ?? 0 }));
  },
  async create(name) {
    const c = await Spaces.client();
    const { data, error } = await c.from('spaces').insert({ name: name.trim().slice(0, 80) }).select().single();
    if (error) throw error;
    return data;
  },
  async rename(id, name) {
    const c = await Spaces.client();
    const { error } = await c.from('spaces').update({ name: name.trim().slice(0, 80) }).eq('id', id);
    if (error) throw error;
  },
  /** Photo de l'espace (propriétaire seulement) : petite image en texte, ou null pour la retirer. */
  async setPhoto(id, photo) {
    const c = await Spaces.client();
    const { data, error } = await c.from('spaces').update({ photo }).eq('id', id).select('id');
    if (error && /photo/i.test(error.message || '')) throw Object.assign(new Error('Photos pas encore activées sur le serveur : relance le script supabase/schema.sql dans Supabase (SQL Editor → Run).'), { kind: 'schema' });
    if (error) throw error;
    // Aucune ligne modifiée : la règle du serveur l'a refusé sans erreur (pas la propriétaire)
    if (Array.isArray(data) && !data.length) throw Object.assign(new Error('Seule la personne qui a créé l’espace peut changer sa photo.'), { kind: 'schema' });
  },
  async remove(id) {
    const c = await Spaces.client();
    // Les fichiers audio de l'espace d'abord (la base les supprime en cascade, pas le stockage)
    const { data: files } = await c.storage.from(BUCKET).list(id, { limit: 1000 });
    if (files?.length) await c.storage.from(BUCKET).remove(files.map((f) => `${id}/${f.name}`));
    const { error } = await c.from('spaces').delete().eq('id', id);
    if (error) throw error;
  },

  // ---------- Membres ----------
  async members(spaceId) {
    const c = await Spaces.client();
    const { data, error } = await c.from('space_members').select('email, role, created_at').eq('space_id', spaceId).order('created_at');
    if (error) throw error;
    return data || [];
  },
  /** Photos de profil Google des membres : { adresse: lien }. Base pas encore mise à jour : aucune, les initiales restent. */
  async photos(spaceId) {
    const c = await Spaces.client();
    const { data, error } = await c.rpc('member_photos', { s: spaceId });
    if (error) return {};
    return Object.fromEntries((data || []).map((r) => [r.email, r.photo]));
  },
  async invite(spaceId, email) {
    const c = await Spaces.client();
    const { error } = await c.from('space_members').insert({ space_id: spaceId, email: email.trim().toLowerCase() });
    if (error) throw error;
  },
  async removeMember(spaceId, email) {
    const c = await Spaces.client();
    const { error } = await c.from('space_members').delete().eq('space_id', spaceId).eq('email', email);
    if (error) throw error;
  },

  // ---------- Transcriptions ----------
  async docs(spaceId) {
    const c = await Spaces.client();
    const { data, error } = await c.from('space_docs')
      .select('id, title, duration_s, audio_path, audio_bytes, created_by, author_name, author_email, created_at')
      .eq('space_id', spaceId).order('created_at', { ascending: false });
    if (error) throw error;
    return data || [];
  },
  /** Réunions que j'ai partagées, tous espaces confondus : [identifiant de l'original, identifiant dans l'espace]. */
  async mine(me) {
    const c = await Spaces.client();
    const { data, error } = await c.from('space_docs').select('id, local:doc->>id').eq('created_by', me).order('created_at', { ascending: false }).limit(1000);
    if (error) throw error;
    return (data || []).filter((r) => r.local).map((r) => [String(r.local), r.id]);
  },
  async doc(id) {
    const c = await Spaces.client();
    const { data, error } = await c.from('space_docs').select('*').eq('id', id).single();
    if (error) throw error;
    return data;
  },
  /** Partage une transcription (texte + audio compressé facultatif). */
  async share(spaceId, doc, audioBlob, me) {
    const c = await Spaces.client();
    let audio_path = null;
    if (audioBlob) {
      audio_path = `${spaceId}/${crypto.randomUUID()}.ogg`;
      const { error } = await c.storage.from(BUCKET).upload(audio_path, audioBlob, { contentType: 'audio/ogg', upsert: false });
      if (error) throw error;
    }
    // On ne partage que ce qui sert : pas l'état interne, ni les empreintes de voix, ni le suivi des téléphones
    const { job, owner, remoteSeen, audioId, folderId, actionState, phones, ...rest } = doc;
    const clean = { ...rest, speakers: (doc.speakers || []).map(({ emb, learned, known, phone, ...p }) => p) };
    // Réunion du calendrier : seulement le titre et l'horaire (ni adresses e-mail des participants, ni lien de visio)
    if (doc.event) clean.event = { title: doc.event.title, start: doc.event.start, end: doc.event.end };
    else delete clean.event;
    const { data, error } = await c.from('space_docs').insert({
      space_id: spaceId, title: doc.title, doc: clean, duration_s: doc.durationS || null,
      audio_path, audio_bytes: audioBlob?.size || null, author_name: me?.name || null, author_email: me?.email || null,
    }).select('id').single();
    if (error) {
      if (audio_path) await c.storage.from(BUCKET).remove([audio_path]).catch(() => {});
      throw error;
    }
    return data.id;
  },
  async unshare(row) {
    const c = await Spaces.client();
    if (row.audio_path) await c.storage.from(BUCKET).remove([row.audio_path]).catch(() => {});
    const { error } = await c.from('space_docs').delete().eq('id', row.id);
    if (error) throw error;
  },
  // ---------- Conversation ----------
  /** Messages d'un espace, du plus ancien au plus récent (les `limit` derniers, ou ceux avant `before`). */
  async messages(spaceId, { before = null, limit = 50 } = {}) {
    const c = await Spaces.client();
    let q = c.from('space_messages').select(MSG_COLS).eq('space_id', spaceId);
    if (before) q = q.lt('created_at', before);
    const { data, error } = await q.order('created_at', { ascending: false }).limit(limit);
    if (error) throw error;
    return (data || []).reverse();
  },
  /** Messages des autres membres depuis une date (pour les non-lus), tous espaces confondus. */
  async messagesSince(iso, me) {
    const c = await Spaces.client();
    const { data, error } = await c.from('space_messages').select('id, space_id, author, created_at').gt('created_at', iso).neq('author', me).order('created_at', { ascending: false }).limit(500);
    if (error) throw error;
    return data || [];
  },
  async sendMessage(spaceId, body, me, docId = null) {
    const c = await Spaces.client();
    const text = String(body).trim().slice(0, 4000);
    const { data, error } = await c.from('space_messages').insert({ space_id: spaceId, body: text, doc_id: docId, author_name: me?.name || null, author_email: me?.email || null }).select(MSG_COLS).single();
    if (error) throw error;
    return data;
  },
  async deleteMessage(id) {
    const c = await Spaces.client();
    const { error } = await c.from('space_messages').delete().eq('id', id);
    if (error) throw error;
  },
  /**
   * Messages en direct de tous mes espaces (les règles d'accès filtrent côté serveur).
   * @returns {Promise<() => void>} arrêt de l'écoute
   */
  async listenMessages({ onInsert, onDelete, onStatus }) {
    const c = await Spaces.client();
    const ch = c.channel(`space-messages-${Math.random().toString(36).slice(2)}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'space_messages' }, (p) => onInsert?.(p.new))
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'space_messages' }, (p) => onDelete?.(p.old?.id))
      .subscribe((status) => onStatus?.(status));
    return () => { try { c.removeChannel(ch); } catch { /* ignore */ } };
  },
  /** Session déjà ouverte dans ce navigateur (sans charger la bibliothèque) ? */
  hasSession: () => { try { return !!localStorage.getItem('transcripteur.spaces.auth') || !!window.__spacesClient; } catch { return false; } },

  async audio(path) {
    const c = await Spaces.client();
    const { data, error } = await c.storage.from(BUCKET).download(path);
    if (error) throw error;
    return data;
  },
};

/**
 * Originaux des réunions que j'ai partagées : ils restent sur ce PC, mais ne s'affichent plus que dans l'espace.
 * Le serveur fait foi : réunion retirée de l'espace, espace supprimé ou quitté → l'original réapparaît dans « Mes projets ».
 * La dernière liste reçue est gardée dans ce navigateur (affichage juste dès l'ouverture, même hors ligne).
 */
let pairs = null;
let asked = 0;
const readPairs = () => {
  if (!pairs) { try { pairs = JSON.parse(lsGet('mine', '[]')).filter(Array.isArray); } catch { pairs = []; } }
  return Spaces.hasSession() ? pairs : []; // déconnecté des espaces : tout réapparaît, sinon ces réunions seraient introuvables
};
export const SharedDocs = {
  has: (localId) => readPairs().some(([l]) => l === localId),
  /** Nombre d'espaces où cette réunion est partagée. */
  count: (localId) => readPairs().filter(([l]) => l === localId).length,
  localOf: (docId) => readPairs().find(([, d]) => d === docId)?.[0] || null,
  /** Relit la liste sur le serveur. @returns {Promise<boolean>} la liste a changé */
  async refresh(me) {
    const n = ++asked;
    const next = await Spaces.mine(me);
    if (n !== asked) return false; // une demande plus récente est partie entre-temps
    const was = JSON.stringify(readPairs());
    pairs = next;
    lsSet('mine', next.length ? JSON.stringify(next) : '');
    return JSON.stringify(next) !== was;
  },
  clear() { asked++; pairs = []; lsSet('mine', ''); },
};

/** Réunion à montrer seulement dans son espace partagé : reçue d'un autre membre, ou à moi et partagée. */
export const onlyInSpace = (d) => !!d && (!!d.fromSpace || SharedDocs.has(d.id));

const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : typeof v === 'number' && Number.isFinite(v) ? String(v) : undefined);
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

/**
 * Transcription reçue d'un espace (écrite par un autre membre, éventuellement sans passer par l'appli) :
 * on ne garde que les champs connus, avec les bons types et des tailles raisonnables.
 * Rien d'autre (état interne, identifiants, réglages) ne peut ainsi s'inviter dans l'historique local.
 */
export function sanitizeSharedDoc(raw) {
  const d = raw && typeof raw === 'object' ? raw : {};
  const segs = Array.isArray(d.segments) ? d.segments.slice(0, 50000) : [];
  const out = {
    title: str(d.title, 200) || 'Réunion partagée',
    createdAt: num(d.createdAt),
    durationS: num(d.durationS),
    language: /^[a-z]{2,3}(-[A-Za-z]{2,4})?$|^auto$/.test(d.language || '') ? d.language : undefined,
    model: str(d.model, 80),
    source: str(d.source, 200),
    summary: str(d.summary, 100000),
    segments: segs.filter((s) => s && typeof s === 'object').map((s) => ({
      text: str(s.text, 5000) || '',
      start: num(s.start) ?? 0,
      end: num(s.end) ?? num(s.start) ?? 0,
      ...(Number.isInteger(s.spk) && s.spk >= 0 && s.spk < 50 ? { spk: s.spk } : {}),
      ...(num(s.conf) != null ? { conf: Math.max(0, Math.min(1, s.conf)) } : {}),
      ...(/^[a-z]{2,3}$/.test(s.lang || '') ? { lang: s.lang } : {}),
      ...(typeof s.tr === 'string' ? { tr: s.tr.slice(0, 5000) } : {}),
      ...(s.edited === true ? { edited: true } : {}),
    })),
    speakers: (Array.isArray(d.speakers) ? d.speakers.slice(0, 50) : []).map((p, i) => ({ name: str(p?.name, 80) || `Personne ${i + 1}` })),
  };
  if (d.event && typeof d.event === 'object') out.event = { title: str(d.event.title, 200) || '', start: num(d.event.start), end: num(d.event.end) };
  if (d.translation && typeof d.translation === 'object') out.translation = { from: str(d.translation.from, 10), to: 'fr', engine: str(d.translation.engine, 80) };
  // État des actions (fait / retiré) et responsables choisis : des chaînes courtes, rien d'autre
  const strings = (o, ok) => Object.fromEntries(Object.entries(o && typeof o === 'object' ? o : {}).slice(0, 2000)
    .filter(([key, v]) => key.length < 200 && typeof v === 'string' && ok(v)).map(([key, v]) => [key, v.slice(0, 80)]));
  if (d.actionState) out.actionState = strings(d.actionState, (v) => v === 'done' || v === 'hidden');
  if (d.actionWho) out.actionWho = strings(d.actionWho, () => true);
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined));
}

/** Messages d'erreur de Supabase, en clair. */
export function spacesError(e) {
  const t = String(e?.message || e || '');
  const detail = [e?.code, e?.message, e?.details, e?.hint].filter(Boolean).join(' · ').slice(0, 220);
  if (/permission denied for (table|schema|function|sequence)/i.test(t)) return `Droits manquants sur la base : exécute à nouveau le script SQL complet (onglet Espaces → Copier le script SQL). Détail : ${detail}`;
  if (/relation .* does not exist|schema cache|Could not find the table/i.test(t)) return 'La base n’est pas à jour : exécute le script SQL dans Supabase (SQL Editor → Run). Il est ré-exécutable sans danger.';
  if (/Bucket not found/i.test(t)) return 'Le stockage audio n’est pas prêt : exécute le script SQL complet.';
  // « duplicate key value violates unique constraint » : à tester avant « violates »
  if (/duplicate key/i.test(t)) return 'Cette personne est déjà membre.';
  if (/row-level security|violates/i.test(t)) return `Action refusée par les règles d’accès de l’espace. Détail : ${detail}`;
  if (/Failed to fetch|NetworkError|network/i.test(t)) return 'Impossible de joindre le serveur de l’espace collaboratif (connexion ?).';
  if (/exceeded|too large|Payload/i.test(t)) return 'Fichier trop lourd pour l’espace (limite 50 Mo).';
  if (/provider is not enabled|Unsupported provider/i.test(t)) return 'La connexion Google n’est pas activée dans Supabase (Authentication → Providers → Google).';
  return detail || t || 'Erreur inconnue.';
}
