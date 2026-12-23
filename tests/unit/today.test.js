// Tableau de bord : pile d'actions, onde d'une réunion, « la dernière fois ».
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actionId, actionPile, lastTime, talkWave } from '../../js/today.js';

const DAY = 86400000;
const now = new Date(2026, 5, 10, 12).getTime();
const mk = (id, title, ago, texts, extra = {}) => ({
  id, title, createdAt: now - ago * DAY, durationS: texts.length * 60, speakers: [{ name: 'Léa' }, { name: 'Marc' }],
  segments: texts.map((text, i) => ({ text, start: i * 60, end: i * 60 + 50, spk: i % 2 })), ...extra,
});
const docs = [
  mk('a', 'Point équipe', 1, ['Il faut envoyer le devis des menuiseries.', 'Il faut relancer le bureau d’études.', 'On valide le plan du rez-de-chaussée.']),
  mk('b', 'Visite client', 3, ['Il faut vérifier la livraison de la grue.']),
];

test('tableau de bord : « Plus tard » met l’action à la fin ; toutes remises à plus tard, on repart du début', () => {
  const p = actionPile(docs, [], now);
  assert.equal(p.todo, 3);
  assert.deepEqual([p.done, p.total, p.pos], [0, 3, 1]);
  const first = actionId(p.items[0]);
  const q = actionPile(docs, [first], now);
  assert.equal(actionId(q.items.at(-1)), first);
  assert.equal(q.pos, 2);
  const r = actionPile(docs, p.items.map(actionId), now);
  assert.deepEqual([r.later, r.pos, actionId(r.items[0])], [[], 1, first]);
  // Action disparue entre-temps (faite ailleurs, réunion supprimée) : oubliée
  assert.deepEqual(actionPile(docs, ['zz|x'], now).later, []);
});

test('tableau de bord : une action faite compte dans l’anneau et quitte la pile', () => {
  const x = actionPile(docs, [], now).items[0];
  const p = actionPile(docs.map((d) => (d.id === x.docId ? { ...d, actionState: { [x.key]: 'done' } } : d)), [], now);
  assert.deepEqual([p.todo, p.done, p.total], [2, 1, 3]);
  assert.ok(!p.items.some((y) => actionId(y) === actionId(x)));
  assert.deepEqual([actionPile([], [], now).pos, actionPile([], [], now).total], [0, 0]);
});

test('tableau de bord : l’onde montre qui parle et les silences', () => {
  const w = talkWave({ durationS: 100, segments: [{ start: 0, end: 40, spk: 0, text: 'beaucoup de mots dits très vite dans ce passage là' }, { start: 60, end: 100, spk: 1, text: 'oui' }] }, 10);
  assert.equal(w.length, 10);
  assert.deepEqual([w[0].spk, w[9].spk, w[5].spk, w[5].h], [0, 1, null, 0]);
  assert.ok(Math.max(...w.map((b) => b.h)) <= 1 && w[0].h > w[9].h);
  assert.deepEqual(talkWave({ segments: [] }), []);
  assert.deepEqual(talkWave(null), []);
});

test('tableau de bord : « la dernière fois », même titre sans tenir compte des dates ni des numéros', () => {
  const l = lastTime('Point équipe n° 12', docs);
  assert.equal(l.doc.id, 'a');
  assert.match(l.decision, /rez-de-chaussée/);
  assert.equal(l.todo, 2);
  assert.equal(lastTime('Autre réunion', docs), null);
  assert.equal(lastTime('12/06', docs), null);
});
