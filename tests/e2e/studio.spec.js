// Page « Nouvelle transcription » sur ordinateur : la scène (bouton blanc, aura, chrono en verre) et le dock des réglages, tous automatiques.
import { test, expect, boot, nav, toRecord, seedMeetings } from './helpers.js';
import { blockModels } from './cloud-fixtures.js';

// Faux micro de Chromium (un bip), pour voir le bouton et l'aura pendant l'enregistrement
test.use({ launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] } });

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
  // La scène : le bouton, l'aura derrière lui, le chrono ; plus d'onde multicolore
  await expect(page.locator('#rec-main')).toBeVisible();
  await expect(page.locator('#rec-time')).toHaveText('00:00');
  await expect(page.locator('.rec-wave')).toHaveCount(0);
  expect((await page.locator('.rec-aura').boundingBox()).height).toBeGreaterThan(250);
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
  test(`studio ${w}×${h} : dock sur une ligne, aura visible, sans défilement`, async ({ page }) => {
    await blockModels(page);
    await page.setViewportSize({ width: w, height: h });
    await boot(page);
    await nav(page, 'home');
    await toRecord(page);
    await page.locator('[data-capture="mix"]').click(); // (le plus d'icônes : la vidéo s'ajoute)
    const tops = await page.locator('.rec-dock > *:not([hidden])').evaluateAll((l) => l.filter((e) => getComputedStyle(e).display !== 'none').map((e) => Math.round(e.getBoundingClientRect().top + e.getBoundingClientRect().height / 2)));
    expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(2);
    expect((await page.locator('.rec-aura').boundingBox()).height).toBeGreaterThan(200);
    expect(await noScroll(page)).toBeLessThanOrEqual(0);
    expect(await page.locator('section[data-page="record"]').evaluate((v) => v.scrollWidth - v.clientWidth)).toBeLessThanOrEqual(0);
  });
}

test('studio : bouton blanc (micro, puis carré d’arrêt), aura qui suit la voix, chrono Sora dans un bloc de verre', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1869, height: 1083 }, permissions: ['microphone'] });
  const page = await ctx.newPage();
  await blockModels(page);
  await page.addInitScript(() => { localStorage.setItem('transcripteur.auto', '0'); localStorage.setItem('transcripteur.capture', 'mic'); });
  await boot(page);
  await toRecord(page);
  const orb = page.locator('#rec-main');
  const op = (sel) => page.locator(sel).evaluate((e) => Number(getComputedStyle(e).opacity));
  // Au repos : un disque blanc avec un micro, sans rouge
  expect(await orb.evaluate((b) => getComputedStyle(b).backgroundColor)).toMatch(/rgba?\(255, 255, 255/);
  await expect.poll(() => op('#rec-main .orb-mic')).toBe(1);
  expect(await op('#rec-main .orb-stop')).toBe(0);
  // L'aura tourne doucement (sauf mouvements réduits)
  expect(await page.locator('.rec-aura').evaluate((a) => getComputedStyle(a).animationName)).toBe('rec-aura');
  // Le chrono : police Sora (fichier du site), chiffres de même largeur, dans un bloc de verre
  const time = page.locator('#rec-time');
  expect(await page.evaluate(async () => (await document.fonts.load("300 60px 'Sora'")).length)).toBe(1);
  expect(await time.evaluate((t) => getComputedStyle(t).fontFamily)).toMatch(/^"?Sora/);
  expect(await time.evaluate((t) => getComputedStyle(t).fontVariantNumeric)).toBe('tabular-nums');
  expect(await time.evaluate((t) => getComputedStyle(t).backdropFilter)).toContain('blur');
  const tb = await time.boundingBox(), ob = await orb.boundingBox();
  expect(tb.y).toBeGreaterThan(ob.y + ob.height); // sous le bouton
  expect(Math.abs(tb.x + tb.width / 2 - (ob.x + ob.width / 2))).toBeLessThan(2); // centré
  // Le bas du studio au niveau du menu et de l'Assistant
  const bottom = (sel) => page.locator(sel).evaluate((e) => e.getBoundingClientRect().bottom);
  const side = await bottom('.sidebar');
  expect(Math.abs(await bottom('.rec-studio') - side)).toBeLessThanOrEqual(1);
  expect(Math.abs(await bottom('aside.panel') - side)).toBeLessThanOrEqual(1);
  // Pendant l'enregistrement (sans direct : la page reste affichée) : le micro devient un carré d'arrêt, l'aura grossit avec la voix
  await page.evaluate(() => { window.__app.state.caps = null; });
  await orb.click();
  await expect.poll(() => page.evaluate(() => window.__app.recorderState())).toBe('recording');
  await expect(orb).toHaveAttribute('aria-label', 'Arrêter l’enregistrement');
  await expect.poll(() => op('#rec-main .orb-stop')).toBe(1);
  expect(await op('#rec-main .orb-mic')).toBe(0);
  await expect.poll(() => page.locator('#rec-hero').evaluate((h) => Number(h.style.getPropertyValue('--lvl')))).toBeGreaterThan(0); // (faux micro : un bip)
  await expect.poll(() => page.locator('.rec-aura').evaluate((a) => Number(getComputedStyle(a).scale))).toBeGreaterThan(1);
  await ctx.close();
});

test('studio : aura immobile si les mouvements sont réduits', async ({ page }) => {
  await blockModels(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1600, height: 1000 });
  await boot(page);
  await toRecord(page);
  expect(await page.locator('.rec-aura').evaluate((a) => getComputedStyle(a).animationName)).toBe('none');
});

test('ordinateur : les grands blocs descendent au niveau du menu et de l’Assistant (Modèles, Suivi des actions, Mes projets)', async ({ page }) => {
  await blockModels(page);
  await page.setViewportSize({ width: 1869, height: 1083 });
  await boot(page);
  await seedMeetings(page);
  await page.reload();
  const bottom = (sel) => page.locator(sel).evaluate((e) => e.getBoundingClientRect().bottom);
  for (const [name, sel] of [['models', '.models-page'], ['actions', '.ab-glass'], ['projects', '#step-history > .proj-layout']]) {
    await nav(page, name);
    await expect(page.locator(sel)).toBeVisible();
    const side = await bottom('.sidebar');
    // (les blocs arrivent en montant : on attend la fin de leur entrée)
    await expect.poll(async () => Math.abs(await bottom(sel) - side), { message: name }).toBeLessThanOrEqual(1);
    expect(Math.abs(await bottom('aside.panel') - side), name).toBeLessThanOrEqual(1);
  }
});
