// Page « Suivi des actions » : la liste (téléphone ; sur ordinateur, le carrousel seul, voir actions-carousel.spec.js).
import { test, expect, boot, nav, seedMeetings } from './helpers.js';

/** Compteur d'une tuile ; une tuile choisie (ses actions dans la liste). */
const count = (page, st) => page.locator(`#ab-stats [data-ab-status="${st}"] b`);
const show = (page, st) => page.locator(`#ab-stats [data-ab-status="${st}"]`).click();

/** Une action qui ne se comprend pas seule, et rien d'autre à faire dans cette réunion. */
const vague = (page) => page.evaluate(() => window.__app.History.put({ id: 'd8', title: 'Point menuiseries', createdAt: Date.now() - 3600000, durationS: 60, status: 'done',
  segments: ['Le devis des menuiseries est faux.', 'Julie, tu peux t’en charger ?'].map((text, i) => ({ text, start: i * 8, end: i * 8 + 7, spk: 0, conf: 0.9 })), speakers: [{ name: 'Raf' }, { name: 'Julie' }] }));

test('suivi des actions : compteurs, responsables, cocher (repris dans la réunion), regrouper, copier', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.setViewportSize({ width: 700, height: 900 });
  await boot(page);
  await seedMeetings(page);
  await vague(page);
  await nav(page, 'actions');
  const rows = page.locator('.ab-row');
  await expect(rows.first()).toBeVisible();
  const n = await rows.count();
  await expect(count(page, 'todo')).toHaveText(String(n));
  // Responsables : Julie (« tu peux t’en charger ? ») et Marc (« va relancer le BET »)
  await expect(page.locator('#ab-people')).toContainText('Julie');
  await expect(page.locator('#ab-people')).toContainText('Marc');
  // Confiée à Julie juste après avoir été dite : une seule ligne, avec son nom
  await expect(rows.filter({ hasText: 'données du scan' })).toHaveCount(1);
  await expect(rows.filter({ hasText: 'données du scan' }).locator('.ab-who')).toContainText('Julie');
  // Action qui ne se comprend pas seule : la phrase d'avant dit de quoi il s'agit ; une action claire n'en a pas
  await expect(rows.filter({ hasText: 't’en charger' }).locator('.ab-ctx')).toContainText('Juste avant : «\u00a0Le devis des menuiseries est faux.');
  await expect(rows.filter({ hasText: 'relancer le BET' }).locator('.ab-ctx')).toHaveCount(0);
  await page.locator('#ab-people [data-ab-who="Marc"]').click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('relancer le BET');
  // Cocher : l'action passe dans « Faites » et l'état est enregistré dans la réunion
  await rows.first().locator('[data-ab-done]').click();
  await expect(rows).toHaveCount(0);
  await expect(count(page, 'done')).toHaveText('1');
  const st = await page.evaluate(async () => Object.values((await window.__app.History.get('d1')).actionState || {}));
  expect(st).toContain('done');
  await show(page, 'done');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toHaveClass(/done/);
  // Tout le monde, toutes les actions à faire, regroupées par réunion
  await page.locator('#ab-people [data-ab-who="*"]').click();
  await show(page, 'todo');
  await page.locator('#ab-by [data-ab-by="meeting"]').click();
  await expect(page.locator('.ab-group').first()).toContainText(/Ledona|Lot Gros/);
  // Copier la liste (par responsable)
  await page.locator('#ab-copy').click();
  const txt = await page.evaluate(() => navigator.clipboard.readText());
  expect(txt).toMatch(/Julie :\n- \[ \]/);
  // Ouvrir la réunion d'une action : sur le passage où elle est dite (éclairé)
  await rows.first().locator('[data-ab-open]').click();
  await expect(page.locator('body')).toHaveAttribute('data-page', 'doc');
  await expect(page.locator('[data-dtab="tr"]')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#transcript .segment.flash')).toHaveCount(1);
  // Recherche
  await nav(page, 'actions');
  await page.locator('#ab-q').fill('grue');
  await expect(rows).toHaveCount(1);
});
