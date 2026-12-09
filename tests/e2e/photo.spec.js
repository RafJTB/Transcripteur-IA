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

test('réunion : navigateur qui bloque la lecture des images (Firefox anti-pistage, Brave) → photo d’origine si légère, sinon message', async ({ page }) => {
  // Comme Firefox avec la protection renforcée : toute image lue depuis un canevas est blanche
  await page.addInitScript(() => {
    const white = (cv) => { const c = document.createElement('canvas'); c.width = cv.width; c.height = cv.height; const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); return c; };
    const toURL = HTMLCanvasElement.prototype.toDataURL;
    HTMLCanvasElement.prototype.toDataURL = function (...a) { return this.__white ? toURL.apply(this, a) : toURL.apply(Object.assign(white(this), { __white: 1 }), a); };
    const getData = CanvasRenderingContext2D.prototype.getImageData;
    CanvasRenderingContext2D.prototype.getImageData = function (x, y, w, h) { const d = getData.call(this, x, y, w, h); d.data.fill(255); return d; };
  });
  await page.route(/huggingface\.co|hf\.co/, (r) => r.abort());
  await boot(page);
  await seedMeetings(page);
  await nav(page, 'projects');
  const row = page.locator('.proj-row[data-doc="d1"]');
  // Petite image : gardée telle quelle
  const small = await pngImage(page);
  let chooser = page.waitForEvent('filechooser');
  await row.locator('[data-photo]').click();
  await (await chooser).setFiles(small);
  await expect(page.locator('.toast').last()).toContainText('Photo ajoutée');
  await expect(row.locator('.pr-ico img.logo-photo')).toBeVisible();
  const box = await row.locator('.pr-ico img').boundingBox();
  expect(Math.round(box.width)).toBe(38);
  expect(Math.round(box.height)).toBe(38);
  expect(await page.evaluate(() => window.__app.History.get('d1').then((d) => d.photo.slice(0, 22)))).toBe('data:image/png;base64,');
  // Grosse image : message qui explique, photo inchangée
  const shot = await page.screenshot(); // vraie image PNG, bien plus lourde que 100 Ko
  expect(shot.length).toBeGreaterThan(100_000);
  const big = { name: 'grosse.png', mimeType: 'image/png', buffer: shot };
  chooser = page.waitForEvent('filechooser');
  await row.locator('[data-photo]').click();
  await page.locator('#photo-pop [data-ph="photo"]').click();
  await (await chooser).setFiles(big);
  await expect(page.locator('.toast').last()).toContainText('anti-pistage');
  expect(await page.evaluate(() => window.__app.History.get('d1').then((d) => d.photo.slice(0, 22)))).toBe('data:image/png;base64,');
});
