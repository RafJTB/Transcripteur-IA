// Mode hors connexion : après une première visite, l'appli s'ouvre sans réseau.
import { test, expect, boot, nav, seedMeetings } from './helpers.js';

// Attend que le service worker ait gardé une copie de toute l'appli
async function waitKept(page) {
  await page.waitForFunction(async () => {
    const c = await caches.open('rjb-app');
    const keys = (await c.keys()).map((r) => new URL(r.url).pathname);
    return ['/', '/index.html', '/styles.css', '/js/app.js', '/js/ui/core.js', '/js/asr-worker.js', '/assets/bg.webp'].every((p) => keys.includes(p));
  }, null, { timeout: 30_000 });
}

test('hors connexion : l’appli s’ouvre, les documents restent là, un message prévient', async ({ page, context }) => {
  await page.route(/huggingface\.co|hf\.co/, (r) => r.abort());
  await boot(page);
  await seedMeetings(page);
  await waitKept(page);

  await context.setOffline(true);
  await page.reload();
  await page.waitForFunction(() => window.__appBoot && window.__app, null, { timeout: 30_000 });
  // Pas de bandeau « l'application n'a pas pu démarrer »
  await expect(page.locator('.boot-error')).toHaveCount(0);
  await expect(page.locator('.toast', { hasText: 'Tu es hors connexion' })).toBeVisible();
  // Isolation toujours active (WASM multithread) grâce aux en-têtes ajoutés à la copie gardée
  expect(await page.evaluate(() => window.crossOriginIsolated)).toBe(true);
  // Le fond d'écran et les documents sont là
  expect(await page.evaluate(async () => (await fetch('assets/bg.webp')).ok)).toBe(true);
  await nav(page, 'projects');
  await expect(page.getByText('Point équipe projet Ledona').filter({ visible: true }).first()).toBeVisible();

  // Retour du réseau : message court
  await context.setOffline(false);
  await expect(page.locator('.toast', { hasText: 'Connexion revenue' })).toBeVisible();
});

test('hors connexion : un lien direct (avec paramètres) ouvre quand même l’appli', async ({ page, context }) => {
  await page.route(/huggingface\.co|hf\.co/, (r) => r.abort());
  await boot(page);
  await waitKept(page);
  await context.setOffline(true);
  await page.goto('/?source=pwa');
  await page.waitForFunction(() => window.__appBoot && window.__app, null, { timeout: 30_000 });
  await expect(page.locator('.boot-error')).toHaveCount(0);
});

test('en ligne : les fichiers de l’appli sont toujours redemandés au serveur (pas de vieille version)', async ({ page }) => {
  await boot(page);
  await waitKept(page);
  // On abîme la copie gardée : en ligne, c'est le serveur qui doit répondre
  await page.evaluate(async () => {
    const c = await caches.open('rjb-app');
    await c.put(new URL('js/config.js', location.href).href, new Response('// vieille version', { headers: { 'Content-Type': 'text/javascript' } }));
  });
  const txt = await page.evaluate(async () => (await fetch('js/config.js')).text());
  expect(txt).toContain('TRANSFORMERS_VERSION');
  // Et la copie est remise à jour
  const kept = await page.evaluate(async () => (await (await caches.open('rjb-app')).match(new URL('js/config.js', location.href).href)).text());
  expect(kept).toContain('TRANSFORMERS_VERSION');
});
