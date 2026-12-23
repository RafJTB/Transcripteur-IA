// Qui parle, d'après les téléphones : suivi pendant l'enregistrement, puis attribution (invités sans téléphone compris).
import test from 'node:test';
import assert from 'node:assert/strict';
import { PhoneTrack, labelByPhone, readTrack, splitByPhone } from '../../js/phone-track.js';

/** Suivi fabriqué : `who(t)` = parts de chaque téléphone à l'instant t. */
function track(names, seconds, who) {
  const tr = new PhoneTrack();
  for (let t = 0; t < seconds; t += 0.1) tr.add(t, names.map((name, i) => ({ id: i, name, level: 0.8, share: who(t)[i] })));
  return tr;
}
/** Voix fabriquée n° v, avec une petite variation. */
const voice = (v, wobble = 0) => Float32Array.from({ length: 16 }, (_, i) => (i === v ? 1 : i === 15 ? wobble : 0));
const item = (a, b, v, w) => ({ regions: [[a, b]], dur: b - a, emb: voice(v, w) });

test('suivi : compact, relu à l’identique, inutile avec un seul téléphone', () => {
  const raw = JSON.parse(JSON.stringify(track(['Léa', 'Marc'], 10, (t) => (t < 5 ? [0.9, 0.1] : [0.2, 0.8]))));
  assert.deepEqual(raw.people.map((p) => p.name), ['Léa', 'Marc']);
  assert.ok(raw.people[0].data.length <= 51);
  const r = readTrack(raw);
  assert.ok(r.profile([[1, 4]])[0] > 0.85);
  assert.ok(r.profile([[6, 9]])[1] > 0.75);
  assert.equal(r.profile([[20, 21]]), null);
  assert.equal(track(['Léa'], 5, () => [1]).toJSON(), null);
  assert.equal(readTrack(null), null);
});

test('retardataire, et page rechargée : la même personne garde sa ligne', () => {
  const tr = new PhoneTrack();
  const say = (from, to, list) => { for (let t = from; t < to; t += 0.1) tr.add(t, list); };
  const h = (id, name, share) => ({ id, name, share, level: 1 });
  say(0, 4, [h('a', 'Léa', 1)]);
  say(4, 8, [h('a', 'Léa', 0.1), h('b', 'Marc', 0.9)]); // Marc arrive
  say(8, 9, [h('b', 'Marc', 0.1)]); // Léa coupée
  say(9, 12, [h('c', 'Léa', 0.9), h('b', 'Marc', 0.1)]); // Léa revient, nouvel identifiant
  const r = readTrack(tr.toJSON());
  assert.deepEqual([...r.names].sort(), ['Léa', 'Marc']);
  const share = (name, from, to) => r.profile([[from, to]])[r.names.indexOf(name)];
  assert.ok(share('Marc', 5, 7) > 0.8);
  assert.ok(share('Léa', 9.5, 11.5) > 0.8);
  assert.ok(share('Léa', 1, 3) > 0.95);
});

test('deux personnes du même prénom restent distinctes', () => {
  assert.deepEqual(readTrack(track(['Léa', 'Marc', 'Léa'], 3, () => [0.4, 0.3, 0.3]).toJSON()).names, ['Léa', 'Marc', 'Léa 2']);
});

test('deux voix confondues : la plage est coupée quand le téléphone le plus proche change', () => {
  const r = readTrack(track(['Léa', 'Marc'], 10, (t) => (t < 5 ? [0.9, 0.1] : [0.1, 0.9])).toJSON());
  const g = splitByPhone([[2, 8]], r);
  assert.equal(g.length, 2);
  assert.ok(Math.abs(g[0][0][1] - 5) < 0.5 && g[0][0][1] === g[1][0][0]);
  assert.deepEqual(splitByPhone([[1, 4]], r), [[[1, 4]]]);
});

test('chaque voix reçoit le téléphone de sa personne ; l’invité sans téléphone reste à part', () => {
  // Léa 0-10 et 30-40, Marc 10-20, un invité assis entre les deux 20-30
  const r = readTrack(track(['Léa', 'Marc'], 40, (t) => (t < 10 || t >= 30 ? [0.88, 0.12] : t < 20 ? [0.1, 0.9] : [0.58, 0.42])).toJSON());
  const items = [item(0, 9, 0), item(11, 19, 1), item(21, 25, 2), item(25, 29, 2, 0.2), item(31, 39, 0, 0.2)];
  const q = labelByPhone(items, r);
  assert.deepEqual(q.names, ['Léa', 'Marc']);
  assert.deepEqual(q.labels, [0, 1, 2, 2, 0]);
  assert.deepEqual(labelByPhone(items, r, 2).labels, [0, 1, 0, 0, 0]); // « 2 personnes » imposé : pas d'invité
  assert.equal(labelByPhone(items, r, 1), null); // moins que de téléphones : les voix seules décident
});

test('extrait trop court pour une empreinte, ou rien entendu : pas d’erreur', () => {
  const r = readTrack(track(['Léa', 'Marc'], 10, (t) => (t < 5 ? [0.9, 0.1] : [0.1, 0.9])).toJSON());
  const items = [item(0, 4, 0), { regions: [[6, 6.5]], dur: 0.5, emb: null }, { regions: [[30, 31]], dur: 1, emb: voice(3) }];
  assert.deepEqual(labelByPhone(items, r).labels, [0, 1, 1]);
  assert.deepEqual(labelByPhone([], r).labels, []);
});
