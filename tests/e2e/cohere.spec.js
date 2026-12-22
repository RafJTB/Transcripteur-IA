// Cohere Nano, modèle local par défaut. Vrai moteur de calcul, mais faux fichiers de modèle (quelques Ko,
// tests/fixtures/cohere) servis à la place de ceux de Hugging Face : il « entend » toujours
// « Bonjour à tous. » (0,40 → 1,44 s) puis « On commence. » (1,60 → 2,48 s) dans chaque bloc.
import { readFileSync } from 'node:fs';
import { test, expect, boot, nav } from './helpers.js';
import { blockModels, importAudio, lastDoc, makeWav } from './cloud-fixtures.js';

const REPO = 'https://huggingface.co/ryusei-46/cohere-transcribe-2-nano-ONNX/resolve/6166e6d4a54f07f5d8a3524961d9edbc5cfc8502/';
const FILES = { 'onnx/encoder_int8h.onnx': 'encoder.onnx', 'onnx/decoder_int8.onnx': 'decoder.onnx', 'tokenizer.json': 'tokenizer.json', 'alignment_tokenizer/tokenizer.json': 'alignment.json' };

/** Hugging Face factice : renvoie les fichiers demandés, 404 pour le reste. */
async function fakeHub(page) {
  const asked = [];
  await page.context().route(/huggingface\.co|hf\.co/, async (r) => {
    const u = decodeURIComponent(r.request().url());
    asked.push(u);
    const file = u.startsWith(REPO) && FILES[u.slice(REPO.length)];
    if (!file) return r.fulfill({ status: 404, headers: { 'access-control-allow-origin': '*' }, body: '' });
    const body = readFileSync(new URL(`../fixtures/cohere/${file}`, import.meta.url));
    return r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-length': String(body.length) }, contentType: file.endsWith('json') ? 'application/json' : 'application/octet-stream', body });
  });
  return asked;
}
const ready = (page) => page.waitForFunction(() => window.__app.state.caps, null, { timeout: 60_000 });
async function launch(page) {
  await page.locator('#btn-transcribe').click();
  await expect(page.locator('.store-box')).toBeVisible();
  await page.keyboard.press('Escape');
}
const done = async (page) => {
  await expect.poll(async () => (await lastDoc(page))?.status, { timeout: 60_000 }).toBe('done');
  return lastDoc(page);
};
const brief = (d) => d.segments.map((s) => [s.start, s.end, s.text.trim()]);

test.describe.configure({ timeout: 120_000 });
test.beforeEach(async ({ page }) => { await page.addInitScript(() => { localStorage.setItem('transcripteur.verify.auto', '0'); }); });

test('Cohere Nano par défaut : texte, horaires, version figée, puis hors connexion', async ({ page }) => {
  const asked = await fakeHub(page);
  await boot(page);
  await ready(page);
  await importAudio(page);
  await launch(page);
  const d = await done(page);
  expect(d.model).toBe('Cohere Nano');
  expect(brief(d)).toEqual([[0.4, 1.44, 'Bonjour à tous.'], [1.6, 2.48, 'On commence.']]);
  expect(d.segments.every((s) => s.conf > 0.9)).toBe(true);
  // Rien d'autre que les fichiers de la version figée
  expect(asked.filter((u) => !u.startsWith(REPO))).toEqual([]);
  expect(await page.evaluate(() => window.__app.state.cache.cohere)).toBe(true);
  // Déjà téléchargé : marche sans Hugging Face
  await page.context().unroute(/huggingface\.co|hf\.co/);
  await page.context().route(/huggingface\.co|hf\.co/, (r) => r.abort());
  await boot(page);
  await ready(page);
  await importAudio(page);
  await launch(page);
  await expect.poll(async () => (await lastDoc(page)).id !== d.id && (await lastDoc(page)).status, { timeout: 60_000 }).toBe('done');
  expect((await lastDoc(page)).model).toBe('Cohere Nano');
  // « Supprimer du cache » enlève bien ses fichiers
  await nav(page, 'models');
  await page.locator('#models-page [data-clear="cohere"]').click();
  if (await page.locator('#modal-ok').isVisible()) await page.locator('#modal-ok').click();
  await expect.poll(() => page.evaluate(async () => (await (await caches.open('transformers-cache')).keys()).filter((r) => r.url.includes('cohere')).length)).toBe(0);
});

test('audio long : horaires décalés bloc par bloc, sans trou', async ({ page }) => {
  await fakeHub(page);
  await boot(page);
  await ready(page);
  await page.locator('#nav-rec').click();
  await page.locator('[data-tab="file"]').click();
  await page.setInputFiles('#file-input', { name: 'Long.wav', mimeType: 'audio/wav', buffer: makeWav(70) });
  await expect.poll(() => page.evaluate(() => !!window.__app.state.audio)).toBe(true);
  await launch(page);
  const d = await done(page);
  const hello = d.segments.filter((s) => s.text.includes('Bonjour')).map((s) => s.start - 0.4);
  expect(hello.length).toBe(3);
  expect(hello[0]).toBeCloseTo(0, 1);
  hello.slice(1).forEach((s, i) => { expect(s - hello[i]).toBeGreaterThan(20); expect(s - hello[i]).toBeLessThanOrEqual(30.01); });
});

test('transcription commencée avec Whisper Small, retiré : reprise de zéro avec le modèle actuel', async ({ page }) => {
  await fakeHub(page);
  await page.addInitScript(() => localStorage.setItem('transcripteur.model', 'small'));
  await boot(page);
  await ready(page);
  expect(await page.evaluate(() => window.__app.state.modelId)).toBe('cohere');
  await importAudio(page);
  await launch(page);
  const d = await done(page);
  await page.evaluate(async (id) => {
    const doc = await window.__app.History.get(id);
    Object.assign(doc, { status: 'interrupted', modelId: 'small', model: 'Whisper Small', segments: [], stopReason: 'user', job: { modelId: 'small', language: 'fr', fromS: 0, baseSegments: [], seqs: [{ tokens: [1, 2] }], total: 2 } });
    await window.__app.History.put(doc);
  }, d.id);
  await page.reload();
  await page.waitForFunction(() => window.__app?.state.caps, null, { timeout: 60_000 });
  await nav(page, 'home');
  await page.locator(`#dash-recent .recent-row[data-doc="${d.id}"]`).click();
  await page.locator('#btn-resume').click();
  const again = await done(page);
  expect(brief(again)).toEqual([[0.4, 1.44, 'Bonjour à tous.'], [1.6, 2.48, 'On commence.']]);
  expect(again.model).toBe('Cohere Nano');
});

test('langue inconnue de Cohere : la transcription passe sur un Whisper et le dit, le choix reste', async ({ page }) => {
  await blockModels(page);
  await boot(page);
  await ready(page);
  await importAudio(page);
  await page.evaluate(() => { window.__app.state.language = 'ru'; });
  await launch(page);
  await expect(page.locator('#toasts')).toContainText('Cohere Nano ne connaît pas le russe : cette transcription se fait avec Whisper Base.');
  await expect.poll(async () => (await lastDoc(page))?.model).toBe('Whisper Base');
  expect(await page.evaluate(() => window.__app.state.modelId)).toBe('cohere');
});

test('réglage automatique : Cohere si la machine suit, Whisper Base sur un petit PC ; seconde écoute', async ({ page }) => {
  await blockModels(page);
  await boot(page);
  await ready(page);
  const r = await page.evaluate(async () => {
    localStorage.setItem('transcripteur.verify.auto', '1');
    const { autoModelFor, tooSmall } = await import('/js/ui/sound.js');
    const { verifierModel, shouldAutoVerify } = await import('/js/ui/verify-ui.js');
    const { state } = window.__app;
    const pc = { webgpu: false, memoryGB: 8, threads: 8, crossOriginIsolated: true };
    const with_ = (caps, cache, f) => { const keep = [state.caps, state.cache]; state.caps = caps; state.cache = cache; const x = f(); [state.caps, state.cache] = keep; return x; };
    const doc = { modelId: 'cohere', language: 'fr', audioId: 'a', segments: [{ start: 0, end: 3, text: 'peu sûr', conf: 0.3 }] };
    return {
      auto: [pc, { ...pc, threads: 4 }, { ...pc, memoryGB: 4 }, { ...pc, webgpu: true }, { ...pc, webgpu: true, memoryGB: 2 }].map((c) => autoModelFor(c).id),
      small: [pc, { ...pc, memoryGB: 2 }].map((c) => tooSmall(c)),
      // Texte de Cohere : Whisper Turbo le réécoute si la machine suit ; jamais Cohere lui-même tout seul
      second: [
        with_({ ...pc, webgpu: true }, { turbo: true }, () => [verifierModel(doc).id, shouldAutoVerify(doc)]),
        with_(pc, { cohere: true }, () => [verifierModel(doc).id, shouldAutoVerify(doc)]),
        with_(pc, { cohere: true }, () => [verifierModel({ ...doc, modelId: 'base' }).id, shouldAutoVerify({ ...doc, modelId: 'base' })]),
      ],
    };
  });
  expect(r.auto).toEqual(['cohere', 'base', 'base', 'cohere', 'base']);
  expect(r.small).toEqual([false, true]);
  expect(r.second).toEqual([['turbo', true], ['cohere', false], ['cohere', true]]);
});
