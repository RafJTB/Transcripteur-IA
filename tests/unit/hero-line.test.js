// Phrase de l'en-tête de l'Accueil : priorités et formulation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { heroLine, duration, SLOGAN } from '../../js/hero-line.js';

const NOW = new Date('2026-11-25T10:00:00').getTime();
const H = 3600e3, DAY = 86400e3;
const text = (r) => r.parts.map((p) => (typeof p === 'string' ? p : p.b)).join('');
const doc = (id, ago, durS = 1200, title = 'Point Ledona') => ({ id, title, createdAt: NOW - ago, durationS: durS, status: 'done' });

test('aucune réunion : le slogan', () => {
  assert.deepEqual(heroLine({ now: NOW }), { kind: 'slogan', parts: [SLOGAN] });
});

test('réunion qui commence dans l’heure : priorité, heure et bouton d’enregistrement', () => {
  const r = heroLine({ now: NOW, docs: [doc('a', DAY)], actions: [{ overdue: true, text: 'x' }], events: [{ id: 'e1', title: 'Point Coswin 8i', start: NOW + 40 * 60e3, end: NOW + 2 * H }] });
  assert.equal(r.kind, 'event');
  assert.equal(text(r), 'Ta réunion « Point Coswin 8i » commence à 10 h 40, prêt à l’enregistrer ?');
  assert.equal(r.parts.find((p) => p.rec)?.rec, 'e1');
});

test('réunion en cours ; une réunion de demain ou une journée entière est ignorée', () => {
  assert.match(text(heroLine({ now: NOW, events: [{ id: 'e', title: 'Synthèse', start: NOW - 5 * 60e3, end: NOW + H }] })), /est en cours, lance l’enregistrement\./);
  assert.equal(heroLine({ now: NOW, events: [{ id: 'e', title: 'Demain', start: NOW + DAY, end: NOW + DAY + H }] }).kind, 'slogan');
  assert.equal(heroLine({ now: NOW, events: [{ id: 'e', title: 'Congés', allDay: true, start: NOW - H, end: NOW + 5 * H }] }).kind, 'slogan');
});

test('actions en retard : nombre, la plus ancienne et son responsable', () => {
  const r = heroLine({ now: NOW, docs: [doc('a', DAY)], actions: [
    { overdue: true, date: NOW - 2 * DAY, text: 'Envoyer le compte rendu', who: 'Julie' },
    { overdue: true, date: NOW - 5 * DAY, text: 'Mettre à jour la maquette fluides', who: 'Karim' },
    { overdue: false, text: 'autre' },
  ] });
  assert.equal(r.kind, 'overdue');
  assert.equal(text(r), '2 actions en retard, dont « Mettre à jour la maquette fluides » (Karim).');
  assert.equal(r.parts[0].nav, 'actions');
});

test('bilan de la semaine : réunions, durée et actions à suivre', () => {
  const r = heroLine({ now: NOW, docs: [doc('a', DAY, 3000), doc('b', 2 * DAY, 4800), doc('c', 10 * DAY)], actions: [{ done: false }, { done: true }, { done: false }] });
  assert.equal(r.kind, 'week');
  assert.equal(text(r), 'Cette semaine : 2 réunions, 2 h 10 transcrites et 2 actions à suivre.');
  assert.equal(text(heroLine({ now: NOW, docs: [doc('a', DAY, 60)] })), 'Cette semaine : 1 réunion et 1 min transcrite.');
});

test('sinon : la dernière réunion, avec un lien pour l’ouvrir', () => {
  const r = heroLine({ now: NOW, docs: [doc('old', 20 * DAY, 600, 'Réunion de présentation Coswin 8i'), doc('older', 40 * DAY)], actions: [{ done: false }] });
  assert.equal(r.kind, 'last');
  assert.equal(text(r), 'Ta dernière réunion, « Réunion de présentation Coswin 8i », date du 5 nov. 1 action reste à faire.');
  assert.equal(r.parts.find((p) => p.doc)?.doc, 'old');
});

test('durées', () => {
  assert.equal(duration(1500), '25 min');
  assert.equal(duration(7200), '2 h');
  assert.equal(duration(7800), '2 h 10');
});
