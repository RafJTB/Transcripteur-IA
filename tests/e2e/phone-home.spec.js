// Téléphone : un seul écran (js/ui/phone-home.js). Enregistrer, envoyer sur Google Drive, questionner l'Assistant ; rien d'autre.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { test, expect, boot, noModels, watchSphere } from './helpers.js';
import { fakeDrive } from './mocks/drive.js';

const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
test.use({
  launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
  permissions: ['microphone'],
  viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, bypassCSP: true,
});

/** Compte Google relié (`ms` : durée de la connexion ; négatif : expirée). */
const google = (context, ms = 3600e3) => context.addInitScript((ms) => {
  localStorage.setItem('transcripteur.cloud.user', JSON.stringify({ email: 'raf@exemple.fr', name: 'Raf', picture: '' }));
  sessionStorage.setItem('transcripteur.cloud.silent', '1');
  sessionStorage.setItem('transcripteur.cloud.token', JSON.stringify({ value: 'faux', exp: Date.now() + ms }));
}, ms);
const docs = (page) => page.evaluate(() => window.__app.History.list().then((l) => l.map((d) => ({ id: d.id, status: d.status, where: d.audioWhere, owner: d.owner }))));
const audiosIn = (files) => [...files.values()].filter((f) => f.appProperties.kind === 'audio').length;
const title = (page) => page.locator('#ph-title'), sub = (page) => page.locator('#ph-sub');

async function record(page) {
  await page.locator('#rec-main').tap();
  await expect.poll(() => page.evaluate(() => window.__app.recorderState())).toBe('recording');
  await page.waitForTimeout(1300);
  await page.locator('#fx-stop').tap();
  await expect(page.locator('#focus')).toBeHidden();
}

test('un seul écran : la sphère, le compte et l’Assistant ; aucune autre page ne s’ouvre', async ({ page, context }) => {
  await fakeDrive(context);
  await google(context);
  await boot(page);
  await expect(title(page)).toHaveText('Touche pour parler');
  await expect(page.locator('#ph-foot')).toHaveText('Relié à ton Google Drive');
  for (const s of ['.sidebar', '.topbar', '.views', '.panel', '.rec-dock', '#file-input', '#hist-search']) await expect(page.locator(s)).toBeHidden();
  // Trois boutons, pas un de plus
  expect(await page.locator('button:visible').evaluateAll((l) => l.filter((b) => !b.closest('[inert]')).map((b) => b.id))).toEqual(['ph-me', 'rec-main', 'ph-ask']);
  await page.evaluate(() => document.querySelector('[data-nav="settings"]').click());
  await expect(title(page)).toBeVisible();
  await expect(page.locator('body')).toHaveAttribute('data-page', 'record');
  // Le compte : changer ou se déconnecter, sans lien vers Paramètres
  await page.locator('#ph-me').tap();
  await expect(page.locator('#user-menu')).toContainText('raf@exemple.fr');
  await expect(page.locator('#um-logout')).toBeVisible();
  await expect(page.locator('#um-settings')).toBeHidden();
  // Tourné : toujours le même écran, et rien ne déborde
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(page.locator('.sidebar')).toBeHidden();
  for (const s of ['#rec-main', '#ph-title', '#ph-ask']) {
    const b = await page.locator(s).boundingBox();
    expect(b.x).toBeGreaterThanOrEqual(0); expect(b.x + b.width).toBeLessThanOrEqual(844);
    expect(b.y).toBeGreaterThanOrEqual(0); expect(b.y + b.height).toBeLessThanOrEqual(390);
  }
});

test('ordinateur étroit et iPad en écran partagé : l’interface complète reste là', async ({ browser }) => {
  for (const o of [{ hasTouch: false, isMobile: false, viewport: { width: 390, height: 800 } }, { hasTouch: true, isMobile: true, viewport: { width: 375, height: 1100 }, screen: { width: 820, height: 1180 } }]) {
    const ctx = await browser.newContext(o), p = await ctx.newPage();
    await boot(p);
    await expect(p.locator('#nav')).toBeVisible();
    await expect(p.locator('#ph')).toHaveCount(0);
    await ctx.close();
  }
});

test('enregistrer → une seule question → Google Drive ; les suivants partent seuls', async ({ page, context }) => {
  const files = await fakeDrive(context);
  await google(context);
  const models = [];
  context.on('request', (r) => { if (/huggingface\.co|\/models\/onnx/.test(r.url())) models.push(r.url()); });
  await boot(page);
  await record(page);
  await expect(title(page)).toHaveText('C’est enregistré');
  // Tant qu'on n'a pas répondu, le son ne sort pas du téléphone
  await expect(page.locator('#modal-title')).toHaveText('Envoyer sur Google Drive ?');
  await expect(page.locator('#modal-text')).toHaveText('Les prochains partiront tout seuls.');
  await expect(page.locator('#modal-ico svg')).toBeVisible();
  await page.evaluate(() => window.__app.syncNow({ quiet: true }));
  expect(audiosIn(files)).toBe(0);
  await page.locator('#modal-ok').tap();
  await expect(sub(page)).toHaveText(/^\d+ s, bien arrivées? sur ton Google Drive\. Ouvre l’appli sur ton PC pour lire le texte\.$/);
  await expect(page.locator('#ph-foot')).toHaveText('Touche la sphère pour recommencer');
  expect(audiosIn(files)).toBe(1);
  // (place rendue au téléphone, et aucun modèle téléchargé)
  const [d] = await docs(page);
  expect(d).toMatchObject({ status: 'waiting', where: 'drive', owner: 'raf@exemple.fr' });
  expect(await page.evaluate((id) => window.__app.Audios.get(id).then((a) => !!a?.blob), d.id)).toBe(false);
  await record(page);
  await expect.poll(() => audiosIn(files)).toBe(2);
  await expect(page.locator('#modal')).toBeHidden();
  expect(models).toEqual([]);
});

test('« Annuler » : rien ne part, puis « Envoyer » quand on veut', async ({ page, context }) => {
  const files = await fakeDrive(context);
  await google(context);
  await boot(page);
  await record(page);
  await expect(page.locator('#modal-cancel')).toHaveText('Annuler');
  await page.locator('#modal-cancel').tap();
  await expect(sub(page)).toContainText('est gardé sur ce téléphone.');
  await page.evaluate(() => window.__app.syncNow({ quiet: true }));
  expect(audiosIn(files)).toBe(0);
  // Se déconnecter le cacherait : l'appli le dit, et ne propose pas de l'effacer
  await page.locator('#ph-me').tap();
  await page.locator('#um-logout').tap();
  await expect(page.locator('#modal-text')).toContainText('Un enregistrement n’est pas encore envoyé');
  await expect(page.locator('#modal-check')).toBeHidden();
  await page.locator('#modal-cancel').tap();
  await page.locator('[data-ph="send"]').tap();
  await page.locator('#modal-ok').tap();
  await expect.poll(() => audiosIn(files)).toBe(1);
  await expect(sub(page)).toContainText('sur ton Google Drive. Ouvre l’appli sur ton PC');
});

test('sans compte : gardé et signalé ; relié ensuite, il part après accord', async ({ page, context }) => {
  const files = await fakeDrive(context);
  await boot(page);
  await expect(page.locator('[data-ph="google"]')).toHaveText('Se connecter avec Google');
  await record(page);
  await expect(page.locator('#modal')).toBeHidden(); // pas de question inutile
  await expect(sub(page)).toContainText('est gardé sur ce téléphone.');
  await expect(page.locator('[data-ph="google"]')).toBeVisible();
  await google(context);
  await boot(page);
  await expect(title(page)).toHaveText('C’est enregistré'); // (retour de chez Google : il n'est pas oublié)
  await page.locator('[data-ph="send"]').tap();
  await expect(page.locator('#modal-title')).toHaveText('Envoyer sur Google Drive ?');
  expect(audiosIn(files)).toBe(0);
  await page.locator('#modal-ok').tap();
  await expect.poll(() => audiosIn(files)).toBe(1);
  expect(await docs(page)).toMatchObject([{ where: 'drive', owner: 'raf@exemple.fr' }]);
});

test('jeter un essai : pendant l’enregistrement, ou après s’il n’est pas parti', async ({ page }) => {
  await boot(page);
  await page.locator('#rec-main').tap();
  await expect(page.locator('#fx-del')).toBeVisible();
  await expect(page.locator('#fx-min')).toHaveCount(0);
  await expect(page.locator('#fx-text')).toContainText('Ton PC écrira le texte.');
  await page.locator('#fx-del').tap();
  await page.locator('#modal-ok').tap();
  await expect(page.locator('#focus')).toBeHidden();
  await expect(title(page)).toHaveText('Touche pour parler');
  expect(await docs(page)).toEqual([]);
  await record(page);
  await page.locator('[data-ph="drop"]').tap();
  await expect(page.locator('#modal-text')).toContainText('définitivement effacé');
  await page.locator('#modal-ok').tap();
  await expect(title(page)).toHaveText('Touche pour parler');
  expect(await docs(page)).toEqual([]);
});

test('connexion expirée, réseau coupé : rien n’est perdu, et l’écran le dit', async ({ page, context }) => {
  const files = await fakeDrive(context);
  await google(context, -1000);
  await context.addInitScript(() => localStorage.setItem('transcripteur.audio.where', 'drive'));
  await boot(page);
  await record(page);
  await expect(sub(page)).toContainText('Ta connexion Google a expiré');
  await expect(page.locator('[data-ph="google"]')).toHaveText('Se reconnecter à Google');
  await expect(page.locator('#ph-me')).toHaveAttribute('data-st', 'warn');
  await context.setOffline(true);
  await expect(page.locator('#ph-foot')).toContainText('Pas de réseau');
  // Le réseau et la connexion reviennent : il part tout seul
  await page.evaluate(() => sessionStorage.setItem('transcripteur.cloud.token', JSON.stringify({ value: 'faux', exp: Date.now() + 3600e3 })));
  await context.setOffline(false);
  await expect.poll(() => audiosIn(files)).toBe(1);
  await expect(page.locator('#ph-foot')).toHaveText('Touche la sphère pour recommencer');
});

test('appli fermée en plein enregistrement : le son est récupéré', async ({ page }) => {
  await boot(page);
  await page.evaluate(async () => {
    await window.__app.RecChunks.add('r1', 0, new Blob([new Uint8Array(3000)], { type: 'audio/mp4' }));
    localStorage.setItem('transcripteur.rec.active', JSON.stringify({ id: 'r1', live: false, later: true, language: 'fr', mime: 'audio/mp4', startedAt: Date.now() - 60_000 }));
  });
  await boot(page);
  await expect(sub(page)).toContainText('est gardé sur ce téléphone.');
  expect(await docs(page)).toMatchObject([{ id: 'r1', status: 'waiting', where: 'local' }]);
});

test('sphère touchée pendant le démarrage : l’enregistrement en cours n’est pas pris pour un plantage', async ({ page, context }) => {
  await boot(page); // (premier chargement fait)
  // Moteur lent à démarrer, et un ancien enregistrement interrompu à récupérer
  await context.route('**/js/asr-worker.js*', async (r) => { await new Promise((x) => setTimeout(x, 4000)); await r.continue(); });
  await page.evaluate(async () => {
    for (const k of await caches.keys()) await caches.delete(k);
    await window.__app.RecChunks.add('vieux', 0, new Blob([new Uint8Array(3000)], { type: 'audio/mp4' }));
    localStorage.setItem('transcripteur.rec.active', JSON.stringify({ id: 'vieux', live: false, later: true, language: 'fr', mime: 'audio/mp4', startedAt: Date.now() - 60_000 }));
  });
  await boot(page);
  await page.locator('#rec-main').tap();
  await expect.poll(() => page.evaluate(() => window.__app.recorderState())).toBe('recording');
  await page.waitForTimeout(6000);
  expect(await docs(page)).toEqual([]);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('transcripteur.rec.active'))?.id)).toBeTruthy();
  await page.locator('#fx-stop').tap();
  await expect.poll(async () => (await docs(page)).length).toBe(2);
  await expect(sub(page)).toContainText('Tes 2 enregistrements sont gardés sur ce téléphone.');
});

test('sphère toujours en mouvement, arrêtée sous l’Assistant ; bande de l’heure assortie ; fenêtre centrée', async ({ page, context }) => {
  await google(context);
  await boot(page);
  const sphere = await watchSphere(page), moves = async () => (await sphere()).draws > 1;
  const bar = () => page.evaluate(() => document.querySelector('meta[name=theme-color]').content);
  await page.waitForTimeout(4000); // (bien après l'arrivée)
  expect(await moves()).toBe(true);
  await page.locator('#ph-ask').tap();
  await page.waitForTimeout(300);
  expect((await sphere(700)).draws).toBe(0);
  await page.locator('.dash-close').tap();
  await expect.poll(moves).toBe(true);
  const home = await bar();
  await page.locator('#rec-main').tap();
  await expect.poll(bar).toBe('#000000');
  await expect.poll(() => page.evaluate(() => window.__app.recorderState())).toBe('recording');
  await page.waitForTimeout(1300);
  await page.locator('#fx-stop').tap();
  await expect(page.locator('#modal')).toBeVisible();
  expect(await bar()).not.toBe(home); // (assombrie, comme l'écran derrière la carte)
  await expect(page.locator('.toast', { hasText: 'Garde l’écran allumé' })).toHaveCount(0);
  const box = await page.locator('#modal .modal-box').boundingBox();
  expect(Math.abs(box.x - (page.viewportSize().width - box.x - box.width))).toBeLessThan(1.5);
  expect(await moves()).toBe(true);
  await page.locator('#modal-cancel').tap();
  await expect.poll(bar).toBe(home);
});

test('messages et compte : la même carte, entière à l’écran dans les deux sens ; toucher à côté ferme le compte', async ({ page, context }) => {
  await fakeDrive(context);
  await google(context);
  await boot(page);
  const inside = async (sel) => {
    await page.waitForTimeout(600); // (arrivée de la carte)
    const b = await page.locator(sel).boundingBox(), v = page.viewportSize();
    expect(Math.abs(b.x - (v.width - b.x - b.width))).toBeLessThan(1.5);
    expect(b.y).toBeGreaterThanOrEqual(34); // (le dessin dépasse en haut)
    expect(b.y + b.height).toBeLessThanOrEqual(v.height);
  };
  for (const size of [{ width: 390, height: 844 }, { width: 320, height: 568 }, { width: 844, height: 390 }]) {
    await page.setViewportSize(size);
    await page.locator('#ph-me').tap();
    await expect(page.locator('#ph-link')).toHaveText('Relié à ton Google Drive');
    await inside('#user-menu');
    await page.touchscreen.tap(size.width / 2, size.height - 4);
    await expect(page.locator('#user-menu')).toBeHidden();
    await page.locator('#ph-me').tap();
    await page.locator('#um-logout').tap();
    await expect(page.locator('#modal-check')).toBeVisible();
    await inside('#modal .modal-box');
    await page.locator('#modal-cancel').tap();
  }
});

test('l’Assistant : plein écran, répond, cite sans ouvrir de page, et rend la sphère', async ({ page, context }) => {
  await noModels(page);
  await context.addInitScript(() => localStorage.setItem('transcripteur.assistant.engine', 'search'));
  await boot(page);
  await page.evaluate(() => window.__app.History.put({ id: 'd1', title: 'Réunion de chantier', createdAt: Date.now(), durationS: 60, status: 'done', audioId: null, segments: [{ start: 0, end: 4, text: 'Marc relance le bureau d’études avant jeudi.' }] }));
  await page.locator('#ph-ask').tap();
  await expect(page.locator('#asst-panel')).toBeVisible();
  await expect(title(page)).toBeHidden();
  const b = await page.locator('#chat-form').boundingBox();
  expect(b.y + b.height).toBeLessThanOrEqual(844);
  await page.locator('#chat-input').fill('Qui relance le bureau d’études ?');
  await page.locator('.chat-send').tap();
  await expect(page.locator('#chat .msg.bot')).toContainText('avant jeudi');
  await expect(page.locator('#chat')).not.toContainText('Paramètres');
  await page.locator('#chat [data-open]').first().tap();
  await expect(page.locator('#toasts')).toContainText('se lit en entier sur ton PC');
  await expect(page.locator('#asst-panel')).toBeVisible();
  // Brancher une IA se fait ici ; toucher celle qui est choisie rouvre sa clé
  await page.locator('#ai-connect').tap();
  await expect(page.locator('.ai-more')).toBeHidden();
  await page.locator('[data-ai="mistral"]').tap();
  await page.locator('.ai-key input').fill('cle-de-test');
  await page.locator('.ai-key button').tap();
  await page.locator('#ai-connect').tap();
  await page.locator('[data-ai="mistral"]').tap();
  await expect(page.locator('.ai-key input')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.locator('.dash-close').tap();
  await expect(title(page)).toBeVisible();
  await expect(page.locator('#ph-ask')).toBeFocused();
});

for (const theme of ['dark', 'light']) {
  test(`accessibilité : aucune violation (thème ${theme === 'dark' ? 'sombre' : 'clair'})`, async ({ page, context }) => {
    await context.addInitScript((t) => localStorage.setItem('transcripteur.theme', t), theme);
    await boot(page);
    await page.addScriptTag({ content: AXE });
    const check = async (what) => {
      const v = await page.evaluate(() => window.axe.run(document, { resultTypes: ['violations'] }).then((r) => r.violations.map((x) => `${x.id} : ${x.nodes.map((n) => n.target.join(' ')).slice(0, 4).join(' | ')}`)));
      expect(v, what).toEqual([]);
    };
    await check('prêt, sans compte');
    await record(page);
    await expect(page.locator('[data-ph="drop"]')).toBeVisible();
    await check('enregistré, pas envoyé');
    await page.locator('[data-ph="drop"]').tap();
    await page.waitForTimeout(600);
    await check('message');
    await page.locator('#modal-cancel').tap();
    await fakeDrive(context);
    await google(context);
    await boot(page);
    await page.addScriptTag({ content: AXE });
    await page.locator('#ph-me').tap();
    await page.waitForTimeout(600);
    await check('compte');
    await page.locator('#um-logout').tap();
    await page.waitForTimeout(600);
    await check('se déconnecter');
    await page.locator('#modal-cancel').tap();
    await page.locator('#ph-ask').tap();
    await page.waitForTimeout(600);
    await check('Assistant');
  });
}
