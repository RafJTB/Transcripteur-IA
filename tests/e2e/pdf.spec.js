// Onglet PDF d'une réunion : le PDF fait tout seul, son aperçu, son téléchargement, les autres formats.
import { test, expect, boot, otherFormats, seedMeetings, toDoc } from './helpers.js';

/** Textes affichés par un PDF (chaînes des opérateurs Tj, encodage WinAnsi). */
function pdfTexts(buf) {
  const WIN = { 0x80: '€', 0x85: '…', 0x92: '’', 0x96: '–', 0x97: '—', 0x9C: 'œ' };
  return [...buf.toString('latin1').matchAll(/\(((?:\\.|[^\\)])*)\) Tj/g)].map(([, s]) => s
    .replace(/\\([0-7]{3})|\\(.)/g, (_, o, c) => (o ? String.fromCharCode(parseInt(o, 8)) : c))
    .replace(/[\x80-\x9F]/g, (c) => WIN[c.charCodeAt(0)] ?? c));
}

async function openPdf(page) {
  await boot(page);
  await seedMeetings(page);
  await toDoc(page);
  await page.locator('#step-result .dtabs [data-dtab="pdf"]').click();
  await expect(page.locator('[data-dpanel="pdf"]')).toBeVisible();
}

test('onglet PDF : aperçu des pages, PDF prêt, plus de bouton Exporter en haut', async ({ page }) => {
  await openPdf(page);
  await expect(page.locator('#export-btn')).toHaveCount(0);
  await expect(page.locator('#pdf-state')).toHaveText('PDF prêt · 1 page');
  const pg = page.locator('#pdf-pages .pdf-page svg');
  await expect(pg).toHaveCount(1);
  await expect(pg).toHaveAttribute('aria-label', 'Page 1 sur 1 du PDF');
  const txt = await pg.locator('text').allTextContents();
  for (const s of ['Transcripteur IA', 'Point équipe projet Ledona', 'Participants', 'Raf, Julie, Marc', '7 min', 'TRANSCRIPTION', 'Julie', '01:00', '1 / 1']) expect(txt).toContain(s);
  expect(txt.join(' ')).toContain('on valide le scan 3D intérieur');
  // Page A4 : proportions gardées
  const box = await pg.boundingBox();
  expect(box.height / box.width).toBeCloseTo(841.89 / 595.28, 1);
  // Retour à la transcription : l'aperçu est caché
  await page.locator('#step-result .dtabs [data-dtab="tr"]').click();
  await expect(page.locator('[data-dpanel="pdf"]')).toBeHidden();
});

test('télécharger le PDF : un vrai fichier, le même que l’aperçu, au nom de la réunion', async ({ page }) => {
  await openPdf(page);
  await page.evaluate(() => {
    window.__names = [];
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () { if (this.download) window.__names.push(this.download); return click.call(this); };
  });
  const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('#pdf-dl').click()]);
  const buf = Buffer.concat(await (await dl.createReadStream()).toArray());
  expect(buf.subarray(0, 8).toString('latin1')).toBe('%PDF-1.4');
  expect(buf.subarray(-6).toString('latin1')).toBe('%%EOF\n');
  expect(buf.toString('latin1').match(/\/Type \/Page /g)).toHaveLength(1);
  const shown = pdfTexts(buf);
  const preview = await page.locator('#pdf-pages svg text').allTextContents();
  expect(shown).toEqual(preview);
  expect(shown.join(' ')).toContain('Marc va relancer le BET fluides');
  expect(await page.evaluate(() => window.__names)).toEqual(['Point_équipe_projet_Ledona.pdf']);
  await expect(page.locator('.toast').last()).toContainText('PDF téléchargé');
});

test('le PDF suit la réunion : titre, heures, noms des personnes, réunion longue sur plusieurs pages', async ({ page }) => {
  await openPdf(page);
  const texts = () => page.locator('#pdf-pages svg text').allTextContents();
  // Titre changé dans l'en-tête, onglet PDF affiché
  await page.locator('#result-title').fill('Synthèse Ledona');
  await expect.poll(texts).toContain('Synthèse Ledona');
  // Heures retirées (menu « … »)
  await page.locator('#doc-more > summary').click();
  await page.locator('#toggle-ts + .track').click();
  await expect.poll(async () => (await texts()).includes('01:00')).toBe(false);
  await page.locator('#toggle-ts + .track').click();
  await page.keyboard.press('Escape');
  // Nom d'une personne corrigé dans l'onglet Analyse audio : le PDF le reprend
  await page.locator('#step-result .dtabs [data-dtab="audio"]').click();
  await page.locator('#spk-list input.spk-name').nth(1).fill('Julie Martin');
  await page.locator('#spk-list input.spk-name').nth(1).press('Enter');
  await page.locator('#step-result .dtabs [data-dtab="pdf"]').click();
  await expect.poll(texts).toContain('Julie Martin');
  // Une autre réunion, très longue, ouverte alors que l'onglet PDF est affiché : plusieurs pages, numérotées
  await page.evaluate(async () => {
    const d = await window.__app.History.get('d2');
    d.segments = Array.from({ length: 160 }, (_, i) => ({ text: `Point ${i} : on vérifie les réservations dans les voiles avant la revue de synthèse.`, start: i * 20, end: i * 20 + 15, spk: i % 2 }));
    await window.__app.History.put(d);
    await window.__app.showDoc(d);
  });
  await expect(page.locator('[data-dpanel="pdf"]')).toBeVisible();
  const n = await page.locator('#pdf-pages .pdf-page').count();
  expect(n).toBeGreaterThan(2);
  await expect(page.locator('#pdf-state')).toHaveText(`PDF prêt · ${n} pages`);
  expect(await page.locator('#pdf-pages .pdf-page').last().locator('text').allTextContents()).toContain(`${n} / ${n}`);
  // Chaque page garde sa hauteur entière (A4) et aucune ne passe sur une autre
  const boxes = await page.locator('#pdf-pages .pdf-page').evaluateAll((els) => els.map((e) => {
    const r = e.getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height };
  }));
  for (const b of boxes) expect(b.h / b.w).toBeCloseTo(841.89 / 595.28, 1);
  const overlap = (a, b) => a.x < b.x + b.w - 1 && b.x < a.x + a.w - 1 && a.y < b.y + b.h - 1 && b.y < a.y + a.h - 1;
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect(overlap(boxes[i], boxes[j]), `pages ${i + 1} et ${j + 1}`).toBe(false);
});

test('autre alphabet : le PDF le signale ; Autres formats se referme après un choix', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await boot(page);
  await seedMeetings(page);
  await page.evaluate(async () => {
    const d = await window.__app.History.get('d1');
    d.segments[0].text = 'Réunion à Tokyo (東京).';
    await window.__app.History.put(d);
  });
  await toDoc(page);
  await otherFormats(page);
  await expect(page.locator('#pdf-state')).toContainText('2 caractères d’un autre alphabet remplacés par « ? »');
  await page.locator('#btn-copy').click();
  await expect(page.locator('#pdf-more .menu-list')).toBeHidden();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('東京');
});

test('téléphone : « PDF prêt · 1 page » sur une seule ligne, le bouton Télécharger en dessous, sur toute la largeur', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openPdf(page);
  const st = page.locator('#pdf-state');
  await expect(st).toHaveText('PDF prêt · 1 page');
  const lineH = parseFloat(await st.evaluate((e) => getComputedStyle(e).lineHeight)) || 20;
  expect((await st.boundingBox()).height).toBeLessThan(lineH * 1.6); // une seule ligne, pas un mot par ligne
  const [s, more, dl, bar] = await Promise.all(['#pdf-state', '#pdf-more > summary', '.btn.pdf-dl', '.pdf-bar'].map((q) => page.locator(q).boundingBox()));
  expect(s.x + s.width).toBeLessThanOrEqual(more.x); // « Autres formats » à côté, sans chevauchement
  expect(dl.y).toBeGreaterThanOrEqual(more.y + more.height); // le bouton passe dessous
  expect(dl.width).toBeGreaterThan(bar.width - 2);
});
