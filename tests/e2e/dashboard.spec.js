// Tableau de bord : pile d'actions à faire, prochaine réunion, dernière réunion et chiffres.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test, expect } from '@playwright/test';
import { boot, nav, noModels, seedMeetings } from './helpers.js';
import { makeWav } from './cloud-fixtures.js';

test.beforeEach(({ page }) => noModels(page));

const act = (page) => page.locator('#dash-do .td-act');
const ring = (page) => page.locator('#dash-do .td-ring p');
const start = async (page) => {
  await boot(page);
  await seedMeetings(page);
  await page.reload();
  await page.waitForFunction(() => window.__appBoot && window.__app);
  await expect(act(page)).toBeVisible();
};
/** Une réunion à venir dans l'agenda gardé par ce navigateur. */
const plan = (page, title, inMin, extra = {}) => page.evaluate(([title, inMin, extra]) => {
  const s = Date.now() + inMin * 60000;
  localStorage.setItem('transcripteur.calendar', JSON.stringify({ events: [{ id: 'e1', title, start: s, end: s + 3600000, attendees: [], ...extra }] }));
}, [title, inMin, extra]);

test('« C’est fait » : la carte s’en va, l’anneau avance, et « Annuler » la remet', async ({ page }) => {
  await start(page);
  const total = Number((await ring(page).locator('small').textContent()).match(/sur (\d+)/)[1]);
  const first = await act(page).locator('h3').textContent();
  await expect(ring(page).locator('b')).toHaveText(String(total));
  await page.locator('[data-td="done"]').click();
  await expect(ring(page).locator('b')).toHaveText(String(total - 1));
  await expect(ring(page).locator('small')).toHaveText(`1 faite sur ${total}`);
  await expect(act(page).locator('h3')).not.toHaveText(first);
  // La même action est cochée dans Suivi des actions
  expect(await page.evaluate(async () => (await window.__app.History.list()).flatMap((d) => Object.values(d.actionState || {})))).toEqual(['done']);
  await page.locator('.toast button', { hasText: 'Annuler' }).click();
  await expect(ring(page).locator('b')).toHaveText(String(total));
  await expect(act(page).locator('h3')).toHaveText(first);
});

test('tout coché : l’anneau est plein et la page le dit', async ({ page }) => {
  await start(page);
  for (let n = Number(await ring(page).locator('b').textContent()); n > 0; n--) {
    await page.locator('[data-td="done"]').click();
    await expect(ring(page).locator('b')).toHaveText(String(n - 1));
  }
  await expect(page.locator('#dash-do')).toContainText('Tout est fait');
  await expect(act(page)).toHaveCount(0);
});

test('« Plus tard » : l’action passe à la fin, gardé après rechargement ; un tour complet revient au début', async ({ page }) => {
  await start(page);
  const n = Number(await ring(page).locator('b').textContent());
  const first = await act(page).locator('h3').textContent();
  const pos = page.locator('#dash-do .td-pos > span').first();
  await expect(pos).toHaveText(`1 sur ${n}`);
  await page.locator('[data-td="later"]').click();
  await expect(pos).toHaveText(`2 sur ${n}`);
  await expect(act(page).locator('h3')).not.toHaveText(first);
  await expect(ring(page).locator('b')).toHaveText(String(n)); // rien n'est coché
  await page.reload();
  await page.waitForFunction(() => window.__appBoot && window.__app);
  await expect(pos).toHaveText(`2 sur ${n}`);
  for (let i = 3; i <= n; i++) { await page.locator('[data-td="later"]').click(); await expect(pos).toHaveText(`${i} sur ${n}`); }
  await page.locator('[data-td="later"]').click();
  await expect(pos).toHaveText(`1 sur ${n}`);
  await expect(act(page).locator('h3')).toHaveText(first);
});

test('au clavier : après « Plus tard », le bouton garde la main', async ({ page }) => {
  await start(page);
  const h = await act(page).locator('h3').textContent();
  await page.locator('[data-td="done"]').focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(act(page).locator('h3')).not.toHaveText(h);
  await expect(page.locator('[data-td="later"]')).toBeFocused();
});

/** Une action qui ne se comprend pas seule, et rien d'autre à faire dans cette réunion. */
const vague = (page) => page.evaluate(() => window.__app.History.put({ id: 'd8', title: 'Point menuiseries', createdAt: Date.now() - 3600000, durationS: 60, status: 'done',
  segments: ['Le devis des menuiseries est faux.', 'Julie, tu peux t’en charger ?'].map((text, i) => ({ text, start: i * 8, end: i * 8 + 7, spk: 0, conf: 0.9 })), speakers: [{ name: 'Raf' }, { name: 'Julie' }] }));

test('action peu claire : la phrase dite juste avant est sous l’action, dans la pile et dans Suivi des actions', async ({ page }) => {
  await start(page);
  await vague(page);
  await page.reload();
  await page.waitForFunction(() => window.__appBoot && window.__app);
  await expect(ring(page).locator('b')).toHaveText('4');
  const n = Number(await ring(page).locator('b').textContent()), h = act(page).locator('h3');
  await expect(act(page).locator('.ab-ctx')).toHaveCount(0); // la première est claire
  for (let i = 1; i < n && !(await h.textContent()).includes('t’en charger'); i++) { const t = await h.textContent(); await page.locator('[data-td="later"]').click(); await expect(h).not.toHaveText(t); }
  await expect(act(page).locator('.ab-ctx')).toContainText('Le devis des menuiseries est faux.');
  await nav(page, 'actions');
  await expect(page.locator('#ab-glass .ab-tile', { hasText: 't’en charger' }).locator('.ab-ctx')).toContainText('Le devis des menuiseries est faux.');
});

test('le titre de la réunion ouvre le passage où l’action a été dite', async ({ page }) => {
  await start(page);
  const said = await act(page).locator('h3').textContent();
  await page.locator('[data-td="passage"]').click();
  await expect(page.locator('body')).toHaveAttribute('data-page', 'doc');
  await expect(page.locator('#transcript .segment.flash')).toContainText(said.slice(0, 20));
});

test('écoute : passage de l’action et réunion entière, sans quitter la page ; l’onde se remplit et un clic y avance', async ({ page }) => {
  await start(page);
  await expect(page.locator('#dash-last .td-pl')).toBeDisabled(); // pas d'audio gardé
  await page.evaluate(async (wav) => {
    const { Audios, History } = window.__app;
    const blob = new Blob([Uint8Array.from(atob(wav), (c) => c.charCodeAt(0))], { type: 'audio/wav' });
    for (const id of ['d1', 'd2']) { await Audios.put({ id: `au-${id}`, blob, name: `${id}.wav`, durationS: 420, createdAt: Date.now() }); await History.put({ ...(await History.get(id)), audioId: `au-${id}` }); }
  }, makeWav(420).toString('base64'));
  await page.reload();
  await page.waitForFunction(() => window.__appBoot && window.__app);
  const say = page.locator('#dash-do .td-listen'), all = page.locator('#dash-last .td-pl');
  const from = await say.getAttribute('data-t');
  await say.click();
  await expect(say).toHaveAttribute('aria-pressed', 'true');
  const secs = async (l) => { const [m, s] = (await l.textContent()).split(':').map(Number); return m * 60 + s; };
  await expect.poll(() => secs(say.locator('time'))).toBeGreaterThan(Number(from));
  // La réunion entière : un seul audio à la fois
  await expect(page.locator('#dash-last time')).toHaveText('07:00');
  await all.click();
  await expect(all).toHaveAttribute('aria-pressed', 'true');
  await expect(say).toHaveAttribute('aria-pressed', 'false');
  // Au milieu de l'onde
  await page.locator('#dash-last .td-wave').click();
  await expect.poll(() => secs(page.locator('#dash-last time'))).toBeGreaterThan(200);
  expect(await secs(page.locator('#dash-last time'))).toBeLessThan(230);
  expect(Number(await page.locator('#dash-last .td-play').evaluate((e) => e.style.getPropertyValue('--p')))).toBeGreaterThan(0.45);
  // Autre onglet : l'écoute s'arrête
  await nav(page, 'projects');
  await nav(page, 'home');
  await expect(all).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#dash-last time')).toHaveText('07:00');
});

test('« Ensuite » : agenda à relier, réunion du jour avec « la dernière fois », réunion lointaine, réunion en direct', async ({ page }) => {
  await start(page);
  // Une réunion d'aujourd'hui : le lundi, celles de l'exemple sont toutes de la semaine d'avant
  await page.evaluate(() => window.__app.History.put({ id: 'jour', title: 'Point du jour', createdAt: Date.now() - 1000, segments: [{ start: 0, end: 2, text: 'Bonjour.' }] }));
  await page.reload();
  await page.waitForFunction(() => window.__appBoot && window.__app);
  const next = page.locator('#dash-next');
  await expect(next).toContainText('Relie ton agenda');
  // La semaine en cours : 7 jours, aujourd'hui repéré, les jours de réunion marqués
  await expect(next.locator('.td-week span')).toHaveCount(7);
  await expect(next.locator('.td-week .on b')).toHaveText(String(await page.evaluate(() => new Date().getDate())));
  const week = await page.evaluate(async () => {
    const t = new Date(), monday = new Date(t.getFullYear(), t.getMonth(), t.getDate() - ((t.getDay() + 6) % 7)).getTime();
    const list = (await window.__app.History.list()).map((d) => new Date(d.createdAt)).filter((d) => d.getTime() >= monday);
    return { n: list.length, days: new Set(list.map((d) => d.toDateString())).size };
  });
  expect(week.n).toBeGreaterThan(0);
  await expect(next.locator('.td-week .has')).toHaveCount(week.days);
  await expect(next.locator('.td-week-n')).toHaveText(new RegExp(`^${week.n} réunions? transcrites? cette semaine$`));
  await next.locator('[data-em="calendar"]').click();
  await expect(page.locator('body')).toHaveAttribute('data-page', 'calendar');

  await plan(page, 'Point équipe projet Ledona', 100);
  await nav(page, 'home');
  await expect(next.locator('h3')).toHaveText('Point équipe projet Ledona');
  await expect(next.locator('.td-sub')).toContainText(/dans 1 h (39|40)|jeudi|lundi|mardi|mercredi|vendredi|samedi|dimanche/i);
  await expect(next.locator('.td-told')).toContainText('encore à faire');
  await expect(next.locator('.td-told')).toContainText('scan 3D');

  await plan(page, 'Comité de pilotage', 6 * 1440);
  await nav(page, 'projects');
  await nav(page, 'home');
  await expect(next.locator('h3')).toHaveText('Comité de pilotage');
  await expect(next.locator('.td-told')).toHaveCount(0);
  await expect(next.locator('.td-bar')).toHaveCount(0);

  await plan(page, 'Comité de pilotage', -20, { joinUrl: 'https://teams.microsoft.com/l/x' });
  await nav(page, 'projects');
  await nav(page, 'home');
  await expect(next.locator('.td-sub')).toContainText('En cours');
  await expect(next.locator('a.btn')).toHaveText('Rejoindre');
  await next.locator('[data-rec-ev]').click();
  await expect(page.locator('body')).toHaveAttribute('data-page', 'record');
  await expect(page.locator('#rec-event')).toContainText('Comité de pilotage');
});

test('chiffres et dernière réunion ; sans réunion : seulement l’invitation à commencer', async ({ page }) => {
  await boot(page);
  await expect(page.locator('#dash-do')).toContainText('Ta première réunion t’attend');
  await expect(page.locator('#dash-last')).toBeHidden();
  await expect(page.locator('#dash-stats')).toBeHidden();
  await seedMeetings(page);
  await nav(page, 'projects');
  await nav(page, 'home');
  await expect(page.locator('#dash-stats')).toContainText('2 réunions');
  await expect(page.locator('#dash-stats')).toContainText('90 % de compréhension');
  await expect(page.locator('#dash-last .td-chips')).toContainText('action');
  await expect(page.locator('#dash-last .td-wave rect').first()).toBeAttached();
});

test('téléphone : tout s’empile, rien ne dépasse', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await start(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  expect(await page.locator('.td-pile, .td-act, .td-card, .td-btns button').evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth + 1).length)).toBe(0);
});

const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
test.describe('accessibilité', () => {
  test.use({ bypassCSP: true }); // le navigateur de test seulement : pour injecter axe
  for (const theme of ['dark', 'light']) {
    test(`tableau de bord rempli : aucune violation WCAG (thème ${theme === 'dark' ? 'sombre' : 'clair'})`, async ({ page }) => {
      await page.addInitScript((t) => localStorage.setItem('transcripteur.theme', t), theme);
      await page.setViewportSize({ width: 1500, height: 950 });
      await boot(page);
      await plan(page, 'Point équipe projet Ledona', 5, { joinUrl: 'https://teams.microsoft.com/l/x' });
      await seedMeetings(page);
      await page.reload();
      await page.waitForFunction(() => window.__appBoot && window.__app);
      await expect(act(page)).toBeVisible();
      await page.addStyleTag({ content: '.view.active, .view.active > * { animation: none !important; } .hover-glow { display: none !important; }' });
      await page.waitForTimeout(500);
      await page.evaluate(AXE);
      const bad = await page.evaluate(async () => (await window.axe.run('.view-dash', { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'] })).violations.map((v) => `${v.id} : ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`));
      expect(bad).toEqual([]);
    });
  }
});
