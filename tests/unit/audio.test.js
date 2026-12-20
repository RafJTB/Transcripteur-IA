// Audio : début de la voix et calage des débuts de phrase.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { speechStart, snapStarts } from '../../js/audio.js';

const SR = 16000;
/** Audio de `dur` s : silence, sauf des passages de « voix » (sinus à −20 dBFS) entre [a, b] s. */
function audio(dur, parts) {
  const buf = new Float32Array(Math.round(dur * SR));
  for (const [a, b] of parts) for (let i = Math.round(a * SR); i < Math.round(b * SR); i++) buf[i] = 0.14 * Math.sin(i / 7);
  return buf;
}

test('début de la voix : un bruit bref est ignoré si on demande une voix qui dure', () => {
  const buf = audio(6, [[1, 1.15], [3, 5]]); // clic de 150 ms, puis voix
  assert.ok(Math.abs(speechStart(buf, 0, buf.length, 0.01) / SR - 0.75) < 0.11, 'sans durée minimale, le clic compte');
  assert.ok(Math.abs(speechStart(buf, 0, buf.length, 0.01, { hold: 3 }) / SR - 2.75) < 0.11, 'avec 300 ms minimum, la vraie voix');
});

test('débuts de phrase calés sur la voix, sans toucher aux phrases qui enchaînent', () => {
  const buf = audio(14, [[0.5, 4], [7.2, 10], [10, 13]]);
  const segs = [
    { start: 0, end: 4, text: 'a' },
    { start: 4, end: 10, text: 'b' }, // 3,2 s de silence comptés dans la phrase : à caler sur 7,2 s
    { start: 10, end: 13, text: 'c' }, // enchaîne directement : inchangée
  ];
  snapStarts(buf, segs);
  assert.equal(segs[0].start, 0, 'moins de 0,4 s d’écart : inchangé');
  assert.ok(segs[1].start > 6.8 && segs[1].start <= 7.2, `début calé juste avant la voix (${segs[1].start})`);
  assert.equal(segs[2].start, 10);
});

test('calage : décalage de l’audio, et phrase sans voix nette laissée telle quelle', () => {
  const buf = audio(10, [[3, 6], [8, 8.2]]);
  const segs = [{ start: 100, end: 106, text: 'a' }, { start: 106, end: 110, text: 'Oui.' }];
  snapStarts(buf, segs, 100); // l'audio commence à 100 s
  assert.ok(segs[0].start > 102.6 && segs[0].start <= 103, `début avec le décalage (${segs[0].start})`);
  assert.equal(segs[1].start, 106, 'voix trop brève pour être sûre : on ne bouge pas');
});
