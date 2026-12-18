// Page Personnalisation (ordinateur) : les fonds en carrousel, la couleur et les effets dans un dock, sans défiler.
import { test, expect, boot, nav, pickBg } from './helpers.js';

const perso = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('transcripteur.perso') || '{}'));
const box = (page, sel) => page.locator(sel).evaluate((e) => { const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }; });

for (const [w, h] of [[1869, 1083], [1600, 1000], [1536, 864], [1280, 800]]) {
  test(`personnalisation ${w} × ${h} : tout tient sur l'écran, sans défiler`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await page.addInitScript(() => localStorage.setItem('transcripteur.perso', JSON.stringify({ bg: 'dunes' })));
    await boot(page);
    await nav(page, 'custom');
    // Le fond utilisé au centre, avec son badge ; 19 fonds et « Ton image »
    await expect(page.locator('#bg-car .pb-card.is-center')).toHaveAttribute('data-bg', 'dunes');
    await expect(page.locator('#bg-car .pb-card.is-center .mcar-cur')).toHaveText('Actuel');
    await expect(page.locator('#bg-car .pb-card')).toHaveCount(20);
    // Le dock : 10 couleurs et la tienne, 3 effets nommés, lueur, synchronisation, réinitialiser
    await expect(page.locator('#accent-row .acc-sw')).toHaveCount(11);
    await expect(page.locator('.perso-dock input[type=range]')).toHaveCount(3);
    await expect(page.locator('.perso-dock > .dk-grp > :is(.dk-pop, .dk-btn)')).toHaveCount(3);
    await page.waitForTimeout(600); // fin de l'arrivée de la page
    const view = await page.locator('.view.active').evaluate((v) => v.scrollHeight - v.clientHeight);
    expect(view).toBeLessThanOrEqual(0);
    // Rien ne dépasse sur le côté : la barre des familles se resserre si tous les points n'y tiennent pas
    expect(await page.locator('.view.active').evaluate((v) => v.scrollWidth - v.clientWidth)).toBeLessThanOrEqual(0);
    expect(await page.locator('#bg-car .mcar-nav').evaluate((n) => n.scrollWidth - n.clientWidth)).toBeLessThanOrEqual(1);
    await expect(page.locator('#bg-car .mcar-glabel')).toHaveCount(6);
    for (const l of await page.locator('#bg-car .mcar-glabel').all()) await expect(l).toBeVisible();
    const [v, dock, next, img, card] = await Promise.all(['.view.active', '.perso-dock', '#bg-car .mcar-arrow.next', '#bg-car .pb-card.is-center .pb-img', '#bg-car .pb-card.is-center'].map((s) => box(page, s)));
    expect(dock.bottom).toBeLessThanOrEqual(v.bottom + 0.5);
    expect(dock.right).toBeLessThanOrEqual(v.right + 0.5);
    expect(next.right).toBeLessThanOrEqual(v.right + 0.5);
    expect(next.bottom).toBeLessThanOrEqual(dock.top);
    expect(card.bottom).toBeLessThanOrEqual(next.top);
    expect(img.height).toBeGreaterThan(150); // l'aperçu reste grand
    // Les couleurs sur une ligne (une seule ligne de pastilles)
    const tops = await page.locator('#accent-row .acc-sw').evaluateAll((l) => new Set(l.map((e) => Math.round(e.getBoundingClientRect().top))).size);
    expect(tops).toBe(1);
  });
}

test('personnalisation : le fond posé au centre s’applique tout seul ; réinitialiser le ramène', async ({ page }) => {
  await boot(page);
  await nav(page, 'custom');
  await expect(page.locator('#bg-car .pb-card.is-center')).toHaveAttribute('data-bg', 'photo');
  // Flèche « suivant » : le plan d'architecte vient au centre et devient le fond
  await page.locator('#bg-car .mcar-arrow.next').click();
  await expect(page.locator('#bg-car .pb-card.is-center')).toHaveAttribute('data-bg', 'plan-architecte');
  await expect.poll(async () => (await perso(page)).bg).toBe('plan-architecte');
  await expect.poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--bg-image'))).toContain('plan-architecte');
  await expect(page.locator('#bg-car .pb-card.is-center .mcar-cur')).toHaveCount(1);
  // Un dégradé
  await pickBg(page, 'degrade', 'crepuscule');
  // « Ton image » sans image : rien ne change, la carte propose d'en choisir une
  await page.locator('#bg-car .mcar-glabel', { hasText: 'Ton image' }).click();
  await expect(page.locator('#bg-car .pb-card.is-center')).toHaveAttribute('data-bg', 'custom');
  await expect(page.locator('#bg-car .pb-card.is-center .pb-img.add')).toHaveText('Choisir une image');
  await page.waitForTimeout(600);
  expect((await perso(page)).bg).toBe('crepuscule');
  // Une image choisie : appliquée, la carte la montre et propose de la changer
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEklEQVR4nGP4z8CAFWEXHbQSACj/P8Fu7N9hAAAAAElFTkSuQmCC', 'base64');
  await page.locator('#bg-file').setInputFiles({ name: 'mon-fond.png', mimeType: 'image/png', buffer: png });
  await expect.poll(async () => (await perso(page)).bg).toBe('custom');
  await expect(page.locator('#bg-car .pb-card.is-center')).toHaveAttribute('data-bg', 'custom');
  await expect(page.locator('#bg-car .pb-card.is-center .pb-img')).toHaveAttribute('style', /data:image/);
  await expect(page.locator('#bg-car .pb-card.is-center [data-import]')).toHaveText('Changer');
  // Réinitialiser : fond d'origine, ramené au centre du carrousel
  await page.locator('#perso-reset').click();
  await expect.poll(async () => (await perso(page)).bg).toBe('photo');
  await expect(page.locator('#bg-car .pb-card.is-center')).toHaveAttribute('data-bg', 'photo');
  await expect(page.locator('#bg-car .pb-card[data-bg="photo"] .mcar-cur')).toHaveCount(1);
});

test('personnalisation : fenêtres du dock (lueur, synchronisation) et noms des effets', async ({ page }) => {
  await boot(page);
  await nav(page, 'custom');
  const glow = page.locator('#pd-glow'), sync = page.locator('#pd-sync');
  // Une seule fenêtre ouverte à la fois
  await glow.locator('summary').click();
  await expect(glow.locator('.dk-sheet')).toBeVisible();
  await expect(glow.locator('#hover-mode [data-hover]')).toHaveText(['Tous les blocs', 'Cliquables', 'Aucun']);
  await sync.locator('summary').click();
  await expect(sync.locator('.dk-sheet')).toBeVisible();
  await expect(glow.locator('.dk-sheet')).toBeHidden();
  await expect(sync).toContainText('Sur tous mes navigateurs');
  // Clic ailleurs : fermée
  await page.locator('.view.active .hero-pt').click();
  await expect(sync.locator('.dk-sheet')).toBeHidden();
  // Échap : fermée, le clavier revient sur son bouton
  await glow.locator('summary').click();
  await page.locator('#hover-mode [data-hover="click"]').click();
  await expect(page.locator('html')).toHaveAttribute('data-hover', 'click');
  await expect(glow.locator('.dk-sheet')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(glow.locator('.dk-sheet')).toBeHidden();
  await expect(glow.locator('summary')).toBeFocused();
  // Effets : nom et valeur au survol, gardés en direct
  await expect(page.locator('#perso-blur-w')).toHaveAttribute('title', 'Flou du fond : 14 px');
  await page.locator('#perso-blur').fill('20');
  await page.locator('#perso-blur').dispatchEvent('input');
  await expect(page.locator('#perso-blur-w')).toHaveAttribute('title', 'Flou du fond : 20 px');
  expect((await perso(page)).blur).toBe(20);
  await expect(page.locator('#perso-veil')).toHaveAttribute('aria-label', 'Assombrir le fond');
  await page.locator('#btn-theme').click();
  const light = await page.evaluate(() => document.documentElement.dataset.theme === 'light');
  await expect(page.locator('#perso-veil')).toHaveAttribute('aria-label', light ? 'Éclaircir le fond' : 'Assombrir le fond');
  // Couleur d'accent : une pastille, cochée pour les lecteurs d'écran
  await page.locator('#accent-row [data-accent="#059669"]').click();
  await expect(page.locator('#accent-row [data-accent="#059669"]')).toHaveAttribute('aria-pressed', 'true');
  expect((await perso(page)).accent).toBe('#059669');
});
