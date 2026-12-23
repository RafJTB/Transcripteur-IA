// Première visite : la page se recharge une fois pour activer le calcul rapide, sauf si on a déjà touché à quelque chose.
import { test, expect, noModels } from './helpers.js';

test.use({ launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] }, permissions: ['microphone'] });
const recState = (page) => page.evaluate(() => window.__app.recorderState());

/** Ouvre l'appli pour la première fois ; le service worker ne s'installe qu'à l'appel de `install()`. */
async function firstVisit(page) {
  await noModels(page);
  await page.addInitScript(() => {
    localStorage.setItem('transcripteur.onboarded', '1');
    localStorage.setItem('transcripteur.capture', 'mic');
    const real = navigator.serviceWorker.register.bind(navigator.serviceWorker);
    navigator.serviceWorker.register = async (...a) => { if (!navigator.serviceWorker.controller) await new Promise((r) => { window.__install = r; }); return real(...a); };
  });
  await page.goto('/');
  await page.waitForFunction(() => window.__appBoot && window.__app && window.__install, null, { timeout: 30_000 });
  await page.evaluate(() => { window.__same = true; });
  return () => page.evaluate(() => window.__install());
}
const isolated = (page) => page.waitForFunction(() => window.crossOriginIsolated && window.__app, null, { timeout: 40_000 });

test('première visite sans rien toucher : la page se recharge une seule fois, calcul rapide actif', async ({ page }) => {
  const install = await firstVisit(page);
  await install();
  await isolated(page);
  expect(await page.evaluate(() => window.__same)).toBeUndefined();
  await page.evaluate(() => { window.__same = true; });
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => window.__same)).toBe(true);
});

for (const [name, use] of [
  ['un enregistrement lancé', async (page) => {
    await page.locator('#nav-rec').click();
    await page.locator('#rec-main').click();
    await expect.poll(() => recState(page)).toBe('recording');
  }],
  ['une question en cours d’écriture', async (page) => { await page.locator('#chat-input').focus(); await page.keyboard.type('Qui relance'); }],
]) {
  test(`première visite, ${name} : rien n’est perdu, le calcul rapide s’active à l’ouverture suivante`, async ({ page }) => {
    const install = await firstVisit(page);
    await use(page);
    await install();
    await page.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 40_000 });
    await page.waitForTimeout(1500);
    expect(await page.evaluate(() => [window.__same, window.crossOriginIsolated])).toEqual([true, false]);
    if (name.includes('question')) await expect(page.locator('#chat-input')).toHaveValue('Qui relance');
    else expect(await recState(page)).toBe('recording');
    page.on('dialog', (d) => d.accept()); // (« quitter la page ? » pendant un enregistrement)
    await page.reload();
    await isolated(page);
  });
}
