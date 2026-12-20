// Réseau qui bloque Hugging Face : Qui parle ? et la traduction de l'anglais marchent quand même
// (modules rangés dans l'appli, dossier models/). Pour ce qui reste sur Hugging Face, ou si le site
// ne répond plus, les messages expliquent le problème en clair (et plus « Failed to fetch »).
import { test, expect, boot } from './helpers.js';
import { blockModels, makeWav } from './cloud-fixtures.js';

test.describe.configure({ timeout: 180_000 });

/** Réunion avec son audio, et deux phrases dans la langue donnée. */
async function seed(page, lang, texts) {
  await page.evaluate(async ({ wav, lang, texts }) => {
    const bytes = Uint8Array.from(atob(wav), (c) => c.charCodeAt(0));
    await window.__app.Audios.put({ id: 'aud-n', blob: new Blob([bytes], { type: 'audio/wav' }), name: 'reunion.wav', durationS: 3, createdAt: Date.now() });
    const d = {
      id: 'dn', title: 'Point réseau', createdAt: Date.now(), durationS: 3, status: 'done', audioId: 'aud-n', modelId: 'base', model: 'Whisper Base', language: 'auto',
      segments: texts.map((text, i) => ({ text, start: i * 1.5, end: i * 1.5 + 1.5, conf: 0.9, lang })),
    };
    await window.__app.History.put(d);
    await window.__app.showDoc(d);
  }, { wav: makeWav(3).toString('base64'), lang, texts });
}

/** Fichiers demandés au dossier models/ du site, et à Hugging Face. */
function watch(page) {
  const seen = { hf: [], local: [] };
  page.context().on('request', (r) => {
    const u = r.url();
    if (/huggingface\.co|hf\.co/.test(u)) seen.hf.push(u);
    else if (u.includes('/models/')) seen.local.push(u.replace(/^.*\/models\//, ''));
  });
  return seen;
}

const EN = ['Ask not what your country can do for you.', 'Ask what you can do for your country.'];
const HF = 'Hugging Face, où il est rangé, ne répond pas : pas de connexion, ou réseau qui le bloque.';

test('Hugging Face bloqué : Qui parle ? et la traduction de l’anglais marchent avec les modules de l’appli', async ({ page }) => {
  await blockModels(page);
  const seen = watch(page);
  await boot(page);
  await seed(page, 'en', EN);
  const toasts = page.locator('#toasts');
  await page.evaluate(() => window.__app.autoTranslate(window.__app.state.doc));
  await expect.poll(async () => (await page.evaluate(() => window.__app.History.get('dn'))).segments.every((s) => s.tr), { timeout: 150_000 }).toBe(true);
  const d = await page.evaluate(() => window.__app.History.get('dn'));
  expect(d.segments.map((s) => s.text)).toEqual(EN); // l'original est gardé
  expect(d.segments[0].tr).toMatch(/pays/i); // « country » traduit
  await page.evaluate(() => window.__app.identifySpeakers(window.__app.state.doc, { manual: true }));
  await expect(toasts).not.toContainText('indisponible');
  await expect(toasts).not.toContainText('impossible');
  expect(seen.local).toEqual(expect.arrayContaining([
    'Xenova/opus-mt-en-fr/onnx/encoder_model_quantized.onnx',
    'Xenova/opus-mt-en-fr/onnx/decoder_model_merged_quantized.onnx',
    'onnx-community/pyannote-segmentation-3.0/onnx/model.onnx',
    'onnx-community/wespeaker-voxceleb-resnet34-LM/onnx/model.onnx',
  ]));
  expect(seen.hf).toEqual([]);
});

test('Hugging Face bloqué : la traduction de l’espagnol (modèle resté en ligne) l’explique en clair', async ({ page }) => {
  await blockModels(page);
  await boot(page);
  await seed(page, 'es', ['¿Dónde está la biblioteca?', 'Quiero comer una manzana.']);
  await page.evaluate(() => window.__app.autoTranslate(window.__app.state.doc));
  const toasts = page.locator('#toasts');
  await expect(toasts).toContainText(`Traduction de l’espagnol impossible : son module n’a pas pu être téléchargé. ${HF} Le texte d’origine est gardé.`);
  await expect(toasts).not.toContainText('Failed to fetch');
});

test('module de Qui parle ? injoignable sur le site : message clair, texte intact', async ({ page }) => {
  await page.context().route(/\/models\/onnx-community\/(pyannote|wespeaker)/, (r) => r.abort()); // contexte : couvre aussi le service worker
  await boot(page);
  await seed(page, 'fr', ['Bonjour à tous.', 'On commence la réunion.']);
  await page.evaluate(() => window.__app.identifySpeakers(window.__app.state.doc, { manual: true }));
  const toasts = page.locator('#toasts');
  await expect(toasts).toContainText('Qui parle ? indisponible : son module, rangé dans l’appli, n’a pas pu être chargé. Vérifie ta connexion, puis recharge la page. Le texte, lui, est complet.');
  await expect(toasts).not.toContainText('Failed to fetch');
  const d = await page.evaluate(() => window.__app.History.get('dn'));
  expect(d.segments.map((s) => s.text)).toEqual(['Bonjour à tous.', 'On commence la réunion.']);
});
