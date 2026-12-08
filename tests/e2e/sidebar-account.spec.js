// Barre latérale (ordinateur) : la carte du compte (photo, nom) reste entière quelle que soit la hauteur de l'écran.
import { test, expect, boot } from './helpers.js';

const signedIn = (mini) => {
  localStorage.setItem('transcripteur.side.mini', mini);
  localStorage.setItem('transcripteur.cloud.user', JSON.stringify({ email: 'raf@exemple.fr', name: 'Rafael Jeantin-Bonnet', picture: '' }));
  sessionStorage.setItem('transcripteur.cloud.token', JSON.stringify({ value: 'faux', exp: Date.now() + 3600e3 }));
};

for (const mini of ['0', '1']) {
  for (const [w, h] of [[1920, 1080], [1486, 850], [1366, 768], [1280, 720], [1440, 640]]) {
    test(`${w}×${h} menu ${mini === '1' ? 'réduit' : 'déplié'} : le compte est entier, sous la dernière page`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: h });
      await page.addInitScript(signedIn, mini);
      await boot(page);
      const m = await page.evaluate(() => {
        const sb = document.querySelector('.sidebar'), card = document.querySelector('#user-card'), nav = document.querySelector('#nav');
        const s = sb.getBoundingClientRect(), c = card.getBoundingClientRect(), n = nav.getBoundingClientRect();
        const av = card.querySelector('.avatar').getBoundingClientRect();
        return { inner: s.bottom - parseFloat(getComputedStyle(sb).paddingBottom), top: c.top, bottom: c.bottom, navBottom: n.bottom, avH: av.height, avBottom: av.bottom, vh: innerHeight };
      });
      expect(m.bottom, 'carte du compte dans la barre').toBeLessThanOrEqual(m.inner + 1);
      expect(m.bottom).toBeLessThanOrEqual(m.vh);
      expect(m.avBottom, 'photo entière').toBeLessThanOrEqual(m.inner + 1);
      expect(m.avH).toBeGreaterThanOrEqual(32);
      expect(m.navBottom, 'la liste des pages ne passe pas sous le compte').toBeLessThanOrEqual(m.top);
      if (mini === '0') {
        // Nom et état sur une seule ligne chacun
        const lines = await page.evaluate(() => ['#user-card b', '#user-card small'].map((s) => document.querySelector(s).getBoundingClientRect().height));
        for (const hh of lines) expect(hh).toBeLessThan(22);
      }
      // Toutes les pages restent accessibles (au pire, seule la liste défile)
      const help = page.locator('#nav [data-nav="help"]');
      await help.scrollIntoViewIfNeeded();
      await expect(help).toBeInViewport();
      expect((await page.locator('#user-card').boundingBox()).y + 1).toBeGreaterThan(m.navBottom - 1);
    });
  }
}

test('Carte du compte : état court sur une ligne, détail complet au survol', async ({ page }) => {
  await page.setViewportSize({ width: 1486, height: 850 });
  await page.addInitScript(signedIn, '0');
  await boot(page);
  const card = page.locator('#user-card');
  await expect(card).toHaveAttribute('title', /Rafael Jeantin-Bonnet · raf@exemple\.fr/);
  const fits = await card.locator('small > span').evaluate((e) => e.scrollWidth <= e.clientWidth + 1);
  expect(fits).toBe(true);
});
