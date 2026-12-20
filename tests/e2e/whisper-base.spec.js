// Whisper Base rangé dans l'appli (models/) : marche sur un réseau qui bloque Hugging Face,
// et sert de secours quand un autre modèle ne peut pas être téléchargé. Vrai modèle, vrai moteur.
import { test, expect, boot } from './helpers.js';
import { blockModels, importAudio, lastDoc } from './cloud-fixtures.js';

test.describe.configure({ timeout: 180_000 });

/** Adresses demandées : à Hugging Face (bloquées) et au dossier models/ du site. */
function watch(page) {
  const seen = { hf: [], local: [] };
  page.context().on('request', (r) => {
    const u = r.url();
    if (/huggingface\.co|hf\.co/.test(u)) seen.hf.push(u);
    else if (u.includes('/models/onnx-community/whisper-base/')) seen.local.push(u.replace(/^.*\/models\//, ''));
  });
  return seen;
}

/** Clique « Transcrire » et garde l'audio sur ce PC (pas d'envoi en ligne : rien à accepter). */
async function transcribeHere(page) {
  await page.locator('#btn-transcribe').click();
  await expect(page.locator('.store-box')).toBeVisible();
  await page.keyboard.press('Escape');
}

test('Hugging Face bloqué : Whisper Base se charge depuis l’appli et transcrit', async ({ page }) => {
  await blockModels(page);
  const seen = watch(page);
  await page.addInitScript(() => localStorage.setItem('transcripteur.model', 'base'));
  await boot(page);
  await importAudio(page);
  await transcribeHere(page);
  await expect.poll(async () => (await lastDoc(page))?.status, { timeout: 150_000 }).toBe('done');
  expect((await lastDoc(page)).model).toBe('Whisper Base');
  // Les deux parties du modèle viennent du site ; rien n'est demandé à Hugging Face
  expect(seen.local).toEqual(expect.arrayContaining(['onnx-community/whisper-base/onnx/encoder_model_quantized.onnx', 'onnx-community/whisper-base/onnx/decoder_model_merged_quantized.onnx']));
  expect(seen.hf).toEqual([]);
});

test('Hugging Face bloqué avec Whisper Small choisi : bascule sur Whisper Base de l’appli, la transcription aboutit', async ({ page }) => {
  await blockModels(page);
  const seen = watch(page);
  await page.addInitScript(() => localStorage.setItem('transcripteur.model', 'small'));
  await boot(page);
  await importAudio(page);
  await transcribeHere(page);
  await expect(page.locator('#toasts')).toContainText('Bascule sur Whisper Base, rangé dans l’appli', { timeout: 60_000 });
  await expect.poll(async () => (await lastDoc(page))?.status, { timeout: 150_000 }).toBe('done');
  expect((await lastDoc(page)).model).toBe('Whisper Base');
  expect(seen.hf.length).toBeGreaterThan(0); // Whisper Small a bien été demandé (et refusé)
  expect(seen.local.length).toBeGreaterThan(0);
});
