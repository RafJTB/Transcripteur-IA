// iPad (et tablettes) : barre d'icônes avec libellés ; panneau à droite en paysage, sous la page en portrait.
import { test, expect, boot, nav, seedMeetings } from './helpers.js';

const box = (page, sel) => page.locator(sel).first().evaluate((e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, r: r.right, b: r.bottom }; });
const noSideScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);

for (const [name, w, h, panelRight] of [['paysage', 1180, 820, true], ['portrait', 820, 1180, false]]) {
  test(`iPad ${name} : barre d'icônes, rien de coupé ni de superposé`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await boot(page);
    await seedMeetings(page);
    await page.reload();
    await page.waitForFunction(() => window.__appBoot && window.__app);
    // Barre d'icônes de 84 px, libellés courts visibles, toutes les pages présentes
    const side = await box(page, '.sidebar');
    expect(Math.round(side.w)).toBe(84);
    await expect(page.locator('#nav [data-nav="actions"]')).toBeVisible();
    expect(await page.locator('#nav [data-nav="actions"]').evaluate((b) => getComputedStyle(b, '::after').content)).toBe('"Actions"');
    for (const n of ['home', 'projects', 'actions', 'spaces', 'calendar', 'history', 'analytics', 'models', 'custom', 'settings', 'help']) await expect(page.locator(`#nav [data-nav="${n}"]`)).toBeVisible();
    // Le compte reste accessible en bas
    const user = await box(page, '#user-card');
    expect(user.b).toBeLessThanOrEqual(h);
    // En-tête : le logo ne chevauche ni le texte ni les boutons
    const tile = await box(page, '.hero-tile');
    for (const sel of ['.hero p', '.hero-btns']) { const t = await box(page, sel); expect(t.r <= tile.x || t.y >= tile.b).toBe(true); }
    // Panneau : à droite en paysage, sous la page en portrait
    const views = await box(page, '.views'), panel = await box(page, '.panel');
    if (panelRight) expect(panel.x).toBeGreaterThanOrEqual(views.r);
    else expect(panel.y).toBeGreaterThanOrEqual(views.b - 1);
    // « Mes derniers projets » : les deux réunions sont entières
    for (const r of await page.locator('#dash-recent .recent-row').all()) {
      const rb = await r.boundingBox(), cb = await box(page, '.dash-recent-card');
      expect(rb.y + rb.height).toBeLessThanOrEqual(cb.b + 1);
    }
    // Aucune page ne déborde sur le côté
    for (const v of ['home', 'projects', 'actions', 'settings', 'custom', 'calendar']) {
      await nav(page, v);
      expect(await noSideScroll(page), v).toBe(true);
    }
  });
}

test('ordinateur (1440 px) : la barre latérale complète est conservée', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await boot(page);
  expect(Math.round((await box(page, '.sidebar')).w)).toBeGreaterThan(200);
  await expect(page.locator('.nav-head').first()).toBeVisible();
});
