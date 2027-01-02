// Choix de l'interface : simple (un seul écran) ou complète, sur téléphone, tablette et ordinateur.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { test, expect, boot, nav } from './helpers.js';
import { fakeDrive } from './mocks/drive.js';

const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
test.use({ launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] }, permissions: ['microphone'] });
const TABLET = { viewport: { width: 1180, height: 800 }, screen: { width: 1180, height: 820 }, hasTouch: true, isMobile: true };
const PHONE = { viewport: { width: 390, height: 844 }, screen: { width: 390, height: 844 }, hasTouch: true, isMobile: true };

const google = (context) => context.addInitScript(() => {
  localStorage.setItem('transcripteur.cloud.user', JSON.stringify({ email: 'raf@exemple.fr', name: 'Raf', picture: '' }));
  sessionStorage.setItem('transcripteur.cloud.silent', '1');
  sessionStorage.setItem('transcripteur.cloud.token', JSON.stringify({ value: 'faux', exp: Date.now() + 3600e3 }));
});
const ready = (page) => page.waitForFunction(() => window.__appBoot && window.__app);
const pick = (page, v) => page.locator(`#ui-pick label:has([value="${v}"])`);
async function choose(page, v) {
  await nav(page, 'settings');
  await page.locator('#set-nav [data-set="interface"]').click();
  await pick(page, v).click();
}
async function record(page) {
  await page.locator('#rec-main').click();
  await expect.poll(() => page.evaluate(() => window.__app.recorderState())).toBe('recording');
  await page.waitForTimeout(1300);
  await page.locator('#fx-stop').click();
  await expect(page.locator('#focus')).toBeHidden();
}

test.describe('tablette', () => {
  test.use(TABLET);
  test('simple sur iPad : retenue, à sa taille, et envoi sur Google Drive comme sur téléphone', async ({ page, context }) => {
    await fakeDrive(context);
    await google(context);
    await boot(page);
    await expect(page.locator('#ph')).toHaveCount(0);
    await choose(page, 'simple');
    await expect(page.locator('#ph-title')).toHaveText('Touche pour parler');
    await expect(page.locator('#toasts')).toContainText('Pour revenir : touche ton compte');
    for (const s of ['.sidebar', '.topbar', '.views', '.panel']) await expect(page.locator(s)).toBeHidden();
    // Une seule colonne, centrée, sans défilement
    for (const s of ['#rec-main', '#ph-title', '#ph-ask']) {
      const b = await page.locator(s).boundingBox();
      expect(Math.abs(b.x + b.width / 2 - 590)).toBeLessThan(2);
      expect(b.y + b.height).toBeLessThanOrEqual(800);
    }
    await page.reload();
    await ready(page);
    await expect(page.locator('#ph')).toBeVisible();
    await record(page);
    await expect(page.locator('#modal-title')).toHaveText('Envoyer sur Google Drive ?');
    await page.locator('#modal-cancel').tap();
    await expect(page.locator('#ph-sub')).toContainText('est gardé sur cette tablette.');
    // Retour par la carte du compte
    await page.locator('#ph-me').tap();
    await page.locator('#um-full').tap();
    await expect(page.locator('#nav')).toBeVisible();
    await expect(page.locator('#ph')).toHaveCount(0);
  });
});

test.describe('téléphone', () => {
  test.use(PHONE);
  test('complète sur téléphone, même sans compte ; « Automatique » ramène la simple', async ({ page }) => {
    await boot(page);
    await page.locator('#ph-me').tap();
    await expect(page.locator('#user-menu')).toContainText('Pas connecté');
    await expect(page.locator('#user-menu')).toContainText('Se connecter avec Google');
    await expect(page.locator('#um-logout')).toBeHidden();
    await page.locator('#um-full').tap();
    await expect(page.locator('#nav')).toBeVisible();
    await expect(page.locator('#ph')).toHaveCount(0);
    await ready(page);
    await nav(page, 'settings');
    await page.locator('#set-nav [data-set="interface"]').tap();
    await expect(pick(page, 'full').locator('input')).toBeChecked();
    await pick(page, 'auto').tap();
    await expect(page.locator('#ph')).toBeVisible();
  });
});

test('ordinateur : « Automatique » et « Complète » ne rechargent rien ; simple, puis « Écrire le texte » ouvre la réunion', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => { window.same = true; });
  await choose(page, 'full');
  await pick(page, 'auto').click();
  expect(await page.evaluate(() => window.same)).toBe(true);
  await pick(page, 'simple').click();
  await expect(page.locator('#ph-title')).toHaveText('Clique pour parler');
  await expect(page.locator('#ph-sub')).not.toContainText('PC');
  await record(page);
  await expect(page.locator('#ph-sub')).toContainText('est gardé sur cet ordinateur.');
  // (la lueur du bouton « Arrêter » ne reste pas à l'écran sans lui)
  await expect.poll(() => page.evaluate(() => { const g = document.querySelector('.hover-glow.on')?.getBoundingClientRect(); return !g || Math.abs(g.width - document.querySelector('#ph-ask').getBoundingClientRect().width) < 2; })).toBe(true);
  await expect(page.locator('#modal')).toBeHidden(); // (le texte se fait ici : rien à envoyer)
  await page.locator('[data-ph="full"]').click();
  await expect(page.locator('body')).toHaveAttribute('data-page', 'doc');
  await expect(page.locator('#btn-resume')).toHaveText('Transcrire');
});

test('enregistrement en cours : on ne change pas d’interface', async ({ page }) => {
  await boot(page);
  await nav(page, 'settings');
  await page.locator('#set-nav [data-set="interface"]').click();
  await page.evaluate(() => { window.same = true; window.__app.state.phase = 'busy'; });
  await pick(page, 'simple').click();
  await expect(page.locator('#toasts')).toContainText('Termine d’abord');
  await expect(pick(page, 'auto').locator('input')).toBeChecked();
  expect(await page.evaluate(() => [window.same, localStorage.getItem('transcripteur.ui')])).toEqual([true, null]);
});

for (const theme of ['dark', 'light']) {
  test(`accessibilité : aucune violation (thème ${theme === 'dark' ? 'sombre' : 'clair'})`, async ({ browser }) => {
    const ctx = await browser.newContext({ ...TABLET, bypassCSP: true });
    await ctx.addInitScript((t) => localStorage.setItem('transcripteur.theme', t), theme);
    const page = await ctx.newPage();
    const check = async (what, root) => {
      await page.addScriptTag({ content: AXE });
      await page.waitForTimeout(600);
      const v = await page.evaluate((r) => window.axe.run(r || document, { resultTypes: ['violations'] }).then((x) => x.violations.map((i) => `${i.id} : ${i.nodes.map((n) => n.target.join(' ')).slice(0, 4).join(' | ')}`)), root);
      expect(v, what).toEqual([]);
    };
    await boot(page);
    await nav(page, 'settings');
    await page.locator('#set-nav [data-set="interface"]').click();
    await check('réglage', '.view-settings');
    await pick(page, 'simple').click();
    await expect(page.locator('#ph')).toBeVisible();
    await ready(page);
    await check('écran simple');
    await page.locator('#ph-me').tap();
    await check('carte sans compte');
    await ctx.close();
  });
}
