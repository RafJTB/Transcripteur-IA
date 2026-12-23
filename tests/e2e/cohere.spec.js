// Cohere Nano, modèle local par défaut. Vrai moteur de calcul, mais faux fichiers de modèle (quelques Ko,
// tests/fixtures/cohere) servis à la place de ceux de Hugging Face : il « entend » toujours
// « Bonjour à tous. » (0,40 → 1,44 s) puis « On commence. » (1,60 → 2,48 s) dans chaque bloc.
import { readFileSync } from 'node:fs';
import { test, expect, boot, nav } from './helpers.js';
import { blockModels, importAudio, lastDoc, makeWav } from './cloud-fixtures.js';

const REPO = 'https://huggingface.co/ryusei-46/cohere-transcribe-2-nano-ONNX/resolve/6166e6d4a54f07f5d8a3524961d9edbc5cfc8502/';
const FILES = { 'onnx/encoder_int8h.onnx': 'encoder.onnx', 'onnx/decoder_int8.onnx': 'decoder.onnx', 'tokenizer.json': 'tokenizer.json', 'alignment_tokenizer/tokenizer.json': 'alignment.json' };

// Le grand modèle (« Précision max ») : ses propres fichiers, à sa propre version
const REPO_MAX = 'https://huggingface.co/ryusei-46/cohere-transcribe-2-ONNX/resolve/e801bb77ee513e893d351fc9690a3dc60a892dfe/';
const FILES_MAX = { 'onnx/encoder_q4.onnx': 'encoder-max.onnx', 'onnx/decoder_q4.onnx': 'decoder-max.onnx', 'tokenizer.json': 'tokenizer.json', 'alignment_tokenizer/tokenizer.json': 'alignment.json' };

/** Hugging Face factice : renvoie les fichiers demandés, 404 pour le reste. */
async function fakeHub(page, REPO_ = REPO, FILES_ = FILES) {
  const asked = [];
  await page.context().route(/huggingface\.co|hf\.co/, async (r) => {
    const u = decodeURIComponent(r.request().url());
    asked.push(u);
    const file = u.startsWith(REPO_) && FILES_[u.slice(REPO_.length)];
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
  await page.locator(`#dash-last[data-doc="${d.id}"] [data-td="open"]`).click();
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

test('« Précision max » : le moteur lit ses 8 couches, à sa version figée', async ({ page }) => {
  const asked = await fakeHub(page, REPO_MAX, FILES_MAX);
  await boot(page);
  await ready(page);
  // Pas de carte graphique ici : le même calcul est demandé au processeur, directement au moteur
  const segs = await page.evaluate(() => new Promise((ok, ko) => {
    const w = new Worker('/js/asr-worker.js', { type: 'module' });
    w.onerror = (e) => ko(new Error(e.message));
    w.onmessage = ({ data }) => {
      if (data.type === 'boot') w.postMessage({ type: 'load', repo: 'ryusei-46/cohere-transcribe-2-ONNX', kind: 'cohere', device: 'wasm', dtype: { encoder: 'q4', decoder: 'q4' } });
      if (data.type === 'ready') w.postMessage({ type: 'transcribe', jobId: 1, language: 'fr', audio: Float32Array.from({ length: 16000 * 6 }, (_, i) => Math.sin(i / 20) * 0.3 * Math.sin(i / 3000)) });
      if (data.type === 'result') { w.terminate(); ok(data.segments); }
      if (data.type === 'error') ko(new Error(JSON.stringify(data)));
    };
  }));
  expect(segs.map((s) => [s.start, s.end, s.text])).toEqual([[0.4, 1.44, 'Bonjour à tous.'], [1.6, 2.48, 'On commence.']]);
  expect(asked.length).toBeGreaterThan(3);
  expect(asked.filter((u) => !u.startsWith(REPO_MAX))).toEqual([]);
});

test('« Précision max » : proposé seulement avec une carte graphique, jamais choisi tout seul', async ({ page }) => {
  await blockModels(page);
  await boot(page);
  await ready(page);
  await page.locator('#nav-rec').click();
  await page.locator('#model-pick summary').click();
  const row = page.locator('#models .eng-row', { hasText: 'Précision max' });
  await expect(row).toContainText('Carte graphique requise');
  await expect(row.locator('input')).toBeDisabled();
  const r = await page.evaluate(async () => {
    const { renderModels } = await import('/js/ui/engine.js');
    const { autoModelFor } = await import('/js/ui/sound.js');
    const { modelFor } = await import('/js/ui/transcription.js');
    const { verifierModel, shouldAutoVerify } = await import('/js/ui/verify-ui.js');
    localStorage.setItem('transcripteur.verify.auto', '1');
    const { state } = window.__app;
    state.caps = { ...state.caps, webgpu: true, f16: true, memoryGB: 32, threads: 16 };
    const doc = (modelId) => ({ modelId, language: 'fr', audioId: 'a', segments: [{ start: 0, end: 3, text: 'peu sûr', conf: 0.3 }] });
    const second = (id, cache) => { state.cache = cache; return [verifierModel(doc(id)).id, shouldAutoVerify(doc(id))]; };
    const out = {
      auto: autoModelFor(state.caps).id,
      second: [second('cohere', {}), second('cohere', { 'cohere-max': true }), second('cohere-max', { 'cohere-max': true, cohere: true }), second('cohere-max', { turbo: true })],
    };
    state.cache = {};
    state.modelId = 'cohere-max';
    out.lang = ['fr', 'ru'].map((l) => modelFor(l).id);
    state.modelId = 'cohere';
    renderModels();
    return out;
  });
  expect(r.auto).toBe('cohere');
  // Seconde écoute : le grand modèle seulement s'il est déjà là ; son texte est réécouté par un autre modèle, pas par un moins juste de la même famille
  expect(r.second).toEqual([['turbo', false], ['cohere-max', true], ['turbo', false], ['turbo', true]]);
  expect(r.lang).toEqual(['cohere-max', 'turbo']);
  await expect(row).toContainText('Cohere Transcribe 2 · 1,4');
  await row.click();
  await expect(page.locator('#pk-label')).toHaveText('Précision max');
  expect(await page.evaluate(() => window.__app.state.modelId)).toBe('cohere-max');
  await nav(page, 'models');
  await expect(page.locator('#models-page .mcar-note')).toContainText('moins d’erreurs que Nano, mais plus lent. Ton audio reste');
  expect(await page.locator('#models-page .mcar-note').evaluate((e) => e.scrollWidth <= e.clientWidth), 'phrase entière, pas coupée').toBe(true);
});
