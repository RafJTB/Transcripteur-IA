// Page « Nouvelle transcription » sur ordinateur : la scène (onde, orbe) et le dock des réglages, tous automatiques.
import { test, expect, boot, nav, toRecord } from './helpers.js';
import { blockModels } from './cloud-fixtures.js';

const noScroll = (page) => page.locator('section[data-page="record"]').evaluate((v) => v.scrollHeight - v.clientHeight);

test('studio : l’Assistant à droite, un dock d’icônes nommées, les réglages automatiques marqués d’un point vert', async ({ page }) => {
  await blockModels(page);
  await page.setViewportSize({ width: 1869, height: 1083 });
  await boot(page);
  await toRecord(page);
  // L'Assistant reste à droite ; l'analyse audio n'apparaît que dans une réunion ouverte
  await expect(page.locator('#asst-panel')).toBeVisible();
  await expect(page.locator('.panel-audio')).toBeHidden();
  // En-tête de l'Accueil, avec le titre de la page
  await expect(page.locator('[data-page="record"] > .hero')).toHaveCount(1);
  await expect(page.locator('.hero-pt')).toHaveText('Nouvelle transcription');
  // La scène : l'orbe, le chrono, l'onde visible
  await expect(page.locator('#rec-main')).toBeVisible();
  await expect(page.locator('#rec-time')).toHaveText('00:00');
  expect(await page.locator('.rec-wave i').count()).toBeGreaterThan(50);
  expect((await page.locator('.rec-wave').boundingBox()).height).toBeGreaterThan(80);
  // Le dock : chaque icône a un nom
  const dock = page.getByRole('toolbar', { name: 'Source et réglages' });
  for (const name of ['Ma voix', 'Voix + visio', 'Visio seule', 'Importer']) await expect(dock.getByRole('button', { name, exact: true })).toBeVisible();
  for (const name of ['Reconnaître qui parle', 'Seconde écoute', 'Traduire en français']) await expect(dock.getByRole('checkbox', { name })).toBeAttached();
  await expect(dock.getByRole('combobox', { name: 'Langue parlée' })).toBeVisible();
  // Source : un seul bouton enfoncé ; « Voix + visio » propose de garder la vidéo
  const pressed = () => page.locator('.rec-dock [aria-pressed="true"]').evaluateAll((l) => l.map((b) => b.dataset.capture || b.dataset.tab));
  expect(await pressed()).toEqual(['mic']);
  await expect(page.locator('#video-opt')).toBeHidden();
  await dock.getByRole('button', { name: 'Voix + visio' }).click();
  expect(await pressed()).toEqual(['mix']);
  await expect(page.locator('#video-opt')).toBeVisible();
  await expect(page.locator('#rec-state')).toHaveText('Prêt : ta voix + la visio');
  await dock.getByRole('button', { name: 'Ma voix' }).click();
  expect(await pressed()).toEqual(['mic']);
  // Importer : la zone de dépôt à la place de l'orbe, la source n'est plus enfoncée
  await dock.getByRole('button', { name: 'Importer' }).click();
  expect(await pressed()).toEqual(['file']);
  await expect(page.locator('#dropzone')).toBeVisible();
  await expect(page.locator('#rec-main')).toBeHidden();
  await dock.getByRole('button', { name: 'Ma voix' }).click();
  await expect(page.locator('#rec-main')).toBeVisible();
  // Réglages automatiques : point vert (modèle choisi tout seul, langue détectée, son réglé)
  const dot = (sel) => page.locator(sel).evaluate((e) => getComputedStyle(e, '::after').content !== 'none');
  expect(await dot('#model-pick > summary')).toBe(true);
  expect(await dot('#dk-sound > summary')).toBe(true);
  expect(await dot('.dk-lang')).toBe(true);
  await expect(page.locator('#rec-tip')).toContainText('Tout se règle tout seul');
  // Réglages du son : s'ouvrent au-dessus du dock, se ferment en cliquant ailleurs
  await page.locator('#dk-sound > summary').click();
  await expect(page.locator('#dk-sound .dk-sheet')).toBeVisible();
  await expect(page.locator('#toggle-auto')).toBeChecked();
  await expect(page.locator('#acc-sound')).toBeVisible();
  const [sheet, dk] = await Promise.all([page.locator('#dk-sound .dk-sheet').boundingBox(), page.locator('.rec-dock').boundingBox()]);
  expect(sheet.y + sheet.height).toBeLessThanOrEqual(dk.y + 1);
  await page.locator('.hero-pt').click();
  await expect(page.locator('#dk-sound')).not.toHaveAttribute('open', '');
  // Sans réglage automatique, plus de point vert sur le son
  await page.locator('#dk-sound > summary').click();
  await page.locator('#dk-sound .dk-head .switch').click();
  await expect(page.locator('#toggle-auto')).not.toBeChecked();
  expect(await dot('#dk-sound > summary')).toBe(false);
  await page.locator('#dk-sound .dk-head .switch').click();
  await page.locator('.hero-pt').click();
  // IA en ligne : son logo, plus de point vert, l'avertissement remplace « Tout se règle tout seul »
  await page.locator('#model-pick > summary').click();
  await page.locator('#models .eng-row', { hasText: 'Gemini' }).click();
  await expect(page.locator('#model-pick .pk-logo')).toHaveAttribute('src', /gemini\.svg$/);
  expect(await dot('#model-pick > summary')).toBe(false);
  await expect(page.locator('#rec-tip')).toBeHidden();
  await expect(page.locator('.eng-send')).toBeVisible();
  await page.locator('#models .eng-row', { hasText: 'Équilibré' }).click();
  await expect(page.locator('#model-pick .pk-logo')).toHaveAttribute('src', /openai\.svg$/);
  await expect(page.locator('#rec-tip')).toBeVisible();
  // Rien ne dépasse : la page tient dans l'écran
  expect(await noScroll(page)).toBeLessThanOrEqual(0);
});

for (const [w, h] of [[1366, 768], [1280, 720]]) {
  test(`studio ${w}×${h} : dock sur une ligne, onde visible, sans défilement`, async ({ page }) => {
    await blockModels(page);
    await page.setViewportSize({ width: w, height: h });
    await boot(page);
    await nav(page, 'home');
    await toRecord(page);
    await page.locator('[data-capture="mix"]').click(); // (le plus d'icônes : la vidéo s'ajoute)
    const tops = await page.locator('.rec-dock > *:not([hidden])').evaluateAll((l) => l.filter((e) => getComputedStyle(e).display !== 'none').map((e) => Math.round(e.getBoundingClientRect().top + e.getBoundingClientRect().height / 2)));
    expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(2);
    expect((await page.locator('.rec-wave').boundingBox()).height).toBeGreaterThan(60);
    expect(await noScroll(page)).toBeLessThanOrEqual(0);
    expect(await page.locator('section[data-page="record"]').evaluate((v) => v.scrollWidth - v.clientWidth)).toBeLessThanOrEqual(0);
  });
}
