// Mode focus : dès que l'enregistrement démarre, l'appli est floutée et assombrie, seule la transcription
// en direct reste, en grand. Faux micro de Chromium ; le téléchargement des modèles est bloqué.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { test, expect, boot } from './helpers.js';

const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
test.use({
  launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
  permissions: ['microphone'],
  bypassCSP: true, // (le navigateur de test seulement : pour injecter axe)
});

const recState = (page) => page.evaluate(() => window.__app.recorderState());
/** Phrases dites (comme si le modèle les avait reconnues), puis rendu du direct. */
const say = (page, texts, tentative = '') => page.evaluate(async ([texts, tentative]) => {
  const l = window.__app.state.live;
  l.committed.push(...texts.map((text, i) => ({ text, start: i * 3, end: i * 3 + 2.5 })));
  l.tentative = tentative ? [{ text: tentative, start: 99, end: 100 }] : [];
  (await import('/js/ui/recording.js')).renderLive();
}, [texts, tentative]);

async function start(page, theme = 'dark') {
  await page.addInitScript((t) => { localStorage.setItem('transcripteur.auto', '0'); localStorage.setItem('transcripteur.capture', 'mic'); localStorage.setItem('transcripteur.theme', t); }, theme);
  await page.route(/huggingface\.co|hf\.co/, (r) => r.abort());
  await page.setViewportSize({ width: 1600, height: 1000 });
  await boot(page);
  await page.locator('#nav-rec').click();
  await page.locator('#rec-main').click();
  await expect.poll(() => recState(page)).toBe('recording');
  await expect(page.locator('#focus')).toBeVisible();
}

test('mode focus : l’appli floutée, la transcription en grand ; Pause, Réduire (Échap), plein écran, Arrêter', async ({ page }) => {
  await start(page);
  // L'appli est floutée et assombrie derrière, et ne se laisse plus atteindre (clavier et souris)
  await expect(page.locator('body')).toHaveClass(/focus-on/);
  expect(await page.locator('#focus').evaluate((f) => getComputedStyle(f).backdropFilter)).toContain('blur');
  expect(await page.locator('.app').evaluate((a) => a.inert)).toBe(true);
  const box = await page.locator('#focus').boundingBox();
  expect(box).toEqual({ x: 0, y: 0, width: 1600, height: 1000 });
  await expect(page.locator('#focus')).toBeFocused();
  // Chrono, puis le texte dit : le plus récent en bas, la phrase en cours plus pâle
  await expect(page.locator('#fx-time')).not.toHaveText('00:00', { timeout: 5000 });
  await expect(page.locator('#fx-text .fx-empty')).toBeVisible();
  await say(page, ['Bonjour à tous, on commence.', 'Premier point : le planning du lot gros œuvre.'], 'On valide la date de');
  await expect(page.locator('#fx-text p')).toHaveText(['Bonjour à tous, on commence.', 'Premier point : le planning du lot gros œuvre.', 'On valide la date de']);
  await expect(page.locator('#fx-text p.fx-tent')).toHaveCount(1);
  const fs = await page.locator('#fx-text p').first().evaluate((p) => parseFloat(getComputedStyle(p).fontSize));
  expect(fs).toBeGreaterThanOrEqual(30);
  // Le même texte est aussi dans la réunion, derrière
  await expect(page.locator('#transcript')).toContainText('Premier point');
  // Les notifications passent en haut : elles ne cachent pas Pause / Arrêter
  await page.evaluate(async () => (await import('/js/ui/core.js')).toast('Essai de notification', 'info', 8000));
  const toast = page.locator('.toast', { hasText: 'Essai de notification' });
  await expect(toast).toBeVisible();
  expect((await toast.boundingBox()).y + (await toast.boundingBox()).height).toBeLessThan((await page.locator('.fx-bar').boundingBox()).y - 200);
  // Pause / Reprendre
  await page.locator('#fx-pause').click();
  await expect.poll(() => recState(page)).toBe('paused');
  await expect(page.locator('#fx-state')).toHaveText('En pause');
  await expect(page.locator('#fx-pause')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#fx-pause').click();
  await expect.poll(() => recState(page)).toBe('recording');
  await expect(page.locator('#fx-state')).toHaveText('En direct');
  // Échap : l'appli revient, l'enregistrement continue ; le bouton plein écran le rouvre
  await page.keyboard.press('Escape');
  await expect(page.locator('#focus')).toBeHidden();
  expect(await page.locator('.app').evaluate((a) => a.inert)).toBe(false);
  expect(await recState(page)).toBe('recording');
  await expect(page.locator('#rb-focus')).toBeVisible();
  await expect(page.locator('#rb-focus')).toBeFocused();
  await say(page, ['Deuxième point : la grue.']);
  await page.locator('#rb-focus').click();
  await expect(page.locator('#focus')).toBeVisible();
  await expect(page.locator('#fx-text p').last()).toHaveText('Deuxième point : la grue.');
  await expect(page.locator('#rb-focus')).toBeHidden();
  // Réduire (bouton), puis rouvrir
  await page.locator('#fx-min').click();
  await expect(page.locator('#focus')).toBeHidden();
  await page.locator('#rb-focus').click();
  // Arrêter : le mode focus se ferme, on retrouve la réunion
  await page.locator('#fx-stop').click();
  await expect.poll(() => recState(page), { timeout: 15_000 }).toBe('idle');
  await expect(page.locator('#focus')).toBeHidden();
  await expect(page.locator('body')).not.toHaveClass(/focus-on/);
  expect(await page.locator('.app').evaluate((a) => a.inert)).toBe(false);
  await expect(page.locator('#rb-focus')).toBeHidden();
});

for (const theme of ['dark', 'light']) {
  test(`mode focus : aucune violation d’accessibilité (thème ${theme === 'dark' ? 'sombre' : 'clair'})`, async ({ page }) => {
    await start(page, theme);
    await say(page, ['Bonjour à tous, on commence.', 'Premier point : le planning.', 'Deuxième point : la grue.'], 'On valide');
    await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))));
    await page.waitForTimeout(400);
    await page.evaluate((s) => { if (!window.axe) (0, eval)(s); }, AXE);
    const v = await page.evaluate(async () => (await window.axe.run('#focus', { runOnly: ['wcag2a', 'wcag2aa', 'best-practice'], resultTypes: ['violations'] }))
      .violations.map((x) => `${x.id} (${x.nodes.length}) : ${x.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`));
    expect(v).toEqual([]);
    await page.locator('#fx-stop').click();
    await expect.poll(() => recState(page), { timeout: 15_000 }).toBe('idle');
  });
}
