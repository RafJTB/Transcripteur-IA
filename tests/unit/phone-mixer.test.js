// Mélange des téléphones d'une même pièce : le plus proche de la voix l'emporte, deux voix ensemble passent toutes les deux.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PhoneMixer } from '../../js/phone-mixer.js';

const RATE = 16000;
const N = 128;
let seed = 1;
const noise = () => { seed = (seed * 16807) % 2147483647; return seed / 1073741823.5 - 1; };

/** `voices(t)` : force de la voix devant chaque téléphone ; `gain` : sensibilité de chacun ; chacun entend les autres 4 fois moins fort. */
function run({ mixer = new PhoneMixer(RATE), phones = 3, seconds, voices, gain = [], from = 0, each = () => {} }) {
  const out = new Float32Array(N);
  for (let b = 0; b < (seconds * RATE) / N; b++) {
    const t = from + (b * N) / RATE;
    const v = voices(t);
    const said = v.map(() => Float32Array.from({ length: N }, noise));
    const inputs = Array.from({ length: phones }, (_, i) => Float32Array.from({ length: N }, (_, k) =>
      (gain[i] ?? 1) * (v.reduce((s, a, j) => s + a * said[j][k] * (i === j ? 1 : 0.25), 0) + 0.0015 * noise())));
    mixer.process(inputs, out);
    each(t, mixer, out);
  }
  return mixer;
}
const share = (m) => m.levels().map((l) => l.share);
const talk = (who) => (t) => [0, 1, 2].map((i) => (t > 1 && who.includes(i) ? 0.1 : 0));

test('le téléphone devant la personne qui parle l’emporte, même s’il est le moins sensible', () => {
  for (const who of [0, 1, 2]) {
    const gain = [1, 1, 1];
    gain[who] = 0.4;
    const s = share(run({ seconds: 2.5, voices: talk([who]), gain }));
    assert.ok(s[who] > 0.9, `téléphone ${who} : ${s}`);
  }
});

test('deux personnes en même temps : leurs deux micros restent ouverts, le troisième se tait', () => {
  const s = share(run({ seconds: 2.5, voices: talk([0, 2]) }));
  assert.ok(s[0] > 0.3 && s[2] > 0.3 && s[1] < 0.05, String(s));
});

test('changement de personne : le micro suit en moins de 0,3 s', () => {
  let at = 0;
  run({ seconds: 5, voices: (t) => (t < 1 ? [0, 0, 0] : t < 3 ? [0.1, 0, 0] : [0, 0.1, 0]), each: (t, m) => { if (!at && t > 3 && m.phones[1].gain > 0.6) at = t; } });
  assert.ok(at && at < 3.3, `suivi à ${at} s`);
});

test('voix faible remontée, jamais de saturation, et un silence n’est pas amplifié', () => {
  let peak = 0;
  const m = run({ phones: 1, seconds: 12, voices: (t) => [t > 1 ? 0.012 : 0], each: (_t, _m, out) => { for (const v of out) peak = Math.max(peak, Math.abs(v)); } });
  assert.ok(m.vol > 3, `volume ${m.vol}`);
  assert.ok(peak <= 1);
  run({ mixer: m, phones: 1, seconds: 1, voices: () => [0.9], each: (_t, _m, out) => { for (const v of out) peak = Math.max(peak, Math.abs(v)); } });
  assert.ok(peak <= 1 && m.vol < 2, `volume ${m.vol}`);
  assert.ok(run({ phones: 2, seconds: 10, voices: () => [0, 0] }).vol < 1.2);
});

test('micro coupé, départ et arrivée : pas d’erreur, les autres prennent la suite', () => {
  const m = run({ phones: 2, seconds: 2, voices: talk([0]) });
  const out = new Float32Array(N);
  for (let b = 0; b < 200; b++) m.process([undefined, Float32Array.from({ length: N }, () => 0.05 * noise()), new Float32Array(N)], out);
  assert.ok(out.every(Number.isFinite) && out.some((v) => v !== 0));
  assert.equal(m.levels()[0].share, 0);
  assert.ok(m.levels()[1].share > 0.9);
  m.process([], out);
  assert.ok(out.every((v) => v === 0));
});
