// iPad en paysage : chaque page tient dans la hauteur que laissent les barres de Safari, et tout s'utilise au doigt.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test, expect } from '@playwright/test';
import { boot, nav, noModels, seedMeetings } from './helpers.js';

const AXE = { path: createRequire(import.meta.url).resolve('axe-core/axe.min.js') };
const SIZES = { 'iPad plein écran': [1180, 820], 'iPad dans Safari': [1180, 740], 'iPad mini dans Safari': [1133, 664] };

test.use({ hasTouch: true, isMobile: true, viewport: { width: 1180, height: 740 } });
test.beforeEach(({ page }) => noModels(page));

const start = async (page) => {
  await boot(page);
  await seedMeetings(page);
  await page.reload();
  await page.waitForFunction(() => window.__appBoot && window.__app);
  await expect(page.locator('#dash-do .td-act')).toBeVisible();
};

for (const [name, [width, height]] of Object.entries(SIZES)) {
  test(`${name} : tous les onglets du menu se voient et se touchent, jusqu’à « Aide »`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await start(page);
    const r = await page.evaluate(() => {
      const n = document.querySelector('#nav'), box = n.getBoundingClientRect(), tabs = [...n.querySelectorAll('button')].filter((b) => b.offsetHeight);
      return { over: n.scrollHeight - n.clientHeight, below: tabs.at(-1).getBoundingClientRect().bottom - box.bottom, min: Math.min(...tabs.map((b) => b.offsetHeight)) };
    });
    expect(r.over).toBeLessThanOrEqual(1);
    expect(r.below).toBeLessThanOrEqual(1);
    expect(r.min).toBeGreaterThanOrEqual(31);
    await page.locator('#nav [data-nav="help"]').tap();
    await expect(page.locator('body')).toHaveAttribute('data-page', 'help');
  });
}

test('en-tête bas : la place va au contenu, le Tableau de bord tient sans défiler', async ({ page }) => {
  await start(page);
  expect((await page.locator('.view.active > .hero').boundingBox()).height).toBeLessThan(135);
  for (const [width, height] of Object.values(SIZES)) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => page.locator('.view.active').evaluate((v) => v.scrollHeight - v.clientHeight), `${width} × ${height}`).toBeLessThanOrEqual(1);
  }
});

test('en-tête : grand logo entier dans le bloc, titre plus petit, sur l’Accueil comme sur les onglets', async ({ page }) => {
  await start(page);
  for (const tab of ['home', 'models', 'settings']) {
    await nav(page, tab);
    // (offset : sans l'inclinaison du logo ; le bloc arrive en fondu)
    const read = () => page.evaluate(() => {
      const hero = document.querySelector('.view.active > .hero'), t = hero.querySelector('.hs-tile'), h = hero.getBoundingClientRect(), r = t.getBoundingClientRect();
      const title = [...hero.querySelectorAll('h2')].find((e) => e.offsetWidth > 1), sub = [...hero.querySelectorAll('.hero-sub, .hero-ps')].find((e) => e.offsetWidth > 1);
      const line = document.createRange(); line.selectNodeContents(sub);
      return { logo: t.offsetWidth, titre: parseFloat(getComputedStyle(title).fontSize), entier: r.top >= h.top + 4 && r.bottom <= h.bottom - 4, libre: line.getBoundingClientRect().right < r.left };
    });
    await expect.poll(async () => { const r = await read(); return r.logo >= 84 && r.titre <= 22 && r.entier && r.libre ? 'ok' : JSON.stringify(r); }, tab).toBe('ok');
  }
});

test('Mes projets : une réunion se voit en entier sans défiler, ses boutons sont là sans survol', async ({ page }) => {
  await start(page);
  await nav(page, 'projects');
  const row = page.locator('.proj-row').first();
  await expect(row).toBeVisible();
  await expect.poll(async () => { const b = await row.boundingBox(); return b ? b.y + b.height : Infinity; }).toBeLessThanOrEqual(740); // (null : la liste se redessine, on remesure)
  for (const b of ['.pr-folder', '.pc-del']) await expect(row.locator(b)).toHaveCSS('opacity', '1');
  // Ils ne passent pas sur la date
  const when = await row.locator('.pr-when b').boundingBox(), folder = await row.locator('.pr-folder').boundingBox();
  expect(when.x + when.width).toBeLessThanOrEqual(folder.x);
});

test('Suivi des actions : le nombre de la carte voisine n’est pas caché par celle du centre', async ({ page }) => {
  await start(page);
  await nav(page, 'actions');
  await expect(page.locator('#ab-car .mcar-stage')).not.toHaveClass(/moving/);
  const hidden = () => page.evaluate(() => {
    const el = document.querySelector('#ab-car .is-center ~ .is-side .ab-num b'), card = el.closest('.mcar-card').getBoundingClientRect(), center = document.querySelector('#ab-car .is-center').getBoundingClientRect();
    return el.getBoundingClientRect().left < center.right || el.getBoundingClientRect().right > card.right;
  });
  await expect.poll(hidden).toBe(false);
  await page.setViewportSize({ width: 1366, height: 950 }); // iPad 13 pouces
  await expect.poll(hidden).toBe(false);
});

test('au doigt : la case d’une action répond sur au moins 40 px, sans grossir', async ({ page }) => {
  await start(page);
  await nav(page, 'actions');
  const chk = page.locator('#ab-glass .ab-tile-chk').first();
  await expect(chk).toBeVisible();
  await page.waitForTimeout(700); // arrivée des cartes
  const box = await chk.boundingBox();
  expect(box.width).toBeLessThan(30);
  await page.touchscreen.tap(box.x - 6, box.y + box.height / 2); // à côté du rond
  await expect(page.locator('#ab-glass .ab-tile.done')).toHaveCount(1);
});

test('Assistant : la sphère est au milieu de sa colonne, pas collée en haut', async ({ page }) => {
  await start(page);
  for (const [width, height] of [...Object.values(SIZES), [1366, 950]]) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => page.evaluate(() => {
      const box = document.querySelector('.panel .chat-hello.ao').parentElement.getBoundingClientRect(), b = document.querySelector('.panel .chat-hello.ao').getBoundingClientRect();
      return Math.abs((b.top - box.top) - (box.bottom - b.bottom));
    }), `${width} × ${height}`).toBeLessThan(24);
  }
});

test('Assistant : ce qu’on questionne se lit en entier (toutes les réunions, puis une réunion)', async ({ page }) => {
  await start(page);
  const cut = () => page.locator('#asst-scope span').evaluate((e) => (e.scrollWidth - e.clientWidth) / e.scrollWidth);
  for (const [width, height] of [...Object.values(SIZES), [1366, 950]]) {
    await page.setViewportSize({ width, height });
    await expect(page.locator('#asst-scope')).toContainText('Toutes les réunions');
    expect(await cut(), `${width} × ${height}`).toBeLessThanOrEqual(0);
  }
  await page.locator('#dash-do [data-td="passage"]').first().tap();
  await expect(page.locator('#asst-scope')).toContainText('Point équipe projet Ledona');
  expect(await cut()).toBeLessThan(0.05); // (à la police de secours près, plus large)
  await expect(page.locator('#ai-connect')).toBeInViewport({ ratio: 1 });
});

test('accessibilité sur iPad en paysage, thèmes clair et sombre', async ({ page }) => {
  await start(page);
  await page.addStyleTag({ content: '*, *::before, *::after { animation: none !important; transition: none !important; }' });
  await page.evaluate(readFileSync(AXE.path, 'utf8'));
  for (const p of ['home', 'projects', 'actions']) {
    await nav(page, p);
    for (const theme of ['light', 'dark']) {
      await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
      const r = await page.evaluate(() => window.axe.run('.view.active', { runOnly: ['wcag2a', 'wcag2aa', 'best-practice'] }));
      expect(r.violations.map((v) => `${p} ${theme} ${v.id} : ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
    }
  }
});
