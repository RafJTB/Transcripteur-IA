// Bibliothèques copiées dans le site (js/vendor/) : Claude et Supabase marchent sans jsDelivr.
// (Word : voir report.spec.) Seul Transformers.js vient encore de jsDelivr.
import { test, expect, boot, seedMeetings, fakeClaude } from './helpers.js';

/** jsDelivr injoignable pour tout le navigateur (service worker compris) : on note ce qui lui est demandé. */
async function blockCdn(context) {
  const asked = [];
  await context.route(/cdn\.jsdelivr\.net/, (r) => { asked.push(r.request().url()); r.abort(); });
  return asked;
}
const notTransformers = (urls) => urls.filter((u) => !/transformers|onnxruntime/.test(u));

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
  expect(notTransformers(cdn)).toEqual([]);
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
  expect(notTransformers(cdn)).toEqual([]);
});
