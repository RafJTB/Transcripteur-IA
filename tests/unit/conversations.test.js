// Historique des conversations de l'Assistant : titre, ce qui est rangé, dates, recherche, limite.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONV_MAX, LOG_MAX, convMatch, convTitle, convWhen, dayGroup, packConv, sortConvs } from '../../js/conversations.js';

const NOW = new Date('2026-12-14T15:00:00').getTime();
const at = (s) => new Date(s).getTime();

test('titre : la première question, sur une ligne, raccourcie si elle est longue', () => {
  assert.equal(convTitle([{ role: 'sys', html: 'x' }, { role: 'me', html: 'a', text: '  Quelles  décisions\ncette semaine ? ' }, { role: 'me', text: 'autre' }]), 'Quelles décisions cette semaine ?');
  const long = convTitle([{ role: 'me', text: 'mot '.repeat(40) }]);
  assert.equal(long.length, 90);
  assert.ok(long.endsWith('…'));
  assert.equal(convTitle([]), '');
});

test('rangement : des réunions citées, seuls l’identifiant, le titre et la date ; les 40 derniers messages', () => {
  const doc = { id: 'd1', title: 'Point Ledona', createdAt: 5, segments: [{ text: 'long' }], summary: 'x' };
  const log = Array.from({ length: LOG_MAX + 5 }, (_, i) => ({ role: i % 2 ? 'bot' : 'me', html: `<p>${i}</p>`, text: `m${i}`, extra: 1 }));
  const c = packConv({ id: 'c1', owner: 'raf@x.fr', created: 1, now: 2, scope: { type: 'doc', id: 'd1', label: 'Point Ledona' }, log,
    conv: { scopeKey: 'k', engine: 'claude', task: 'qa', context: 'ctx', turns: [{ q: 'a', a: 'b' }], refs: [{ n: 1, i: 3, start: 12, text: 'extrait', doc }] } });
  assert.equal(c.owner, 'raf@x.fr');
  assert.equal(c.updated, 2);
  assert.equal(c.log.length, LOG_MAX);
  assert.deepEqual(c.log[0], { role: 'bot', html: '<p>5</p>', text: 'm5' });
  assert.deepEqual(c.conv.refs[0].doc, { id: 'd1', title: 'Point Ledona', createdAt: 5 });
  assert.equal(c.conv.refs[0].text, 'extrait');
  assert.deepEqual(c.scope, { type: 'doc', id: 'd1', label: 'Point Ledona' });
  // Sans compte : pas de propriétaire ; « toutes les réunions » rangé sans détail
  const n = packConv({ id: 'c2', created: 1, now: 1, scope: { type: 'all', label: 'x' }, log: [{ role: 'me', html: 'q', text: 'q' }], conv: null });
  assert.equal('owner' in n, false);
  assert.deepEqual(n.scope, { type: 'all' });
  assert.equal(n.conv, null);
  // Copie : modifier la conversation affichée ne change pas ce qui est rangé
  assert.doesNotThrow(() => structuredClone(c));
});

test('dates : groupes de la liste et moment court de chaque conversation', () => {
  assert.equal(dayGroup(at('2026-12-14T09:00:00'), NOW), 'Aujourd’hui');
  assert.equal(dayGroup(at('2026-12-13T23:30:00'), NOW), 'Hier');
  assert.equal(dayGroup(at('2026-12-09T10:00:00'), NOW), '7 derniers jours');
  assert.equal(dayGroup(at('2026-12-07T10:00:00'), NOW), 'Plus ancien');
  assert.equal(convWhen(at('2026-12-14T09:05:00'), NOW), '09:05');
  assert.equal(convWhen(at('2026-12-13T17:48:00'), NOW), 'hier, 17:48');
  assert.equal(convWhen(at('2026-12-08T10:00:00'), NOW), 'mardi');
  assert.equal(convWhen(at('2026-12-02T10:00:00'), NOW), '2 déc.');
  assert.equal(convWhen(at('2025-11-28T10:00:00'), NOW), '28 nov. 2025');
});

test('recherche : tous les mots, dans le titre, les questions et les réponses, sans tenir compte des accents', () => {
  const c = { title: 'Décisions de la semaine', scope: { label: 'Projet Ledona' }, log: [{ role: 'me', text: 'Décisions de la semaine' }, { role: 'bot', html: '<p>Le <b>scan 3D</b> est validé</p>' }] };
  assert.equal(convMatch(c, ''), true);
  assert.equal(convMatch(c, 'decisions'), true);
  assert.equal(convMatch(c, 'SCAN valide'), true);
  assert.equal(convMatch(c, 'ledona'), true);
  assert.equal(convMatch(c, 'scan revit'), false);
});

test('limite : les plus récentes d’abord, au-delà de 50 les plus anciennes partent', () => {
  const list = Array.from({ length: CONV_MAX + 3 }, (_, i) => ({ id: `c${i}`, updated: i }));
  const { keep, drop } = sortConvs(list);
  assert.equal(keep.length, CONV_MAX);
  assert.equal(keep[0].id, `c${CONV_MAX + 2}`);
  assert.deepEqual(drop.map((c) => c.id), ['c2', 'c1', 'c0']);
});
