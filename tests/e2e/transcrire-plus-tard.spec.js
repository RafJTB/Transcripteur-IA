// « Transcrire plus tard » : la tablette n'enregistre que le son, l'envoie dans Google Drive, et le PC transcrit.
// (fenêtre étroite : iPad en écran partagé ; le téléphone a son propre écran, phone-home.spec)
import { test, expect, boot, nav, noModels } from './helpers.js';
import { fakeDrive } from './mocks/drive.js';

const IPAD = 'Mozilla/5.0 (iPad; CPU OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1';
test.use({
  launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
  permissions: ['microphone'],
  userAgent: IPAD,
  viewport: { width: 393, height: 852 },
});

const quiet = () => { localStorage.setItem('transcripteur.auto', '0'); localStorage.setItem('transcripteur.onboarded', '1'); };
const google = (exp = 3600e3) => [(ms) => {
  localStorage.setItem('transcripteur.cloud.user', JSON.stringify({ email: 'raf@exemple.fr', name: 'Raf', picture: '' }));
  sessionStorage.setItem('transcripteur.cloud.silent', '1');
  sessionStorage.setItem('transcripteur.cloud.token', JSON.stringify({ value: 'faux', exp: Date.now() + ms }));
}, exp];
const docs = (page) => page.evaluate(() => window.__app.History.list().then((l) => l.map((d) => ({ id: d.id, status: d.status, where: d.audioWhere, audioId: d.audioId, n: d.segments.length, dur: d.durationS }))));
const hasAudio = (page, id) => page.evaluate((x) => window.__app.Audios.get(x).then((a) => !!a?.blob?.size), id);
const audiosIn = (files) => [...files.values()].filter((f) => f.appProperties.kind === 'audio').length;

/** Enregistre 2 s de son, puis arrête. */
async function record(page) {
  await page.locator('#nav-rec').evaluate((b) => b.click());
  await expect(page.locator('body')).toHaveAttribute('data-page', 'record');
  await page.locator('#rec-main').click();
  await expect.poll(() => page.evaluate(() => window.__app.recorderState())).toBe('recording');
  await expect(page.locator('#fx-text')).toContainText('Tu le transcriras plus tard');
  await expect(page.locator('#fx-state')).toHaveText('Enregistrement');
  // Rien ne tourne en direct : c'est ce qui fait chauffer
  expect(await page.evaluate(() => [window.__app.state.live, window.__app.state.phase, window.__app.state.loadedKey ?? null])).toEqual([null, 'idle', null]);
  // Écran d'enregistrement léger : fond uni, sans flou à refaire à chaque image, et l'appli n'est pas dessinée derrière
  expect(await page.evaluate(() => { const f = getComputedStyle(document.querySelector('#focus')); return [f.backdropFilter, f.backgroundColor, getComputedStyle(document.querySelector('.app')).visibility]; })).toEqual(['none', 'rgb(0, 0, 0)', 'hidden']);
  await page.waitForTimeout(2000);
  await expect(page.locator('#fx-time')).not.toHaveText('00:00');
  await page.locator('#fx-stop').click();
  await expect(page.locator('.app')).toHaveCSS('visibility', 'visible');
}

test('iPad → Google Drive → PC : le son part de la tablette, le PC le transcrit', async ({ page, context, browser }) => {
  const files = await fakeDrive(context);
  await context.addInitScript(quiet);
  await context.addInitScript(...google());
  const models = [];
  page.context().on('request', (r) => { if (/huggingface\.co|\/models\/onnx/.test(r.url())) models.push(r.url()); });
  await boot(page);
  await record(page);

  // La question : Google Drive d'abord. Tant qu'elle n'a pas de réponse, le son ne sort pas de l'appareil
  const ask = page.locator('#store-modal');
  await expect(ask).toContainText('Pour le transcrire sur ton PC, choisis ton Google Drive.');
  await expect(ask.locator('[data-where]')).toHaveCount(2);
  await expect(ask.locator('[data-where="drive"]')).toBeFocused();
  await page.evaluate(() => window.__app.syncNow());
  expect(audiosIn(files)).toBe(0);
  expect(await docs(page)).toMatchObject([{ status: 'waiting', where: 'local', n: 0 }]);
  await ask.locator('[data-where="drive"]').click();

  await expect(page.locator('#resume-title')).toHaveText('À transcrire');
  await expect.poll(() => audiosIn(files)).toBe(1);
  await expect(page.locator('#resume-sub')).toHaveText('Envoyé sur ton Google Drive. Ouvre l’appli sur ton PC pour le transcrire.');
  await expect(page.locator('#btn-resume')).toHaveText('Transcrire ici');
  const [d] = await docs(page);
  expect(d.dur).toBeGreaterThan(1.5);
  expect(await hasAudio(page, d.audioId)).toBe(false); // place libérée sur le téléphone
  expect(models, 'aucun modèle téléchargé par le téléphone').toEqual([]);

  // Sur le PC : le tableau de bord le propose, un clic suffit
  const pc = await browser.newContext({ userAgent: undefined, viewport: { width: 1440, height: 900 } });
  await fakeDrive(pc, files);
  await pc.addInitScript(quiet);
  await pc.addInitScript(...google());
  const p2 = await pc.newPage();
  await noModels(p2);
  await boot(p2);
  await expect(p2.locator('#dash-last .td-lbl')).toHaveText('À transcrire', { timeout: 20_000 });
  await expect(p2.locator('.td-week-n')).toHaveText('Aucune réunion transcrite cette semaine');
  await p2.locator('#dash-last [data-td="transcribe"]').click();
  await expect(p2.locator('body')).toHaveAttribute('data-page', 'doc');
  await expect.poll(() => hasAudio(p2, d.audioId)).toBe(true);
  // (modèles bloqués dans ce test : la transcription a bien démarré, puis attend « Reprendre »)
  await expect.poll(() => docs(p2).then((l) => l[0].status), { timeout: 30_000 }).toBe('interrupted');
  await expect(p2.locator('#btn-resume')).toHaveText('Reprendre');
  await pc.close();
});

test('connexion Google expirée à la fin : le son reste sur l’appareil, avec « Se reconnecter »', async ({ page, context }) => {
  const files = await fakeDrive(context);
  await context.addInitScript(quiet);
  await context.addInitScript(...google());
  await boot(page);
  await page.evaluate(() => sessionStorage.setItem('transcripteur.cloud.token', JSON.stringify({ value: 'faux', exp: Date.now() - 1000 })));
  await record(page);
  await page.locator('#store-modal [data-where="drive"]').click();
  await expect(page.locator('#resume-sub')).toContainText('Pas encore envoyé : ta connexion Google a expiré.');
  await expect(page.locator('#btn-resume-google')).toBeVisible();
  // Le texte garde toute la largeur, au-dessus des deux boutons
  const [txt, b1, b2] = await Promise.all(['.resume-text', '#btn-resume', '#btn-resume-google'].map((s) => page.locator(s).boundingBox()));
  expect(txt.width).toBeGreaterThan(250);
  for (const b of [b1, b2]) { expect(b.y).toBeGreaterThanOrEqual(txt.y + txt.height); expect(b.x + b.width).toBeLessThanOrEqual(393); }
  const [d] = await docs(page);
  expect(await hasAudio(page, d.audioId)).toBe(true);
  expect(audiosIn(files)).toBe(0);
});

test('sans compte Google : gardé sur l’appareil, et transcrit ici si on veut', async ({ page, context }) => {
  await context.addInitScript(quiet);
  await noModels(page);
  await boot(page);
  await record(page);
  await expect(page.locator('#store-modal [data-where="drive"]')).toBeDisabled();
  await page.locator('#store-modal [data-where="local"]').click();
  await expect(page.locator('#resume-sub')).toContainText('Audio gardé seulement sur cet appareil.');
  await nav(page, 'projects');
  await expect(page.locator('.proj-row .pr-chip.todo')).toHaveText('À transcrire');
  await page.locator('.proj-row').click();
  await page.locator('#btn-resume').click();
  await expect.poll(() => docs(page).then((l) => l[0].status), { timeout: 30_000 }).toBe('interrupted');
});

test('audio pas encore arrivé : la réunion reste à transcrire', async ({ page, context }) => {
  await fakeDrive(context);
  await context.addInitScript(quiet);
  await context.addInitScript(...google());
  await boot(page);
  await page.evaluate(async () => {
    const d = { id: 'w1', createdAt: Date.now(), title: 'Point chantier', source: '', audioId: 'w1', audioWhere: 'drive', status: 'waiting', durationS: 60, segments: [], owner: 'raf@exemple.fr' };
    await window.__app.History.put(d);
    window.__app.showDoc(d);
  });
  await nav(page, 'projects');
  await page.locator('.proj-row').click();
  await page.locator('#btn-resume').click();
  await expect(page.getByText('L’audio n’est pas encore arrivé.')).toBeVisible();
  expect(await docs(page)).toMatchObject([{ status: 'waiting', audioId: 'w1' }]);
  await expect(page.locator('#resume-title')).toHaveText('À transcrire');
});

test('page fermée en plein enregistrement : le son est récupéré, à transcrire plus tard', async ({ page, context }) => {
  await context.addInitScript(quiet);
  await boot(page);
  await page.evaluate(async () => {
    await window.__app.RecChunks.add('r1', 0, new Blob([new Uint8Array(3000)], { type: 'audio/mp4' }));
    localStorage.setItem('transcripteur.rec.active', JSON.stringify({ id: 'r1', live: false, later: true, language: 'fr', mime: 'audio/mp4', startedAt: Date.now() - 60_000 }));
  });
  await boot(page);
  await page.locator('#store-modal [data-where="local"]').click();
  expect(await docs(page)).toMatchObject([{ id: 'r1', status: 'waiting', where: 'local' }]);
  expect(await hasAudio(page, 'r1')).toBe(true);
});

test('écran d’enregistrement : la sphère bouge toujours, moins souvent dessinée après 20 s, et reprend au toucher', async ({ page, context }) => {
  await context.addInitScript(quiet);
  await boot(page);
  await page.locator('#nav-rec').evaluate((b) => b.click());
  await page.locator('#rec-main').click();
  await expect(page.locator('#fx-sphere')).toBeVisible();
  await page.evaluate(() => { window.__draws = 0; const f = CanvasRenderingContext2D.prototype.ellipse; CanvasRenderingContext2D.prototype.ellipse = function (...a) { window.__draws += 0.5; return f.apply(this, a); }; }); // (deux orbites par image)
  const rate = async () => { const n = () => page.evaluate(() => window.__draws); const a = await n(); await page.waitForTimeout(2000); return (await n()) - a; };
  const full = await rate();
  expect(full).toBeGreaterThan(15);
  await page.evaluate(() => { window.__now = performance.now; performance.now = () => window.__now.call(performance) + 25_000; });
  await page.waitForTimeout(300);
  const less = await rate();
  expect(less).toBeGreaterThan(8); // (jamais arrêtée)
  expect(less).toBeLessThan(full * 0.75);
  await page.evaluate(() => { performance.now = window.__now; });
  await page.locator('#fx-sphere').click({ force: true });
  await expect.poll(rate).toBeGreaterThan(less * 1.3);
});

test('le bouton de la barre : activé d’office sur tablette, retenu, absent sur ordinateur ; chrono entier', async ({ page, context, browser }) => {
  await context.addInitScript(quiet);
  await boot(page);
  await page.locator('#nav-rec').evaluate((b) => b.click());
  const t = page.locator('#toggle-later');
  await expect(page.locator('#rec-later')).toBeVisible();
  await expect(t).toBeChecked();
  // Dans la barre d'icônes, avec son point vert ; plus de texte dessous
  await expect(page.getByRole('toolbar', { name: 'Source et réglages' }).getByRole('checkbox', { name: 'Transcrire plus tard' })).toBeAttached();
  const dot = () => page.locator('#rec-later').evaluate((e) => getComputedStyle(e, '::after').content !== 'none');
  expect(await dot()).toBe(true);
  await expect(page.locator('#rec-tip')).toBeHidden();
  await expect(page.locator('#rec-state')).toHaveText('Touche la sphère · texte plus tard');
  const [clock, dock] = await Promise.all(['#rec-time', '.rec-dock'].map((s) => page.locator(s).boundingBox()));
  expect(clock.y + clock.height).toBeLessThanOrEqual(dock.y);
  await page.locator('#rec-later').click();
  await expect(t).not.toBeChecked();
  expect(await dot()).toBe(false);
  await expect(page.locator('#toasts')).toContainText('va chauffer');
  await expect(page.locator('#rec-state')).toHaveText('Touche la sphère pour enregistrer');
  await boot(page);
  await page.locator('#nav-rec').evaluate((b) => b.click());
  await expect(t).not.toBeChecked();
  const pc = await browser.newContext({ userAgent: undefined, viewport: { width: 1440, height: 900 } });
  await pc.addInitScript(quiet);
  const p2 = await pc.newPage();
  await boot(p2);
  await p2.locator('#nav-rec').click();
  await expect(p2.locator('#rec-main')).toBeVisible();
  await expect(p2.locator('#rec-later')).toBeHidden();
  await expect(p2.locator('#rec-tip')).toBeVisible();
  await pc.close();
});
