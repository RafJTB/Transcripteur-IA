// Tableau de bord, calculs purs : la pile d'actions, l'onde d'une réunion et « la dernière fois ».
import { extractActions } from './actions.js';
import { collectActions, sortActions } from './actionboard.js';

export const actionId = (x) => `${x.docId}|${x.key}`;

/**
 * La pile du tableau de bord : les actions à faire, la plus urgente d'abord ; celles remises à « Plus tard » passent
 * à la fin. Une fois toutes remises à plus tard, on repart du début.
 * @param {object[]} docs
 * @param {string[]} later  actions remises à plus tard (actionId), dans l'ordre
 */
export function actionPile(docs, later = [], now = Date.now()) {
  const all = collectActions(docs, now);
  const open = sortActions(all.filter((x) => !x.done));
  const ids = new Set(open.map(actionId));
  let kept = later.filter((id) => ids.has(id));
  if (kept.length >= open.length) kept = [];
  const put = new Set(kept);
  return {
    items: [...open.filter((x) => !put.has(actionId(x))), ...open.filter((x) => put.has(actionId(x)))],
    later: kept,
    pos: open.length ? kept.length + 1 : 0,
    todo: open.length,
    done: all.length - open.length,
    total: all.length,
  };
}

/**
 * Onde d'une réunion, tirée de sa transcription : pour chaque barre, qui parle le plus et combien il se dit de choses
 * (0 : silence, 1 : le passage le plus dense).
 * @returns {{h: number, spk: number|null}[]}
 */
export function talkWave(doc, n = 56) {
  const segs = doc?.segments || [];
  const total = Math.max(doc?.durationS || 0, segs.at(-1)?.end || 0);
  if (!total || !segs.length) return [];
  const step = total / n;
  const bars = Array.from({ length: n }, () => ({ letters: 0, by: new Map() }));
  for (const s of segs) {
    const words = String(s.text || '').split(/\s+/).filter(Boolean);
    const len = Math.max(0.1, s.end - s.start);
    words.forEach((w, i) => { bars[Math.min(n - 1, Math.max(0, Math.floor((s.start + (len * i) / words.length) / step)))].letters += w.length; });
    for (let b = Math.max(0, Math.floor(s.start / step)); b < n && b * step < s.end; b++) {
      const t = Math.min(s.end, (b + 1) * step) - Math.max(s.start, b * step);
      if (t > 0) bars[b].by.set(s.spk ?? null, (bars[b].by.get(s.spk ?? null) || 0) + t);
    }
  }
  const max = Math.max(1, ...bars.map((b) => b.letters));
  return bars.map((b) => {
    const top = [...b.by].sort((x, y) => y[1] - x[1])[0];
    return { h: top ? 0.22 + 0.78 * (b.letters / max) : 0, spk: top ? top[0] : null };
  });
}

/** Titre comparable d'une fois sur l'autre : sans accents, dates ni numéros (« Point équipe n° 12 » = « Point équipe »). */
const titleKey = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/\b(janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre|n°)(?![a-z])/g, ' ').replace(/[^a-z]+/g, ' ').trim();

/**
 * La dernière fois qu'une réunion a eu lieu (même titre) : sa date, sa première décision et ce qu'il en reste à faire.
 * @returns {{doc: object, decision: string|null, todo: number}|null}
 */
export function lastTime(title, docs) {
  const k = titleKey(title);
  if (!k) return null;
  const doc = docs.filter((d) => d?.segments?.length && (titleKey(d.title) === k || titleKey(d.event?.title) === k))
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))[0];
  if (!doc) return null;
  const st = doc.actionState || {};
  const found = extractActions(doc.segments, { speakers: doc.speakers || [], meetingTime: doc.createdAt });
  return {
    doc,
    decision: found.find((x) => x.type === 'decision' && st[x.key] !== 'hidden')?.text || null,
    todo: collectActions([doc]).filter((x) => !x.done).length,
  };
}
