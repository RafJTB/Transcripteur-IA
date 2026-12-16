// Suivi des actions : sur ordinateur (sous l'en-tête), les 4 compteurs en carrousel, comme les dossiers de Mes projets ;
// les personnes de la carte du centre en sortent, en cartes rangées dessous ; ni tuiles ni liste. Sur téléphone, les
// 4 tuiles et la liste restent.
import { test, expect, boot, nav, seedMeetings } from './helpers.js';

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
  await expect(car.locator('.mcar-card .ab-num b')).toHaveText(['5', '1', '1', '0']);
  await expect(car.locator('.mcar-card .ab-ic')).toHaveCount(4);
  await expect(car.locator('.mcar-card :is(.mcar-sub, .pc-stats, button)')).toHaveCount(0);
  await expect(center).toHaveAttribute('data-st', 'todo');
  await expect(center.locator('.mcar-badges')).toHaveText('1 en retard');
  // Les personnes d'À faire, sorties de la carte en arrivant : la plus chargée d'abord, « Sans responsable » à la fin
  await expect(who).toHaveClass(/deal/);
  await expect(who.locator('ul')).toHaveAttribute('aria-label', 'Personnes concernées : À faire');
  await expect(who.locator('li')).toHaveText([/Julie\s*1 action$/, /Marc\s*1 action$/, /Sans responsable\s*3 actions$/]);
  // Flèche : En retard au centre, ses personnes à la place (choix retenu d'une visite à l'autre)
  await car.locator('.mcar-arrow.next').click();
  await expect(center).toHaveAttribute('data-st', 'overdue');
  await expect(who.locator('li')).toHaveText([/Sans responsable\s*1 action$/]);
  await expect(who.locator('ul')).toHaveAttribute('aria-label', 'Personnes concernées : En retard');
  expect(JSON.parse(await page.evaluate(() => localStorage.getItem('actions.filters'))).status).toBe('overdue');
  // Points : Faites au centre, personne encore
  await car.locator('.mcar-dot[aria-label="Faites"]').click();
  await expect(center).toHaveAttribute('data-st', 'done');
  await expect(who.locator('li')).toHaveCount(0);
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
  const li = page.locator('#ab-car .ab-deck li');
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
