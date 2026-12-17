// Une réunion ouverte : en-tête, conversation, onglets, export.
import { test, expect, boot, otherFormats, seedMeetings } from './helpers.js';

async function openLedona(page) {
  await boot(page);
  await seedMeetings(page);
  await page.evaluate(() => window.__app.History.get('d1').then((d) => window.__app.showDoc(d)));
  await expect(page.locator('body')).toHaveAttribute('data-page', 'doc');
}

test('transcription affichée avec les intervenants', async ({ page }) => {
  await openLedona(page);
  await expect(page.locator('[data-dpanel="tr"]')).toContainText('scan 3D intérieur');
  await expect(page.locator('[data-dpanel="tr"]')).toContainText('Julie');
});

test('onglets Transcription, Analyse audio, Traduction, PDF (sans Analyse, Actions ni Résumé)', async ({ page }) => {
  await openLedona(page);
  await expect(page.locator('#step-result .dtabs [role="tab"]')).toHaveText(['Transcription', 'Analyse audio', 'Traduction', 'PDF']);
  for (const t of ['audio', 'translation', 'pdf', 'tr']) {
    await page.locator(`[data-dtab="${t}"]`).click();
    await expect(page.locator(`[data-dpanel="${t}"]`)).toBeVisible();
  }
  await expect(page.locator('#actions, #analysis, #summary-text')).toHaveCount(0);
});

test('conversation : pastille avec l’initiale, nom et heure à chaque prise de parole', async ({ page }) => {
  await openLedona(page);
  const first = page.locator('#transcript .segment.spk-start').first();
  await expect(first.locator('.spk')).toHaveAttribute('data-ini', 'R');
  await expect(first.locator('.who')).toHaveText('Raf');
  await expect(first.locator('.ts')).toBeVisible();
  const bubble = await first.locator('.txt').evaluate((e) => parseFloat(getComputedStyle(e).borderTopRightRadius));
  expect(bubble).toBeGreaterThan(12);
  // Horodatages masqués (menu « … ») : les bulles gardent leur place à côté de la pastille
  await page.locator('#doc-more > summary').click();
  await page.locator('#toggle-ts + .track').click();
  await expect(page.locator('#transcript')).toHaveAttribute('data-ts', 'off');
  await expect(first.locator('.ts')).toBeHidden();
  const [av, txt] = await Promise.all([first.locator('.spk').boundingBox(), first.locator('.txt').boundingBox()]);
  expect(txt.x).toBeGreaterThan(av.x + av.width);
  // Un clic ailleurs referme le menu
  await page.locator('#transcript').click({ position: { x: 5, y: 5 } });
  await expect(page.locator('#doc-more')).not.toHaveAttribute('open', '');
});

test('en-tête : titre modifiable de la réunion et ligne d’infos', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 950 });
  await openLedona(page);
  const hero = page.locator('#step-result > .hero');
  await expect(hero.locator('#result-title')).toHaveValue('Point équipe projet Ledona');
  // (le titre de la page, caché à l'écran par le champ, reste lu par les lecteurs d'écran)
  await expect(hero.locator('.hero-pt')).toHaveText('Point équipe projet Ledona');
  expect((await hero.locator('.hero-pt').boundingBox()).width).toBeLessThanOrEqual(1);
  await expect(hero.locator('.hero-ps')).toHaveText(/^Hier à \d\d:\d\d · 7 min · Raf, Julie et Marc$/);
  await hero.locator('#result-title').fill('Point Ledona du lundi');
  await expect.poll(() => page.evaluate(() => window.__app.History.get('d1').then((d) => d.title))).toBe('Point Ledona du lundi');
  await expect(hero.locator('.hero-pt')).toHaveText('Point Ledona du lundi');
  // Ailleurs, l'en-tête reprend son titre et le champ retourne dans la page de la réunion
  await page.locator('.nav [data-nav="projects"]').click();
  await expect(page.locator('.hero .hero-pt')).toBeVisible();
  await expect(page.locator('.hero #result-title')).toHaveCount(0);
});

test('onglet Analyse audio : infos, qualité, intervenants et frise « qui parle quand »', async ({ page }) => {
  await openLedona(page);
  await page.locator('[data-dtab="audio"]').click();
  await expect(page.locator('#result-meta')).toContainText('mots');
  await expect(page.locator('#q-val')).toHaveText(/\d+ %/);
  await expect(page.locator('#spk-list input.spk-name')).toHaveCount(3);
  await expect(page.locator('#spk-list input.spk-name').nth(1)).toHaveValue('Julie');
  const rows = page.locator('#tl-rows .tl-row');
  await expect(rows).toHaveCount(3);
  await expect(rows.first().locator('.tl-name')).toHaveText('Raf');
  expect(await rows.first().locator('.tl-bar i').count()).toBeGreaterThan(0);
  // Une seule personne : pas de frise
  await page.evaluate(() => window.__app.History.get('d2').then((d) => window.__app.showDoc({ ...d, id: 'solo', segments: d.segments.map((s) => ({ ...s, spk: 0 })), speakers: [{ name: 'Marc' }] })));
  await page.locator('[data-dtab="audio"]').click();
  await expect(page.locator('#spk-timeline')).toBeHidden();
});

test('Assistant à droite : il parle de la réunion ouverte, puis revient à sa portée d’avant', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 950 });
  await openLedona(page);
  await expect(page.locator('#asst-panel')).toBeVisible();
  await expect(page.locator('#asst-scope')).toContainText('Point équipe projet Ledona');
  await expect(page.locator('#chat .chat-sugg button')).toHaveText([/Résume cette réunion/, /Décisions prises/, /Qui fait quoi/]);
  // Pas retenue : ailleurs (ou après un rechargement), l'Assistant répond de nouveau sur toutes les réunions
  expect(await page.evaluate(() => localStorage.getItem('assistant.scope') || '')).not.toContain('d1');
  await page.locator('.nav [data-nav="projects"]').click();
  await expect(page.locator('#asst-scope')).toContainText('Toutes les réunions');
  await expect(page.locator('#chat .chat-sugg button').first()).toHaveText(/Décisions de la semaine/);
});

test('export texte et sous-titres', async ({ page }) => {
  await openLedona(page);
  // Nom de fichier lu sur le lien (Chromium sans interface remplace les noms accentués par « download »)
  await page.evaluate(() => {
    window.__names = [];
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () { if (this.download) window.__names.push(this.download); return click.call(this); };
  });
  for (const [fmt, re] of [['txt', /scan 3D intérieur/], ['srt', /00:01:00,000 --> /]]) {
    await otherFormats(page);
    const [dl] = await Promise.all([page.waitForEvent('download'), page.locator(`[data-export="${fmt}"]`).click()]);
    const txt = await (await dl.createReadStream()).toArray().then((c) => Buffer.concat(c).toString('utf8'));
    expect(txt).toMatch(re);
  }
  expect(await page.evaluate(() => window.__names)).toEqual(['Point_équipe_projet_Ledona.txt', 'Point_équipe_projet_Ledona.srt']);
});
