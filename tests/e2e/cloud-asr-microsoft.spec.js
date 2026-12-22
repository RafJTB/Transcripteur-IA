// Transcription en ligne avec Microsoft (MAI-Transcribe), avec un faux service : ajout de la clé et région trouvée
// toute seule, requête envoyée (modèle, langue, lexique), texte reçu, repli de modèle, messages d'erreur.
import { test, expect, boot, nav, noModels } from './helpers.js';
import { importAudio, lastDoc, transcribe } from './cloud-fixtures.js';

const json = (r, status, body) => r.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
const REFUSED = { error: { code: '401', message: 'Access denied due to invalid subscription key or wrong API endpoint.' } };
const regionOf = (url) => new URL(url).hostname.split('.')[0];

/** Faux Microsoft : la clé marche dans `region` seulement ; `refuse` : modèle refusé. */
async function fakeMicrosoft(page, { region = 'northeurope', refuse = null } = {}) {
  const seen = { check: [], sent: [] };
  await page.route(/^https:\/\/[a-z0-9]+\.api\.cognitive\.microsoft\.com\/speechtotext\/models\/base\?/, (r) => {
    const at = regionOf(r.request().url());
    seen.check.push(at);
    return at === region ? json(r, 200, { values: [] }) : json(r, 401, REFUSED);
  });
  await page.route(/^https:\/\/[a-z0-9]+\.api\.cognitive\.microsoft\.com\/speechtotext\/transcriptions:transcribe\?/, (r) => {
    const req = r.request(), form = req.postDataBuffer().toString('utf8');
    const def = JSON.parse(form.match(/name="definition"\r\n\r\n([^\r]*)\r\n/)[1]);
    seen.sent.push({ at: regionOf(req.url()), url: req.url(), key: req.headers()['ocp-apim-subscription-key'], def, form });
    if (def.enhancedMode.model === refuse) return json(r, 400, { error: { code: 'InvalidRequest', message: 'The specified model is not supported.' } });
    const w = (text, offsetMilliseconds, durationMilliseconds) => ({ text, offsetMilliseconds, durationMilliseconds });
    return json(r, 200, { durationMilliseconds: 3000, combinedPhrases: [{ text: 'Bonjour à tous. On fait le point.' }], phrases: [{ offsetMilliseconds: 100, durationMilliseconds: 2500, text: 'Bonjour à tous. On fait le point.', locale: 'fr', words: [w('Bonjour', 100, 400), w('à', 550, 50), w('tous.', 600, 400), w('On', 1600, 200), w('fait', 1800, 200), w('le', 2000, 100), w('point.', 2100, 500)] }] });
  });
  return seen;
}
const setup = (page, extra = {}) => page.addInitScript((extra) => {
  for (const [k, v] of Object.entries({ 'transcripteur.asr.key.microsoft': 'azure-test', 'transcripteur.asr.cloud': 'microsoft', 'transcripteur.lang': 'fr', 'transcripteur.lang.auto': '1', 'transcripteur.asr.consent.microsoft': '1', ...extra })) localStorage.setItem(k, v);
}, extra);

test('Microsoft : clé ajoutée depuis Modèles, sa région est trouvée toute seule (l’Europe d’abord)', async ({ page }) => {
  await noModels(page);
  const seen = await fakeMicrosoft(page);
  await boot(page);
  await nav(page, 'models');
  await page.locator('#models-page .mcar-dot[aria-label="Microsoft"]').click();
  const card = page.locator('#models-page .mcar-card[data-name="Microsoft"]');
  await expect(card).toHaveClass(/is-center/);
  await expect(page.locator('#models-page .mcar-note')).toContainText('n’y est pas gardé');
  await card.locator('.mcar-go').click();
  await expect(card.locator('.eng-key')).toContainText('région West Europe');
  await card.locator('.eng-key input').fill('azure-test');
  await card.locator('.eng-key button[type="submit"]').click();
  await expect(card.locator('.mcar-go')).toHaveText('Modèle actuel');
  expect(seen.check.sort()).toEqual(['northeurope', 'swedencentral', 'westeurope']); // pas plus loin que l'Europe
  expect(await page.evaluate(() => [localStorage.getItem('transcripteur.asr.key.microsoft'), localStorage.getItem('transcripteur.asr.microsoft.region')])).toEqual(['azure-test', 'northeurope']);
});

test('Microsoft : audio envoyé dans la région de la clé, avec le modèle, la langue et le lexique ; mots horodatés', async ({ page }) => {
  await setup(page, { 'transcripteur.asr.microsoft.region': 'northeurope' });
  await noModels(page);
  const seen = await fakeMicrosoft(page);
  await boot(page);
  await importAudio(page);
  await expect(page.locator('#pk-label')).toHaveText('Microsoft');
  await expect(page.locator('.eng-send')).toContainText('Ton audio sera envoyé à Microsoft');
  await transcribe(page, { consent: false });
  await expect.poll(async () => (await lastDoc(page))?.status, { timeout: 20_000 }).toBe('done');
  const doc = await lastDoc(page);
  expect(doc.cloud).toBe('microsoft');
  expect(doc.segments.map((s) => [s.start, s.text])).toEqual([[0.1, 'Bonjour à tous.'], [1.6, 'On fait le point.']]);
  expect(seen.check).toEqual(['northeurope']); // région connue : une seule vérification
  expect(seen.sent).toHaveLength(1);
  const { at, url, key, def, form } = seen.sent[0];
  expect([at, key]).toEqual(['northeurope', 'azure-test']);
  expect(url).toContain('api-version=2025-10-15');
  expect(def.enhancedMode).toEqual({ enabled: true, model: 'MAI-Transcribe-2.5', modelOptions: { timestamps: 'word', transcribeStyle: 'clean' } });
  expect(def.locales).toEqual(['fr']);
  expect(def.phraseList.phrases.length).toBeGreaterThan(0);
  expect(form).toMatch(/name="audio"; filename="audio\.(ogg|wav)"/);
});

test('Microsoft : modèle 2.5 refusé → repli sur MAI-Transcribe-2', async ({ page }) => {
  await setup(page);
  await noModels(page);
  const seen = await fakeMicrosoft(page, { region: 'eastus', refuse: 'MAI-Transcribe-2.5' });
  await boot(page);
  await importAudio(page);
  await transcribe(page, { consent: false });
  await expect.poll(async () => (await lastDoc(page))?.status, { timeout: 20_000 }).toBe('done');
  expect(seen.sent.map((s) => [s.at, s.def.enhancedMode.model])).toEqual([['eastus', 'MAI-Transcribe-2.5'], ['eastus', 'MAI-Transcribe-2']]);
});

test('Microsoft : clé refusée partout → le message parle aussi de la région, la clé n’est pas gardée', async ({ page }) => {
  await noModels(page);
  const seen = await fakeMicrosoft(page, { region: 'aucune' });
  await boot(page);
  await nav(page, 'models');
  await page.locator('#models-page .mcar-dot[aria-label="Microsoft"]').click();
  const card = page.locator('#models-page .mcar-card[data-name="Microsoft"]');
  await card.locator('.mcar-go').click();
  await card.locator('.eng-key input').fill('mauvaise');
  await card.locator('.eng-key button[type="submit"]').click();
  await expect(card.locator('.eng-key-err')).toContainText('pas France Central');
  expect(seen.check).toHaveLength(9);
  expect(await page.evaluate(() => localStorage.getItem('transcripteur.asr.key.microsoft'))).toBe(null);
});
