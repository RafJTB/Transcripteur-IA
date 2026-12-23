// Assistant agrandi : bouton de son en-tête, poignée de largeur, choix gardé ; ordinateur et tablette en paysage.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test, expect, boot, nav, seedMeetings } from './helpers.js';

// Largeurs de mise en page (sans l'étirement passager de l'animation)
const sizes = (page) => page.evaluate(() => ({
  panel: document.querySelector('.panel').offsetWidth,
  page: document.querySelector('.views').offsetWidth,
  wide: document.documentElement.classList.contains('asst-wide'),
}));
const panelW = async (page) => (await sizes(page)).panel;
async function ask(page, q) {
  const n = await page.locator('#chat .msg.bot').count();
  await page.fill('#chat-input', q);
  await page.press('#chat-input', 'Enter');
  await expect(page.locator('#chat .msg.bot')).toHaveCount(n + 1);
  await expect(page.locator('#chat-form')).not.toHaveClass(/busy/);
}
/** Le filament du logo arrive sur le bord gauche de l'Assistant (à 2 px près). */
const linkedToCard = (page) => page.evaluate(() => {
  const d = document.querySelector('.logo-link .ll-dst').getBoundingClientRect(), c = document.querySelector('.pcard.assistant').getBoundingClientRect();
  return Math.abs(d.left + d.width / 2 - c.left) <= 2;
});

test('agrandir l’Assistant : sa colonne s’élargit à côté de la page ; gardé au rechargement et sur toutes les pages (réunion comprise) ; réduire', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('assistant.engine', 'search'));
  await page.setViewportSize({ width: 1869, height: 1000 });
  await boot(page);
  await seedMeetings(page);
  await page.reload();
  await page.waitForFunction(() => window.__appBoot && window.__app);
  await ask(page, 'Quelles décisions cette semaine ?');
  const grow = page.locator('#asst-grow'), grip = page.locator('#asst-grip');
  await expect(grow).toHaveAttribute('aria-label', 'Agrandir l’Assistant');
  await expect(grip).toBeHidden();
  expect(await sizes(page)).toEqual({ panel: 360, page: 1175, wide: false });
  await grow.click();
  // 720 px par défaut ; la page reste à côté, plus étroite
  await expect.poll(() => sizes(page)).toEqual({ panel: 720, page: 815, wide: true });
  await expect(grow).toHaveAttribute('aria-label', 'Réduire l’Assistant');
  await expect(grip).toBeVisible();
  await expect(grip).toHaveAttribute('aria-valuenow', '720');
  // Le filament du logo se recale sur la nouvelle place de l'Assistant, et reste visible
  await expect.poll(() => linkedToCard(page)).toBe(true);
  await expect(page.locator('.logo-link')).toHaveCSS('opacity', '1');
  // Gardé au rechargement (posé avant le premier affichage : pas de saut)
  await page.reload();
  expect(await page.evaluate(() => document.documentElement.classList.contains('asst-wide'))).toBe(true);
  await page.waitForFunction(() => window.__appBoot && window.__app);
  await expect(grow).toHaveAttribute('aria-label', 'Réduire l’Assistant');
  expect(await panelW(page)).toBe(720);
  // Partout où l'Assistant est à côté de la page…
  await nav(page, 'actions');
  expect(await panelW(page)).toBe(720);
  // … y compris sur une réunion ouverte et sur Nouvelle transcription (l'Assistant est à côté d'elles aussi)
  await page.evaluate(() => window.__app.History.get('d1').then((d) => window.__app.showDoc(d)));
  await expect(page.locator('body')).toHaveAttribute('data-page', 'doc');
  expect(await sizes(page)).toEqual({ panel: 720, page: 815, wide: true });
  await expect(grip).toBeVisible();
  await page.locator('#nav-rec').click();
  await expect(page.locator('body')).toHaveAttribute('data-page', 'record');
  expect(await sizes(page)).toEqual({ panel: 720, page: 815, wide: true });
  await expect(grip).toBeVisible();
  await nav(page, 'home');
  expect(await panelW(page)).toBe(720);
  await grow.click();
  await expect.poll(() => sizes(page)).toEqual({ panel: 360, page: 1175, wide: false });
  await expect(grow).toHaveAttribute('aria-label', 'Agrandir l’Assistant');
  await expect(grip).toBeHidden();
  expect(await page.evaluate(() => localStorage.getItem('transcripteur.asst.wide'))).toBe('0');
});

test('poignée : glisser règle la largeur (gardée), double-clic la remet par défaut, clavier ; ramenée à droite, l’Assistant reprend sa taille', async ({ page }) => {
  await page.setViewportSize({ width: 1869, height: 1000 });
  await boot(page);
  await page.locator('#asst-grow').click();
  await expect.poll(() => panelW(page)).toBe(720);
  const grip = page.locator('#asst-grip');
  const drag = async (dx) => {
    const g = await grip.boundingBox();
    await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
    await page.mouse.down();
    await page.mouse.move(g.x + g.width / 2 + dx, g.y + g.height / 2, { steps: 8 });
    await page.mouse.up();
  };
  await drag(-100);
  await expect.poll(() => panelW(page)).toBe(820);
  expect(await page.evaluate(() => localStorage.getItem('transcripteur.asst.w'))).toBe('820');
  await expect(grip).toHaveAttribute('aria-valuenow', '820');
  // Pas plus large que ce qui laisse 600 px à la page
  await drag(-1000);
  await expect.poll(() => sizes(page)).toMatchObject({ page: 600 });
  // Gardée au rechargement
  const wMax = await panelW(page);
  await page.reload();
  await page.waitForFunction(() => window.__appBoot && window.__app);
  expect(await panelW(page)).toBe(wMax);
  // Double-clic : largeur par défaut
  await grip.dblclick();
  await expect.poll(() => panelW(page)).toBe(720);
  expect(await page.evaluate(() => localStorage.getItem('transcripteur.asst.w'))).toBeNull();
  // Clavier : flèches (pas de 32 px), Début / Fin, Entrée (par défaut)
  await grip.focus();
  await page.keyboard.press('ArrowLeft');
  await expect.poll(() => panelW(page)).toBe(752);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => panelW(page)).toBe(688);
  await page.keyboard.press('Home');
  await expect.poll(() => panelW(page)).toBe(360);
  await page.keyboard.press('End');
  await expect.poll(() => panelW(page)).toBe(wMax);
  await expect(grip).toHaveAttribute('aria-valuemax', String(wMax));
  await page.keyboard.press('Enter');
  await expect.poll(() => panelW(page)).toBe(720);
  // Ramenée tout à droite : l'Assistant reprend sa taille normale (et la prochaine fois, 720 px)
  await drag(500);
  await expect.poll(() => sizes(page)).toMatchObject({ panel: 360, wide: false });
  await expect(grip).toBeHidden();
  await page.locator('#asst-grow').click();
  await expect.poll(() => panelW(page)).toBe(720);
});

test('agrandir : animation seulement des transformations ; mouvements réduits : aucune', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await boot(page);
  // (celles de l'agrandissement : 320 ms ; l'aura de l'Assistant a les siennes, en continu)
  const anims = () => page.evaluate(() => [document.querySelector('.panel'), ...document.querySelectorAll('.pcard.assistant > *')]
    .flatMap((e) => e.getAnimations()).filter((a) => a.effect.getTiming().duration === 320).map((a) => Object.keys(a.effect.getKeyframes()[0]).filter((k) => !['offset', 'easing', 'composite', 'computedOffset'].includes(k)).join()));
  await page.locator('#asst-grow').click();
  const a = await anims();
  expect(a.length).toBeGreaterThan(1);
  expect(new Set(a)).toEqual(new Set(['transform', 'opacity']));
  await expect.poll(() => anims()).toEqual([]);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.locator('#asst-grow').click();
  expect(await anims()).toEqual([]);
  expect(await panelW(page)).toBe(360);
});

for (const [name, w, h, shown] of [['tablette en paysage', 1180, 820, true], ['tablette en portrait', 820, 1180, false], ['téléphone', 390, 844, false]]) {
  test(`${name} : bouton « Agrandir » ${shown ? 'proposé' : 'absent (l’Assistant prend déjà toute la largeur)'}`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await boot(page);
    if (!shown) {
      expect(await page.locator('#asst-grow').evaluate((e) => getComputedStyle(e).display)).toBe('none');
      return;
    }
    await expect(page.locator('#asst-grow')).toBeVisible();
    await page.locator('#asst-grow').click();
    // la page garde 600 px ; l'Assistant prend le reste
    await expect.poll(() => sizes(page)).toMatchObject({ page: 606, wide: true });
    expect(await panelW(page)).toBeGreaterThan(400);
    // le tableau de bord se range dans cette largeur : rien ne dépasse
    expect(await page.locator('.view-dash').evaluate((v) => [v, ...v.querySelectorAll('.td-pile, .td-act, .td-card')].filter((e) => e.scrollWidth > e.clientWidth + 1).length)).toBe(0);
  });
}

const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
test.describe('accessibilité', () => {
  test.use({ bypassCSP: true }); // le navigateur de test seulement : pour injecter axe
  for (const theme of ['dark', 'light']) {
    test(`Assistant agrandi et sa poignée : aucune violation WCAG (thème ${theme === 'dark' ? 'sombre' : 'clair'})`, async ({ page }) => {
      await page.addInitScript((t) => { localStorage.setItem('transcripteur.theme', t); localStorage.setItem('assistant.engine', 'search'); }, theme);
      await page.setViewportSize({ width: 1600, height: 1000 });
      await boot(page);
      await seedMeetings(page);
      await ask(page, 'Qui doit intégrer le scan dans Revit ?');
      await page.locator('#asst-grow').click();
      await page.locator('#asst-grip').focus();
      await page.addStyleTag({ content: '.view.active, .view.active > * { animation: none !important; } .hover-glow { display: none !important; }' });
      await page.waitForTimeout(500);
      await page.evaluate((s) => { if (!window.axe) (0, eval)(s); }, AXE);
      const v = await page.evaluate(async () => (await window.axe.run({ include: [['.pcard.assistant'], ['#asst-grip']] }, { runOnly: ['wcag2a', 'wcag2aa', 'best-practice'], resultTypes: ['violations'] }))
        .violations.map((x) => `${x.id} (${x.nodes.length}) : ${x.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`));
      expect(v).toEqual([]);
    });
  }
});
