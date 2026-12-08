// Enregistrer une visio : la fenêtre de partage est demandée dès le clic, et un refus est expliqué précisément.
import { test, expect, boot } from './helpers.js';

test.use({
  launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
  permissions: ['microphone'],
});

/** Faux partage d'écran : `window.__dm` choisit la réponse ; `window.__calls` garde l'ordre des demandes. */
const fakeShare = (page, { auto = '1', mode = 'system' } = {}) => page.addInitScript(({ auto, mode }) => {
  localStorage.setItem('transcripteur.auto', auto);
  localStorage.setItem('transcripteur.auto.last', 'null');
  localStorage.setItem('transcripteur.capture', mode);
  window.__calls = [];
  const md = navigator.mediaDevices;
  const gum = md.getUserMedia.bind(md);
  md.getUserMedia = (c) => { window.__calls.push('micro'); return gum(c); };
  md.getDisplayMedia = async () => {
    window.__calls.push('partage');
    const dm = window.__dm || 'ok';
    if (dm === 'system') throw new DOMException('Permission denied by system', 'NotAllowedError');
    if (dm === 'blocked') throw new DOMException('Permission denied', 'NotAllowedError');
    if (dm === 'cancel') { await new Promise((r) => setTimeout(r, 700)); throw new DOMException('Permission denied', 'NotAllowedError'); }
    const ctx = new AudioContext(), osc = ctx.createOscillator(), dst = ctx.createMediaStreamDestination();
    osc.connect(dst); osc.start();
    const cv = Object.assign(document.createElement('canvas'), { width: 64, height: 36 });
    return new MediaStream([...dst.stream.getAudioTracks(), cv.captureStream(1).getVideoTracks()[0]]);
  };
}, { auto, mode });

const blockModels = (page) => page.route(/huggingface\.co|hf\.co/, (r) => r.abort());

for (const mode of ['system', 'mix']) {
  test(`visio (${mode === 'system' ? 'visio seule' : 'voix + visio'}) : le partage est demandé au clic, avant le diagnostic du son`, async ({ page }) => {
    await blockModels(page);
    await fakeShare(page, { auto: '1', mode });
    await boot(page);
    await page.locator('#nav-rec').click();
    await page.locator('#rec-main').click();
    // Le diagnostic du son se lance (micro), mais seulement après la demande de partage
    await expect.poll(() => page.evaluate(() => window.__calls.length)).toBeGreaterThan(1);
    expect((await page.evaluate(() => window.__calls))[0]).toBe('partage');
    const go = page.locator('#tool-actions button', { hasText: 'Démarrer sans attendre' });
    if (await go.isVisible().catch(() => false)) await go.click();
    await expect.poll(() => page.evaluate(() => window.__app.recorderState()), { timeout: 20_000 }).toBe('recording');
    // Une seule fenêtre de partage, et le son partagé est bien branché
    expect((await page.evaluate(() => window.__calls)).filter((c) => c === 'partage')).toHaveLength(1);
    await page.locator('#rb-stop').click();
    await expect.poll(() => page.evaluate(() => window.__app.recorderState()), { timeout: 15_000 }).toBe('idle');
  });
}

test('visio : annuler le diagnostic du son coupe le partage déjà accordé', async ({ page }) => {
  await blockModels(page);
  await fakeShare(page, { auto: '1', mode: 'system' });
  await page.addInitScript(() => {
    const dm = navigator.mediaDevices.getDisplayMedia;
    navigator.mediaDevices.getDisplayMedia = async (...a) => { const s = await dm(...a); window.__shared = s; return s; };
  });
  await boot(page);
  await page.locator('#nav-rec').click();
  await page.locator('#rec-main').click();
  await page.locator('#tool-actions button', { hasText: 'Annuler' }).click();
  await expect.poll(() => page.evaluate(() => window.__shared?.getTracks().every((t) => t.readyState === 'ended'))).toBe(true);
  expect(await page.evaluate(() => window.__app.recorderState())).toBe('idle');
});

for (const [dm, text] of [
  ['system', /Ton ordinateur interdit au navigateur de partager l’écran.*Permission denied by system/],
  ['blocked', /Le navigateur a refusé d’ouvrir la fenêtre de partage.*Permission denied/],
  ['cancel', /Partage annulé : rien n’a été enregistré\. Dans la fenêtre de partage/],
]) {
  test(`visio : refus « ${dm} » expliqué précisément`, async ({ page }) => {
    await blockModels(page);
    await fakeShare(page, { auto: '0', mode: 'system' });
    await page.addInitScript((dm) => { window.__dm = dm; }, dm);
    await boot(page);
    await page.locator('#nav-rec').click();
    await page.locator('#rec-main').click();
    await expect(page.locator('.toast').last()).toContainText(text);
    expect(await page.evaluate(() => window.__app.recorderState())).toBe('idle');
  });
}
