// Page Analyses : duel entre deux IA.
import { test, expect, boot, nav } from './helpers.js';

const score = (page) => page.locator('#duel .duel-score b');
const names = (page) => page.locator('#duel .duel-side > b');
const pick = (page, name) => page.locator('#duel-pick button', { hasText: name }).click();

test('duel des IA : choisir un côté, changer d’IA, ouvrir un test', async ({ page }) => {
  await boot(page);
  await nav(page, 'analytics');
  await expect(page.locator('.hero-ps')).toHaveText('La fiabilité de chaque IA, test par test.');
  await expect(names(page)).toHaveText(['Précision max', 'Whisper Turbo']);
  await expect(score(page)).toHaveText(['3', '0']);
  await expect(page.locator('#duel [data-test="name"]')).toContainText('à égalité');

  // À droite d'abord, puis à gauche ; une IA déjà en face échange sa place
  await pick(page, 'Whisper Base');
  await expect(names(page)).toHaveText(['Précision max', 'Whisper Base']);
  await expect(score(page)).toHaveText(['4', '0']);
  await expect(page.locator('#duel [data-test="far"] .duel-v')).toHaveText(['85,8 %', '28,4 %']);
  await page.locator('#duel [data-side="0"]').click();
  await expect(page.locator('#duel-tip')).toHaveText('Touche une IA pour la mettre à la place de Précision max.');
  await pick(page, 'Whisper Base');
  await expect(names(page)).toHaveText(['Whisper Base', 'Précision max']);
  await expect(score(page)).toHaveText(['0', '4']);
  await expect(page.locator('#duel-say')).toHaveText('Whisper Base gagne 0 test, Précision max 4 tests.');

  // La longueur des barres suit le chiffre
  const shown = () => page.locator('#duel [data-test="far"] .duel-bar').evaluateAll((l) => l.map((b) => { const r = b.getBoundingClientRect(), i = b.firstChild.getBoundingClientRect(); return Math.round((100 * (Math.min(r.right, i.right) - Math.max(r.left, i.left))) / r.width); }));
  await expect.poll(shown).toEqual([28, 86]);

  // Un test, au clavier : ce qui a été mesuré
  await page.locator('#duel [data-test="far"] .duel-row').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#duel-m-far')).toBeVisible();
  await expect(page.locator('#duel-m-far')).toContainText('Écart : 57,4 points.');
  await page.locator('#duel [data-test="mute"] .duel-row').click();
  await expect(page.locator('#duel-m-far')).toBeHidden();
  await expect(page.locator('#duel-m-mute')).toContainText('personne ne parle');

  await expect(page.locator('#duel-pick button', { hasText: 'Voxtral' })).toBeDisabled();
  await expect(page.locator('#duel-web li')).toHaveCount(6);
});

test('duel des IA : rien ne dépasse, du téléphone au grand écran', async ({ page }) => {
  await boot(page);
  await nav(page, 'analytics');
  for (const [width, height] of [[360, 740], [768, 1024], [1100, 800], [1500, 950]]) {
    await page.setViewportSize({ width, height });
    const out = await page.evaluate(() => [...document.querySelectorAll('.view[data-page="analytics"] :is(.duel, .duel *, .duel-pick button, .duel-pick b, .duel-pick small, .duel-web li, .duel-src)')]
      .filter((el) => el.checkVisibility() && !el.closest('.duel-bar') && !el.matches('.sr-only, .duel-logo') && (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== 'inline' || el.getBoundingClientRect().right > innerWidth + 1))
      .map((el) => `${el.className || el.tagName} ${el.textContent.slice(0, 30)}`));
    expect(out, `${width} px`).toEqual([]);
  }
});
