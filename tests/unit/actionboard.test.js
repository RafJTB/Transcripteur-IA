import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actionPeople, actionsToText, collectActions, countActions, filterActions, groupActions } from '../../js/actionboard.js';

const DAY = 86400000;
// texts : [[intervenant, phrase], …]
const mk = (id, title, at, names, texts, extra = {}) => ({
  id, title, createdAt: at, segments: texts.map(([spk, text], i) => ({ text, start: i * 60, end: i * 60 + 55, spk })),
  speakers: names.map((name) => ({ name })), ...extra,
});
// Lundi 23 novembre 2026, 10 h
const monday = new Date(2026, 10, 23, 10).getTime();
const docs = [
  mk('a', 'Point Ledona', monday, ['Raf', 'Julie', 'Marc'], [
    [0, 'Il faut intégrer les données du scan dans Revit avant vendredi.'],
    [0, 'Julie, tu peux t’en charger ?'],
    [1, 'Oui, je m’en occupe.'],
    [0, 'Marc va relancer le BET fluides pour les diamètres des réseaux.'],
  ]),
  mk('b', 'Chantier', monday - 10 * DAY, ['Raf', 'Paul'], [[1, 'Je vais envoyer les photos au bureau d’études demain.'], [0, 'D’accord.']]),
];

test('suivi des actions : rassemblées, responsables, échéances, retards', () => {
  const now = monday + 2 * DAY; // mercredi
  const items = collectActions(docs, now);
  assert.ok(items.length >= 3);
  const scan = items.find((x) => /scan/.test(x.text));
  assert.ok(scan.soon && !scan.overdue); // vendredi, dans les 7 jours
  assert.ok(items.some((x) => x.who === 'Julie'));
  assert.ok(items.some((x) => x.who === 'Marc'));
  const photos = items.find((x) => /photos/.test(x.text));
  assert.equal(photos.overdue, true); // « demain » il y a 10 jours
  const c = countActions(items);
  assert.equal(c.overdue, 1);
  assert.equal(c.done, 0);
  // Filtres
  assert.ok(filterActions(items, { status: 'overdue' }).every((x) => x.overdue));
  assert.ok(filterActions(items, { status: 'all', who: 'Julie' }).every((x) => x.who === 'Julie'));
  assert.equal(filterActions(items, { status: 'all', q: 'fluides' }).length, 1);
  // Par échéance : retards en premier
  assert.equal(groupActions(items, 'due', now)[0].key, 'late');
  // Responsables : le plus chargé d'abord, « sans responsable » en dernier
  const people = actionPeople(items);
  assert.ok(people.length >= 2);
  if (people.some((p) => !p.name)) assert.equal(people[people.length - 1].name, '');
});

test('suivi des actions : état « fait », « retiré » et responsable choisi respectés ; liste à copier', () => {
  const [first] = collectActions(docs, monday);
  const d = structuredClone(docs);
  d[0].actionState = { [first.key]: 'done' };
  d[0].actionWho = { [first.key]: 'Sophie' };
  const items = collectActions(d, monday);
  const it = items.find((x) => x.key === first.key);
  assert.equal(it.done, true);
  assert.equal(it.who, 'Sophie');
  d[0].actionState = { [first.key]: 'hidden' };
  assert.ok(!collectActions(d, monday).some((x) => x.key === first.key));
  const txt = actionsToText(items);
  assert.match(txt, /Sophie :\n- \[x\]/);
  assert.match(txt, /· Point Ledona/);
});

test('action qui ne se comprend pas seule : la phrase claire dite juste avant est jointe', () => {
  const about = (...t) => collectActions([mk('x', 'Point', monday, ['Raf', 'Julie'], t.map((text, i) => [i % 2, text]), {})]).map((x) => [x.text, x.about]);
  const near = (...t) => collectActions([{ ...mk('y', 'Point', monday, ['Raf', 'Julie'], t.map((text, i) => [i % 2, text])), segments: t.map((text, i) => ({ text, start: i * 8, end: i * 8 + 7, spk: i % 2 })) }]).map((x) => x.about);
  // « Oui », « D'accord » : sautés ; la dernière phrase claire est gardée
  assert.deepEqual(near('Le devis des menuiseries est faux.', 'Ah oui, d’accord.', 'Tu peux le corriger ?'), ['Le devis des menuiseries est faux.']);
  // Deux demandes floues de suite : on remonte au même sujet
  assert.deepEqual(near('Le devis des menuiseries est faux.', 'Il faut le corriger demain.', 'Tu peux lui envoyer ?'), ['Le devis des menuiseries est faux.', 'Le devis des menuiseries est faux.']);
  // Dans la même prise de parole
  assert.deepEqual(near('La grue arrive lundi. Il faut vérifier ça.'), ['La grue arrive lundi.']);
  // Actions claires : rien d'ajouté
  assert.deepEqual(near('Bonjour à tous, voici le planning.', 'Il faut commander la grue.', 'On doit faire le planning.', 'Il faut la maquette pour vendredi.'), [null, null, null]);
  // Rien de clair avant, ou dit bien plus tôt (plus de deux minutes) : rien
  assert.deepEqual(near('Bonjour.', 'Il faut le faire demain.'), [null]);
  assert.deepEqual(about('Le devis des menuiseries est faux.', 'Oui.', 'Bon.', 'Il faut le corriger.'), [['Il faut le corriger.', null]]);
});

test('action jointe à sa phrase d’avant : retrouvée par la recherche et copiée avec la liste', () => {
  const items = collectActions([...docs, mk('c', 'Menuiseries', monday, ['Raf', 'Julie'], [[0, 'Le devis des menuiseries est faux.'], [0, 'Julie, tu peux t’en charger ?']])], monday);
  const x = items.find((y) => /t’en charger/.test(y.text));
  assert.equal(x.who, 'Julie');
  assert.ok(filterActions(items, { status: 'all', q: 'menuiseries est faux' }).includes(x));
  assert.match(actionsToText([x]), /charger \? \(juste avant : « Le devis des menuiseries est faux\. »\)/);
});

// Une tâche dite en deux fois : une seule action, avec son responsable et son échéance
const talk = (...t) => [{ ...mk('z', 'Point', monday, ['Raf', 'Julie', 'Marc'], t), segments: t.map(([spk, text], i) => ({ text, spk, start: i * 8, end: i * 8 + 7 })) }];
const brief = (d) => collectActions(d, monday).map((x) => [x.text, x.who, x.due]);
const GRUE = 'Il faut commander la grue.';

test('« Julie, tu peux t’en charger ? » rejoint l’action qui précède : une seule carte', () => {
  const scan = 'Il faut intégrer les données du scan dans Revit avant vendredi.';
  assert.deepEqual(brief(talk([0, scan], [0, 'Julie, tu peux t’en charger ?'], [1, 'Oui, je m’en occupe.'])), [[scan, 'Julie', 'avant vendredi']]);
  assert.deepEqual(brief(talk([0, scan], [0, 'Tu peux t’en occuper ?'], [1, 'Oui, pas de souci.'])), [[scan, 'Julie', 'avant vendredi']]); // la personne qui répond
  assert.deepEqual(brief(talk([0, GRUE], [0, 'Marc s’en occupe.'])), [[GRUE, 'Marc', null]]);
  assert.deepEqual(brief(talk([0, `${GRUE} Marc, tu peux t’en charger ?`])), [[GRUE, 'Marc', null]]);
  assert.deepEqual(brief(talk([0, GRUE], [0, 'Julie, tu peux t’en charger ?'], [1, 'Oui.'], [0, 'Il faut le faire avant jeudi.'])), [[GRUE, 'Julie', 'avant jeudi']]);
});

test('au moindre doute, les deux actions restent séparées', () => {
  const two = (...t) => assert.equal(collectActions(talk(...t), monday).length, 2, t.map((x) => x[1]).join(' / '));
  two([0, 'Il faut envoyer le devis.'], [0, 'Julie, tu peux le corriger ?']); // autre tâche
  two([0, GRUE], [0, 'Julie, tu peux t’en charger avec le bureau d’études ?']); // un détail serait perdu
  two([0, 'Marc va commander la grue.'], [0, 'Julie, tu peux t’en charger ?']); // deux personnes nommées
  two([0, 'Il faut commander la grue avant vendredi.'], [0, 'Il faut le faire demain.']); // deux échéances
  two([0, GRUE], [1, 'Le devis des menuiseries est faux.'], [0, 'Julie, tu peux t’en charger ?']); // on a changé de sujet
  two([0, GRUE], [1, 'Oui.'], [0, 'Bon.'], [1, 'Voilà.'], [0, 'Ok.'], [0, 'Julie, tu peux t’en charger ?']); // trop loin
  // Négation, question ou déjà fait : ni responsable ni échéance à en tirer
  for (const t of ['Il ne faut pas le faire demain.', 'Personne ne s’en occupe.', 'Est-ce que Marc s’en occupe ?', 'Marc s’en occupe déjà depuis hier.']) assert.deepEqual(brief(talk([0, GRUE], [0, t])), [[GRUE, null, null]], t);
});

test('actions réunies : ce qui avait été coché ou attribué avant est gardé', () => {
  const d = talk([0, GRUE], [0, 'Julie, tu peux t’en charger ?']);
  const [x] = collectActions(d, monday);
  const old = '80:julie, tu peux t’en charger ?'; // l'ancienne 2e carte
  assert.equal(x.done, false);
  assert.equal(collectActions([{ ...d[0], actionState: { [x.key]: 'done' } }], monday)[0].done, true);
  assert.equal(collectActions([{ ...d[0], actionState: { [old]: 'done' } }], monday)[0].done, true);
  assert.equal(collectActions([{ ...d[0], actionState: { [old]: 'hidden' } }], monday)[0].done, false); // retirée : l'autre reste à faire
  assert.equal(collectActions([{ ...d[0], actionWho: { [old]: 'Sophie' } }], monday)[0].who, 'Sophie');
});
