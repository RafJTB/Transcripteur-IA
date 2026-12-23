// Photos des logos : une réunion (dans « Mes projets » et l'Accueil).
import { test, expect, boot, nav, noModels, pngImage, seedMeetings } from './helpers.js';

test('réunion : ajouter une photo à la place de l’icône, la voir à l’Accueil, puis la retirer', async ({ page }) => {
  await noModels(page);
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

  // Accueil : même photo sur « Dernière réunion »
  await nav(page, 'home');
  await expect(page.locator('#dash-last[data-doc="d1"] .td-photo img.logo-photo')).toBeVisible();

  // Retirer : petit menu sur l'icône
  await nav(page, 'projects');
  await row.locator('[data-photo]').click();
  await expect(page.locator('#photo-pop')).toHaveCSS('position', 'fixed'); // vrai menu flottant, avec son fond
  await expect(page.locator('#photo-pop')).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await page.locator('#photo-pop [data-ph="nophoto"]').click();
  await expect(row.locator('.pr-ico img')).toHaveCount(0);
  await expect(row.locator('.pr-ico svg').first()).toBeVisible();
  expect(await page.evaluate(() => window.__app.History.get('d1').then((d) => 'photo' in d))).toBe(false);
});

test('réunion : une photo abîmée ou piégée (synchro) n’est pas affichée', async ({ page }) => {
  await noModels(page);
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
  await noModels(page);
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

// Couleur moyenne d'une photo JPEG enregistrée (décodée côté test : le canevas du navigateur est truqué ici)
async function avgColor(url) {
  const { decode } = await import('../../js/vendor/jpeg-js.js');
  const { data, width, height } = decode(Buffer.from(url.split(',')[1], 'base64'), { useTArray: true });
  const n = width * height, s = [0, 0, 0];
  for (let i = 0; i < data.length; i += 4) { s[0] += data[i]; s[1] += data[i + 1]; s[2] += data[i + 2]; }
  return { size: [width, height], rgb: s.map((v) => Math.round(v / n)) };
}

test('réunion : navigateur qui brouille les images (Firefox anti-pistage, Brave) → vraie photo quand même, recadrée sans canevas', async ({ page }) => {
  // Comme Firefox avec la protection anti-pistage : toute lecture de canevas rend un motif de rayures pastel
  await page.addInitScript(() => {
    const stripes = (w, h) => { const d = new Uint8ClampedArray(w * h * 4); for (let i = 0; i < d.length; i += 4) { const x = (i / 4) % w; d.set(x % 3 ? [180, 220, 240, 120] : [200, 170, 230, 200], i); } return d; };
    const getData = CanvasRenderingContext2D.prototype.getImageData;
    CanvasRenderingContext2D.prototype.getImageData = function (x, y, w, h) { const r = getData.call(this, x, y, w, h); r.data.set(stripes(w, h)); return r; };
    const toURL = HTMLCanvasElement.prototype.toDataURL;
    HTMLCanvasElement.prototype.toDataURL = function (...a) {
      const c = document.createElement('canvas'); c.width = this.width; c.height = this.height;
      const g = c.getContext('2d'); const im = g.createImageData(c.width, c.height); im.data.set(stripes(c.width, c.height)); g.putImageData(im, 0, 0);
      return toURL.apply(c, a);
    };
  });
  await noModels(page);
  await boot(page);
  await seedMeetings(page);
  await nav(page, 'projects');
  const row = page.locator('.proj-row[data-doc="d1"]');
  const photo = () => page.evaluate(() => window.__app.History.get('d1').then((d) => d.photo || ''));
  // 1) Petite image (dégradé orange → bleu)
  const small = await pngImage(page);
  let chooser = page.waitForEvent('filechooser');
  await row.locator('[data-photo]').click();
  await (await chooser).setFiles(small);
  await expect(page.locator('.toast').last()).toContainText('Photo ajoutée');
  await expect(row.locator('.pr-ico img.logo-photo')).toBeVisible();
  let p = await photo();
  expect(p).toMatch(/^data:image\/jpeg;base64,/);
  let c = await avgColor(p);
  expect(c.size).toEqual([128, 128]);
  // Le dégradé orange → bleu : ni blanc, ni le motif pastel (rouge et bleu bien présents, vert plus bas)
  expect(c.rgb[0]).toBeGreaterThan(90);
  expect(c.rgb[2]).toBeGreaterThan(90);
  expect(c.rgb[1]).toBeLessThan(Math.max(c.rgb[0], c.rgb[2]) - 20);
  // 2) Grosse image (capture de l'appli, bien plus de 100 Ko) : recadrée aussi, sans message d'erreur
  const shot = await page.screenshot();
  expect(shot.length).toBeGreaterThan(100_000);
  chooser = page.waitForEvent('filechooser');
  await row.locator('[data-photo]').click();
  await page.locator('#photo-pop [data-ph="photo"]').click();
  await (await chooser).setFiles({ name: 'capture.png', mimeType: 'image/png', buffer: shot });
  // (le message de la première photo peut encore être affiché : on attend que la photo change)
  await expect.poll(photo, { timeout: 20_000 }).not.toBe(p);
  const p2 = await photo();
  expect(p2).toMatch(/^data:image\/jpeg;base64,/);
  await expect(page.locator('.toast').last()).toContainText('Photo ajoutée');
  expect((await avgColor(p2)).size).toEqual([128, 128]);
});

test('réunion : navigateur plein → message clair, pas de « Photo ajoutée », et « Libérer la place » vide les modèles', async ({ page }) => {
  await noModels(page);
  await boot(page);
  await seedMeetings(page);
  // Stockage plein : chaque écriture échoue comme dans Firefox, et Firefox ne donne pas plus de place
  await page.evaluate(() => {
    const H = window.__app.History; H.realPut = H.put;
    H.put = () => Promise.reject(new DOMException('plein', 'QuotaExceededError'));
    Object.defineProperty(navigator.storage, 'persist', { value: async () => false });
    let used = 5e6; // la place baisse à chaque mesure (sinon l'appli recharge la page pour la récupérer)
    Object.defineProperty(navigator.storage, 'estimate', { value: async () => ({ usage: (used -= 1e6), quota: 6e6 }) });
  });
  const img = await pngImage(page);
  await nav(page, 'projects');
  const row = page.locator('.proj-row[data-doc="d1"]');
  const chooser = page.waitForEvent('filechooser');
  await row.locator('[data-photo]').click();
  await (await chooser).setFiles(img);
  await expect(page.locator('.toast').last()).toContainText('Plus de place dans ce navigateur');
  await expect(page.locator('.toast', { hasText: 'Photo ajoutée' })).toHaveCount(0);
  await expect(row.locator('.pr-ico img')).toHaveCount(0);
  expect(await page.evaluate(() => window.__app.History.get('d1').then((d) => 'photo' in d))).toBe(false);

  // Paramètres → Stockage : les modèles (caches hors appli) sont effacés, l'appli hors connexion (rjb-…) est gardée
  await page.evaluate(async () => {
    await (await caches.open('transformers-cache')).put('/modele.onnx', new Response(new Uint8Array(50_000)));
    await (await caches.open('rjb-test')).put('/garde', new Response('ok'));
  });
  await nav(page, 'settings');
  await page.locator('#set-nav [data-set="stockage"]').click();
  await page.locator('#free-models').click();
  await page.locator('#modal-ok').click();
  await expect(page.locator('.toast').last()).toContainText('libérés');
  // (le moteur peut recréer aussitôt un cache vide pour vérifier les modèles : on regarde le contenu)
  expect(await page.evaluate(async () => !!(await caches.match('/modele.onnx')))).toBe(false);
  expect(await page.evaluate(async () => !!(await caches.match('/garde')))).toBe(true);
});
