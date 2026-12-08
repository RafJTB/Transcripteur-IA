// Transcription par une IA en ligne : découpage aux silences, segments, prix, choix du modèle.
import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
const { alignWords, costFor, encodeWav, fmtCost, fmtRate, parseDuration, pickAsrModel, segmentsFromText, segmentsFromWords, splitAtSilences } = await import('../../js/cloud-asr.js');

const SR = 16000;
/** Parole simulée (sinusoïde) avec des silences de `gapS` secondes toutes les `everyS` secondes. */
function speech(totalS, { everyS = 37, gapS = 2 } = {}) {
  const pcm = new Float32Array(SR * totalS);
  for (let i = 0; i < pcm.length; i++) {
    const t = i / SR;
    pcm[i] = t % everyS > everyS - gapS ? 0.0002 * Math.sin(i) : 0.1 * Math.sin(i * 0.07);
  }
  return pcm;
}

test('découpage : blocs de 5 min au plus, coupés dans un silence, sans trou ni chevauchement', () => {
  const pcm = speech(700);
  const chunks = splitAtSilences(pcm, { maxS: 300 });
  assert.equal(chunks.length, 3);
  assert.equal(chunks[0].start, 0);
  assert.equal(chunks.at(-1).end, 700);
  for (let i = 0; i < chunks.length; i++) {
    const c = chunks[i];
    assert.ok(c.end - c.start <= 300, `bloc ${i} trop long`);
    if (i) assert.equal(c.start, chunks[i - 1].end);
    // La coupure tombe dans un silence (les 2 dernières secondes de chaque tranche de 37 s)
    if (i < chunks.length - 1) assert.ok(c.end % 37 > 35 - 0.15, `coupure à ${c.end} s hors silence`);
    assert.equal(c.silent, false);
  }
});

test('découpage : reprise au milieu, reste trop court, audio muet', () => {
  const pcm = speech(700);
  assert.deepEqual(splitAtSilences(pcm, { fromS: 650.2 }), [{ start: 650.2, end: 700, silent: false }]);
  assert.deepEqual(splitAtSilences(pcm, { fromS: 699.9 }), []);
  assert.deepEqual(splitAtSilences(new Float32Array(SR * 10)), [{ start: 0, end: 10, silent: true }]);
});

test('segments : une phrase par segment, coupés aux longues pauses, temps décalés', () => {
  const w = (word, s, e) => ({ word, startOffset: `${s}s`, endOffset: `${e}s` });
  const segs = segmentsFromWords([w('Bonjour,', 0.1, 0.5), w('tout', 0.6, 0.8), w('le', 0.8, 0.9), w('monde.', 0.9, 1.4), w('On', 2, 2.2), w('commence', 2.2, 2.8), w('après', 5, 5.4), w('la', 5.4, 5.5), w('pause', 5.5, 6)], 300);
  assert.deepEqual(segs, [
    { start: 300.1, end: 301.4, text: 'Bonjour, tout le monde.' },
    { start: 302, end: 302.8, text: 'On commence' },
    { start: 305, end: 306, text: 'après la pause' },
  ]);
});

test('ponctuation du texte remise sur les mots horodatés (et « ? » isolé rattaché)', () => {
  const words = ['bonjour', 'tout', 'le', 'monde', 'on', 'commence'].map((word, i) => ({ word, startOffset: `${i * 0.4}s`, endOffset: `${i * 0.4 + 0.3}s` }));
  const out = alignWords('Bonjour, tout le monde. On commence ?', words);
  assert.deepEqual(out.map((x) => x.word), ['Bonjour,', 'tout', 'le', 'monde.', 'On', 'commence ?']);
  // Rien ne correspond : mots inchangés
  assert.deepEqual(alignWords('Texte sans rapport', words).map((x) => x.word), words.map((x) => x.word));
});

test('texte sans horodatage : phrases réparties sur la durée du bloc', () => {
  const segs = segmentsFromText('Oui. Alors on parle du planning du lot gros œuvre. Ensuite les finitions, qui prennent du retard !', 300, 320);
  assert.equal(segs.length, 2);
  assert.equal(segs[0].start, 300);
  assert.equal(segs.at(-1).end, 320);
  assert.match(segs[0].text, /^Oui\. Alors/); // la phrase très courte est regroupée avec la suivante
  assert.deepEqual(segmentsFromText('', 0, 10), []);
});

test('durées Google et prix', () => {
  assert.equal(parseDuration('1.5s'), 1.5);
  assert.equal(parseDuration('12s'), 12);
  assert.equal(parseDuration(3), 3);
  assert.equal(parseDuration('n’importe quoi'), null);
  assert.equal(fmtCost(costFor('gemini', 2400)), '≈ 0,24 $');
  assert.equal(fmtCost(costFor('openai', 3600)), '≈ 0,27 $');
  assert.equal(fmtCost(costFor('openai', 20)), '< 0,01 $');
  assert.equal(fmtRate('openai'), '0,27 $ / h');
});

test('modèle de transcription : le préféré s’il existe, sinon le plus récent qui n’est ni « mini » ni temps réel', () => {
  assert.equal(pickAsrModel('openai', ['gpt-4o-transcribe', 'gpt-4o-mini-transcribe', 'gpt-transcribe', 'whisper-1']), 'gpt-transcribe');
  assert.equal(pickAsrModel('openai', ['gpt-4o-transcribe', 'gpt-4o-mini-transcribe', 'gpt-4o-transcribe-diarize', 'gpt-realtime-transcribe']), 'gpt-4o-transcribe');
  assert.equal(pickAsrModel('gemini', ['gemini-3.5-flash', 'gemini-3.5-transcribe-preview', 'gemini-3.6-transcribe', 'gemini-live-3.6-transcribe']), 'gemini-3.6-transcribe');
  assert.equal(pickAsrModel('gemini', ['gemini-3.5-flash', 'gemini-pro-latest']), null); // → modèle généraliste en repli
});

test('WAV de secours : en-tête correct', async () => {
  const blob = encodeWav(new Float32Array(SR));
  const v = new DataView(await blob.arrayBuffer());
  assert.equal(blob.size, 44 + SR * 2);
  assert.equal(String.fromCharCode(v.getUint8(0), v.getUint8(1), v.getUint8(2), v.getUint8(3)), 'RIFF');
  assert.equal(v.getUint32(24, true), SR);
});
