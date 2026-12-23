// Annonces de l'appli : lues par tout le monde dans la base Supabase (table « announcements »), publiées par les
// seules personnes de la liste « publishers » (règles dans supabase/schema.sql : le serveur vérifie, pas l'appli).
// Lecture par simple requête, sans compte, sans cookie et sans charger supabase-js : rien n'est envoyé sur l'utilisateur.

import { safePhoto } from './photo.js';
import { Spaces } from './spaces.js';

export const MAX_IMAGE = 400_000; // caractères (comme la contrainte de la base)
const COLS = 'id,kind,title,body,icon,has_image,author_name,created_at';
const LIMIT = 60;

async function call(path, { method = 'GET', token = '', body, prefer = '' } = {}) {
  if (!Spaces.configured()) throw new Error('Base des annonces non configurée.');
  const r = await fetch(`${Spaces.url()}/rest/v1/${path}`, {
    method, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: AbortSignal.timeout(15_000),
    headers: {
      apikey: Spaces.key(),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(prefer ? { Prefer: prefer } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  if (!r.ok) throw Object.assign(new Error(`Annonces : réponse ${r.status}`), { status: r.status });
  return text ? JSON.parse(text) : null;
}

/** Une annonce reçue du serveur : seuls les champs connus, bons types. null si elle est inutilisable. */
export function cleanPost(p) {
  const at = Date.parse(p?.created_at);
  if (!p || typeof p.id !== 'string' || !/^[\w-]{1,64}$/.test(p.id) || typeof p.title !== 'string' || !p.title.trim() || !at) return null;
  return {
    id: p.id,
    kind: p.kind === 'soon' ? 'soon' : 'new',
    title: p.title.slice(0, 120),
    body: String(p.body || '').slice(0, 4000),
    icon: /^[a-z]{1,20}$/.test(p.icon) ? p.icon : 'spark',
    has_image: p.has_image === true,
    author: String(p.author_name || '').slice(0, 60),
    at,
  };
}

/**
 * Combien d'annonces pas encore lues ? seen : date (ms) de la dernière annonce lue, 0 si l'onglet n'a jamais été ouvert.
 * Première visite : une seule au plus, et seulement si elle est récente (pas une pastille « 12 » pour de vieilles annonces).
 */
export function unreadCount(posts, seen, now = Date.now()) {
  if (seen) return posts.filter((p) => p.at > seen).length;
  return posts.some((p) => now - p.at < 14 * 864e5) ? 1 : 0;
}

/** Jeton de la personne connectée (Espaces partagés), ou '' : sans lui, on ne peut que lire. */
async function token() {
  if (!Spaces.hasSession()) return '';
  const { data } = await (await Spaces.client()).auth.getSession();
  return data?.session?.access_token || '';
}

export const News = {
  /** Les annonces, de la plus récente à la plus ancienne (sans les images : chargées à l'affichage). */
  async list() {
    return ((await call(`announcements?select=${COLS}&order=created_at.desc&limit=${LIMIT}`)) || []).map(cleanPost).filter(Boolean);
  },

  /** Images de ces annonces : { id → image }. */
  async images(ids) {
    if (!ids.length) return {};
    const rows = (await call(`announcements?select=id,image&id=in.(${ids.join(',')})`)) || [];
    return Object.fromEntries(rows.map((r) => [r.id, safePhoto(r.image, MAX_IMAGE)]).filter(([, i]) => i));
  },

  /** La personne connectée a-t-elle le droit de publier ? (le serveur revérifie à chaque envoi) */
  async canPublish() {
    const t = await token();
    return !!t && (await call('rpc/is_publisher', { method: 'POST', token: t, body: {} })) === true;
  },

  /** Publie (sans id) ou modifie une annonce. Renvoie l'annonce enregistrée. */
  async save({ id, ...fields }) {
    const rows = await call(id ? `announcements?id=eq.${id}&select=${COLS}` : `announcements?select=${COLS}`, {
      method: id ? 'PATCH' : 'POST', token: await token(), body: fields, prefer: 'return=representation',
    });
    const post = cleanPost(rows?.[0]);
    if (!post) throw new Error('Annonce non enregistrée.'); // (modification refusée : le serveur ne renvoie aucune ligne)
    return post;
  },

  async remove(id) {
    const rows = await call(`announcements?id=eq.${id}&select=id`, { method: 'DELETE', token: await token(), prefer: 'return=representation' });
    if (!rows?.length) throw new Error('Annonce non supprimée.');
  },
};
