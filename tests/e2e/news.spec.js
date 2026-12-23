// Onglet Annonces : lecture par tout le monde, publication réservée, pastille des annonces non lues.
import { readFileSync } from 'node:fs';
import { test, expect, boot, nav } from './helpers.js';
import { fakeNews, PIXEL, post } from './mocks/news.js';

const MOCK = readFileSync(new URL('./mocks/supabase.js', import.meta.url), 'utf8');
const as = (page, u) => page.addInitScript((u) => sessionStorage.setItem('mock.sb.user', JSON.stringify(u)), u);
const RAF = { id: 'u-raf', email: 'raf@exemple.fr', name: 'Raf' };
const POSTS = () => [post('a', 'Revérifier sans limite', 0), post('b', 'Plusieurs téléphones', 1, { image: PIXEL }), post('c', 'Mode réunion', 2, { kind: 'soon', icon: 'clock' })];
const top = (page) => page.locator('#nws-body .nws-top');
const cards = (page) => page.locator('#nws-body .nws-card h3');

test('annonces : juste sous l’Accueil ; la dernière en grand, un clic en fait passer une autre, filtres', async ({ page }) => {
  const db = await fakeNews(page, POSTS());
  await boot(page);
  expect(await page.locator('#nav [data-nav]').evaluateAll((l) => l.slice(0, 2).map((b) => b.dataset.nav))).toEqual(['home', 'news']);
  // Pastille : première visite, une seule au plus
  await expect(page.locator('#nav [data-nav="news"]')).toHaveAttribute('data-unread', '1', { timeout: 10_000 });
  await nav(page, 'news');
  await expect(top(page).locator('h3')).toHaveText('Revérifier sans limite');
  await expect(top(page)).toContainText('Aujourd’hui');
  await expect(cards(page)).toHaveText(['Plusieurs téléphones', 'Mode réunion']);
  await expect(page.locator('[data-post="b"] img')).toHaveCount(1);
  await expect(page.locator('#nav [data-nav="news"]')).not.toHaveClass(/has-unread/);
  // Au clavier comme à la souris
  await cards(page).nth(0).locator('button').focus();
  await page.keyboard.press('Enter');
  await expect(top(page).locator('h3')).toHaveText('Plusieurs téléphones');
  await expect(top(page).locator('h3')).toBeFocused();
  await expect(top(page).locator('img')).toHaveAttribute('src', PIXEL);
  await expect(cards(page)).toHaveText(['Revérifier sans limite', 'Mode réunion']);
  await page.locator('#nws-filter').getByRole('tab', { name: 'Bientôt' }).click();
  await expect(top(page).locator('h3')).toHaveText('Mode réunion');
  await expect(cards(page)).toHaveCount(0);
  // Visiteur : rien pour publier, et rien d'envoyé sur lui (ni compte, ni cookie, ni page d'origine)
  await expect(page.locator('#nws-new')).toBeHidden();
  await expect(page.locator('[data-nw="edit"], [data-nw="del"]')).toHaveCount(0);
  expect(db.calls.every((c) => c.method === 'GET' && !c.auth && !c.cookie && !c.referer)).toBe(true);
  // Nouvelle annonce à la visite suivante : la pastille ne compte qu'elle
  db.rows.push(post('d', 'Toute fraîche', -0.001));
  await page.reload();
  await expect(page.locator('#nav [data-nav="news"]')).toHaveAttribute('data-unread', '1', { timeout: 15_000 });
});

test('annonces : publier avec image, modifier, supprimer puis annuler', async ({ page }) => {
  await page.context().addInitScript(MOCK);
  await as(page, RAF);
  const db = await fakeNews(page, []);
  await boot(page);
  await nav(page, 'news');
  await expect(page.locator('#nws-body')).toContainText('Pas encore d’annonce');
  await page.locator('#nws-new').click();
  await expect(page.locator('#nws-title')).toBeFocused();
  // Sans titre : rien ne part
  await page.getByRole('button', { name: 'Publier', exact: true }).click();
  await expect(page.locator('.toast')).toContainText('Donne un titre');
  await page.locator('#nws-title').fill('Mode <b>réunion</b>');
  await page.locator('#nws-text').fill('Première ligne\nhttps://exemple.fr/infos');
  await page.locator('.nws-edit [data-kind="soon"]').click();
  await page.locator('.nws-arts [data-art="mic"]').click();
  await expect(page.locator('#nws-title')).toHaveValue('Mode <b>réunion</b>'); // l'aperçu change, pas le texte tapé
  // Changer de page et revenir : le brouillon est toujours là
  await nav(page, 'home');
  await nav(page, 'news');
  await expect(page.locator('#nws-text')).toHaveValue(/Première ligne/);
  await page.getByRole('button', { name: 'Publier', exact: true }).click();
  await expect(top(page).locator('h3')).toHaveText('Mode <b>réunion</b>');
  await expect(top(page).locator('.nws-x a')).toHaveAttribute('href', 'https://exemple.fr/infos');
  expect(db.rows[0]).toMatchObject({ kind: 'soon', icon: 'mic', image: null });
  // « Bientôt » devient « Nouveauté », avec une image réduite
  db.rows[0].created_at = '2026-01-02T10:00:00Z';
  await page.locator('[data-nw="edit"]').click();
  await page.locator('.nws-edit [data-kind="new"]').click();
  const choose = page.waitForEvent('filechooser');
  await page.locator('[data-nw="image"]').click();
  await (await choose).setFiles('icons/icon-512.png');
  await expect(page.locator('#nws-prev img')).toHaveAttribute('src', /^data:image\/(webp|jpeg)/);
  await page.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(top(page).locator('.nws-tag')).toHaveText('Nouveauté');
  await expect(top(page).locator('time')).toHaveText('Aujourd’hui');
  await expect(top(page).locator('img')).toHaveCount(1);
  expect(db.rows).toHaveLength(1);
  const image = db.rows[0].image;
  // Supprimer, puis annuler : tout revient, image comprise
  await page.locator('[data-nw="del"]').click();
  await expect(page.locator('#nws-body')).toContainText('Pas encore d’annonce');
  expect(db.rows).toHaveLength(0);
  await page.locator('.toast .t-act').click();
  await expect(top(page).locator('h3')).toHaveText('Mode <b>réunion</b>');
  expect(db.rows[0]).toMatchObject({ kind: 'new', image });
});

test('annonces : connecté sans droit → lecture seule ; hors connexion → les dernières reçues ; téléphone', async ({ page }) => {
  await page.context().addInitScript(MOCK);
  await as(page, { id: 'u-julie', email: 'julie@exemple.fr', name: 'Julie' });
  const db = await fakeNews(page, POSTS());
  await page.setViewportSize({ width: 390, height: 800 });
  await boot(page);
  // Sur téléphone, on y va depuis Paramètres
  await nav(page, 'settings');
  await page.locator('.m-links [data-nav="news"]').click();
  await expect(top(page).locator('h3')).toHaveText('Revérifier sans limite');
  await expect.poll(() => db.calls.some((c) => c.path === 'rpc/is_publisher')).toBe(true);
  await expect(page.locator('#nws-new')).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  // L'image au-dessus du texte
  const [v, t] = await Promise.all(['.nws-vis', '.nws-txt'].map((s) => top(page).locator(s).boundingBox()));
  expect(t.y).toBeGreaterThanOrEqual(v.y + v.height - 1);
  db.down = true;
  await page.reload();
  await page.waitForFunction(() => window.__appBoot && window.__app);
  await nav(page, 'news');
  await expect(cards(page)).toHaveText(['Plusieurs téléphones', 'Mode réunion']);
});
