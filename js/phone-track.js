// Qui parle, d'après les téléphones : quel micro entendait le mieux, à chaque instant de l'enregistrement.
// Chacun a son téléphone devant soi : celui de la personne qui parle prend nettement plus de part dans le mélange
// (js/phone-mixer.js). Les voix (js/speakers.js) ne servent plus qu'à repérer ceux qui n'ont pas de téléphone.
// Fonctions pures (sans navigateur), testables seules.
//
// Format gardé avec la réunion : { step, people: [{ name, from, data }] }
//   data : un caractère par pas de `step` secondes, à partir du pas n° `from` (0 = rien entendu … z = très présent)

import { clusterSpeakers } from './speakers.js';
import { centroids, cosine } from './voices.js';

const STEP = 0.2;
const TOP = 35;
const GUEST_MERGE = 0.3; // ressemblance pour réunir deux extraits d'invités

/** Note les niveaux pendant l'enregistrement. */
export class PhoneTrack {
  constructor() {
    this.people = new Map(); // id du téléphone → { name, live, from, vals }
    this.sum = new Map();
    this.n = 0;
    this.at = 0;
  }

  /** `t` : secondes enregistrées ; `heard` : [{ id, name, level, share }] (voir PhoneMixer.levels). */
  add(t, heard) {
    const k = Math.floor(t / STEP);
    if (k !== this.at) this._close(k);
    this.n++;
    for (const h of heard) {
      if (!this.people.has(h.id)) this._join(h);
      this.sum.set(h.id, (this.sum.get(h.id) || 0) + h.level * h.share);
    }
    for (const [id, p] of this.people) p.live = heard.some((h) => h.id === id);
  }

  /** Nouveau téléphone ; la même personne revenue (page rechargée) reprend sa ligne. */
  _join({ id, name }) {
    for (const [old, p] of this.people) if (p.name === name && !p.live) { this.people.delete(old); this.people.set(id, p); return; }
    this.people.set(id, { name, live: true, from: this.at, vals: [] });
  }

  _close(k) {
    if (this.n) {
      for (const [id, p] of this.people) {
        const v = Math.min(TOP, Math.round(((this.sum.get(id) || 0) / this.n) * TOP));
        while (p.vals.length < this.at - p.from) p.vals.push(0);
        if (this.at >= p.from) p.vals[this.at - p.from] = v;
      }
    }
    this.sum.clear();
    this.n = 0;
    this.at = k;
  }

  /** Rien à garder s'il n'y a eu qu'un téléphone : il entendait tout le monde. */
  toJSON() {
    this._close(this.at);
    const people = [...this.people.values()].filter((p) => p.vals.some((v) => v > 0)).map((p) => ({ name: p.name, from: p.from, data: p.vals.map((v) => v.toString(36)).join('') }));
    return people.length > 1 ? { step: STEP, people } : null;
  }
}

/** Lecture du suivi : null s'il est absent ou inutilisable. */
export function readTrack(raw) {
  if (!(raw?.people?.length > 1) || !(raw.step > 0)) return null;
  const { step, people } = raw;
  const val = (p, k) => parseInt(people[p].data[k - people[p].from] || '0', 36) || 0;
  return {
    step,
    // Deux personnes du même prénom : « Léa » et « Léa 2 »
    names: people.map((p, i) => { const twins = people.slice(0, i).filter((o) => o.name === p.name).length; return twins ? `${p.name} ${twins + 1}` : p.name; }),
    /** Part de chaque téléphone sur des plages [début, fin] en secondes (somme : 1), ou null si aucun n'a rien entendu. */
    profile(regions) {
      const v = people.map(() => 0);
      for (const [a, b] of regions) {
        for (let k = Math.max(0, Math.round(a / step)); k < Math.max(Math.round(a / step) + 1, Math.round(b / step)); k++) people.forEach((_, p) => { v[p] += val(p, k); });
      }
      const z = v.reduce((x, y) => x + y, 0);
      return z ? v.map((x) => x / z) : null;
    },
  };
}

const top = (v) => v.indexOf(Math.max(...v));

/**
 * Coupe les plages de parole d'une même voix quand le téléphone le plus proche change (deux voix parfois confondues).
 * @returns {[number, number][][]} un groupe de plages par téléphone
 */
export function splitByPhone(regions, track, { win = 0.5, minRun = 0.8 } = {}) {
  const groups = new Map();
  const put = (p, a, b) => { if (!groups.has(p)) groups.set(p, []); groups.get(p).push([a, b]); };
  for (const [a, b] of regions) {
    // Téléphone dominant à chaque pas (sur 1 s autour), puis suites assez longues seulement
    const runs = [];
    for (let t = a; t < b; t += track.step) {
      const v = track.profile([[Math.max(a, t - win), Math.min(b, t + win)]]);
      const p = v ? top(v) : runs.at(-1)?.p ?? -1;
      const end = Math.min(b, t + track.step);
      if (runs.at(-1)?.p === p) runs.at(-1).b = end;
      else runs.push({ p, a: t, b: end });
    }
    const long = runs.filter((r) => r.b - r.a >= minRun);
    if (long.length < 2) { const v = track.profile([[a, b]]); put(v ? top(v) : -1, a, b); continue; }
    long.forEach((r, i) => put(r.p, i ? r.a : a, i < long.length - 1 ? long[i + 1].a : b));
  }
  return [...groups.values()];
}

/**
 * Personne de chaque extrait de voix. Le téléphone qui entend le mieux désigne la personne, sauf si c'est un invité
 * sans téléphone : part moins nette (il est entre deux téléphones) et voix différente de celle du propriétaire.
 * Seuils mesurés sur des réunions simulées avec de vraies voix.
 * @param {{emb: ArrayLike<number>|null, dur: number, regions: [number, number][]}[]} items
 * @param {number|null} k nombre de personnes imposé
 * @returns {{labels: number[], names: string[]}|null} n° < names.length : le propriétaire de ce téléphone ; au-delà : un
 *   invité. null : moins de personnes demandées que de téléphones entendus, les voix seules décident
 */
export function labelByPhone(items, track, k = null) {
  const n = track.names.length;
  const prof = items.map((it) => track.profile(it.regions));
  const labels = prof.map((v) => (v ? top(v) : -1));
  // Part au-dessus du hasard : 0 = partagé entre tous, 1 = ce téléphone seul
  const clear = (i, p) => (prof[i][p] - 1 / n) / (1 - 1 / n);
  const guests = [];
  for (let p = 0; p < n; p++) {
    const mine = items.map((_, i) => i).filter((i) => labels[i] === p && items[i].emb);
    if (!mine.length) continue;
    // Voix du propriétaire : d'abord les moments où son téléphone l'emporte le plus nettement
    mine.sort((a, b) => prof[b][p] - prof[a][p]);
    const need = Math.max(6, 0.2 * mine.reduce((t, i) => t + items[i].dur, 0));
    let own = [];
    for (let i = 0, d = 0; i < mine.length && d < need; i++) { own.push(mine[i]); d += items[mine[i]].dur; }
    let out = [];
    for (let turn = 0; turn < 3; turn++) {
      const voice = centroids(own.map((i) => items[i]), own.map(() => 0)).get(0);
      const isOwn = (i) => clear(i, p) + 1.5 * (cosine(items[i].emb, voice) - 0.5) >= 0.4;
      out = mine.filter((i) => !isOwn(i));
      if (out.length === mine.length) break;
      own = mine.filter(isOwn);
    }
    guests.push(...out);
  }
  const owners = new Set(labels.filter((p, i) => p >= 0 && !guests.includes(i))).size;
  if (k && k < owners) return null;
  // Invités : regroupés par leur voix. Quelques secondes en tout : plutôt un passage mal entendu qu'une personne de plus
  const said = (list) => list.reduce((t, i) => t + items[i].dur, 0);
  if (k ? k > owners : said(guests) >= Math.max(4, 0.04 * said(items.map((_, i) => i)))) {
    const groups = clusterSpeakers(guests.map((i) => items[i]), { k: k ? k - owners : null, threshold: GUEST_MERGE, minShare: 0.15 });
    guests.forEach((i, g) => { labels[i] = n + groups[g]; });
  }
  // Rien entendu par aucun téléphone : comme l'extrait précédent
  labels.forEach((p, i) => { if (p < 0) labels[i] = labels[i - 1] >= 0 ? labels[i - 1] : 0; });
  return { labels, names: track.names };
}
