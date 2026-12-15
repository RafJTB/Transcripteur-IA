// Mes projets (ordinateur) : les dossiers en carrousel, comme Modèles ; dessous, les réunions du dossier au centre.
import { test, expect, boot, nav, seedMeetings } from './helpers.js';

const car = (page) => page.locator('#proj-car');
const center = (page) => page.locator('#proj-car .mcar-card.is-center');
const names = (page) => page.evaluate(() => [...document.querySelectorAll('#proj-car .mcar-card')].map((c) => c.dataset.name));
/** Range la réunion d1 dans un nouveau dossier « Ledona », et crée « Hôpital Nord » (vide). */
const seedFolders = (page) => page.evaluate(async () => {
  const led = window.__app.Folders.add('Ledona');
  window.__app.Folders.add('Hôpital Nord');
  const d = await window.__app.History.get('d1');
  d.folderId = led.id;
  await window.__app.History.put(d);
});

test('Mes projets : dossiers en carrousel, le dossier au centre choisit les réunions montrées dessous', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await boot(page);
  await seedMeetings(page);
  await seedFolders(page);
  await nav(page, 'projects');
  // Le carrousel remplace la colonne des dossiers ; « Tous les projets » au centre
  await expect(car(page)).toBeVisible();
  await expect(page.locator('.proj-side')).toBeHidden();
  await expect(center(page).locator('h3')).toHaveText('Tous les projets');
  const order = await names(page);
  expect(order[0]).toBe('Tous les projets');
  expect(order.slice(1, 3).sort()).toEqual(['Hôpital Nord', 'Ledona']);
  expect(order.at(-1)).toBe('Sans dossier'); // (une réunion n'est rangée nulle part)
  // Chiffres de la carte : réunions, audio, personnes, actions à faire ; le décompte du haut s'efface (doublon)
  await expect(center(page).locator('.pc-stats b').first()).toHaveText('2');
  await expect(center(page).locator('.pc-stats b').nth(2)).toHaveText('3'); // Raf, Julie, Marc
  await expect(center(page).locator('.pc-todo')).toContainText('à faire');
  await expect(center(page).locator('.pc-last')).toHaveText('Point équipe projet Ledona');
  await expect(page.locator('#hist-count')).toBeHidden();
  // Titre de la liste, sur la ligne des commandes
  const title = page.locator('#proj-list-title');
  await expect(title).toBeVisible();
  await expect(title).toContainText('Toutes les réunions');
  await expect(title.locator('em')).toHaveText('2');
  await expect(page.locator('.proj-row')).toHaveCount(2);
  const [tb, nb] = await Promise.all([title.boundingBox(), page.locator('#hist-clear').boundingBox()]);
  expect(Math.abs(tb.y + tb.height / 2 - (nb.y + nb.height / 2))).toBeLessThan(6);

  // Un dossier au centre : ses réunions dessous, le titre à sa couleur
  await page.locator('#proj-car .mcar-dot[aria-label="Ledona"]').click();
  await expect(center(page).locator('h3')).toHaveText('Ledona');
  await expect(page.locator('.proj-row')).toHaveCount(1);
  await expect(title).toContainText('Réunions · Ledona');
  await expect(title.locator('em')).toHaveText('1');
  const [cardC, dotC] = await Promise.all([center(page).evaluate((e) => e.style.getPropertyValue('--c')), title.locator('i').evaluate((e) => e.style.getPropertyValue('--c'))]);
  expect(dotC).toBe(cardC);
  expect(await page.evaluate(() => window.__app.state.folder)).toBe(await center(page).getAttribute('data-fid'));
  // « Voir la réunion » descend jusqu'à la liste
  await page.evaluate(() => { document.querySelector('#step-history').scrollTop = 0; });
  await center(page).locator('[data-pc-list]').click();
  await expect(page.locator('.proj-row').first()).toBeInViewport();

  // Dossier vide : bouton grisé, page « Ce dossier est vide »
  await page.locator('#proj-car .mcar-dot[aria-label="Hôpital Nord"]').click();
  await expect(center(page).locator('[data-pc-list]')).toBeDisabled();
  await expect(center(page).locator('[data-pc-list]')).toHaveText('Dossier vide');
  await expect(page.locator('#hist-list')).toContainText('Ce dossier est vide');
  await expect(title.locator('em')).toHaveText('0');

  // Clavier sur le carrousel, et flèches
  await page.locator('#proj-car .mcar').focus();
  await page.keyboard.press('Home');
  await expect(center(page).locator('h3')).toHaveText('Tous les projets');
  await expect(page.locator('#proj-car .mcar-arrow.prev')).toBeDisabled();
  await page.keyboard.press('End');
  await expect(center(page).locator('h3')).toHaveText('Sans dossier');
  await expect(page.locator('.proj-row')).toHaveCount(1);
  await page.locator('#proj-car .mcar-arrow.prev').click();
  await expect(center(page).locator('[data-pc-list]')).toBeVisible();
  // Espace juste après avoir cliqué « Mes projets » dans le menu : dossier suivant
  await nav(page, 'home');
  await page.locator('#nav [data-nav="projects"]').click();
  await page.keyboard.press('Home');
  const before = await center(page).getAttribute('data-name');
  await page.keyboard.press('Space');
  await expect(center(page)).not.toHaveAttribute('data-name', before);
  await expect(page.locator('body')).toHaveAttribute('data-page', 'history');

  // Filtre par intervenant : le chiffre du titre suit les réunions montrées
  await page.locator('#proj-car .mcar-dot[aria-label="Tous les projets"]').click();
  await expect(center(page).locator('h3')).toHaveText('Tous les projets');
  await page.locator('#proj-speaker').selectOption('Julie');
  await expect(page.locator('.proj-row')).toHaveCount(1);
  await expect(title.locator('em')).toHaveText('1');
});

test('carrousel des dossiers : nouveau, renommer, supprimer puis Annuler', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await boot(page);
  await seedMeetings(page);
  await nav(page, 'projects');
  await page.locator('#proj-car [data-folder-new]').click();
  await page.locator('.modal input.text-input').fill('Ledona');
  await page.locator('.modal [data-ok]').click();
  await expect(center(page).locator('h3')).toHaveText('Ledona');
  await expect(center(page).locator('.mcar-sub')).toHaveText('Aucune réunion pour l’instant');
  // Ranger une réunion dedans depuis « Tous les projets »
  await page.locator('#proj-car .mcar-dot[aria-label="Tous les projets"]').click();
  const fid = await page.evaluate(() => window.__app.Folders.list()[0].id);
  await page.locator('.proj-row').first().locator('.hist-move').selectOption(fid);
  await expect(page.locator(`#proj-car .mcar-card[data-fid="${fid}"] .pc-stats b`).first()).toHaveText('1');
  // Renommer et supprimer : sur la carte du centre
  await page.locator('#proj-car .mcar-dot[aria-label="Ledona"]').click();
  await center(page).locator('[data-pc-rename]').click();
  await page.locator('.modal input.text-input').fill('Ledona – phase PRO');
  await page.locator('.modal [data-ok]').click();
  await expect(center(page).locator('h3')).toHaveText('Ledona – phase PRO');
  await expect(page.locator('#proj-list-title')).toContainText('Réunions · Ledona – phase PRO');
  await center(page).locator('[data-pc-delete]').click();
  await expect.poll(() => names(page)).not.toContain('Ledona – phase PRO');
  await expect(center(page).locator('h3')).toHaveText('Tous les projets');
  await page.locator('.toast.has-action .t-act').click();
  await expect(center(page).locator('h3')).toHaveText('Ledona – phase PRO');
  await expect(page.locator('.proj-row')).toHaveCount(1);
  // Une carte de côté n'agit pas : un clic l'amène au centre
  await page.locator('#proj-car .mcar-dot[aria-label="Tous les projets"]').click();
  await expect(page.locator(`#proj-car .mcar-card[data-fid="${fid}"]`)).not.toHaveClass(/is-center/);
  const r = await page.locator(`#proj-car .mcar-card[data-fid="${fid}"]`).boundingBox();
  await page.mouse.click(r.x + r.width - 24, r.y + r.height / 2); // (sa moitié gauche est sous la carte du centre)
  await expect(center(page)).toHaveAttribute('data-fid', fid);
  await expect(page.locator('.modal:visible')).toHaveCount(0); // (ni « Renommer » ni « Supprimer » de la carte de côté)
});

test('carrousel des dossiers : beaucoup de dossiers (position au lieu des points), Historique et petit écran sans carrousel', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await boot(page);
  await seedMeetings(page);
  await page.evaluate(() => { for (let i = 1; i <= 15; i++) window.__app.Folders.add(`Chantier ${i}`); });
  await nav(page, 'projects');
  const n = (await names(page)).length;
  expect(n).toBe(17); // Tous les projets, 15 dossiers, Sans dossier
  await expect(page.locator('#proj-car .mcar-dot')).toHaveCount(0);
  await expect(page.locator('#proj-car .pc-pos')).toHaveText(`1 / ${n}`);
  await page.locator('#proj-car .mcar-arrow.next').click();
  await expect(page.locator('#proj-car .pc-pos')).toHaveText(`2 / ${n}`);
  // Pas de barre de défilement horizontale avec les cartes rangées de côté
  expect(await page.evaluate(() => { const v = document.querySelector('#step-history'); return v.scrollWidth - v.clientWidth; })).toBeLessThanOrEqual(0);
  // Historique : la liste seule
  await nav(page, 'history');
  await expect(car(page)).toBeHidden();
  await expect(page.locator('#proj-list-title')).toBeHidden();
  await expect(page.locator('#hist-count')).toBeVisible();
  // Petit écran : la colonne des dossiers d'avant
  await page.setViewportSize({ width: 740, height: 900 });
  await nav(page, 'projects');
  await expect(car(page)).toBeHidden();
  await expect(page.locator('.proj-side .fchip').first()).toBeVisible();
});

test('compte vide : ni carrousel ni colonne des dossiers, la page vide et ses boutons', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await boot(page);
  await nav(page, 'projects');
  await expect(car(page)).toBeHidden();
  await expect(page.locator('.proj-side')).toBeHidden();
  await expect(page.locator('#hist-list')).toContainText('Aucune réunion pour l’instant');
});
