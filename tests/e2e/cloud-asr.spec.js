// Transcription par une IA en ligne (Gemini, ChatGPT), avec de faux services : choix du moteur, clé,
// accord avant l'envoi, requêtes envoyées, texte reçu, reprise après une erreur, page Modèles.
import { test, expect, boot, nav } from './helpers.js';

const blockModels = (page) => page.route(/huggingface\.co|hf\.co/, (r) => r.abort());

// Faux micro de Chromium (pour le test d'enregistrement)
test.use({
  launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
  permissions: ['microphone'],
});

/** Petit fichier WAV (3 s de son), comme un audio importé. */
const makeWav = (seconds = 3) => {
  const sr = 16000, n = sr * seconds, ab = Buffer.alloc(44 + n * 2);
  ab.write('RIFF', 0); ab.writeUInt32LE(36 + n * 2, 4); ab.write('WAVEfmt ', 8); ab.writeUInt32LE(16, 16); ab.writeUInt16LE(1, 20); ab.writeUInt16LE(1, 22);
  ab.writeUInt32LE(sr, 24); ab.writeUInt32LE(sr * 2, 28); ab.writeUInt16LE(2, 32); ab.writeUInt16LE(16, 34); ab.write('data', 36); ab.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) ab.writeInt16LE(Math.round(Math.sin(i / 8) * 8000), 44 + i * 2);
  return ab;
};

/** Faux Gemini : liste des modèles + transcription (mots horodatés, sans ponctuation, comme un moteur de reconnaissance). */
async function fakeGemini(page, { fail = null } = {}) {
  const seen = { models: [], calls: [], fail };
  await page.route('https://generativelanguage.googleapis.com/v1beta/models?**', (r) => {
    seen.models.push(r.request().headers()['x-goog-api-key']);
    r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ models: [
      { name: 'models/gemini-3.5-flash', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-3.6-transcribe', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-live-3.6-transcribe', supportedGenerationMethods: ['bidiGenerateContent'] },
    ] }) });
  });
  await page.route('https://generativelanguage.googleapis.com/v1beta/models/*:generateContent', (r) => {
    seen.calls.push({ url: r.request().url(), key: r.request().headers()['x-goog-api-key'], body: JSON.parse(r.request().postData()) });
    if (seen.fail) return r.fulfill({ status: seen.fail, contentType: 'application/json', body: JSON.stringify({ error: { message: 'Quota exceeded' } }) });
    const words = [['bonjour', 0.1, 0.5], ['à', 0.6, 0.7], ['tous', 0.7, 1], ['on', 1.6, 1.8], ['fait', 1.8, 2], ['le', 2, 2.1], ['point', 2.1, 2.5], ['Ledona', 2.5, 2.9]]
      .map(([word, s, e]) => ({ word, startOffset: `${s}s`, endOffset: `${e}s` }));
    r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ audioTranscription: { text: 'Bonjour à tous. On fait le point Ledona.', words } }] } }] }) });
  });
  return seen;
}

async function importAudio(page) {
  await page.locator('#nav-rec').click();
  await page.locator('[data-tab="file"]').click();
  await page.setInputFiles('#file-input', { name: 'Point Ledona.wav', mimeType: 'audio/wav', buffer: makeWav() });
  await expect.poll(() => page.evaluate(() => !!window.__app.state.audio)).toBe(true);
}

/** Clique « Transcrire », accepte l'envoi (une fois) et garde l'audio sur ce PC. */
async function transcribe(page, { consent = true } = {}) {
  await page.locator('#btn-transcribe').click();
  if (consent) {
    await expect(page.locator('#modal')).toBeVisible();
    await page.locator('#modal-ok').click();
  }
  await expect(page.locator('.store-box')).toBeVisible();
  await page.keyboard.press('Escape'); // audio gardé sur ce PC
}

const lastDoc = (page) => page.evaluate(async () => (await window.__app.History.list()).sort((a, b) => b.createdAt - a.createdAt)[0]);

test('Gemini : accord avant l’envoi, requête complète, texte ponctué et horodaté', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('assistant.key.gemini', 'AIza-test');
    localStorage.setItem('transcripteur.asr.cloud', 'gemini');
    localStorage.setItem('transcripteur.lang', 'fr');
    localStorage.setItem('transcripteur.lang.auto', '1'); // (sinon le 1er démarrage repasse en détection automatique)
  });
  await blockModels(page);
  const seen = await fakeGemini(page);
  await boot(page);
  // L'interface dit où part l'audio
  await expect(page.locator('.local-pill')).toContainText('En ligne · Gemini');
  await importAudio(page);
  await expect(page.locator('#pk-label')).toHaveText('Gemini');
  await expect(page.locator('#pk-sub')).toHaveText('< 0,01 $ pour 1 min');
  await expect(page.locator('.eng-send')).toBeVisible();
  await expect(page.locator('.eng-send')).toContainText('Ton audio sera envoyé à Google');
  await expect(page.locator('#go-hint')).toContainText('Envoyé à Google');

  await page.locator('#btn-transcribe').click();
  await expect(page.locator('#modal-title')).toHaveText('Envoyer l’audio à Google ?');
  await expect(page.locator('#modal-text')).toContainText('< 0,01 $');
  // Refus : rien n'est envoyé
  await page.locator('#modal-cancel').click();
  expect(seen.calls).toHaveLength(0);
  await transcribe(page);

  await expect.poll(async () => (await lastDoc(page))?.status, { timeout: 20_000 }).toBe('done');
  const doc = await lastDoc(page);
  expect(doc.cloud).toBe('gemini');
  expect(doc.model).toBe('Gemini (en ligne)');
  expect(doc.segments.map((s) => s.text)).toEqual(['Bonjour à tous.', 'On fait le point Ledona.']);
  expect(doc.segments[1].start).toBe(1.6);
  await expect(page.locator('#transcript')).toContainText('On fait le point Ledona.');

  // Requête : bon modèle, clé dans l'en-tête, audio compressé, langue et lexique
  expect(seen.calls).toHaveLength(1);
  const { url, key, body } = seen.calls[0];
  expect(url).toContain('/models/gemini-3.6-transcribe:generateContent');
  expect(url).not.toContain('AIza');
  expect(key).toBe('AIza-test');
  const part = body.contents[0].parts[0].inlineData;
  expect(part.mimeType).toMatch(/^audio\/(ogg|wav)$/);
  expect(part.data.length).toBeGreaterThan(1000);
  const cfg = body.generationConfig.audioTranscriptionConfig;
  expect(cfg.wordTimestamp).toBe(true);
  expect(cfg.languageCodes).toEqual(['fr']);
  expect(cfg.customVocabulary.length).toBeGreaterThan(0);
  // L'accord est retenu : pas de nouvelle question la fois suivante
  expect(await page.evaluate(() => localStorage.getItem('transcripteur.asr.consent.gemini'))).toBe('1');
});

test('ChatGPT : modèle sans horodatage → repli automatique, texte reçu', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('assistant.key.openai', 'sk-test');
    localStorage.setItem('transcripteur.asr.cloud', 'openai');
    localStorage.setItem('transcripteur.asr.consent.openai', '1');
  });
  await blockModels(page);
  const forms = [];
  await page.route('https://api.openai.com/v1/models', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [{ id: 'gpt-transcribe' }, { id: 'gpt-4o-mini-transcribe' }, { id: 'whisper-1' }] }) }));
  await page.route('https://api.openai.com/v1/audio/transcriptions', (r) => {
    const form = r.request().postDataBuffer().toString('latin1');
    forms.push({ form, auth: r.request().headers().authorization });
    if (/verbose_json/.test(form)) return r.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: { message: "response_format 'verbose_json' is not compatible with this model" } }) });
    r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ text: 'Bonjour à tous. On fait le point sur le chantier.', usage: { type: 'duration', seconds: 3 } }) });
  });
  await boot(page);
  await importAudio(page);
  await expect(page.locator('#pk-label')).toHaveText('ChatGPT');
  await transcribe(page, { consent: false });
  await expect.poll(async () => (await lastDoc(page))?.status, { timeout: 20_000 }).toBe('done');
  const doc = await lastDoc(page);
  expect(doc.cloud).toBe('openai');
  expect(doc.segments.map((s) => s.text).join(' ')).toBe('Bonjour à tous. On fait le point sur le chantier.');
  expect(forms).toHaveLength(2);
  expect(forms[0].auth).toBe('Bearer sk-test');
  expect(forms[0].form).toMatch(/name="model"\r\n\r\ngpt-transcribe\r\n/);
  expect(forms[0].form).toMatch(/name="timestamp_granularities\[\]"\r\n\r\nsegment/);
  expect(forms[0].form).toMatch(/name="keywords\[\]"/);
  expect(forms[1].form).toMatch(/name="response_format"\r\n\r\njson\r\n/);
  expect(forms[1].form).not.toMatch(/language/); // langue en détection automatique : non imposée
  // Capacité retenue pour la suite (pas de requête refusée à chaque fois)
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('transcripteur.asr.openai.flags'))['gpt-transcribe'].plain)).toBe(true);
});

test('erreur du service → interrompue avec un message clair, le texte du bloc reste à faire, « Reprendre » termine', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('assistant.key.gemini', 'AIza-test');
    localStorage.setItem('transcripteur.asr.cloud', 'gemini');
    localStorage.setItem('transcripteur.asr.consent.gemini', '1');
  });
  await blockModels(page);
  const seen = await fakeGemini(page, { fail: 403 });
  await boot(page);
  await importAudio(page);
  await transcribe(page, { consent: false });
  await expect.poll(async () => (await lastDoc(page))?.status, { timeout: 20_000 }).toBe('interrupted');
  await expect(page.locator('#status-line')).toContainText('n’a pas accès');
  await expect(page.locator('#resume-block')).toBeVisible();
  await expect(page.locator('#resume-sub')).toContainText('Gemini (en ligne)');
  seen.fail = null;
  await page.locator('#btn-resume').click();
  await expect.poll(async () => (await lastDoc(page))?.status, { timeout: 20_000 }).toBe('done');
  expect((await lastDoc(page)).segments).toHaveLength(2);
  await expect(page.locator('#resume-block')).toBeHidden();
});

test('choix du moteur : sans clé, le champ s’ouvre ; clé refusée → message, bonne clé → enregistrée', async ({ page }) => {
  await blockModels(page);
  let good = false;
  await page.route('https://generativelanguage.googleapis.com/v1beta/models?**', (r) => (good
    ? r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ models: [{ name: 'models/gemini-3.6-transcribe' }] }) })
    : r.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: { message: 'API key not valid. Please pass a valid API key.' } }) })));
  await boot(page);
  await page.locator('#nav-rec').click();
  // Par défaut : sur le PC, rien n'est envoyé
  await expect(page.locator('.local-pill')).toContainText('Traitement local');
  await expect(page.locator('.eng-send')).toBeHidden();
  await page.locator('#model-pick summary').click();
  await expect(page.locator('#models .eng-gt')).toHaveText([/Sur ton PC/, /En ligne/]);
  await expect(page.locator('#models .eng-row')).toHaveCount(6);
  await page.locator('#models .eng-row', { hasText: 'Gemini' }).click();
  const form = page.locator('#models .eng-key[data-p="gemini"]');
  await expect(form.locator('input')).toBeFocused();
  await expect(page.locator('#pk-sub')).toHaveText('Clé API à ajouter');
  await expect(page.locator('.local-pill')).toContainText('En ligne · Gemini');
  await form.locator('input').fill('AIza-mauvaise');
  await form.locator('button[type="submit"]').click();
  await expect(form.locator('.eng-key-err')).toContainText('Clé API Gemini refusée');
  expect(await page.evaluate(() => localStorage.getItem('assistant.key.gemini'))).toBeNull();
  good = true;
  await form.locator('input').fill('AIza-bonne');
  await form.locator('button[type="submit"]').click();
  await expect(page.locator('#model-pick')).not.toHaveAttribute('open', '');
  expect(await page.evaluate(() => localStorage.getItem('assistant.key.gemini'))).toBe('AIza-bonne');
  await expect(page.locator('#pk-sub')).toContainText('facturé par Google');
  // Retour sur le PC : tout redevient local
  await page.locator('#model-pick summary').click();
  await page.locator('#models .eng-row', { hasText: 'Équilibré' }).click();
  await expect(page.locator('.local-pill')).toContainText('Traitement local');
  await expect(page.locator('#step-transcribe .side-head p')).toHaveText('Tout est traité sur ton PC, rien n’est envoyé.');
  expect(await page.evaluate(() => localStorage.getItem('transcripteur.asr.cloud'))).toBeNull();
});

test('page Modèles : onglets « Sur ton appareil » / « IA en ligne », même réglage que la carte Transcription', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('assistant.key.openai', 'sk-test'));
  await blockModels(page);
  await page.route('https://api.openai.com/v1/models', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [{ id: 'gpt-transcribe' }] }) }));
  await boot(page);
  await nav(page, 'models');
  await expect(page.locator('#mtab-local')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#models-page .model-card')).toHaveCount(4);
  await page.locator('#mtab-cloud').click();
  await expect(page.locator('#mtab-cloud')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#models-page')).toHaveAttribute('aria-labelledby', 'mtab-cloud');
  const cards = page.locator('#models-page .model-card');
  await expect(cards.locator('h3')).toHaveText(['Gemini', 'ChatGPT', 'Claude']);
  await expect(cards.nth(1)).toContainText('Clé ajoutée');
  await expect(cards.nth(2)).toContainText('n’écoute pas l’audio');
  // Gemini sans clé : le champ s'ouvre dans la carte
  await cards.nth(0).locator('[data-use]').click();
  await expect(cards.nth(0).locator('.eng-key input')).toBeFocused();
  // ChatGPT a sa clé : choisi tout de suite, et la carte Transcription suit
  await cards.nth(1).locator('[data-use]').click();
  await expect(cards.nth(1)).toHaveClass(/current/);
  await expect(cards.nth(1).locator('.mc-cur')).toHaveText('Utilisé');
  await expect(page.locator('#pk-label')).toHaveText('ChatGPT');
  await expect(page.locator('.local-pill')).toContainText('En ligne · ChatGPT');
  // Flèches du clavier entre les onglets
  await page.locator('#mtab-cloud').focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#mtab-local')).toBeFocused();
  await expect(page.locator('#mtab-local')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#models-page .model-card.current')).toHaveCount(0); // aucun modèle local utilisé
});

test.describe('enregistrement au micro', () => {
  test('IA en ligne choisie : accord demandé avant d’enregistrer, tout l’enregistrement transcrit en ligne à l’arrêt', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('transcripteur.auto', '0');
      localStorage.setItem('transcripteur.capture', 'mic');
      localStorage.setItem('assistant.key.gemini', 'AIza-test');
      localStorage.setItem('transcripteur.asr.cloud', 'gemini');
    });
    await blockModels(page);
    const seen = await fakeGemini(page);
    await boot(page);
    await page.locator('#nav-rec').click();
    await expect(page.locator('#live-hint')).toContainText('Gemini retranscrit tout l’enregistrement');
    await page.locator('#rec-main').click();
    // Accord avant le premier envoi : demandé avant que l'enregistrement commence
    await expect(page.locator('#modal-title')).toHaveText('Envoyer l’audio à Google ?');
    await page.locator('#modal-ok').click();
    await expect.poll(() => page.evaluate(() => window.__app.recorderState())).toBe('recording');
    await page.waitForTimeout(2500);
    await page.locator('#rb-stop').click();
    await expect.poll(() => page.evaluate(() => window.__app.recorderState()), { timeout: 15_000 }).toBe('idle');
    const box = page.locator('.store-box');
    if (await box.isVisible().catch(() => false)) await page.keyboard.press('Escape');
    await expect.poll(async () => (await lastDoc(page))?.status, { timeout: 20_000 }).toBe('done');
    const doc = await lastDoc(page);
    expect(doc.cloud).toBe('gemini');
    expect(doc.segments.map((s) => s.text)).toEqual(['Bonjour à tous.', 'On fait le point Ledona.']);
    expect(seen.calls.length).toBe(1);
  });
});
