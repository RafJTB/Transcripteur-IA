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

test('colonne étroite (petit écran, Assistant agrandi) : les onglets tiennent sur une ligne, rien de coupé ; l’onglet ouvert garde son nom', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openLedona(page);
  const tabs = page.locator('#step-result .dtabs [role="tab"]');
  // Mesures : la barre, chaque onglet, et ce qu'il y a à leur droite (dossier, recherche, menu « … »)
  const layout = () => page.evaluate(() => {
    const bar = document.querySelector('#step-result .doc-tabs').getBoundingClientRect();
    const box = (e) => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width }; };
    const items = [...document.querySelectorAll('#step-result .doc-tabs > *')].filter((e) => e.offsetWidth > 0).map(box);
    const tabs = [...document.querySelectorAll('#step-result .dtabs [role="tab"]')].map((b) => ({ ...box(b), fs: parseFloat(getComputedStyle(b).fontSize), on: b.getAttribute('aria-selected') === 'true' }));
    return { bar: box(document.querySelector('#step-result .doc-tabs')), items, tabs, scrolls: document.querySelector('#step-result .dtabs').scrollWidth > document.querySelector('#step-result .dtabs').clientWidth + 1 };
  });
  for (const t of ['tr', 'pdf']) {
    await page.locator(`#step-result [data-dtab="${t}"]`).click();
    await expect(page.locator(`[data-dpanel="${t}"]`)).toBeVisible();
    const { bar, items, tabs: ts, scrolls } = await layout();
    expect(scrolls).toBe(false);
    for (const e of [...items, ...ts]) { expect(e.l).toBeGreaterThanOrEqual(bar.l - 1); expect(e.r).toBeLessThanOrEqual(bar.r + 1); }
    // Une seule ligne
    expect(Math.max(...ts.map((e) => e.t)) - Math.min(...ts.map((e) => e.t))).toBeLessThan(2);
    // L'onglet ouvert montre son nom ; les autres, leur icône (le nom reste dans l'info-bulle)
    for (const e of ts) expect(e.fs > 0).toBe(e.on);
  }
  await expect(page.locator('#step-result [data-dtab="pdf"]')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#step-result [data-dtab="audio"]')).toHaveAttribute('title', 'Analyse audio');
  await expect(page.locator('#step-result [data-dtab="audio"] svg')).toBeVisible();
  // Les noms restent lus par les lecteurs d'écran
  await expect(tabs).toHaveText(['Transcription', 'Analyse audio', 'Traduction', 'PDF']);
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
  // Les bulles de l'accueil posent leur question sur cette réunion
  const bubbles = page.locator('#chat .ao-sat[data-q]');
  await expect(bubbles).toHaveCount(5);
  await expect(page.locator('#chat .ao-sat[data-on-doc="d1"]')).toHaveCount(5);
  await expect(bubbles.first()).toHaveAttribute('data-q', /décisions ont été prises/);
  // Pas retenue : ailleurs (ou après un rechargement), l'Assistant répond de nouveau sur toutes les réunions
  expect(await page.evaluate(() => localStorage.getItem('assistant.scope') || '')).not.toContain('d1');
  await page.locator('.nav [data-nav="projects"]').click();
  await expect(page.locator('#asst-scope')).toContainText('Toutes les réunions');
  await expect(page.locator('#chat .ao-sat[data-on-doc]')).toHaveCount(0);
  await expect(bubbles.first()).toHaveAttribute('data-q', /cette semaine/);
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
