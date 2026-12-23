// Vérification d'une transcription : un second modèle (plus précis) réécoute des passages,
// puis on compare les deux versions. Fonctions pures, testables seules.

export const VERIFY = {
  doubtful: 0.6, // en dessous : passage douteux (vérifié en mode rapide)
  agree: 0.85, // similarité à partir de laquelle les deux écoutes sont d'accord
  margin: 0.08, // la nouvelle écoute doit être plus sûre d'elle d'au moins autant pour remplacer
  minS: 4, // un passage trop court se réécoute mal : on l'élargit aux phrases voisines
  maxS: 25, // un passage = une seule fenêtre du modèle (30 s)
};

/** Mots comparables : minuscules, sans accents ni ponctuation. */
export function normWords(t) {
  return String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[’']/g, ' ').replace(/[^a-z0-9œæ\s-]/g, ' ').replace(/-/g, ' ').split(/\s+/).filter(Boolean);
}

/** Distance entre deux mots, en lettres. */
function charDistance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

/**
 * Coût de remplacement d'un mot par un autre : 0 s'ils sont identiques ; faible s'ils ne diffèrent
 * que d'une lettre (« valider » / « validé », « scanne » / « scan »), car l'audio ne départage pas ces écarts.
 */
function subCost(a, b) {
  if (a === b) return 0;
  const d = charDistance(a, b);
  if (Math.max(a.length, b.length) >= 4 && d <= 1) return 0.25;
  if (Math.max(a.length, b.length) >= 6 && d <= 2) return 0.5;
  return 1;
}

/**
 * Distance d'édition entre deux listes de mots.
 * `soft` : remplacements pondérés par la ressemblance des mots ; `soft: 'meaning'` : seuls comptent les mots
 * vraiment différents (« mardi » / « jeudi »), pas les écarts d'orthographe (« revite » / « Revit »).
 */
export function wordDistance(a, b, { soft = true } = {}) {
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (soft === 'meaning' ? (subCost(a[i - 1], b[j - 1]) < 1 ? 0 : 1) : soft ? subCost(a[i - 1], b[j - 1]) : a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

/**
 * Ressemblance de deux textes (1 = identiques, 0 = rien en commun).
 * `soft` (par défaut) : les mots qui ne diffèrent que d'une lettre ou deux comptent presque comme identiques.
 */
export function similarity(a, b, { soft = true } = {}) {
  const x = normWords(a), y = normWords(b);
  if (!x.length && !y.length) return 1;
  return 1 - wordDistance(x, y, { soft }) / Math.max(x.length, y.length);
}

/** Confiance moyenne d'un passage, pondérée par la durée (null si inconnue). */
export function blockConf(segs) {
  let w = 0, sum = 0;
  for (const s of segs) {
    if (s.conf == null) continue;
    const d = Math.max(0.3, (s.end ?? s.start) - s.start);
    w += d;
    sum += s.conf * d;
  }
  return w ? sum / w : null;
}

/** Phrase qu'une réécoute peut toucher : ni corrigée à la main, ni tranchée par l'utilisateur (« Garder »). */
const usable = (s) => !s.tentative && !s.edited && !s.vkeep;

/**
 * Passages à réécouter.
 * - « quick » : les phrases douteuses (confiance basse), élargies aux voisines jusqu'à ~4 s ;
 * - « full » : toute la transcription, par passages d'au plus ~25 s.
 * Un passage ne mélange jamais deux langues.
 * Les phrases corrigées à la main ne sont jamais touchées.
 * @returns {{from: number, to: number, start: number, end: number}[]} indices inclus
 */
/** Deux phrases dans la même langue (ou langue inconnue) : elles peuvent être réécoutées ensemble. */
const sameLang = (a, b) => !a.lang || !b.lang || a.lang === b.lang;

/**
 * Langue d'un passage, telle que la première écoute l'a reconnue (null si inconnue ou mélangée).
 * La seconde écoute la reprend : redétectée sur un passage court, elle penche vers le français
 * et un passage en anglais serait traduit au lieu d'être transcrit.
 */
export function blockLang(segs) {
  const langs = new Set(segs.map((s) => s.lang).filter(Boolean));
  return langs.size === 1 ? [...langs][0] : null;
}

export function planBlocks(segs, { mode = 'quick', doubtful = VERIFY.doubtful, minS = VERIFY.minS, maxS = VERIFY.maxS } = {}) {
  const blocks = [];
  const dur = (a, b) => (segs[b].end ?? segs[b].start) - segs[a].start;
  if (mode === 'full') {
    let from = -1;
    for (let i = 0; i < segs.length; i++) {
      if (!usable(segs[i])) { if (from >= 0) blocks.push([from, i - 1]); from = -1; continue; }
      if (from < 0) { from = i; continue; }
      if (dur(from, i) > maxS || !sameLang(segs[i - 1], segs[i]) || segs[i].start - (segs[i - 1].end ?? segs[i - 1].start) > 3) { blocks.push([from, i - 1]); from = i; }
    }
    if (from >= 0) blocks.push([from, segs.length - 1]);
  } else {
    const bad = segs.map((s) => usable(s) && s.conf != null && s.conf < doubtful);
    for (let i = 0; i < segs.length; i++) {
      if (!bad[i]) continue;
      let from = i, to = i;
      // Phrases douteuses qui se suivent : un seul passage
      while (to + 1 < segs.length && bad[to + 1] && sameLang(segs[to], segs[to + 1]) && dur(from, to + 1) <= maxS) to++;
      // Trop court : on ajoute des voisines (sans dépasser maxS ni toucher une phrase corrigée)
      let grow = true;
      while (dur(from, to) < minS && grow) {
        grow = false;
        if (to + 1 < segs.length && usable(segs[to + 1]) && sameLang(segs[to], segs[to + 1]) && dur(from, to + 1) <= maxS) { to++; grow = true; }
        if (dur(from, to) < minS && from > 0 && usable(segs[from - 1]) && sameLang(segs[from - 1], segs[from]) && dur(from - 1, to) <= maxS && (!blocks.length || blocks.at(-1)[1] < from - 1)) { from--; grow = true; }
      }
      blocks.push([from, to]);
      i = to;
    }
  }
  return blocks.map(([from, to]) => ({ from, to, start: segs[from].start, end: segs[to].end ?? segs[to].start }));
}

const groupOf = (s) => s.vgrp || s.vcheck || null;
/** Phrase déjà passée par une seconde écoute. */
export const settled = (s) => !!(s.vok || s.vfix || s.vseen);

/**
 * Passages à réécouter quand une vérification a déjà eu lieu. Un désaccord (`group`) se réécoute d'un bloc, tel quel.
 * - « again » : les désaccords, et les phrases douteuses jamais réécoutées ;
 * - « full » : tout le texte.
 * @returns {{from: number, to: number, start: number, end: number, group?: string}[]}
 */
export function planAgain(segs, { mode = 'again' } = {}) {
  const groups = [];
  segs.forEach((s, i) => {
    const id = usable(s) && groupOf(s);
    if (!id) return;
    const last = groups.at(-1);
    if (last?.group === id && last.to === i - 1) { last.to = i; last.end = s.end ?? s.start; } else groups.push({ from: i, to: i, start: s.start, end: s.end ?? s.start, group: id });
  });
  // Le reste : sans toucher aux désaccords, et sans reprendre les phrases déjà vérifiées (sauf « full »)
  const rest = segs.map((s) => (groupOf(s) ? { ...s, edited: true } : mode !== 'full' && settled(s) ? { ...s, conf: null } : s));
  return [...groups, ...planBlocks(rest, { mode: mode === 'full' ? 'full' : 'quick' })].sort((a, b) => a.from - b.from);
}

/**
 * Verdict sur un passage.
 * @param {object[]} orig phrases d'origine
 * @param {object[]} cand phrases de la nouvelle écoute
 * @returns {{verdict: 'ok'|'fixed'|'doubt', sim: number, before: number|null, after: number|null}}
 */
export function compareBlock(orig, cand, { agree = VERIFY.agree, margin = VERIFY.margin, doubtful = VERIFY.doubtful, focus = false } = {}) {
  const a = orig.map((s) => s.text).join(' ');
  const b = cand.map((s) => s.text).join(' ');
  const sim = similarity(a, b);
  // focus : la confiance « avant » est celle des phrases douteuses, pas des voisines ajoutées pour le contexte
  const unsure = orig.filter((s) => s.conf != null && s.conf < doubtful);
  const before = (focus && unsure.length ? blockConf(unsure) : null) ?? blockConf(orig), after = blockConf(cand);
  const surer = after != null && after >= Math.max((before ?? 0.5) + margin, doubtful);
  // Mêmes mots : rien à changer
  if (similarity(a, b, { soft: false }) >= 0.999) return { verdict: 'ok', sim, before, after };
  // Seulement des écarts d'orthographe (« revite » / « Revit », « valider » / « validé ») : on prend la version la plus sûre.
  // Un seul mot vraiment différent (« mardi » / « jeudi ») n'est jamais considéré comme un accord.
  const x = normWords(a), y = normWords(b);
  if (x.length && y.length && wordDistance(x, y, { soft: 'meaning' }) === 0) return { verdict: surer ? 'fixed' : 'ok', sim, before, after };
  void agree;
  // La nouvelle écoute n'entend rien : on garde, mais c'est à vérifier
  if (!normWords(b).length) return { verdict: 'doubt', sim, before, after };
  return { verdict: surer ? 'fixed' : 'doubt', sim, before, after };
}

/** Intervenant de chaque nouvelle phrase : celui de la phrase d'origine qui la recouvre le plus. */
export function carrySpeakers(cand, orig) {
  return cand.map((c) => {
    let best = null, over = 0;
    for (const o of orig) {
      const ov = Math.min(c.end ?? c.start, o.end ?? o.start) - Math.max(c.start, o.start);
      if (ov > over) { over = ov; best = o; }
    }
    best ??= orig.reduce((p, o) => (Math.abs(o.start - c.start) < Math.abs(p.start - c.start) ? o : p), orig[0]);
    return best?.spk != null ? { ...c, spk: best.spk } : { ...c };
  });
}

// ---------- Revérifier : départager plusieurs écoutes ----------

/** Mots d'un texte tels qu'ils s'écrivent ; une ponctuation isolée (« ? ») reste avec le mot d'avant. */
function tokens(text) {
  const out = [];
  for (const raw of String(text || '').trim().split(/\s+/).filter(Boolean)) {
    const words = normWords(raw);
    if (words.length || !out.length) out.push({ raw, words });
    else out.at(-1).raw += `\u00a0${raw}`;
  }
  return out;
}

const flat = (list) => list.flatMap((t) => t.words);
/** Mêmes mots, aux écarts d'orthographe près. */
const same = (a, b) => (a.length && b.length ? wordDistance(a, b, { soft: 'meaning' }) === 0 : a.length === b.length);

/** Correspondance mot à mot : `match[i]` = n° du mot de b en face du mot i de a (-1 : différent) et les zones de différence. */
function align(a, b) {
  const W = b.length + 1;
  const D = new Float32Array((a.length + 1) * W);
  for (let j = 1; j < W; j++) D[j] = j;
  const cost = (i, j) => (same(a[i].words, b[j].words) ? 0 : 1);
  for (let i = 1; i <= a.length; i++) {
    D[i * W] = i;
    for (let j = 1; j < W; j++) D[i * W + j] = Math.min(D[(i - 1) * W + j - 1] + cost(i - 1, j - 1), D[(i - 1) * W + j] + 1, D[i * W + j - 1] + 1);
  }
  const match = a.map(() => -1);
  for (let i = a.length, j = b.length; i > 0 && j > 0;) {
    const d = D[i * W + j];
    if (d === D[(i - 1) * W + j - 1] + cost(i - 1, j - 1)) { i--; j--; if (!cost(i, j)) match[i] = j; } else if (d === D[(i - 1) * W + j] + 1) i--;
    else j--;
  }
  const zones = [];
  for (let i = 0, j = 0; i <= a.length; i++) {
    let e = i;
    while (e < a.length && match[e] < 0) e++;
    const to = e < a.length ? match[e] : b.length;
    if (e > i || to > j) zones.push({ from: i, to: e });
    i = e;
    j = to + 1;
  }
  return { match, zones };
}

/** Mots d'une version, avec ceux qui diffèrent du texte affiché : [{ raw, diff }]. */
export function diffWords(text, shown) {
  const b = tokens(text);
  const { match } = align(tokens(shown), b);
  const known = new Set(match);
  return b.map((t, j) => ({ raw: t.raw, diff: !known.has(j) }));
}

/** Remplace des mots en gardant la majuscule de début et la ponctuation de fin d'origine. */
function dress(raws, before) {
  if (!raws.length || !before.length) return raws;
  const out = [...raws];
  if (/^\p{Lu}/u.test(before[0])) out[0] = out[0].replace(/^\p{L}/u, (c) => c.toUpperCase());
  const end = /[\s.,;:!?…»]*$/u;
  out[out.length - 1] = out.at(-1).replace(end, '') + before.at(-1).match(end)[0];
  return out;
}

/**
 * Départage un passage entre le texte actuel et les autres écoutes, mot à mot. Le texte vient du modèle le plus juste ;
 * un désaccord n'est réglé que si un autre modèle a entendu la même chose que lui. Deux écoutes du même modèle ne
 * comptent que pour un. (Mesuré sur 37 extraits de vraies réunions : mieux qu'un vote à la majorité.)
 * @param {{text: string}[]} segs phrases du passage
 * @param {string} author modèle qui a écrit le texte actuel
 * @param {{by: string, text: string}[]} heard autres écoutes
 * @param {(model: string) => number} trust justesse de chaque modèle (plus grand : plus juste)
 * @returns {{open: boolean, fixed: boolean, text: string, alts: string[]}[]} pour chaque phrase : encore en doute ?
 *   changée ? son texte, et ce que chaque écoute a entendu à cet endroit
 */
export function judgeBlock(segs, author, heard, trust = () => 0) {
  const a = segs.flatMap((s, n) => tokens(s.text).map((t) => ({ ...t, seg: n })));
  const others = heard.map((h) => { const b = tokens(h.text); return { by: h.by, b, ...align(a, b) }; });
  // Mêmes mots, écrits autrement (« revite » / « Revit ») : l'orthographe du modèle le plus juste
  const top = others.reduce((x, o) => (trust(o.by) > (x ? trust(x.by) : trust(author)) ? o : x), null);
  const respelt = new Set();
  a.forEach((t, i) => {
    const b = top?.b[top.match[i]];
    if (!b || b.words.join(' ') === t.words.join(' ')) return;
    [t.raw] = dress([b.raw], [t.raw]);
    respelt.add(t.seg);
  });
  // Zones de désaccord de toutes les écoutes ; celles qui se touchent sont jugées ensemble
  const zones = [];
  for (const z of others.flatMap((o) => o.zones).sort((x, y) => x.from - y.from || x.to - y.to)) {
    const last = zones.at(-1);
    if (last && (z.from < last.to || (z.from === last.to && (z.from === z.to || last.from === last.to)))) last.to = Math.max(last.to, z.to);
    else zones.push({ ...z });
  }
  // Mots d'une écoute en face d'une zone (son bord peut toucher un autre désaccord de cette écoute)
  const range = (o, z) => [
    z.from === 0 ? 0 : o.match[z.from - 1] >= 0 ? o.match[z.from - 1] + 1 : o.match[z.from],
    z.to === a.length ? o.b.length : o.match[z.to] >= 0 ? o.match[z.to] : o.match[z.to - 1] + 1,
  ];
  const segOf = (z) => (a.length ? [a[Math.max(0, z.from === z.to ? z.from - 1 : z.from)].seg, a[Math.max(0, z.to - 1)].seg] : [0, 0]);
  const open = new Set();
  const fixes = [];
  for (const z of zones) {
    // Mots en trop tout au bord : ils viennent de la phrase d'à côté
    if (z.from === z.to && (z.from === 0 || z.to === a.length)) continue;
    const mine = a.slice(z.from, z.to);
    const options = [{ list: mine, by: new Set([author]) }];
    for (const o of others) {
      const list = o.b.slice(...range(o, z));
      const twin = options.find((x) => same(flat(x.list), flat(list)));
      if (twin) twin.by.add(o.by);
      else options.push({ list, by: new Set([o.by]) });
    }
    const level = (x) => Math.max(...[...x.by].map(trust));
    const pick = options.reduce((x, y) => (level(y) > level(x) ? y : x));
    if (pick !== options[0]) fixes.push({ ...z, segs: segOf(z), raws: dress(pick.list.map((t) => t.raw), mine.map((t) => t.raw)) });
    if (pick.by.size < 2) for (let n = segOf(z)[0]; n <= segOf(z)[1]; n++) open.add(n);
  }
  const write = (n) => {
    const out = [];
    for (let i = 0; i <= a.length; i++) {
      const f = fixes.find((x) => x.from === i && !x.done && (x.from < x.to || x.segs[0] === n));
      if (f && f.segs[0] === n) out.push(...f.raws);
      if (f && f.to > i) { i = f.to - 1; continue; }
      if (a[i]?.seg === n) out.push(a[i].raw);
    }
    return out.join(' ');
  };
  // Une phrase n'est jamais effacée en entier : elle reste, en doute
  for (let again = true; again;) {
    again = false;
    for (const f of [...fixes]) {
      const list = Array.from({ length: f.segs[1] - f.segs[0] + 1 }, (_, k) => f.segs[0] + k);
      if (!list.some((n) => !normWords(write(n)).length)) continue;
      list.forEach((n) => open.add(n));
      fixes.splice(fixes.indexOf(f), 1);
      again = true;
    }
  }
  const alts = others.map((o) => {
    const out = segs.map(() => []);
    let seg = a[0]?.seg || 0;
    const at = new Map(o.match.map((j, i) => [j, i]).filter(([j]) => j >= 0));
    let i = -1;
    o.b.forEach((t, j) => {
      if (at.has(j)) i = at.get(j);
      else if (a[i + 1] && o.match[i + 1] < 0) i++;
      seg = a[i]?.seg ?? seg;
      out[seg].push(t.raw);
    });
    return out.map((l) => l.join(' '));
  });
  return segs.map((s, n) => {
    const mine = fixes.filter((f) => f.segs[0] <= n && n <= f.segs[1]);
    const fixed = mine.length > 0 || respelt.has(n);
    return { open: open.has(n), fixed, text: fixed ? write(n) : s.text, alts: alts.map((x) => x[n]) };
  });
}
