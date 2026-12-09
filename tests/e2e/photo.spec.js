// Photos des logos : une réunion (dans « Mes projets » et l'Accueil).
import { test, expect, boot, nav, pngImage, seedMeetings } from './helpers.js';

test('réunion : ajouter une photo à la place de l’icône, la voir à l’Accueil, puis la retirer', async ({ page }) => {
  await page.route(/huggingface\.co|hf\.co/, (r) => r.abort());
  await boot(page);
  await seedMeetings(page);
  const img = await pngImage(page);
  await nav(page, 'projects');
  const row = page.locator('.proj-row[data-doc="d1"]');
  const ico = row.locator('[data-photo]');
  await expect(ico).toHaveAttribute('aria-label', 'Ajouter une photo');
  const chooser = page.waitForEvent('filechooser');
  await ico.click();
  const fc = await chooser;
  // Le champ de fichier est dans la page pendant le choix (détaché, Safari iOS et Chrome peuvent perdre le choix)
  expect(await fc.element().evaluate((i) => i.isConnected)).toBe(true);
  await fc.setFiles(img);
  await expect(page.locator('.toast')).toContainText('Photo ajoutée');
  await expect(page.locator('#photo-input')).toHaveCount(0);
  // Recadrée en carré 128 px et compressée ; la réunion ne s'ouvre pas
  await expect(row.locator('.pr-ico img.logo-photo')).toBeVisible();
  expect(await page.evaluate(() => window.__app.state.doc?.id ?? null)).toBeNull();
  const photo = await page.evaluate(() => window.__app.History.get('d1').then((d) => d.photo));
  expect(photo).toMatch(/^data:image\/(webp|jpeg);base64,/);
  expect(photo.length).toBeLessThan(40_000);
  const size = await row.locator('.pr-ico img').evaluate((i) => new Promise((ok) => { const x = new Image(); x.onload = () => ok([x.naturalWidth, x.naturalHeight]); x.src = i.src; }));
  expect(size).toEqual([128, 128]);

  // Accueil : même photo dans « Mes derniers projets »
  await nav(page, 'home');
  await expect(page.locator('.recent-row[data-doc="d1"] .r-ico img.logo-photo')).toBeVisible();

  // Retirer : petit menu sur l'icône
  await nav(page, 'projects');
  await row.locator('[data-photo]').click();
  await page.locator('#photo-pop [data-ph="nophoto"]').click();
  await expect(row.locator('.pr-ico img')).toHaveCount(0);
  await expect(row.locator('.pr-ico svg').first()).toBeVisible();
  expect(await page.evaluate(() => window.__app.History.get('d1').then((d) => 'photo' in d))).toBe(false);
});

test('réunion : une photo abîmée ou piégée (synchro) n’est pas affichée', async ({ page }) => {
  await page.route(/huggingface\.co|hf\.co/, (r) => r.abort());
  await boot(page);
  await seedMeetings(page);
  await page.evaluate(async () => {
    const d = await window.__app.History.get('d1');
    d.photo = 'data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+';
    await window.__app.History.put(d);
  });
  await nav(page, 'projects');
  await expect(page.locator('.proj-row[data-doc="d1"] .pr-ico svg').first()).toBeVisible();
  await expect(page.locator('.proj-row[data-doc="d1"] .pr-ico img')).toHaveCount(0);
});

test('réunion : fichier illisible ou photo iPhone (HEIC) → message clair, rien ne change', async ({ page }) => {
  await page.route(/huggingface\.co|hf\.co/, (r) => r.abort());
  await boot(page);
  await seedMeetings(page);
  await nav(page, 'projects');
  const row = page.locator('.proj-row[data-doc="d1"]');
  for (const [file, msg] of [
    [{ name: 'IMG_0001.HEIC', mimeType: 'image/heic', buffer: Buffer.from('pas une vraie image') }, 'HEIC'],
    [{ name: 'abime.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('pas une vraie image') }, 'Image illisible'],
  ]) {
    const chooser = page.waitForEvent('filechooser');
    await row.locator('[data-photo]').click();
    await (await chooser).setFiles(file);
    await expect(page.locator('.toast').last()).toContainText(msg);
  }
  await expect(row.locator('.pr-ico img')).toHaveCount(0);
});
