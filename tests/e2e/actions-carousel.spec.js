// Suivi des actions : sur ordinateur (sous l'en-tête), les 4 compteurs en carrousel, comme les dossiers de Mes projets ;
// les personnes de la carte du centre en sortent, en cartes rangées dessous ; ni tuiles ni liste. Dessous, un panneau
// en verre : vide, puis les actions de la personne choisie, en cartes. Sur téléphone, les 4 tuiles et la liste restent.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { test, expect, boot, nav, seedMeetings } from './helpers.js';

const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');

/** Une action en retard : « pour vendredi », dans une réunion d'il y a 3 semaines. */
const lateAction = (page) => page.evaluate(async () => {
  await window.__app.History.put({ id: 'd9', title: 'Coordination MEP hebdo', createdAt: Date.now() - 21 * 86400000, durationS: 60, status: 'done',
    segments: [{ text: 'Il faut revoir les trappes de visite pour vendredi.', start: 0, end: 50, spk: 0, conf: 0.9 }], speakers: [{ name: 'Raf' }] });
});

test('suivi des actions (ordinateur) : 4 cartes sobres en carrousel ; les personnes de la carte du centre en sortent', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await boot(page);
  await seedMeetings(page);
  await lateAction(page);
  await nav(page, 'actions');
  const car = page.locator('#ab-car');
  const center = car.locator('.mcar-card.is-center');
  const who = car.locator('.ab-deck');
  await expect(car).toBeVisible();
  expect((await car.boundingBox()).y).toBeGreaterThan((await page.locator('.ab-page > .hero').boundingBox()).y + 100); // sous l'en-tête
  // Ni tuiles, ni liste, ni « Copier la liste » (téléphone seulement)
  for (const el of ['#ab-stats', '.ab-card', '#ab-copy']) await expect(page.locator(el)).toBeHidden();
  // Cartes sobres : l'icône, le nombre et l'état ; le retard en badge sur À faire
  await expect(car.locator('.mcar-card h3')).toHaveText(['À faire', 'En retard', 'Cette semaine', 'Faites']);
  await expect(car.locator('.mcar-card .ab-num b')).toHaveText(['4', '1', '1', '0']);
  await expect(car.locator('.mcar-card .ab-ic')).toHaveCount(4);
  await expect(car.locator('.mcar-card :is(.mcar-sub, .pc-stats, button)')).toHaveCount(0);
  await expect(center).toHaveAttribute('data-st', 'todo');
  await expect(center.locator('.mcar-badges')).toHaveText('1 en retard');
  // Les personnes d'À faire, sorties de la carte en arrivant : la plus chargée d'abord, « Sans responsable » à la fin
  await expect(who).toHaveClass(/deal/);
  await expect(who.locator('[role=group]')).toHaveAttribute('aria-label', 'Personnes concernées : À faire');
  await expect(who.locator('.ab-pc')).toHaveText([/Julie\s*1 action$/, /Marc\s*1 action$/, /Sans responsable\s*2 actions$/]);
  // Flèche : En retard au centre, ses personnes à la place (choix retenu d'une visite à l'autre)
  await car.locator('.mcar-arrow.next').click();
  await expect(center).toHaveAttribute('data-st', 'overdue');
  await expect(who.locator('.ab-pc')).toHaveText([/Sans responsable\s*1 action$/]);
  await expect(who.locator('[role=group]')).toHaveAttribute('aria-label', 'Personnes concernées : En retard');
  expect(JSON.parse(await page.evaluate(() => localStorage.getItem('actions.filters'))).status).toBe('overdue');
  // Points : Faites au centre, personne encore
  await car.locator('.mcar-dot[aria-label="Faites"]').click();
  await expect(center).toHaveAttribute('data-st', 'done');
  await expect(who.locator('.ab-pc')).toHaveCount(0);
  await expect(who.locator('.ab-deck-none')).toHaveText('Aucune action cochée pour l’instant.');
  // Revenir sur la page : Faites toujours au centre
  await nav(page, 'home');
  await nav(page, 'actions');
  await expect(center).toHaveAttribute('data-st', 'done');
});

test('suivi des actions (ordinateur) : beaucoup de personnes, les 5 premières puis « +N autres » ; animation réduite', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await boot(page);
  // 9 actions pour 8 personnes (Hugo en a 2)
  await page.evaluate(async () => {
    const { collectActions } = await import('./js/actionboard.js');
    const names = ['Ana', 'Bruno', 'Chloé', 'David', 'Emma', 'Félix', 'Gaëlle', 'Hugo', 'Hugo'];
    const d = { id: 'd8', title: 'Synthèse réseaux', createdAt: Date.now() - 86400000, durationS: 60, status: 'done', speakers: [{ name: 'Raf' }],
      segments: names.map((n, i) => ({ text: `Il faut vérifier le point ${i + 1} du lot plomberie.`, start: i * 5, end: i * 5 + 4, spk: 0, conf: 0.9 })) };
    d.actionWho = Object.fromEntries(collectActions([d]).map((x, i) => [x.key, names[i]]));
    await window.__app.History.put(d);
  });
  await nav(page, 'actions');
  const li = page.locator('#ab-car .ab-pc');
  await expect(li).toHaveCount(6);
  await expect(li.first()).toContainText('Hugo');
  await expect(li.first()).toContainText('2 actions');
  await expect(li.last()).toHaveText(/\+3\s*autres\s*3 actions/);
  // Les cartes tiennent sous le carrousel, sans défilement de côté
  const row = await page.locator('#ab-car .ab-deck').boundingBox();
  for (const b of await li.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON()))) {
    expect(b.left).toBeGreaterThanOrEqual(row.x - 4);
    expect(b.right).toBeLessThanOrEqual(row.x + row.width + 4);
  }
  expect(await page.locator('.ab-page').evaluate((v) => v.scrollWidth - v.clientWidth)).toBeLessThanOrEqual(0);
  // Mouvement réduit : elles apparaissent en fondu, sans voler
  expect(await li.first().evaluate((e) => getComputedStyle(e).animationName)).toBe('ab-deal-fade');
  // « +3 autres » : les actions de ces 3 personnes, chacune avec son nom ; les cartes arrivent en fondu
  const glass = page.locator('#ab-glass');
  await li.last().click();
  await expect(li.last()).toHaveAttribute('aria-pressed', 'true');
  await expect(glass.locator('.ab-glass-head h3')).toHaveText('3 autres personnes');
  await expect(glass.locator('.ab-tile')).toHaveCount(3);
  expect((await glass.locator('.ab-tile-who').evaluateAll((els) => els.map((e) => e.lastChild.textContent))).sort()).toEqual(['Emma', 'Félix', 'Gaëlle']);
  expect(await glass.locator('.ab-tile').first().evaluate((e) => getComputedStyle(e).animationName)).toBe('ab-deal-fade');
});

test.describe('panneau en verre', () => {
test.use({ bypassCSP: true }); // le navigateur de test seulement : pour injecter axe
test('suivi des actions (ordinateur) : panneau en verre, les actions de tout le monde, puis celles de la personne choisie', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await boot(page);
  await seedMeetings(page);
  await lateAction(page);
  await nav(page, 'actions');
  const car = page.locator('#ab-car');
  const center = car.locator('.mcar-card.is-center');
  const pc = (name) => car.locator('.ab-pc', { hasText: name });
  const glass = page.locator('#ab-glass');
  const tiles = glass.locator('.ab-tile');
  // Personne de choisi : le panneau est là, sous les personnes, avec les actions de tout le monde (le nom sur chaque carte)
  await expect(glass).toBeVisible();
  await expect(glass.locator('.ab-glass-head h3')).toHaveText('Tout le monde');
  await expect(glass.locator('.ab-glass-head small')).toHaveText('4 actions à faire · 1 en retard');
  await expect(tiles).toHaveCount(4);
  await expect(tiles.locator('.ab-tile-who')).toHaveCount(4);
  await expect(tiles.locator('.ab-tile-who', { hasText: 'Julie' })).toHaveCount(1);
  expect((await glass.boundingBox()).y).toBeGreaterThan((await car.locator('.ab-deck').boundingBox()).y);
  expect((await glass.boundingBox()).height).toBeGreaterThanOrEqual(290);
  // Le verre des autres panneaux (même fond que l'en-tête), sans ombre portée : la page la coupait en bas (bord sombre)
  const look = (sel) => page.locator(sel).evaluate((e) => { const c = getComputedStyle(e); return [c.backgroundColor, c.backgroundImage, c.borderTopColor]; });
  expect(await look('#ab-glass')).toEqual(await look('.ab-page > .hero'));
  const shadow = await glass.evaluate((e) => getComputedStyle(e).boxShadow);
  expect(shadow.split(/,(?![^(]*\))/).map((x) => /inset/.test(x))).toEqual([true]);
  // Pas de défilement de côté (une barre en bas, sur certains navigateurs : les cartes cachées du carrousel)
  expect(await page.locator('.ab-page').evaluate((v) => getComputedStyle(v).overflowX)).toBe('hidden');
  await expect(car.locator('.ab-pc[aria-pressed="true"]')).toHaveCount(0);
  // Au survol d'une personne : pas de cadre de lueur (les cartes sont penchées)
  await pc('Julie').hover();
  await page.waitForTimeout(150);
  await expect(page.locator('.hover-glow')).not.toHaveClass(/\bon\b/);
  // Julie : sa carte se soulève, les autres passent en retrait ; son action dans le panneau
  await pc('Julie').click();
  await expect(pc('Julie')).toHaveAttribute('aria-pressed', 'true');
  await expect(pc('Julie')).toHaveClass(/\bon\b/);
  expect(await pc('Marc').evaluate((e) => getComputedStyle(e).filter)).toContain('saturate');
  await expect(glass.locator('.ab-glass-head h3')).toHaveText('Julie');
  await expect(glass.locator('.ab-glass-head small')).toHaveText('1 action à faire');
  await expect(tiles).toHaveCount(1);
  await expect(tiles.first().locator('p')).toContainText('intégrer les données du scan');
  await expect(tiles.first().locator('.ab-tile-doc')).toContainText('Point équipe projet Ledona');
  expect(await tiles.first().locator('.ab-tile-doc i').evaluate((e) => getComputedStyle(e).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)'); // pastille du dossier
  // La même, recliquée : retour à tout le monde
  await pc('Julie').click();
  await expect(pc('Julie')).toHaveAttribute('aria-pressed', 'false');
  await expect(glass.locator('.ab-glass-head h3')).toHaveText('Tout le monde');
  await expect(tiles).toHaveCount(4);
  // Sans responsable : 2 actions, la plus en retard d'abord
  await pc('Sans responsable').click();
  await expect(glass.locator('.ab-glass-head h3')).toHaveText('Sans responsable');
  await expect(glass.locator('.ab-glass-head small')).toHaveText('2 actions à faire · 1 en retard');
  await expect(tiles).toHaveCount(2);
  await expect(tiles.first().locator('.ab-due')).toHaveClass(/late/);
  await expect(tiles.first().locator('p')).toContainText('trappes de visite');
  // En retard au centre : la personne reste choisie, avec son action en retard
  await car.locator('.mcar-arrow.next').click();
  await expect(center).toHaveAttribute('data-st', 'overdue');
  await expect(pc('Sans responsable')).toHaveAttribute('aria-pressed', 'true');
  await expect(glass.locator('.ab-glass-head small')).toHaveText('1 action en retard');
  await expect(tiles).toHaveCount(1);
  await car.locator('.mcar-arrow.prev').click();
  await expect(center).toHaveAttribute('data-st', 'todo');
  await expect(tiles).toHaveCount(2);
  // Accessibilité du panneau rempli, thèmes clair et sombre (une fois les cartes du carrousel rangées : pas en plein fondu)
  await expect(car.locator('.mcar-stage')).not.toHaveClass(/moving/);
  await expect.poll(() => car.locator('.mcar-card.is-gone').evaluateAll((els) => els.every((e) => getComputedStyle(e).visibility === 'hidden'))).toBe(true);
  await page.addStyleTag({ content: '.view.active, .view.active > *, .ab-glass * { animation: none !important; } .hover-glow { display: none !important; }' });
  await page.addScriptTag({ content: AXE });
  for (const theme of ['light', 'dark']) {
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
    const r = await page.evaluate(() => window.axe.run('.ab-page', { runOnly: ['wcag2a', 'wcag2aa', 'best-practice'] }));
    expect(r.violations.map((v) => `${theme} ${v.id} : ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
  }
  // Cocher une action : faite tout de suite à l'écran, puis elle quitte « À faire » (compteurs à jour)
  await tiles.first().locator('[data-ab-done]').click();
  await expect(tiles.first()).toHaveClass(/\bdone\b/);
  await expect(tiles).toHaveCount(1);
  await expect(glass.locator('.ab-glass-head small')).toHaveText('1 action à faire');
  await expect(car.locator('.mcar-card .ab-num b')).toHaveText(['3', '0', '1', '1']);
  expect(await page.evaluate(async () => Object.values((await window.__app.History.get('d9')).actionState || {}))).toEqual(['done']);
  // Ouvrir la réunion d'une action : sur le passage où elle est dite (éclairé)
  await tiles.first().locator('[data-ab-open]').click();
  await expect(page.locator('body')).toHaveAttribute('data-page', 'doc');
  await expect(page.locator('[data-dtab="tr"]')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#transcript .segment.flash')).toHaveCount(1);
});
});

test('suivi des actions (ordinateur) : la page ne défile pas ; les actions défilent dans le panneau, en fondu, sans barre', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await boot(page);
  // Julien : 13 actions dans une réunion
  await page.evaluate(async () => {
    const { collectActions } = await import('./js/actionboard.js');
    const d = { id: 'd7', title: 'Réunion Codra Panorama', createdAt: Date.now() - 86400000, durationS: 60, status: 'done', speakers: [{ name: 'Raf' }],
      segments: Array.from({ length: 14 }, (_, i) => ({ text: i === 2 ? 'Il faut reprendre la correspondance entre les équipements de la maquette, les fiches techniques des pompes et la nomenclature du lot chauffage.' : `Il faut reprendre la correspondance numéro ${i + 1} de la maquette.`, start: i * 5, end: i * 5 + 4, spk: 0, conf: 0.9 })) };
    d.actionWho = Object.fromEntries(collectActions([d]).map((x, i) => [x.key, i < 13 ? 'Julien EGALON' : 'Marc']));
    await window.__app.History.put(d);
  });
  await nav(page, 'actions');
  const view = page.locator('.ab-page');
  const glass = page.locator('#ab-glass');
  const list = glass.locator('.ab-tiles');
  await page.locator('#ab-car .ab-pc', { hasText: 'Julien' }).click();
  await expect(glass.locator('.ab-tile')).toHaveCount(13);
  // Le panneau tient jusqu'en bas de l'écran : rien à faire défiler dans la page
  expect(await view.evaluate((v) => v.scrollHeight - v.clientHeight)).toBeLessThanOrEqual(1);
  expect((await glass.boundingBox()).y + (await glass.boundingBox()).height).toBeLessThanOrEqual(1000);
  expect(await list.evaluate((t) => t.scrollHeight - t.clientHeight)).toBeGreaterThan(100);
  // Une action longue agrandit sa rangée : rien ne déborde des cartes
  expect(await glass.locator('.ab-tile').evaluateAll((ts) => ts.filter((t) => t.scrollHeight > t.offsetHeight + 1).length)).toBe(0);
  // Pas de barre de défilement visible (page et panneau)
  for (const el of [view, list]) expect(await el.evaluate((e) => getComputedStyle(e).scrollbarWidth)).toBe('none');
  // Au repos : la première rangée nette, le bas estompé (il en reste dessous)
  await expect(list).toHaveClass(/\bdown\b/);
  await expect(list).not.toHaveClass(/\bup\b/);
  // La molette sur le panneau fait défiler les actions, pas la page : celles du haut s'effacent en fondu
  await list.hover();
  await page.mouse.wheel(0, 240);
  await expect.poll(() => list.evaluate((t) => t.scrollTop)).toBeGreaterThan(100);
  await expect(list).toHaveClass(/\bup\b/);
  expect(await view.evaluate((v) => v.scrollTop)).toBe(0);
  // Au survol d'une carte, la lueur entoure le panneau (pas la carte, qui peut sortir à moitié par le haut)
  await page.waitForTimeout(150);
  const glow = page.locator('.hover-glow');
  await expect(glow).toHaveClass(/\bon\b/);
  expect(Math.abs((await glow.boundingBox()).x - (await glass.boundingBox()).x)).toBeLessThan(3);
  // Cocher une action : les cartes restent où on les avait fait défiler (une position encore possible avec une de moins)
  await list.evaluate((t) => { t.scrollTop = 150; });
  await expect.poll(() => list.evaluate((t) => t.scrollTop)).toBe(150);
  await glass.locator('.ab-tile').nth(4).locator('[data-ab-done]').click();
  await expect(glass.locator('.ab-tile')).toHaveCount(12);
  expect(await list.evaluate((t) => t.scrollTop)).toBe(150);
  // Tout en bas : plus de fondu en bas
  await list.evaluate((t) => { t.scrollTop = t.scrollHeight; });
  await expect(list).not.toHaveClass(/\bdown\b/);
  // Une action d'une autre personne cochée ailleurs (la réunion, un autre appareil) : le carrousel est refait, la
  // liste ne bouge pas, même tout en bas
  const end = await list.evaluate((t) => t.scrollTop);
  await page.evaluate(async () => {
    const { collectActions } = await import('./js/actionboard.js');
    const { renderActionBoard } = await import('./js/ui/actions-board.js');
    const d = await window.__app.History.get('d7');
    const x = collectActions([d]).find((a) => a.who === 'Marc');
    d.actionState = { ...(d.actionState || {}), [x.key]: 'done' };
    await window.__app.History.put(d);
    await renderActionBoard();
  });
  await expect(page.locator('#ab-car .ab-pc', { hasText: 'Marc' })).toHaveCount(0);
  expect(await list.evaluate((t) => t.scrollTop)).toBe(end);
});

test('suivi des actions (téléphone) : les 4 tuiles, sans carrousel', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 900 });
  await boot(page);
  await seedMeetings(page);
  await lateAction(page);
  await nav(page, 'actions');
  await expect(page.locator('#ab-stats')).toBeVisible();
  await expect(page.locator('#ab-car')).toBeHidden();
  await page.locator('[data-ab-status="overdue"]').click();
  await expect(page.locator('#ab-list .ab-row')).toHaveCount(1);
});

test('suivi des actions (ordinateur) : sans action, ni carrousel ni liste vide en double', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await boot(page);
  await nav(page, 'actions');
  await expect(page.locator('#ab-list')).toContainText('Aucune action pour l’instant');
  await expect(page.locator('#ab-car')).toBeHidden();
});
