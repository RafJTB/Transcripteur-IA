// Paramètres → Moteur de calcul → Animations : un seul interrupteur coupe tout ce qui bouge (ordinateur peu puissant).
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test, expect, boot, nav, noModels } from './helpers.js';

const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const running = (page) => page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running')
  .map((a) => `${a.animationName || a.transitionProperty || a.id || 'code'} ${a.effect.target?.className?.baseVal ?? a.effect.target?.className ?? ''}${a.effect.pseudoElement || ''}`));
const openEngine = async (page) => { await nav(page, 'settings'); await page.locator('#set-nav [data-set="moteur"]').click(); };
const PAGES = ['home', 'news', 'projects', 'actions', 'calendar', 'spaces', 'analytics', 'models', 'custom', 'settings', 'help'];

test('animations coupées : plus rien ne bouge sur aucune page, le choix est gardé, puis tout repart', async ({ page }) => {
  await noModels(page);
  await page.setViewportSize({ width: 1440, height: 860 });
  await boot(page);
  await nav(page, 'home');
  await expect.poll(async () => (await running(page)).length).toBeGreaterThan(10);
  await openEngine(page);
  const toggle = page.locator('#toggle-motion');
  await expect(toggle).toBeChecked();
  await page.locator('.sx-row:has(#toggle-motion)').click();
  await expect(toggle).not.toBeChecked();
  for (const p of PAGES) {
    await nav(page, p);
    await page.waitForTimeout(150);
    expect(await running(page), p).toEqual([]);
  }
  // Rien ne reste invisible faute d'animation d'arrivée
  await nav(page, 'home');
  expect(await page.locator('.view.active .glass').evaluateAll((l) => l.filter((e) => e.checkVisibility() && +getComputedStyle(e).opacity < 0.9).length)).toBe(0);
  // Lueur au survol et verre liquide : arrêtés eux aussi
  await page.mouse.move(700, 250);
  await page.waitForTimeout(150);
  await expect(page.locator('.hover-glow')).toBeHidden();
  await expect(page.locator('#nav > .lg-scene')).toHaveCount(0);
  // Le carrousel marche toujours : la carte suivante arrive directement
  await nav(page, 'models');
  const before = await page.locator('#models-page .mcar-card.is-center').getAttribute('data-name');
  await page.locator('#models-page .mcar-arrow.next').click();
  await expect(page.locator('#models-page .mcar-card.is-center')).not.toHaveAttribute('data-name', before);
  expect(await running(page)).toEqual([]);
  // Choix gardé, appliqué dès l'ouverture
  await page.reload();
  await page.waitForFunction(() => window.__app);
  expect(await page.evaluate(() => document.documentElement.dataset.motion)).toBe('off');
  await nav(page, 'home');
  await page.waitForTimeout(300);
  expect(await running(page)).toEqual([]);
  // Remises en marche
  await openEngine(page);
  await page.locator('.sx-row:has(#toggle-motion)').click();
  await nav(page, 'home');
  await expect.poll(async () => (await running(page)).length).toBeGreaterThan(10);
});

test('animations coupées pendant que le verre liquide se prépare : il s’éteint quand même', async ({ page }) => {
  await noModels(page);
  await page.context().route('**/vendor/liquidglass.js*', async (r) => { await new Promise((x) => setTimeout(x, 3000)); await r.continue(); }); // (ordinateur lent)
  await boot(page);
  await expect(page.locator('#nav > .lg-scene')).toHaveCount(1); // en préparation
  await openEngine(page);
  await page.locator('.sx-row:has(#toggle-motion)').click();
  await expect(page.locator('#toggle-motion')).not.toBeChecked();
  await page.waitForTimeout(4000);
  await expect(page.locator('#nav > .lg-scene')).toHaveCount(0);
  await expect(page.locator('#nav > .lg-pill')).not.toHaveClass(/lg-gl/);
});

for (const theme of ['dark', 'light']) {
  test(`accessibilité, animations coupées (thème ${theme === 'dark' ? 'sombre' : 'clair'}) : 0 violation`, async ({ page }) => {
    await noModels(page);
    await page.addInitScript((t) => { localStorage.setItem('transcripteur.theme', t); localStorage.setItem('transcripteur.motion', '0'); }, theme);
    await boot(page);
    await openEngine(page);
    await page.evaluate((x) => { if (!window.axe) (0, eval)(x); }, AXE);
    const v = await page.evaluate(async () => (await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'best-practice'], resultTypes: ['violations'] })).violations.map((x) => `${x.id} : ${x.nodes.map((n) => n.target.join(' ')).join(' | ')}`));
    expect(v).toEqual([]);
  });
}
