// Transcription en ligne avec Groq, ElevenLabs et Gladia, avec de faux services : requêtes envoyées
// (clé, modèle, langue, lexique), texte reçu, repli de modèle, suivi et effacement du travail Gladia.
import { test, expect, boot, nav } from './helpers.js';
import { blockModels, importAudio, lastDoc, transcribe } from './cloud-fixtures.js';

/** Valeurs d'un champ d'un formulaire multipart (texte brut de la requête). */
const fields = (form, name) => [...form.matchAll(new RegExp(`name="${name.replace(/[[\]]/g, '\\$&')}"\\r\\n\\r\\n([^\\r]*)\\r\\n`, 'g'))].map((m) => m[1]);
const GLADIA_CHECK = /^https:\/\/api\.gladia\.io\/v2\/pre-recorded\?limit=1$/;
const json = (r, status, body) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const setup = (page, p, key, extra = {}) => page.addInitScript(([p, key, extra]) => {
  localStorage.setItem(`transcripteur.asr.key.${p}`, key);
  localStorage.setItem('transcripteur.asr.cloud', p);
  localStorage.setItem('transcripteur.lang', 'fr');
  localStorage.setItem('transcripteur.lang.auto', '1');
  for (const [k, v] of Object.entries(extra)) localStorage.setItem(k, v);
}, [p, key, extra]);

test('Groq : Whisper Turbo choisi dans la liste, segments horodatés, lexique en consigne, prix affiché', async ({ page }) => {
  await setup(page, 'groq', 'gsk_test');
  await blockModels(page);
  const forms = [];
  await page.route('https://api.groq.com/openai/v1/models', (r) => json(r, 200, { data: [{ id: 'llama-4' }, { id: 'whisper-large-v3' }, { id: 'whisper-large-v3-turbo' }] }));
  await page.route('https://api.groq.com/openai/v1/audio/transcriptions', (r) => {
    forms.push({ form: r.request().postDataBuffer().toString('latin1'), auth: r.request().headers().authorization });
    json(r, 200, { text: ' Bonjour à tous. On fait le point.', segments: [{ start: 0.1, end: 1.2, text: ' Bonjour à tous.' }, { start: 1.5, end: 2.8, text: ' On fait le point.' }] });
  });
  await boot(page);
  await expect(page.locator('.local-pill')).toContainText('En ligne · Groq');
  await importAudio(page);
  await expect(page.locator('#pk-label')).toHaveText('Groq');
  await expect(page.locator('#pk-sub')).toHaveText('< 0,01 $ pour 1 min');
  await expect(page.locator('.eng-send')).toContainText('Ton audio sera envoyé à Groq');
  await transcribe(page);
  await expect.poll(async () => (await lastDoc(page))?.status, { timeout: 20_000 }).toBe('done');
  const doc = await lastDoc(page);
  expect(doc.cloud).toBe('groq');
  expect(doc.model).toBe('Groq (en ligne)');
  expect(doc.segments.map((s) => [s.start, s.text])).toEqual([[0.1, 'Bonjour à tous.'], [1.5, 'On fait le point.']]);
  expect(forms).toHaveLength(1);
  const { form, auth } = forms[0];
  expect(auth).toBe('Bearer gsk_test');
  expect(fields(form, 'model')).toEqual(['whisper-large-v3-turbo']);
  expect(fields(form, 'response_format')).toEqual(['verbose_json']);
  expect(fields(form, 'timestamp_granularities[]')).toEqual(['segment']);
  expect(fields(form, 'language')).toEqual(['fr']);
  expect(fields(form, 'prompt')[0]).toMatch(/^Vocabulaire : .+\.$/);
  expect(fields(form, 'prompt')[0].length).toBeLessThan(420);
  expect(form).toMatch(/name="file"; filename="audio\.(ogg|wav)"/);
});

test('ElevenLabs : Scribe v3 refusé → repli sur v2, lexique en « keyterms », mots horodatés et ponctués', async ({ page }) => {
  await setup(page, 'elevenlabs', 'sk_test', { 'transcripteur.asr.consent.elevenlabs': '1' });
  await blockModels(page);
  const forms = [];
  await page.route('https://api.elevenlabs.io/v1/models', (r) => json(r, 200, []));
  await page.route('https://api.elevenlabs.io/v1/speech-to-text', (r) => {
    const form = r.request().postDataBuffer().toString('latin1');
    forms.push({ form, key: r.request().headers()['xi-api-key'] });
    if (fields(form, 'model_id')[0] === 'scribe_v3') return json(r, 422, { detail: [{ loc: ['body', 'model_id'], msg: 'Input should be scribe_v1 or scribe_v2', type: 'enum' }] });
    const w = (text, start, end) => ({ text, start, end, type: 'word', logprob: -0.1 });
    const sp = (start) => ({ text: ' ', start, end: start, type: 'spacing', logprob: 0 });
    json(r, 200, { language_code: 'fra', language_probability: 0.99, text: 'Bonjour à tous. On fait le point.', words: [
      w('Bonjour', 0.1, 0.5), sp(0.5), w('à', 0.55, 0.6), sp(0.6), w('tous.', 0.6, 1.0), sp(1.0),
      w('On', 1.6, 1.8), sp(1.8), w('fait', 1.8, 2.0), sp(2.0), w('le', 2.0, 2.1), sp(2.1), w('point.', 2.1, 2.6),
    ] });
  });
  await boot(page);
  await importAudio(page);
  await expect(page.locator('#pk-label')).toHaveText('ElevenLabs');
  await transcribe(page, { consent: false });
  await expect.poll(async () => (await lastDoc(page))?.status, { timeout: 20_000 }).toBe('done');
  const doc = await lastDoc(page);
  expect(doc.cloud).toBe('elevenlabs');
  expect(doc.segments.map((s) => [s.start, s.text])).toEqual([[0.1, 'Bonjour à tous.'], [1.6, 'On fait le point.']]);
  expect(forms.map((f) => fields(f.form, 'model_id')[0])).toEqual(['scribe_v3', 'scribe_v2']);
  const { form, key } = forms[1];
  expect(key).toBe('sk_test');
  expect(fields(form, 'language_code')).toEqual(['fr']);
  expect(fields(form, 'timestamps_granularity')).toEqual(['word']);
  expect(fields(form, 'tag_audio_events')).toEqual(['false']);
  expect(fields(form, 'diarize')).toEqual(['false']);
  const terms = fields(form, 'keyterms');
  expect(terms.length).toBeGreaterThan(0);
  expect(terms.every((t) => t.length <= 50 && !/[<>{}[\]\\]/.test(t))).toBe(true);
});

test('Gladia : dépôt de l’audio, travail Solaria-3 suivi jusqu’au bout, puis effacé chez Gladia', async ({ page }) => {
  await setup(page, 'gladia', 'gl-test', { 'transcripteur.asr.consent.gladia': '1' });
  await blockModels(page);
  const seen = { upload: [], init: [], polls: 0, deleted: [] };
  await page.route(GLADIA_CHECK, (r) => json(r, 200, { items: [] }));
  await page.route('https://api.gladia.io/v2/upload', (r) => {
    seen.upload.push({ form: r.request().postDataBuffer().toString('latin1'), key: r.request().headers()['x-gladia-key'] });
    json(r, 200, { audio_url: 'https://api.gladia.io/file/abc', audio_metadata: { id: 'abc', filename: 'audio.ogg', extension: 'ogg', size: 1000, audio_duration: 3, number_of_channels: 1 } });
  });
  await page.route('https://api.gladia.io/v2/pre-recorded', (r) => {
    seen.init.push({ body: JSON.parse(r.request().postData()), key: r.request().headers()['x-gladia-key'] });
    json(r, 201, { id: 'job-1', result_url: 'https://api.gladia.io/v2/pre-recorded/job-1' });
  });
  await page.route('https://api.gladia.io/v2/pre-recorded/job-1', (r) => {
    if (r.request().method() === 'DELETE') { seen.deleted.push(r.request().headers()['x-gladia-key']); return r.fulfill({ status: 202 }); }
    seen.polls++;
    if (seen.polls < 2) return json(r, 200, { id: 'job-1', status: 'processing', kind: 'pre-recorded' });
    json(r, 200, { id: 'job-1', status: 'done', kind: 'pre-recorded', result: { transcription: { full_transcript: 'Bonjour à tous. On fait le point.', languages: ['fr'], utterances: [
      { start: 0.1, end: 1.0, confidence: 0.9, channel: 0, language: 'fr', text: 'Bonjour à tous.', words: [{ word: ' Bonjour', start: 0.1, end: 0.5, confidence: 0.9 }, { word: ' à', start: 0.55, end: 0.6, confidence: 0.9 }, { word: ' tous.', start: 0.6, end: 1.0, confidence: 0.9 }] },
      { start: 1.6, end: 2.6, confidence: 0.9, channel: 0, language: 'fr', text: 'On fait le point.', words: [{ word: 'On', start: 1.6, end: 1.8, confidence: 0.9 }, { word: 'fait', start: 1.8, end: 2.0, confidence: 0.9 }, { word: 'le', start: 2.0, end: 2.1, confidence: 0.9 }, { word: 'point', start: 2.1, end: 2.6, confidence: 0.9 }] },
    ] } } });
  });
  await boot(page);
  await importAudio(page);
  await expect(page.locator('#pk-label')).toHaveText('Gladia');
  await expect(page.locator('#pk-sub')).toHaveText('< 0,01 € pour 1 min'); // tarif en euros
  await transcribe(page, { consent: false });
  await expect.poll(async () => (await lastDoc(page))?.status, { timeout: 20_000 }).toBe('done');
  const doc = await lastDoc(page);
  expect(doc.cloud).toBe('gladia');
  expect(doc.segments.map((s) => [s.start, s.text])).toEqual([[0.1, 'Bonjour à tous.'], [1.6, 'On fait le point.']]);
  expect(seen.upload).toHaveLength(1);
  expect(seen.upload[0].key).toBe('gl-test');
  expect(seen.upload[0].form).toMatch(/name="audio"; filename="audio\.(ogg|wav)"/);
  const { body, key } = seen.init[0];
  expect(key).toBe('gl-test');
  expect(body.audio_url).toBe('https://api.gladia.io/file/abc');
  expect(body.model).toBe('solaria-3');
  expect(body.language_config).toEqual({ languages: ['fr'] });
  expect(body.custom_vocabulary).toBe(true);
  expect(body.custom_vocabulary_config.vocabulary.length).toBeGreaterThan(0);
  expect(seen.polls).toBe(2);
  await expect.poll(() => seen.deleted).toEqual(['gl-test']);
});

test('Gladia : travail en erreur → transcription interrompue avec un message clair, et effacé quand même', async ({ page }) => {
  await setup(page, 'gladia', 'gl-test', { 'transcripteur.asr.consent.gladia': '1' });
  await blockModels(page);
  const deleted = [];
  await page.route(GLADIA_CHECK, (r) => json(r, 200, { items: [] }));
  await page.route('https://api.gladia.io/v2/upload', (r) => json(r, 200, { audio_url: 'https://api.gladia.io/file/abc' }));
  await page.route('https://api.gladia.io/v2/pre-recorded', (r) => json(r, 201, { id: 'job-2', result_url: 'x' }));
  await page.route('https://api.gladia.io/v2/pre-recorded/job-2', (r) => {
    if (r.request().method() === 'DELETE') { deleted.push(1); return r.fulfill({ status: 202 }); }
    json(r, 200, { id: 'job-2', status: 'error', error_code: 422, kind: 'pre-recorded' });
  });
  await boot(page);
  await importAudio(page);
  await transcribe(page, { consent: false });
  await expect.poll(async () => (await lastDoc(page))?.status, { timeout: 20_000 }).toBe('interrupted');
  await expect(page.locator('#status-line')).toContainText('Gladia n’a pas pu transcrire ce passage (erreur 422)');
  await expect.poll(() => deleted.length).toBe(1);
});

/** Faux Gladia : dépôt, création du travail (réponses données dans l'ordre), suivi, effacement. */
async function fakeGladia(page, { init = [[201, { id: 'job-9' }]], poll = () => [200, { id: 'job-9', status: 'processing' }], erase = () => 202 } = {}) {
  const seen = { upload: 0, init: 0, polls: 0, deletes: [] };
  await page.route(GLADIA_CHECK, (r) => json(r, 200, { items: [] }));
  await page.route('https://api.gladia.io/v2/upload', (r) => { seen.upload++; json(r, 200, { audio_url: 'https://api.gladia.io/file/abc' }); });
  await page.route('https://api.gladia.io/v2/pre-recorded', (r) => { const [st, body] = init[Math.min(seen.init++, init.length - 1)]; json(r, st, body); });
  await page.route('https://api.gladia.io/v2/pre-recorded/job-9', (r) => {
    if (r.request().method() === 'DELETE') { const st = erase(seen.deletes.length); seen.deletes.push(st); return r.fulfill({ status: st }); }
    seen.polls++;
    const [st, body] = poll(seen.polls);
    json(r, st, body);
  });
  return seen;
}
/** Raccourcit les délais de Gladia (suivi, effacement) pour le test. */
const gladiaLimits = (page, limits) => page.evaluate(async (l) => Object.assign((await import(new URL('js/cloud-asr.js', location.href).href)).GLADIA_LIMITS, l), limits);

test('Gladia : « Arrêter » pendant le travail → effacement redemandé jusqu’à ce que Gladia l’accepte', async ({ page }) => {
  await setup(page, 'gladia', 'gl-test', { 'transcripteur.asr.consent.gladia': '1' });
  await blockModels(page);
  // Gladia refuse d'effacer un travail en cours (403), puis accepte
  const seen = await fakeGladia(page, { erase: (n) => (n < 2 ? 403 : 202) });
  await boot(page);
  await gladiaLimits(page, { eraseEveryMs: 200 });
  await importAudio(page);
  await transcribe(page, { consent: false });
  await expect.poll(() => seen.polls, { timeout: 15_000 }).toBeGreaterThan(0);
  await page.locator('#pb-cancel').click();
  await expect.poll(async () => (await lastDoc(page))?.stopReason, { timeout: 10_000 }).toBe('user');
  await expect.poll(() => seen.deletes, { timeout: 10_000 }).toEqual([403, 403, 202]);
});

test('Gladia : coupure à la création du travail → nouvel essai avec l’audio déjà déposé (pas de 2e dépôt)', async ({ page }) => {
  await setup(page, 'gladia', 'gl-test', { 'transcripteur.asr.consent.gladia': '1' });
  await blockModels(page);
  const seen = await fakeGladia(page, {
    init: [[503, { statusCode: 503, message: 'overloaded' }], [201, { id: 'job-9' }]],
    poll: () => [200, { id: 'job-9', status: 'done', result: { transcription: { full_transcript: 'Bonjour à tous.', utterances: [] } } }],
  });
  await boot(page);
  await importAudio(page);
  await transcribe(page, { consent: false });
  await expect.poll(async () => (await lastDoc(page))?.status, { timeout: 20_000 }).toBe('done');
  expect(seen.init).toBe(2);
  expect(seen.upload).toBe(1);
  await expect.poll(() => seen.deletes).toEqual([202]);
});

test('Gladia : travail refusé → le message dit que l’audio déposé reste chez Gladia', async ({ page }) => {
  await setup(page, 'gladia', 'gl-test', { 'transcripteur.asr.consent.gladia': '1' });
  await blockModels(page);
  await fakeGladia(page, { init: [[400, { statusCode: 400, message: 'audio_url is not valid' }]] });
  await boot(page);
  await importAudio(page);
  await transcribe(page, { consent: false });
  await expect.poll(async () => (await lastDoc(page))?.status, { timeout: 20_000 }).toBe('interrupted');
  await expect(page.locator('#status-line')).toContainText('L’audio de ce passage est resté chez Gladia');
});

test('Gladia : travail qui ne finit jamais → abandon au bout du délai, avec un message, et effacé', async ({ page }) => {
  await setup(page, 'gladia', 'gl-test', { 'transcripteur.asr.consent.gladia': '1' });
  await blockModels(page);
  const seen = await fakeGladia(page);
  await boot(page);
  await gladiaLimits(page, { maxWaitMs: 2500 });
  await importAudio(page);
  await transcribe(page, { consent: false });
  await expect.poll(async () => (await lastDoc(page))?.status, { timeout: 20_000 }).toBe('interrupted');
  await expect(page.locator('#status-line')).toContainText('Gladia n’a pas pu transcrire cet audio : pas de réponse après');
  await expect.poll(() => seen.deletes).toEqual([202]);
});

test('clés propres à la transcription : ElevenLabs limitée à « Speech to Text » acceptée, Gladia refusée → message ; pas liées à l’assistant', async ({ page }) => {
  await blockModels(page);
  let gladiaOk = false;
  await page.route('https://api.elevenlabs.io/v1/models', (r) => json(r, 401, { detail: { status: 'missing_permissions', message: 'The API key you used is missing the permission models_read to execute this operation.' } }));
  await page.route(GLADIA_CHECK, (r) => (gladiaOk ? json(r, 200, { items: [] }) : json(r, 401, { statusCode: 401, message: 'gladia user not found' })));
  await boot(page);
  await page.locator('#nav-rec').click();
  await page.locator('#model-pick summary').click();
  await expect(page.locator('#models .eng-row')).toHaveCount(9);
  await page.locator('#models .eng-row', { hasText: 'ElevenLabs' }).click();
  const el = page.locator('#models .eng-key[data-p="elevenlabs"]');
  await expect(el).toContainText('Elle reste dans ce navigateur.');
  await expect(el).not.toContainText('assistant');
  await el.locator('input').fill('sk_limitee');
  await el.locator('button[type="submit"]').click();
  await expect(page.locator('#model-pick')).not.toHaveAttribute('open', '');
  expect(await page.evaluate(() => localStorage.getItem('transcripteur.asr.key.elevenlabs'))).toBe('sk_limitee');
  await expect(page.locator('.local-pill')).toContainText('En ligne · ElevenLabs');

  await page.locator('#model-pick summary').click();
  await page.locator('#models .eng-row', { hasText: 'Gladia' }).click();
  const gl = page.locator('#models .eng-key[data-p="gladia"]');
  await gl.locator('input').fill('mauvaise');
  await gl.locator('button[type="submit"]').click();
  await expect(gl.locator('.eng-key-err')).toContainText('Clé API Gladia refusée');
  expect(await page.evaluate(() => localStorage.getItem('transcripteur.asr.key.gladia'))).toBeNull();
  gladiaOk = true;
  await gl.locator('input').fill('bonne');
  await gl.locator('button[type="submit"]').click();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('transcripteur.asr.key.gladia'))).toBe('bonne');
  await expect(page.locator('.local-pill')).toContainText('En ligne · Gladia');
  // Les clés de l'assistant ne sont pas touchées
  expect(await page.evaluate(() => [localStorage.getItem('assistant.key.gemini'), localStorage.getItem('assistant.key.openai')])).toEqual([null, null]);
});

test('page Modèles : 5 IA en ligne avec leur prix (dont l’euro pour Gladia), retirer une clé propre à la transcription', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('transcripteur.asr.key.groq', 'gsk_test'));
  await blockModels(page);
  await boot(page);
  await nav(page, 'models');
  const card = (name) => page.locator('#models-page .mcar-card', { has: page.locator('h3', { hasText: name }) });
  await expect(page.locator('#models-page .mcar-grp[data-grp="cloud"] .mcar-dot')).toHaveCount(6); // 5 IA qui transcrivent, et Claude
  await expect(card('Groq').locator('.mc-price')).toHaveText('≈ 0,04 $ l’heure');
  await expect(card('Groq')).toContainText('Le moins cher');
  await expect(card('ElevenLabs').locator('.mc-price')).toHaveText('≈ 0,20 $ l’heure');
  await expect(card('ElevenLabs')).toContainText('Lexique : +20 %');
  await expect(card('Gladia').locator('.mc-price')).toHaveText('≈ 0,16 € l’heure');
  await expect(card('ChatGPT')).not.toContainText('Le moins cher');
  await page.locator('#models-page .mcar-dot[aria-label="Groq"]').click();
  await expect(card('Groq')).toHaveClass(/is-center/);
  await card('Groq').locator('[data-forget]').click();
  await expect(page.locator('#modal-text')).toHaveText('Elle sera effacée de ce navigateur. Tu pourras la remettre quand tu veux.');
  await page.locator('#modal-ok').click();
  await expect(card('Groq').locator('[data-use]')).toHaveText('Ajouter ma clé'); // plus de clé : le bouton la redemande
  expect(await page.evaluate(() => localStorage.getItem('transcripteur.asr.key.groq'))).toBe('');
});

test('fiche « Comparer » depuis « Transcrire avec » : prix pour ce fichier, le moins cher, choisir un moteur ou ajouter sa clé', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('assistant.key.gemini', 'AIza-test');
    localStorage.setItem('transcripteur.asr.key.groq', 'gsk_test');
    localStorage.setItem('transcripteur.asr.cloud', 'gemini');
  });
  await blockModels(page);
  await boot(page);
  await importAudio(page);
  await page.locator('#model-pick summary').click();
  const link = page.locator('#models [data-compare]');
  await link.click();
  const box = page.locator('#cmp');
  await expect(box).toBeVisible();
  await expect(page.locator('#cmp-close')).toBeFocused();
  await expect(page.locator('#cmp-lead')).toHaveText('Pour « Point Ledona » (1 min). Prix publics de décembre 2026, payés au service avec ta clé.');
  await expect(box.locator('thead th')).toHaveText(['Moteur', 'Pour ce fichier', 'Pour 1 h', 'Ton lexique', 'Audio envoyé à', 'Choix']);
  const rows = box.locator('tbody tr');
  await expect(rows.locator('th b')).toHaveText(['Sur ton PC', 'Gemini', 'ChatGPT', 'Groq', 'ElevenLabs', 'Gladia']);
  const row = (name) => box.locator('tbody tr', { has: page.locator('th b', { hasText: name }) });
  await expect(row('Gemini')).toHaveClass(/on/);
  await expect(row('Gemini').locator('.cmp-cur')).toHaveText('Choisi');
  await expect(row('Groq')).toContainText('Le moins cher');
  await expect(box.locator('.cmp-chip.ac')).toHaveCount(1);
  await expect(row('Groq')).toContainText('En partie');
  await expect(row('Gladia')).toContainText('Gladia · France');
  await expect(row('Gladia')).toContainText('Effacé après');
  await expect(row('Gladia').locator('td').nth(1)).toHaveText('0,16 €');
  await expect(row('Sur ton PC')).toContainText('Reste sur ton PC');
  await expect(row('ElevenLabs').locator('.cmp-use')).toHaveText('Ajouter la clé ElevenLabs');
  // Échap : fermée, le focus revient sur le lien
  await page.keyboard.press('Escape');
  await expect(box).toBeHidden();
  await expect(link).toBeFocused();
  // Choisir Groq (clé déjà là) : choisi partout, la liste se referme
  await link.click();
  await row('Groq').locator('.cmp-use').click();
  await expect(box).toBeHidden();
  await expect(page.locator('#model-pick')).not.toHaveAttribute('open', '');
  await expect(page.locator('#pk-label')).toHaveText('Groq');
  await expect(page.locator('.local-pill')).toContainText('En ligne · Groq');
  // ElevenLabs sans clé : le champ de la clé s'ouvre dans la liste
  await page.locator('#model-pick summary').click();
  await page.locator('#models [data-compare]').click();
  await row('ElevenLabs').locator('.cmp-use').click();
  await expect(box).toBeHidden();
  await expect(page.locator('#models .eng-key[data-p="elevenlabs"] input')).toBeFocused();
  // Retour sur le PC depuis la fiche
  await page.locator('#models [data-compare]').click();
  await row('Sur ton PC').locator('.cmp-use').click();
  await expect(page.locator('.local-pill')).toContainText('Traitement local');
  expect(await page.evaluate(() => localStorage.getItem('transcripteur.asr.cloud'))).toBeNull();
});

test('fiche « Comparer » sans fichier : prix à l’heure, fermeture au clic dehors ; clé demandée dans la liste ; plus de bouton sur la page Modèles', async ({ page }) => {
  await blockModels(page);
  await boot(page);
  await nav(page, 'models');
  await expect(page.locator('.view.active').getByRole('button', { name: /Comparer/ })).toHaveCount(0);
  await nav(page, 'home');
  await page.locator('#nav-rec').click();
  await page.locator('#model-pick summary').click();
  const link = page.locator('#models [data-compare]');
  await link.click();
  const box = page.locator('#cmp');
  await expect(page.locator('#cmp-lead')).toHaveText('Prix publics de décembre 2026 pour 1 heure d’audio, payés au service avec ta clé.');
  await expect(box.locator('thead th')).toHaveText(['Moteur', 'Pour 1 h', 'Ton lexique', 'Audio envoyé à', 'Choix']);
  await expect(box.locator('tbody tr').first()).toHaveClass(/on/); // sur le PC par défaut
  // Clic à côté de la fiche : fermée
  await page.mouse.click(5, 5);
  await expect(box).toBeHidden();
  await page.locator('#model-pick').evaluate((d) => { d.open = true; });
  await link.click();
  await box.locator('tbody tr', { hasText: 'Gladia' }).locator('.cmp-use').click();
  await expect(box).toBeHidden();
  await expect(page.locator('#model-pick')).toHaveAttribute('open', '');
  await expect(page.locator('#models .eng-key[data-p="gladia"] input')).toBeFocused();
});
