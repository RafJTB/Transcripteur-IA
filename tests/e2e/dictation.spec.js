// Dicter sa question : le micro de l'Assistant. Faux micro (un son de 2,5 s puis le silence) et faux moteur de transcription :
// on vérifie l'écoute, l'arrêt tout seul, le texte rendu, et que le micro est bien relâché.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, expect, boot, seedMeetings } from './helpers.js';
import { makeWav } from './cloud-fixtures.js';

const VOICE = join(tmpdir(), 'dictee-test.wav');
{ // son de 2,5 s, puis 20 s de silence
  const son = makeWav(2.5), wav = Buffer.concat([son, Buffer.alloc(16000 * 2 * 20)]);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.writeUInt32LE(wav.length - 44, 40);
  writeFileSync(VOICE, wav);
}
test.use({
  launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-audio-capture=${VOICE}%noloop`] },
  permissions: ['microphone'],
});
const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');

/** Moteur factice : rend toujours `text` (ou échoue au chargement), et retient ce qu'on lui a donné. */
async function fakeEngine(page, { text = 'Où en est le scan ?', fail = false, slow = 0 } = {}) {
  await page.context().route('**/js/asr-worker.js*', (r) => r.fulfill({ contentType: 'text/javascript', body: `
    const post = (m) => self.postMessage(m);
    self.onmessage = async ({ data: m }) => {
      if (m.type === 'detect') post({ type: 'caps', caps: { webgpu: false, threads: 4 } });
      if (m.type === 'cache-status') post({ type: 'cache', status: {} });
      if (m.type === 'load') post(${fail} ? { type: 'error', during: 'load', message: 'panne' } : { type: 'ready' });
      if (m.type === 'transcribe') { new BroadcastChannel('dictee').postMessage({ s: m.audio.length / 16000, language: m.language }); await new Promise((r) => setTimeout(r, ${slow})); post({ type: 'result', jobId: m.jobId, segments: ${JSON.stringify(text ? [{ start: 0, end: 2, text }] : [])} }); }
    };
    post({ type: 'boot' });` }));
  await page.addInitScript(() => {
    localStorage.setItem('assistant.engine', 'search');
    window.__heard = [];
    new BroadcastChannel('dictee').onmessage = (e) => window.__heard.push(e.data);
    window.__tracks = [];
    const get = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (c) => { const s = await get(c); window.__tracks.push(...s.getTracks()); return s; };
  });
}
const released = (page) => expect.poll(() => page.evaluate(() => window.__tracks.length > 0 && window.__tracks.every((t) => t.readyState === 'ended'))).toBe(true);
const mic = (page) => page.locator('#chat-mic');
const form = (page) => page.locator('#chat-form');
const listening = (page) => expect(page.locator('#chat-voice')).toHaveText('Je t’écoute…');

test('dicter : s’arrête quand on se tait, ajoute le texte au champ sans l’envoyer ; puis silence complet : un message', async ({ page }) => {
  await fakeEngine(page, { text: 'Où en est le scan du bâtiment, et qui doit intégrer les données dans la maquette avant vendredi ?' });
  await boot(page);
  await expect(page.locator('#chat-input')).toHaveAttribute('placeholder', 'Écris ou parle…');
  await page.fill('#chat-input', 'Projet Ledona :');
  await expect(mic(page)).toHaveAttribute('aria-label', 'Dicter ma question');
  await mic(page).click();
  await listening(page);
  await expect(mic(page)).toHaveAttribute('aria-label', 'Arrêter la dictée');
  // Le niveau de la voix se voit, dans le champ et sur la sphère
  await expect.poll(() => page.evaluate(() => Number(document.querySelector('.ao-orb .ao-ball').style.getPropertyValue('--lvl')))).toBeGreaterThan(0.2);
  await expect(page.locator('#chat-input')).toHaveValue(/^Projet Ledona : Où en est le scan du bâtiment, .* avant vendredi \?$/, { timeout: 12_000 }); // sans rien toucher
  await expect(page.locator('#chat-input')).toBeFocused();
  await expect(page.locator('#chat-input')).toHaveJSProperty('readOnly', false);
  await expect(form(page)).not.toHaveClass(/voice/);
  await expect(page.locator('#chat .msg')).toHaveCount(0);
  // La souris est restée sur le champ, qui a pu grandir : la lueur de survol suit son contour
  const box = (s) => page.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return [r.top, r.height].map(Math.round); }, s);
  await expect.poll(async () => JSON.stringify(await box('.hover-glow')) === JSON.stringify(await box('#chat-form'))).toBe(true);
  await released(page);
  const [heard] = await page.evaluate(() => window.__heard);
  expect(heard.language).toBe('fr');
  expect(heard.s).toBeGreaterThan(2);
});

test('dicter puis « Envoyer » sans attendre : la question part dès qu’elle est écrite', async ({ page }) => {
  await fakeEngine(page, { text: 'Qui doit intégrer le scan dans Revit ?' });
  await boot(page);
  await seedMeetings(page);
  await mic(page).click();
  await listening(page);
  await page.waitForTimeout(700);
  await page.locator('.chat-send').click();
  await expect(page.locator('#chat .msg.me')).toHaveText('Qui doit intégrer le scan dans Revit ?');
  await expect(page.locator('#chat .msg.bot .bubble')).toContainText('Revit');
  await expect(page.locator('#chat-input')).toHaveValue('');
  await released(page);
});

test('Échap annule la dictée : rien n’est écrit, le micro est relâché, même pendant la transcription', async ({ page }) => {
  await fakeEngine(page, { slow: 1500 });
  await boot(page);
  await page.fill('#chat-input', 'Déjà là');
  await mic(page).click();
  await listening(page);
  await page.keyboard.press('Escape');
  await expect(form(page)).not.toHaveClass(/voice/);
  await released(page);
  await mic(page).click();
  await listening(page);
  await page.waitForTimeout(700);
  await mic(page).click();
  await expect(form(page)).toHaveClass(/writing/);
  await page.keyboard.press('Escape');
  await expect(form(page)).not.toHaveClass(/voice/);
  await page.waitForTimeout(2000);
  await expect(page.locator('#chat-input')).toHaveValue('Déjà là');
});

test('rien entendu, ou moteur en panne : un message simple, et on peut réessayer', async ({ page }) => {
  test.setTimeout(60_000);
  await fakeEngine(page, { fail: true });
  await boot(page);
  await mic(page).click();
  await listening(page);
  await expect(page.locator('.toast')).toContainText('La dictée n’a pas pu démarrer', { timeout: 12_000 });
  await expect(form(page)).not.toHaveClass(/voice/);
  // Le micro n'entend plus que du silence (le son est terminé)
  await page.evaluate(() => { const g = navigator.mediaDevices.getUserMedia; navigator.mediaDevices.getUserMedia = async (c) => { const s = await g(c); s.getTracks().forEach((t) => { t.enabled = false; }); return s; }; });
  await mic(page).click();
  await expect(page.locator('.toast', { hasText: 'Je n’ai rien entendu' })).toBeVisible({ timeout: 14_000 });
  await expect(form(page)).not.toHaveClass(/voice/);
  await expect(page.locator('#chat-input')).toHaveValue('');
});

for (const theme of ['dark', 'light']) {
  test(`accessibilité pendant la dictée (thème ${theme === 'dark' ? 'sombre' : 'clair'}) : 0 violation`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem('transcripteur.theme', t), theme);
    await fakeEngine(page);
    await boot(page);
    await page.addStyleTag({ content: '.view.active, .view.active > * { animation: none !important; }' });
    await page.evaluate((s) => { if (!window.axe) (0, eval)(s); }, AXE);
    await mic(page).click();
    await listening(page);
    const v = await page.evaluate(async () => (await window.axe.run('#asst-panel', { runOnly: ['wcag2a', 'wcag2aa', 'best-practice'], resultTypes: ['violations'] })).violations.map((x) => `${x.id} : ${x.nodes.map((n) => n.target.join(' ')).join(' | ')}`));
    expect(v).toEqual([]);
  });
}
