// Clés API des IA gardées avec le compte Google : elles suivent l'utilisateur d'un appareil à l'autre.
//
// - Rangées dans l'espace caché que Google Drive réserve à chaque appli (« appDataFolder ») : seule cette
//   appli peut l'ouvrir, il n'apparaît pas dans le Drive et ne se partage pas.
// - Rien ne part sans l'autorisation donnée sur l'écran de Google (droit drive.appdata).
// - Une clé tapée sans compte n'appartient à personne : elle n'est jamais envoyée d'office (navigateur partagé).
// - À la déconnexion, ou au changement de compte, les clés du compte quittent ce navigateur.
//
// Chaque clé reste là où l'appli l'a toujours lue (localStorage). À côté, une fiche par clé :
// { o: compte, u: date de la dernière modification, s: 1 si le compte Google est à jour }.

import { PROVIDERS } from './ai-providers.js';
import { ASR_CLOUD, ASR_IDS, asrKeyName } from './cloud-asr.js';
import { Auth, Drive, Sync } from './cloud.js';

const FILE = 'cles-ia.json';
const META = 'transcripteur.cloud.keys';
const MAX = 500; // longueur d'une clé

const get = (k) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
const put = (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch { /* stockage indisponible */ } };
const read = (k) => { try { return JSON.parse(get(k)) || {}; } catch { return {}; } };

/** Où se range chaque clé → nom à afficher (Gemini, ChatGPT et Mistral servent aussi à transcrire : une seule clé). */
export const KEY_LABELS = Object.fromEntries([
  ...Object.values(PROVIDERS).map((p) => [p.key, p.label]),
  ...ASR_IDS.map((p) => [asrKeyName(p), ASR_CLOUD[p].label]),
].reverse());
const NAMES = Object.keys(KEY_LABELS);

const me = () => Auth.user()?.email || null;
const offKey = () => `transcripteur.cloud.keys.off.${me()}`;
const meta = () => read(META);
const mark = (name, m) => { const all = meta(); if (m) all[name] = m; else delete all[name]; put(META, Object.keys(all).length ? JSON.stringify(all) : ''); };

/** Contenu lu dans le Drive : seulement des clés connues, bien formées. */
const clean = (o) => Object.fromEntries(NAMES
  .filter((n) => typeof o?.[n]?.v === 'string' && o[n].v.length <= MAX && Number.isFinite(o[n].u))
  .map((n) => [n, { v: o[n].v, u: o[n].u }]));

let queue = Promise.resolve();
let seen = ''; // dernière version lue ou envoyée (évite de retélécharger le fichier à chaque synchro)

export const Vault = {
  onChange: null,

  /** Google a donné le droit d'utiliser l'espace caché. */
  granted: () => !!me() && Auth.keysGranted(),
  on: () => Vault.granted() && get(offKey()) !== '1',
  /** Cette clé suit le compte connecté. */
  owned: (name) => Vault.on() && meta()[name]?.o === me(),
  /** Clés de ce navigateur qui ne sont pas (encore) dans le compte. */
  loose: () => NAMES.filter((n) => get(n) && !meta()[n]),
  count: () => NAMES.filter((n) => get(n) && Vault.owned(n)).length,

  /** Enregistre (ou efface, si v est vide) une clé ici ; à envoyer ensuite avec sync(). */
  set(name, v) {
    try { localStorage.setItem(name, v); } catch { /* stockage indisponible */ }
    mark(name, Vault.on() ? { o: me(), u: Math.max(Date.now(), (meta()[name]?.u || 0) + 1), s: 0 } : null);
  },

  /** L'utilisateur ajoute ces clés de ce navigateur à son compte. */
  adopt(names = Vault.loose()) {
    if (!Vault.on()) return;
    for (const n of names) if (get(n)) mark(n, { o: me(), u: Date.now(), s: 0 });
  },

  turnOn() { put(offKey(), ''); },

  /** Arrête de suivre le compte : les clés restent ici. erase : les effacer du compte et des autres appareils. */
  async turnOff({ erase = false } = {}) {
    if (erase) await Vault.sync({ erase: true });
    put(offKey(), '1');
    for (const n of NAMES) if (meta()[n]?.o === me()) mark(n, null);
    seen = '';
  },

  /** Clés d'un autre compte (déjà à l'abri dans son Drive) : retirées de ce navigateur. */
  guard() {
    let changed = false;
    for (const [n, m] of Object.entries(meta())) if (m.s && m.o !== me()) { put(n, ''); mark(n, null); changed = true; }
    if (changed) Vault.onChange?.();
  },

  /** Avant la déconnexion : envoie ce qui ne l'est pas encore, puis retire les clés du compte. */
  async leave() {
    const mine = me();
    if (Vault.on() && Auth.token()) await Promise.race([Vault.sync().catch(() => {}), new Promise((r) => { setTimeout(r, 4000); })]);
    for (const [n, m] of Object.entries(meta())) if (m.s && m.o === mine) { put(n, ''); mark(n, null); }
    seen = '';
    Vault.onChange?.();
  },

  /** Échange avec le compte Google (clé par clé, la dernière modification gagne). Une synchro à la fois. */
  sync(opts = {}) {
    const run = queue.catch(() => {}).then(() => doSync(opts));
    queue = run.catch(() => {});
    return run;
  },
};

async function doSync({ erase = false }) {
  if (!Vault.on()) return;
  const who = me();
  const pending = () => NAMES.some((n) => meta()[n]?.o === who && !meta()[n].s);
  const files = await Drive.listHidden(FILE).catch((e) => {
    // Droit retiré depuis (compte Google → applis autorisées) : on ne fait plus comme si les clés suivaient
    if (e.status === 403 && /insufficient|scope/i.test(e.message)) Auth.dropKeysGrant();
    throw e;
  });
  const stamp = files.map((f) => `${f.id}:${f.appProperties?.u}`).join();
  if (files.length === 1 && stamp === seen && !pending() && !erase) return;
  // Deux appareils ont pu créer le fichier en même temps : on réunit, puis on n'en garde qu'un
  const remote = {};
  for (const f of files) {
    for (const [n, r] of Object.entries(clean(await Drive.getJson(f.id).catch((e) => { if (e.status) throw e; return {}; })))) if (!remote[n] || r.u > remote[n].u) remote[n] = r;
  }
  if (me() !== who) return; // compte changé pendant la lecture
  let changed = false;
  let dirty = files.length > 1;
  const sent = {};
  for (const n of NAMES) {
    const m = meta()[n];
    const mine = m?.o === who;
    const r = remote[n];
    if (erase) {
      if (r?.v) { remote[n] = { v: '', u: Math.max(Date.now(), r.u + 1) }; dirty = true; }
    } else if (r && (mine ? r.u > m.u : r.v)) {
      // Plus récente dans le compte (ou tapée sur un autre appareil) : elle arrive ici
      if (get(n) !== r.v) { put(n, r.v); changed = true; }
      mark(n, { o: who, u: r.u, s: 1 });
    } else if (mine && (!r || m.u > r.u)) {
      remote[n] = { v: get(n), u: m.u };
      sent[n] = m.u;
      dirty = true;
    } else if (mine && !m.s) mark(n, { ...m, s: 1 });
  }
  if (changed) Vault.onChange?.();
  seen = stamp;
  if (!dirty) return;
  const u = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const id = await Drive.put(files[0]?.id || null, FILE, new Blob([JSON.stringify(remote)], { type: 'application/json' }), { kind: 'keys', u }, 'appDataFolder');
  seen = `${files[0]?.id || id}:${u}`;
  for (const f of files.slice(1)) await Drive.remove(f.id);
  for (const [n, at] of Object.entries(sent)) { const m = meta()[n]; if (m?.o === who && m.u === at) mark(n, { ...m, s: 1 }); }
}

// À chaque synchronisation avec Google
Sync.onKeys = () => Vault.sync();
