// Moteur de Cohere Nano (js/cohere-engine.js) : tout ce qui entoure le modèle, sans le modèle.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Aligner, COHERE_LANGS, COHERE_REPOS, Vocab, ctcAlign, logMel, planCohere, scaleConf, toPhrases, unpunctuated } from '../../js/cohere-engine.js';
import { LANGUAGES, MODELS, lighterModel, pickVariant, speaks } from '../../js/config.js';

const SR = 16000;
const fixture = (f) => JSON.parse(readFileSync(new URL(`../fixtures/cohere/${f}`, import.meta.url), 'utf8'));

test('découpage : blocs de 30 s au plus, coupés dans les silences, sans trou ni recouvrement', () => {
  const a = new Float32Array(75 * SR);
  for (let i = 0; i < a.length; i++) a[i] = 0.2 * Math.sin(i / 7);
  for (const s of [26, 50]) a.fill(0, s * SR, (s + 0.6) * SR); // deux pauses de 0,6 s
  const b = planCohere(a);
  assert.equal(b[0].off, 0);
  assert.equal(b.at(-1).end, a.length);
  b.forEach((x, i) => {
    assert.ok(x.end - x.off <= 30 * SR);
    if (i) assert.equal(x.off, b[i - 1].end);
  });
  assert.ok(b[0].end > 26 * SR && b[0].end < 26.6 * SR, 'coupé dans la 1re pause');
  assert.ok(b[1].end > 50 * SR && b[1].end < 50.6 * SR, 'coupé dans la 2e pause');
  assert.deepEqual(planCohere(a), b); // la reprise dépend de blocs identiques
  assert.deepEqual(planCohere(new Float32Array(5 * SR)), [{ off: 0, end: 5 * SR }]);
  assert.deepEqual(planCohere(new Float32Array(0)), []);
});

test('spectrogramme : une image toutes les 10 ms, chaque bande centrée ; un son aigu allume une bande aiguë', () => {
  const tone = (hz) => Float32Array.from({ length: SR }, (_, i) => (i > SR / 2 ? 0.3 * Math.sin((2 * Math.PI * hz * i) / SR) : 0));
  const loudest = (hz) => {
    const { data, frames } = logMel(tone(hz));
    assert.equal(frames, 100);
    assert.equal(data.length, 100 * 128);
    for (const m of [0, 60, 127]) {
      let s = 0;
      for (let t = 0; t < frames; t++) s += data[t * 128 + m];
      assert.ok(Math.abs(s / frames) < 1e-3, 'moyenne nulle');
    }
    return data;
  };
  const low = loudest(300), high = loudest(5000);
  assert.ok(low.every(Number.isFinite) && high.every(Number.isFinite));
  assert.notDeepEqual(low.slice(75 * 128, 76 * 128), high.slice(75 * 128, 76 * 128));
});

test('vocabulaire : consigne dans la bonne langue, morceaux réunis en mots avec leur confiance', () => {
  const v = new Vocab(fixture('tokenizer.json'));
  const id = (p) => v.ids[p];
  assert.equal(v.prompt('fr').at(-1), v.special.get('<|fr|>'));
  assert.equal(v.prompt('auto').at(-1), v.special.get('<|unklang|>'));
  assert.equal(v.prompt('ru').at(-1), v.special.get('<|unklang|>'), 'langue inconnue : jamais de numéro vide');
  const r = v.words([id('▁On'), id('▁comm'), id('ence'), id('.'), v.eos], [1, 0.8, 0.6, 1, 1]);
  assert.deepEqual(r.words.map((w) => w.text), ['On', 'commence.']);
  assert.ok(Math.abs(r.words[1].conf - 0.8) < 1e-9);
  assert.equal(r.sep, ' ');
});

test('vocabulaire : caractère rare écrit octet par octet, chinois et japonais sans espaces', () => {
  const vocab = { '▁': 0, '▁caf': 1, '<0xC3>': 2, '<0xA9>': 3, '会': 4, '議': 5, '。': 6 };
  const v = new Vocab({ added_tokens: [{ id: 9, content: '<|endoftext|>' }], model: { vocab } });
  assert.deepEqual(v.words([1, 2, 3]).words.map((w) => w.text), ['café']);
  const zh = v.words([0, 4, 5, 6]);
  assert.equal(zh.sep, '');
  assert.deepEqual(zh.words.map((w) => w.text), ['会', '議', '。']);
});

test('écriture sonore : minuscules, sans ponctuation, morceaux fusionnés dans l’ordre appris', () => {
  const vocab = { '▁': 0, a: 1, b: 2, c: 3, ab: 4, '▁ab': 5, '<0xC3>': 6, '<0xA9>': 7, '3': 8, '.': 9, '5': 10 };
  const al = new Aligner({ model: { vocab, merges: [['a', 'b'], ['▁', 'ab']] } });
  assert.deepEqual(al.labels('ABc,'), [5, 3]);
  assert.deepEqual(al.labels('«'), []);
  assert.deepEqual(al.labels('é'), [6, 7]); // absent du vocabulaire : ses octets
  assert.deepEqual(al.labels('3.5.'), [8, 9, 10]); // le point décimal compte, pas le point final
});

/** Scores où l'image t dit le numéro seq[t] (0 : rien). */
const scores = (seq, V = 5) => Float32Array.from(seq.flatMap((l) => Array.from({ length: V }, (_, i) => (i === l ? -0.01 : -9))));

test('alignement : chaque numéro à sa place, lettres doublées comprises', () => {
  const seq = [0, 1, 1, 0, 2, 0, 2, 0, 0, 3];
  assert.deepEqual(ctcAlign(scores(seq), seq.length, 5, [1, 2, 2, 3], 0), [
    { start: 1, end: 3 }, { start: 4, end: 5 }, { start: 6, end: 7 }, { start: 9, end: 10 },
  ]);
  // Parole plus rapide que les images : chacune est coupée en deux
  const fast = ctcAlign(scores([1, 3]), 2, 5, [1, 2, 3], 0);
  assert.equal(fast.length, 3);
  fast.forEach((s, i) => assert.ok(s.end > s.start && s.end <= 2 && (!i || s.start >= fast[i - 1].end)));
  assert.equal(ctcAlign(scores([1]), 1, 5, [1, 2, 3, 4], 0), null); // impossible : l'appelant répartit les mots
  assert.equal(ctcAlign(scores([0]), 1, 5, [], 0), null);
});

const w = (text, start, end, conf = 0.98) => ({ text, start, end, conf });
test('phrases : coupées au point et aux longues pauses, pas aux hésitations ni après « M. »', () => {
  const texts = (l) => toPhrases(l).map((p) => p.text);
  assert.deepEqual(texts([w('Oui.', 0, 0.4), w('On', 0.5, 0.6), w('y', 0.6, 0.7), w('va.', 0.7, 1)]), ['Oui.', 'On y va.']);
  assert.deepEqual(texts([w('Bonjour', 0, 0.5), w('M.', 0.6, 0.8), w('Martin.', 0.8, 1.2)]), ['Bonjour M. Martin.']);
  assert.deepEqual(texts([w('on', 0, 0.2), w('va', 1.6, 1.8)]), ['on va']); // hésitation de 1,4 s
  assert.deepEqual(texts([w('D’accord', 0, 0.5), w('Et', 1.8, 2)]), ['D’accord', 'Et']); // autre personne
  assert.deepEqual(texts([w('on', 0, 0.2), w('va', 2.5, 2.8)]), ['on', 'va']);
  assert.deepEqual(texts([w('Ça', 0, 0.3), w('va', 0.3, 0.5), { text: '?', conf: 1 }]), ['Ça va ?']);
  assert.deepEqual(texts([{ text: '«', conf: 1 }, w('Oui', 0, 0.3)]), ['« Oui']);
  assert.deepEqual(toPhrases([]), []);
});

test('phrases : une phrase interminable est coupée à sa plus longue pause', () => {
  const l = Array.from({ length: 80 }, (_, i) => w(`mot${i}`, i * 0.4 + (i >= 35 ? 0.8 : 0), i * 0.4 + 0.35 + (i >= 35 ? 0.8 : 0)));
  const p = toPhrases(l);
  assert.ok(p.every((x) => x.end - x.start <= 15));
  assert.ok(p.some((x) => x.text.startsWith('mot35 ')));
  assert.equal(p.map((x) => x.text).join(' '), l.map((x) => x.text).join(' '), 'aucun mot perdu');
});

test('confiance : ramenée à l’échelle de l’appli (douteux sous 0,6)', () => {
  assert.equal(scaleConf(0), 0);
  assert.ok(Math.abs(scaleConf(0.85) - 0.6) < 1e-9);
  assert.equal(scaleConf(1), 1);
  assert.ok(toPhrases([w('sûr', 0, 0.3, 0.99)])[0].conf > 0.9);
  assert.ok(toPhrases([w('hein', 0, 0.3, 0.6)])[0].conf < 0.6);
});

test('fiche du modèle : version figée, langues connues', () => {
  const mine = MODELS.filter((x) => x.kind === 'cohere');
  assert.deepEqual(mine.map((x) => x.repo).sort(), Object.keys(COHERE_REPOS).sort());
  for (const r of Object.values(COHERE_REPOS)) assert.match(r.revision, /^[0-9a-f]{40}$/);
  const m = MODELS.find((x) => x.id === 'cohere');
  assert.ok(speaks(m, 'fr') && speaks(m, 'auto') && speaks(MODELS[0], 'ru'));
  const not = LANGUAGES.map(([c]) => c).filter((c) => c !== 'auto' && !speaks(m, c));
  assert.deepEqual(not.sort(), ['ro', 'ru', 'tr']); // celles que la description annonce
  assert.equal(COHERE_LANGS.length, 14);
});

test('« Précision max » : carte graphique obligatoire ; en cas de souci, Cohere Nano est proposé', () => {
  const max = MODELS.find((x) => x.id === 'cohere-max');
  assert.equal(pickVariant(max, { webgpu: false }), null);
  assert.equal(pickVariant(max, { webgpu: true, f16: false }).device, 'webgpu');
  assert.equal(speaks(max, 'ru'), false);
  assert.deepEqual(['base', 'cohere', 'cohere-max', 'turbo', 'voxtral'].map((id) => lighterModel(id)?.id), [undefined, 'base', 'cohere', 'cohere', 'cohere']);
  assert.equal(lighterModel('turbo', 'ru').id, 'base'); // Cohere ne connaît pas le russe
});

test('ponctuation oubliée : repérée seulement sur un passage long', () => {
  assert.equal(unpunctuated({ text: 'on a dit que la dalle serait coulée lundi matin à huit heures' }), true);
  assert.equal(unpunctuated({ text: 'on a dit que la dalle, elle serait coulée lundi matin à huit heures' }), false);
  assert.equal(unpunctuated({ text: 'oui voilà' }), false);
  assert.equal(unpunctuated({ text: '今日は会議の内容を確認してから決めます' }), false);
});
