// Transcription par une IA en ligne : découpage aux silences, segments, prix, choix du modèle.
import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
const { alignWords, asrFailure, asrKeyName, cloudTranscribe, costFor, elevenTerms, encodeWav, fmtCost, fmtRate, gladiaSegments, microsoftSegments, parseDuration, pickAsrModel, segmentsFromText, segmentsFromWords, splitAtSilences, vocabPrompt } = await import('../../js/cloud-asr.js');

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

test('Groq, ElevenLabs, Gladia : prix dans la devise du service, supplément ElevenLabs avec le lexique, clés séparées', () => {
  assert.equal(fmtCost(costFor('groq', 3600)), '≈ 0,04 $');
  assert.equal(fmtCost(costFor('elevenlabs', 3600), 'elevenlabs'), '≈ 0,20 $');
  assert.equal(fmtCost(costFor('elevenlabs', 3600, { vocab: 12 }), 'elevenlabs'), '≈ 0,24 $'); // +20 % avec le lexique
  assert.equal(fmtCost(costFor('gladia', 3600, { vocab: 12 }), 'gladia'), '≈ 0,16 €'); // lexique inclus
  assert.equal(fmtCost(costFor('gladia', 20), 'gladia'), '< 0,01 €');
  assert.equal(fmtRate('gladia'), '0,16 € / h');
  assert.equal(asrKeyName('gemini'), 'assistant.key.gemini'); // partagée avec l'assistant
  assert.equal(asrKeyName('groq'), 'transcripteur.asr.key.groq');
  assert.equal(asrKeyName('gladia'), 'transcripteur.asr.key.gladia');
});

test('Groq : Whisper Turbo s’il existe, sinon Whisper le plus récent (pas « distil »)', () => {
  assert.equal(pickAsrModel('groq', ['llama-4', 'whisper-large-v3', 'whisper-large-v3-turbo']), 'whisper-large-v3-turbo');
  assert.equal(pickAsrModel('groq', ['whisper-large-v3', 'distil-whisper-large-v3-en']), 'whisper-large-v3');
  assert.equal(pickAsrModel('groq', ['distil-whisper-large-v3-en', 'whisper-large-v4']), 'whisper-large-v4');
  assert.equal(pickAsrModel('groq', ['llama-4']), null);
});

test('lexique : consigne courte pour Whisper, termes valides pour ElevenLabs', () => {
  assert.equal(vocabPrompt([]), '');
  assert.equal(vocabPrompt(['Ledona', 'BIM', 'gros œuvre']), 'Vocabulaire : Ledona, BIM, gros œuvre.');
  const many = Array.from({ length: 200 }, (_, i) => `terme${i}`);
  assert.ok(vocabPrompt(many).length <= 400);
  assert.match(vocabPrompt(many), /^Vocabulaire : terme0, terme1, .+\.$/);
  assert.deepEqual(elevenTerms(['Ledona', 'a'.repeat(51), 'un deux trois quatre cinq six', 'x<y', 'IFC [4x3]', 'mur en béton banché']), ['Ledona', 'mur en béton banché']);
  assert.equal(elevenTerms(many).length, 100);
});

test('Gladia : mots horodatés ponctués par la phrase, sinon les phrases, sinon le texte', () => {
  const words = gladiaSegments({ utterances: [
    { start: 0.1, end: 1, text: 'Bonjour à tous.', words: [{ word: ' Bonjour', start: 0.1, end: 0.5 }, { word: ' à', start: 0.55, end: 0.6 }, { word: ' tous.', start: 0.6, end: 1 }] },
    { start: 1.6, end: 2.6, text: 'On fait le point.', words: [{ word: 'On', start: 1.6, end: 1.8 }, { word: 'fait', start: 1.8, end: 2 }, { word: 'le', start: 2, end: 2.1 }, { word: 'point', start: 2.1, end: 2.6 }] },
  ] }, 3);
  assert.deepEqual(words.map((s) => [s.start, s.text]), [[0.1, 'Bonjour à tous.'], [1.6, 'On fait le point.']]);
  const utt = gladiaSegments({ utterances: [{ start: 0, end: 2, text: 'Première phrase.' }, { start: 2.5, end: 4, text: 'Deuxième phrase.' }] }, 5);
  assert.deepEqual(utt.map((s) => [s.start, s.text]), [[0, 'Première phrase.'], [2.5, 'Deuxième phrase.']]);
  const plain = gladiaSegments({ full_transcript: 'Rien que du texte, sans horodatage.' }, 10);
  assert.equal(plain.map((s) => s.text).join(' '), 'Rien que du texte, sans horodatage.');
  assert.deepEqual(gladiaSegments(undefined, 10), []);
});

test('erreurs Groq, ElevenLabs, Gladia : message clair dans leur format', async () => {
  const res = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  let e = await asrFailure('groq', res(401, { error: { message: 'Invalid API Key', code: 'invalid_api_key' } }));
  assert.equal(e.kind, 'key');
  assert.match(e.message, /^Clé API Groq refusée/);
  e = await asrFailure('elevenlabs', res(401, { detail: { status: 'missing_permissions', message: 'The API key you used is missing the permission speech_to_text to execute this operation.' } }));
  assert.equal(e.kind, 'key');
  assert.match(e.message, /n’a pas le droit de transcrire : autorise « Speech to Text »/);
  e = await asrFailure('elevenlabs', res(422, { detail: [{ loc: ['body', 'model_id'], msg: 'Input should be scribe_v1 or scribe_v2', type: 'enum' }] }));
  assert.equal(e.kind, 'request');
  assert.equal(e.detail, 'model_id : Input should be scribe_v1 or scribe_v2'); // champ gardé : le repli de modèle le reconnaît
  e = await asrFailure('gladia', res(401, { statusCode: 401, message: 'gladia user not found' }));
  assert.match(e.message, /^Clé API Gladia refusée/);
  e = await asrFailure('gladia', res(402, { statusCode: 402, message: 'Payment required' }));
  assert.match(e.message, /^Crédit Gladia épuisé/);
  e = await asrFailure('gladia', res(400, { statusCode: 400, message: 'Invalid body', validation_errors: ['model must be one of solaria-1'] }));
  assert.match(e.detail, /model must be one of solaria-1/);
  e = await asrFailure('groq', res(503, {}));
  assert.equal(e.kind, 'server');
  assert.equal((await asrFailure('groq', new Response('', { status: 429 }))).kind, 'quota');
});

test('WAV de secours : en-tête correct', async () => {
  const blob = encodeWav(new Float32Array(SR));
  const v = new DataView(await blob.arrayBuffer());
  assert.equal(blob.size, 44 + SR * 2);
  assert.equal(String.fromCharCode(v.getUint8(0), v.getUint8(1), v.getUint8(2), v.getUint8(3)), 'RIFF');
  assert.equal(v.getUint32(24, true), SR);
});

// ---------- ChatGPT sans horodatage (faux service) ----------
/** Faux ChatGPT : refuse « verbose_json » ; note chaque envoi (format demandé, durée de l'audio WAV). */
function fakeOpenAI(modelId) {
  const sent = [];
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const fetch = async (url, init = {}) => {
    if (url.endsWith('/models')) return json(200, { data: [{ id: modelId }] });
    const fmt = init.body.get('response_format');
    sent.push({ fmt, durS: (init.body.get('file').size - 44) / 2 / SR });
    if (fmt === 'verbose_json') return json(400, { error: { message: "response_format 'verbose_json' is not compatible with this model" } });
    return json(200, { text: 'Bonjour à tous. On fait le point.' });
  };
  return { sent, fetch };
}
async function withFetch(fake, fn) {
  const real = globalThis.fetch;
  globalThis.fetch = fake;
  try { return await fn(); } finally { globalThis.fetch = real; }
}
const sine = (pcm, fromS, toS) => { for (let i = Math.round(fromS * SR); i < Math.round(toS * SR); i++) pcm[i] = Math.sin(i / 8) * 0.25; return pcm; };

test('ChatGPT sans horodatage : bloc long redécoupé avant l’envoi, aucun envoi payé pour rien', async () => {
  const pcm = sine(new Float32Array(SR * 60), 0, 60);
  const { sent, fetch } = fakeOpenAI('gpt-transcribe');
  const plans = [];
  await withFetch(fetch, () => cloudTranscribe('openai', { key: 'sk-test-a', pcm, onPlan: (p) => plans.push(p.length) }));
  assert.deepEqual(sent[0], { fmt: 'verbose_json', durS: 60 }); // refusé (400) : pas facturé
  const plain = sent.slice(1);
  assert.ok(plain.every((x) => x.fmt === 'json' && x.durS <= 45), JSON.stringify(plain)); // jamais le bloc entier
  assert.equal(plain.length, plans.at(-1)); // un envoi par bloc du nouveau plan, pas un de plus
});

test('premier bloc sans parole : le 1er bloc envoyé reste seul, le redécoupage marche aussi', async () => {
  // 5 min de silence (bloc non envoyé), puis 1 min de parole : c'est ce bloc qui découvre le modèle
  const pcm = sine(new Float32Array(SR * 360), 300, 360);
  const { sent, fetch } = fakeOpenAI('gpt-9-transcribe');
  const chunks = [];
  await withFetch(fetch, () => cloudTranscribe('openai', { key: 'sk-test-b', pcm, onChunk: (i, segs) => chunks.push(segs.length) }));
  assert.equal(sent[0].fmt, 'verbose_json');
  assert.ok(sent.slice(1).every((x) => x.fmt === 'json' && x.durS <= 45));
  assert.ok(chunks.reduce((a, n) => a + n, 0) > 0, 'texte reçu');
});

test('Microsoft : mots horodatés en millisecondes, sinon phrases, sinon texte ; rien n’est perdu', () => {
  const w = (text, offsetMilliseconds, durationMilliseconds) => ({ text, offsetMilliseconds, durationMilliseconds });
  const full = { combinedPhrases: [{ text: 'Bonjour à tous. On fait le point.' }], phrases: [
    { offsetMilliseconds: 100, durationMilliseconds: 2500, text: 'Bonjour à tous. On fait le point.', words: [w('bonjour', 100, 400), w('à', 550, 50), w('tous', 600, 400), w('on', 1600, 200), w('fait', 1800, 200), w('le', 2000, 100), w('point', 2100, 500)] },
  ] };
  assert.deepEqual(microsoftSegments(full, 3), [{ start: 0.1, end: 1, text: 'Bonjour à tous.' }, { start: 1.6, end: 2.6, text: 'On fait le point.' }]);
  // Une phrase sans mots horodatés : on garde les phrases, pour ne rien perdre
  const mixed = { phrases: [{ ...full.phrases[0], text: 'Première phrase.', words: [w('première', 100, 400), w('phrase', 500, 400)] }, { offsetMilliseconds: 3000, durationMilliseconds: 1000, text: 'Deuxième phrase.' }] };
  assert.deepEqual(microsoftSegments(mixed, 5).map((x) => [x.start, x.text]), [[0.1, 'Première phrase.'], [3, 'Deuxième phrase.']]);
  assert.equal(microsoftSegments({ combinedPhrases: [{ text: 'Que du texte.' }] }, 4)[0].text, 'Que du texte.');
  assert.deepEqual(microsoftSegments({}, 4), []);
});
