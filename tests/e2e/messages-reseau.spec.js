// Réseau qui bloque Hugging Face : Qui parle ? et la traduction expliquent le problème en clair
// (et plus « Failed to fetch »), et rassurent sur le texte, qui est gardé.
import { test, expect, boot } from './helpers.js';
import { blockModels, makeWav } from './cloud-fixtures.js';

/** Réunion avec son audio, et deux phrases en anglais à traduire. */
async function seed(page) {
  await page.evaluate(async (wav) => {
    const bytes = Uint8Array.from(atob(wav), (c) => c.charCodeAt(0));
    await window.__app.Audios.put({ id: 'aud-n', blob: new Blob([bytes], { type: 'audio/wav' }), name: 'reunion.wav', durationS: 3, createdAt: Date.now() });
    const d = {
      id: 'dn', title: 'Point réseau', createdAt: Date.now(), durationS: 3, status: 'done', audioId: 'aud-n', modelId: 'base', model: 'Whisper Base', language: 'auto',
      segments: [
        { text: 'Ask not what your country can do for you.', start: 0, end: 1.5, conf: 0.9, lang: 'en' },
        { text: 'Ask what you can do for your country.', start: 1.5, end: 3, conf: 0.9, lang: 'en' },
      ],
    };
    await window.__app.History.put(d);
    await window.__app.showDoc(d);
  }, makeWav(3).toString('base64'));
}

const CLEAR = 'Hugging Face, où il est rangé, ne répond pas : pas de connexion, ou réseau qui le bloque.';

test('Hugging Face bloqué : messages clairs pour Qui parle ? et la traduction', async ({ page }) => {
  await blockModels(page);
  await boot(page);
  await seed(page);
  const toasts = page.locator('#toasts');
  // Traduction automatique de l'anglais
  await page.evaluate(() => window.__app.autoTranslate(window.__app.state.doc));
  await expect(toasts).toContainText(`Traduction de l’anglais impossible : son module n’a pas pu être téléchargé. ${CLEAR} Le texte d’origine est gardé.`);
  // Qui parle ?, lancé à la main
  await page.evaluate(() => window.__app.identifySpeakers(window.__app.state.doc, { manual: true }));
  await expect(toasts).toContainText(`Qui parle ? indisponible : son module n’a pas pu être téléchargé. ${CLEAR} Le texte, lui, est complet.`);
  await expect(toasts).not.toContainText('Failed to fetch');
  // Le texte n'a pas bougé
  const d = await page.evaluate(() => window.__app.History.get('dn'));
  expect(d.segments.map((s) => s.text)).toEqual(['Ask not what your country can do for you.', 'Ask what you can do for your country.']);
});
