// La sphère en métal liquide (js/ui/metal.js, js/ui/metal-touch.js) : un toucher bref enregistre, tirer ou appuyer longtemps
// déforme le métal sans rien déclencher. Ailleurs, les tests voient la sphère de points (pas de puce graphique ici).
import { test, expect, boot, noModels } from './helpers.js';

test.use({
  launchOptions: { args: ['--enable-unsafe-swiftshader', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
  permissions: ['microphone'],
  viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true,
});

/** Fait passer la puce graphique simulée pour une vraie, et garde l'image pour pouvoir la relire. */
const withMetal = (page) => page.addInitScript(() => {
  const param = WebGL2RenderingContext.prototype.getParameter;
  WebGL2RenderingContext.prototype.getParameter = function (p) { return p === 0x9246 || p === this.RENDERER ? 'Puce de test' : param.call(this, p); };
  const get = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (kind, o) {
    const x = get.call(this, kind, kind === 'webgl2' ? { ...o, failIfMajorPerformanceCaveat: false, preserveDrawingBuffer: true } : o);
    if (this.id) (window.__kinds ??= {})[this.id] = x && kind;
    return x;
  };
});
const state = (page) => page.evaluate(() => window.__app.recorderState());
/** Étendue du métal dans chaque direction, en part de la demi-largeur du canvas. */
const reach = (page, sel = '#rec-sphere') => page.locator(sel).evaluate((c) => {
  const k = document.createElement('canvas'), n = k.width = k.height = 120, x = k.getContext('2d');
  x.drawImage(c, 0, 0, n, n);
  const d = x.getImageData(0, 0, n, n).data, r = { left: 0, right: 0 };
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) if (d[(j * n + i) * 4 + 3] > 250) { const u = (i + 0.5 - n / 2) / (n / 2); r.right = Math.max(r.right, u); r.left = Math.max(r.left, -u); }
  return r;
});
async function middle(page, sel = '#rec-sphere') { const b = await page.locator(sel).boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2, b.width / 2]; }

test.beforeEach(async ({ page }) => { await noModels(page); });

test('puce graphique simulée par le processeur : la sphère de points reste, et un toucher enregistre', async ({ page }) => {
  await boot(page);
  expect(await page.locator('#rec-sphere').evaluate((c) => !!c.getContext('2d'))).toBe(true);
  await page.locator('#rec-main').tap();
  await expect.poll(() => state(page)).toBe('recording');
});

test.describe('métal', () => {
  test.beforeEach(async ({ page }) => { await withMetal(page); });

  test('tirer l’étire vers le doigt sans enregistrer, puis il reprend sa forme ; un toucher bref enregistre', async ({ page }) => {
    await boot(page);
    await expect.poll(() => page.evaluate(() => window.__kinds['rec-sphere'])).toBe('webgl2');
    await expect.poll(async () => (await reach(page)).right).toBeGreaterThan(0.5);
    const [x, y, half] = await middle(page);
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (let i = 1; i <= 6; i++) await page.mouse.move(x + (half * 1.1 * i) / 6, y);
    await expect.poll(async () => { const r = await reach(page); return r.right - r.left; }).toBeGreaterThan(0.2); // (étiré vers la droite)
    expect((await reach(page)).right).toBeLessThan(0.995); // (sans toucher le bord du cadre)
    await page.mouse.up();
    await page.waitForTimeout(300);
    expect(await state(page)).toBe('idle');
    await page.mouse.move(5, 5);
    await expect.poll(async () => { const r = await reach(page); return Math.abs(r.right - r.left); }).toBeLessThan(0.15);
    // Appui long, sans bouger : un jeu aussi
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.waitForTimeout(700);
    await page.mouse.up();
    await page.waitForTimeout(300);
    expect(await state(page)).toBe('idle');
    // Toucher bref : l'enregistrement part ; le métal se laisse toucher sans l'arrêter
    await page.locator('#rec-main').tap();
    await expect.poll(() => state(page)).toBe('recording');
    await expect.poll(async () => (await reach(page, '#fx-sphere')).right).toBeGreaterThan(0.5);
    const [fx, fy, fh] = await middle(page, '#fx-sphere');
    await page.mouse.move(fx, fy);
    await page.mouse.down();
    await page.mouse.move(fx - fh, fy, { steps: 5 });
    await page.mouse.up();
    await page.locator('#fx-sphere').tap();
    expect(await state(page)).toBe('recording');
  });

  test('le clavier enregistre toujours, même juste après avoir joué', async ({ page }) => {
    await boot(page);
    const [x, y, half] = await middle(page);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + half, y, { steps: 4 });
    await page.mouse.up();
    await page.locator('#rec-main').focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => state(page)).toBe('recording');
  });

  test('immobile si les mouvements sont réduits, et un appui long enregistre alors comme un autre', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await boot(page);
    await expect.poll(async () => (await reach(page)).right).toBeGreaterThan(0.5);
    const shot = () => page.locator('#rec-sphere').evaluate((c) => c.toDataURL()), a = await shot(), [x, y] = await middle(page);
    await page.waitForTimeout(400);
    expect(await shot()).toBe(a);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.waitForTimeout(600);
    expect(await shot()).toBe(a);
    await page.mouse.up();
    await expect.poll(() => state(page)).toBe('recording');
  });

  test('puce graphique perdue puis rendue (appli longtemps en arrière-plan), la sphère revient', async ({ page }) => {
    await boot(page);
    await expect.poll(async () => (await reach(page)).right).toBeGreaterThan(0.5);
    await page.evaluate(() => { const gl = document.querySelector('#rec-sphere').getContext('webgl2'); window.__lose = gl.getExtension('WEBGL_lose_context'); window.__lose.loseContext(); });
    await page.waitForTimeout(300);
    await page.evaluate(() => window.__lose.restoreContext());
    await expect.poll(async () => (await reach(page)).right).toBeGreaterThan(0.5);
    const shot = () => page.locator('#rec-sphere').evaluate((c) => c.toDataURL()), a = await shot();
    await expect.poll(async () => await shot() === a).toBe(false);
  });
});
