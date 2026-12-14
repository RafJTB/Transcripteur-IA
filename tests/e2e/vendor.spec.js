// Bibliothèques copiées dans le site (js/vendor/) : Claude, Supabase et l'IA locale marchent sans
// script de jsDelivr. (Word : voir report.spec.) Seul le .wasm du moteur de calcul vient encore de
// jsDelivr, et il n'est utilisé que si son empreinte est la bonne. Les workers ont leur propre CSP (sw.js).
import { test, expect, boot, seedMeetings, fakeClaude } from './helpers.js';

/** jsDelivr injoignable pour tout le navigateur (service worker compris) : on note ce qui lui est demandé. */
async function blockCdn(context) {
  const asked = [];
  await context.route(/cdn\.jsdelivr\.net/, (r) => { asked.push(r.request().url()); r.abort(); });
  return asked;
}

test('Claude sans jsDelivr : l’assistant répond (SDK d’Anthropic copié dans le site)', async ({ page, context }) => {
  const cdn = await blockCdn(context);
  await page.addInitScript(() => { localStorage.setItem('assistant.engine', 'claude'); localStorage.setItem('assistant.key', 'sk-ant-test'); });
  const bodies = await fakeClaude(page, ['Julie intègre le scan dans Revit avant vendredi [R3].']);
  await boot(page);
  await seedMeetings(page);
  await page.fill('#chat-input', 'Qui intègre le scan ?');
  await page.press('#chat-input', 'Enter');
  await expect(page.locator('#chat .msg.bot .bubble').last()).toContainText('Julie intègre le scan');
  expect(bodies).toHaveLength(1);
  expect(cdn, 'rien de demandé à jsDelivr').toEqual([]);
});

test('Supabase sans jsDelivr : le client des espaces se crée (supabase-js copiée dans le site)', async ({ page, context }) => {
  const cdn = await blockCdn(context);
  await context.route(/supabase\.co/, (r) => r.abort()); // aucun vrai serveur : seule la création du client compte
  await boot(page);
  const ok = await page.evaluate(async () => {
    // Même module que l'appli (même adresse) : le vrai chemin de chargement est utilisé
    const { Spaces } = await import(new URL('js/spaces.js', location.href).href);
    Spaces.setConfig('https://exemple-test.supabase.co', 'sb_publishable_cle_de_test_assez_longue');
    const client = await Spaces.client();
    return typeof client.from === 'function' && typeof client.auth?.getSession === 'function' && typeof client.channel === 'function';
  });
  expect(ok).toBe(true);
  expect(cdn, 'rien de demandé à jsDelivr').toEqual([]);
});

test('IA locale sans script de jsDelivr : Transformers.js vient du site, un moteur .wasm modifié est refusé', async ({ page, context }) => {
  const asked = [];
  await context.route(/cdn\.jsdelivr\.net/, (r) => {
    asked.push(r.request().url());
    // Un .wasm piraté : le bon nom, la bonne adresse, mais pas le bon contenu
    if (r.request().url().endsWith('.wasm')) return r.fulfill({ status: 200, contentType: 'application/wasm', headers: { 'access-control-allow-origin': '*' }, body: 'pas le vrai moteur' });
    return r.abort();
  });
  await context.route(/huggingface\.co|hf\.co/, (r) => r.abort());
  await boot(page);
  // Vrai worker de transcription : il charge Transformers.js au démarrage, puis le moteur avant le modèle.
  // Deux chargements de suite : le 2e ne doit pas reprendre la copie refusée gardée par le service worker.
  const errors = await page.evaluate(() => new Promise((resolve) => {
    const w = new Worker(new URL('js/asr-worker.js', location.href), { type: 'module' });
    const load = () => w.postMessage({ type: 'load', repo: 'onnx-community/whisper-base', device: 'wasm', dtype: { encoder_model: 'q8', decoder_model_merged: 'q8' } });
    const got = [];
    w.onerror = (e) => resolve([{ kind: 'pas démarré', message: e.message }]);
    w.onmessage = ({ data }) => {
      if (data.type === 'boot') load();
      if (data.type === 'ready') { w.terminate(); resolve([...got, { kind: 'chargé ?!' }]); }
      if (data.type !== 'error') return;
      got.push({ kind: data.kind, message: data.message });
      if (got.length === 1) load();
      else { w.terminate(); resolve(got); }
    };
  }));
  expect(errors).toHaveLength(2);
  for (const e of errors) {
    expect(e.kind).toBe('integrity'); // pas de bascule automatique sur un autre réglage : le message s'affiche tel quel
    expect(e.message).toContain('refusé par sécurité');
  }
  // Demandés à jsDelivr : le .wasm seulement (aucun script), une fois par essai
  expect(asked).toHaveLength(2);
  for (const u of asked) expect(u).toMatch(/^https:\/\/cdn\.jsdelivr\.net\/npm\/onnxruntime-web@[^/]+\/dist\/ort-wasm-simd-threaded\.asyncify\.wasm$/);
});

// Worker de test : ce qu'un script piraté tenterait (code d'un autre site, code fabriqué à partir de texte),
// et ce qu'un vrai worker de l'appli fait (charger un module du site).
const SONDE = `const out = {};
try { await import('https://cdn.jsdelivr.net/npm/sonde@1.0.0/index.js'); out.cdn = 'chargé'; } catch { out.cdn = 'refusé'; }
try { new Function('return 1')(); out.texte = 'exécuté'; } catch { out.texte = 'refusé'; }
try { await import('/js/config.js'); out.site = 'chargé'; } catch { out.site = 'refusé'; }
postMessage(out);`;

test('workers : leur propre politique de sécurité (la CSP de la page ne les protège pas), ajoutée par le service worker', async ({ browser }) => {
  // Contexte à part : les refus provoqués exprès ne doivent pas déclencher le gardien de la CSP des autres tests
  const ctx = await browser.newContext();
  // Sans la politique, ce module se chargerait : jsDelivr répond, avec les bons en-têtes
  await ctx.route(/cdn\.jsdelivr\.net/, (r) => r.fulfill({ status: 200, contentType: 'text/javascript', headers: { 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin' }, body: 'export const x = 1;' }));
  await ctx.route(/\/__sonde-worker\.js$/, (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body: SONDE }));
  const page = await ctx.newPage();
  await boot(page);
  expect(await page.evaluate(() => !!navigator.serviceWorker.controller), 'page tenue par le service worker').toBe(true);
  const res = await page.evaluate(() => new Promise((resolve) => {
    const w = new Worker('/__sonde-worker.js', { type: 'module' });
    w.onmessage = (e) => resolve(e.data);
    w.onerror = (e) => resolve({ erreur: e.message });
  }));
  expect(res).toEqual({ cdn: 'refusé', texte: 'refusé', site: 'chargé' });
  await ctx.close();
});

test('workers : les 4 workers de l’IA locale démarrent sous leur politique de sécurité', async ({ page, context }) => {
  await context.route(/huggingface\.co|hf\.co|cdn\.jsdelivr\.net/, (r) => r.abort()); // aucun modèle : on vérifie seulement le chargement de leur code
  await boot(page);
  const res = await page.evaluate(() => Promise.all(['asr', 'speaker', 'translate', 'llm'].map((name) => new Promise((resolve) => {
    const w = new Worker(new URL(`js/${name}-worker.js`, location.href), { type: 'module' });
    // L'assistant local n'annonce pas son démarrage : il répond à « dispose » une fois son code chargé
    const ping = name === 'llm' ? setInterval(() => w.postMessage({ type: 'dispose', id: 1 }), 200) : null;
    const end = (r) => { clearInterval(ping); w.terminate(); resolve(`${name} : ${r}`); };
    w.onmessage = ({ data }) => { if (data.type === 'boot' || data.type === 'disposed') end('prêt'); };
    w.onerror = (e) => end(`erreur ${e.message}`);
    setTimeout(() => end('pas de réponse'), 30000);
  }))));
  expect(res).toEqual(['asr : prêt', 'speaker : prêt', 'translate : prêt', 'llm : prêt']);
});
