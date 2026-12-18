// Catalogue de fonds d'écran (Personnalisation) : un carrousel, un groupe de points par famille.
import { test, expect, boot, nav } from './helpers.js';

const bgImage = (page) => page.evaluate(() => document.documentElement.style.getPropertyValue('--bg-image'));

test('catalogue de fonds : familles, choix appliqué, image chargée, gardé après rechargement', async ({ page }) => {
  const loaded = [];
  page.on('response', (r) => { if (/assets\/fonds\//.test(r.url())) loaded.push([r.url().split('/').pop(), r.status()]); });
  await boot(page);
  await nav(page, 'custom');
  // Toutes les familles, et un nombre de fonds cohérent (19 fonds + « Ton image »)
  await expect(page.locator('#bg-car .mcar-glabel')).toHaveText(['Photo', 'Architecture', 'Nature', 'Abstrait', 'Dégradés', 'Ton image']);
  expect(await page.locator('#bg-car .pb-card').count()).toBeGreaterThanOrEqual(20);
  await expect(page.locator('#bg-car .mcar-grp[data-grp="archi"] .mcar-dot')).toHaveCount(4);
  // Famille Architecture : son premier fond, le plan d'architecte, vient au centre et s'applique tout seul
  await page.locator('#bg-car .mcar-glabel', { hasText: 'Architecture' }).click();
  await expect(page.locator('#bg-car .pb-card.is-center')).toHaveAttribute('data-bg', 'plan-architecte');
  await expect.poll(() => bgImage(page)).toContain('assets/fonds/plan-architecte.webp');
  await expect(page.locator('#bg-car .pb-card.is-center .mcar-cur')).toHaveText('Actuel');
  await expect(page.locator('#bg-car .mcar-cur')).toHaveCount(1);
  await expect.poll(() => page.evaluate(async () => (await fetch('assets/fonds/plan-architecte.webp')).status)).toBe(200);
  // Les vignettes de toutes les familles existent
  await expect.poll(() => loaded.filter(([f]) => f.endsWith('-mini.webp')).length).toBeGreaterThanOrEqual(12);
  expect(loaded.filter(([, s]) => s !== 200)).toEqual([]);
  // Gardé après rechargement (appliqué dès le démarrage), et au centre du carrousel à l'ouverture
  await page.reload();
  await page.waitForFunction(() => window.__appBoot && window.__app);
  expect(await bgImage(page)).toContain('plan-architecte');
  await nav(page, 'custom');
  await expect(page.locator('#bg-car .pb-card.is-center')).toHaveAttribute('data-bg', 'plan-architecte');
});
