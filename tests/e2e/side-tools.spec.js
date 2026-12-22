import { boot, expect, nav, test } from './helpers.js';

const box = (page, sel) => page.locator(sel).first().evaluate((e) => { const b = e.getBoundingClientRect(); return { x: b.left, r: b.right, y: b.top, b: b.bottom }; });

for (const [width, height] of [[1869, 1084], [1366, 720], [1180, 820]]) {
  test(`la page et l’Assistant commencent et finissent à la hauteur du menu (${width} × ${height})`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await boot(page);
    for (const tab of ['home', 'projects', 'spaces', 'settings']) {
      await nav(page, tab);
      const side = await box(page, '.sidebar');
      await expect.poll(async () => Math.abs((await box(page, '.view.active > :not([hidden])')).y - side.y), { message: tab }).toBeLessThan(2);
      const panel = await box(page, '.panel');
      expect(Math.abs(panel.y - side.y), tab).toBeLessThan(2);
      expect(Math.abs(panel.b - side.b), tab).toBeLessThan(2);
    }
    // Paramètres descend jusqu'au bas du menu (grand écran), sans défilement inutile
    if (height > 1000) {
      // (mesuré une fois l'arrivée de la page finie : ses blocs montent de quelques pixels)
      await expect.poll(async () => Math.abs((await box(page, '.set-sec:not([hidden])')).b - (await box(page, '.sidebar')).b)).toBeLessThan(1);
      await expect.poll(() => page.locator('.view.active').evaluate((v) => v.scrollHeight - v.clientHeight)).toBeLessThanOrEqual(0);
    }
  });
}

test('menu : recherche au-dessus de « Transcrire », jour/nuit au-dessus du compte, plus de cloche ni de « Traitement local »', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await boot(page);
  const [search, rec, theme, user] = [await box(page, '.sidebar .top-search'), await box(page, '#nav-rec'), await box(page, '.sidebar #btn-theme'), await box(page, '#user-card')];
  expect(search.b).toBeLessThan(rec.y);
  expect(theme.b).toBeLessThan(user.y);
  expect(user.b).toBeLessThan((await box(page, '.sidebar')).b);
  await expect(page.locator('.topbar')).toBeHidden();
  await expect(page.locator('#btn-bell, .local-pill')).toHaveCount(0);
  const before = await page.evaluate(() => document.documentElement.dataset.theme);
  await page.locator('#btn-theme').click();
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).not.toBe(before);
  await page.keyboard.press('Control+k');
  await expect(page.locator('#hist-search')).toBeFocused();
});

test('menu réduit : la loupe ouvre le champ en entier, le menu du compte n’est pas coupé', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('transcripteur.side.mini', '1'));
  await page.setViewportSize({ width: 1440, height: 900 });
  await boot(page);
  await page.locator('.top-search').click();
  await page.keyboard.type('dalle');
  await expect(page.locator('#hist-search')).toHaveValue('dalle');
  // Le bout du champ, hors du menu, est bien visible et cliquable
  await expect.poll(() => page.evaluate(() => { const b = document.querySelector('.top-search').getBoundingClientRect(); return b.width > 300 && !!document.elementFromPoint(b.right - 60, b.top + b.height / 2)?.closest('.top-search'); })).toBe(true);
  await page.evaluate(() => { document.activeElement.blur(); document.querySelector('#user-menu').hidden = false; });
  expect(await page.evaluate(() => { const b = document.querySelector('#user-menu').getBoundingClientRect(); return !!document.elementFromPoint(b.right - 20, b.top + 30)?.closest('#user-menu'); })).toBe(true);
});

test('téléphone : recherche et jour/nuit dans la barre du haut, de retour dans le menu sur grand écran', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await boot(page);
  await expect(page.locator('.topbar #hist-search')).toBeVisible();
  await expect(page.locator('.topbar #btn-theme')).toBeVisible();
  await page.setViewportSize({ width: 1366, height: 768 });
  await expect(page.locator('.side-find #hist-search')).toBeVisible();
  await expect(page.locator('.side-theme #btn-theme')).toBeVisible();
});

test('alerte : pas de bulle pour la transcription affichée, une bulle ailleurs ; l’ancien historique est effacé', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('transcripteur.notifs', '[{"id":"x"}]'));
  await boot(page);
  expect(await page.evaluate(() => localStorage.getItem('transcripteur.notifs'))).toBeNull();
  const send = (id) => page.evaluate((docId) => window.__app.notify({ title: 'Transcription terminée', text: '« Point »', docId }), id);
  await page.evaluate(() => { window.__app.state.page = 'doc'; window.__app.state.doc = { id: 'd1', segments: [] }; });
  await send('d1');
  await expect(page.locator('.toast.alert')).toHaveCount(0);
  await send('d2');
  const alert = page.locator('.toast.alert');
  await expect(alert).toContainText('Transcription terminée');
  await alert.getByRole('button', { name: 'Fermer' }).click();
  await expect(alert).toHaveCount(0);
});
