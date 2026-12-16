// Suivi des actions : sur ordinateur (sous l'en-tête), les 4 compteurs en carrousel, comme les dossiers de Mes projets ;
// la carte du centre choisit les actions de la liste. Sur téléphone, les 4 tuiles restent.
import { test, expect, boot, nav, seedMeetings } from './helpers.js';

/** Une action en retard : « pour vendredi », dans une réunion d'il y a 3 semaines. */
const lateAction = (page) => page.evaluate(async () => {
  await window.__app.History.put({ id: 'd9', title: 'Coordination MEP hebdo', createdAt: Date.now() - 21 * 86400000, durationS: 60, status: 'done',
    segments: [{ text: 'Il faut revoir les trappes de visite pour vendredi.', start: 0, end: 50, spk: 0, conf: 0.9 }], speakers: [{ name: 'Raf' }] });
});

test('suivi des actions (ordinateur) : À faire, En retard, Cette semaine et Faites en carrousel ; la carte du centre choisit la liste', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await boot(page);
  await seedMeetings(page);
  await lateAction(page);
  await nav(page, 'actions');
  const car = page.locator('#ab-car');
  const center = car.locator('.mcar-card.is-center');
  const rows = page.locator('#ab-list .ab-row');
  const title = page.locator('#ab-list-title');
  await expect(car).toBeVisible();
  await expect(page.locator('#ab-stats')).toBeHidden(); // (les tuiles : sur téléphone seulement)
  await expect(car.locator('.mcar-card h3')).toHaveText(['À faire', 'En retard', 'Cette semaine', 'Faites']);
  expect((await car.boundingBox()).y).toBeGreaterThan((await page.locator('.ab-page > .hero').boundingBox()).y + 100); // sous l'en-tête
  // À faire au centre : son compteur, ses 3 premières actions (la plus en retard d'abord), le retard en badge
  await expect(center).toHaveAttribute('data-st', 'todo');
  await expect(rows.first()).toBeVisible();
  const n = await rows.count();
  expect(n).toBeGreaterThan(3);
  await expect(center.locator('.pc-stats b').first()).toHaveText(String(n));
  await expect(center.locator('.ab-mini li:not(.more)')).toHaveCount(3);
  await expect(center.locator('.ab-mini li').first()).toContainText('trappes de visite');
  await expect(center.locator('.ab-mini .more')).toHaveText(`+ ${n - 3} autre${n - 3 > 1 ? 's' : ''}`);
  await expect(center.locator('.mcar-badges')).toHaveText('1 en retard');
  // Titre de la liste, avec « Copier la liste » sur la même ligne
  await expect(title).toContainText('Actions à faire');
  await expect(title.locator('em')).toHaveText(String(n));
  const [t, b] = [await title.boundingBox(), await page.locator('#ab-copy').boundingBox()];
  expect(Math.abs(t.y + t.height / 2 - (b.y + b.height / 2))).toBeLessThan(4);
  // « Voir les N actions » : la page descend jusqu'à la liste
  const view = page.locator('.ab-page');
  await center.locator('[data-ab-see]').click();
  await expect.poll(() => view.evaluate((v) => v.scrollTop)).toBeGreaterThan(100);
  await expect(title).toBeInViewport();
  await view.evaluate((v) => { v.scrollTop = 0; });
  // Flèche : En retard au centre, la liste ne garde que l'action en retard (choix retenu d'une visite à l'autre)
  await car.locator('.mcar-arrow.next').click();
  await expect(center).toHaveAttribute('data-st', 'overdue');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('trappes de visite');
  await expect(title).toContainText('Actions en retard');
  expect(JSON.parse(await page.evaluate(() => localStorage.getItem('actions.filters'))).status).toBe('overdue');
  // Cochée dans la liste : la carte Faites la compte, En retard est vide
  await rows.first().locator('[data-ab-done]').click();
  await expect(rows).toHaveCount(0);
  await expect(car.locator('[data-st="done"] .pc-stats b').first()).toHaveText('1');
  await expect(center.locator('.ab-mini-none')).toHaveText('Aucune action en retard. 👏');
  await expect(center.locator('[data-ab-see]')).toBeDisabled();
  // Points : Faites au centre
  await car.locator('.mcar-dot[aria-label="Faites"]').click();
  await expect(center).toHaveAttribute('data-st', 'done');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toHaveClass(/done/);
  // Revenir sur la page : Faites toujours au centre
  await nav(page, 'home');
  await nav(page, 'actions');
  await expect(center).toHaveAttribute('data-st', 'done');
});

test('suivi des actions (téléphone) : les 4 tuiles, sans carrousel', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 900 });
  await boot(page);
  await seedMeetings(page);
  await lateAction(page);
  await nav(page, 'actions');
  await expect(page.locator('#ab-stats')).toBeVisible();
  await expect(page.locator('#ab-car')).toBeHidden();
  await expect(page.locator('#ab-list-title')).toBeHidden();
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
