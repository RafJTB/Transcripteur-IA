// Prototype « micro d'un téléphone » : deux vraies pages reliées par une vraie liaison WebRTC.
// Imités : la mise en relation par Supabase, le micro (un son enregistré) et le moteur de transcription.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, expect } from './helpers.js';
import { makeWav } from './cloud-fixtures.js';

const VOICE = join(tmpdir(), 'telephone-test.wav');
writeFileSync(VOICE, makeWav(20));
test.use({
  launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-audio-capture=${VOICE}`] },
  permissions: ['microphone'],
});
const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');

async function openPc(page) {
  const context = page.context();
  await context.addInitScript({ path: 'tests/e2e/mocks/realtime.js' });
  await context.route('**/js/asr-worker.js*', (r) => r.fulfill({ contentType: 'text/javascript', body: `
    self.onmessage = ({ data: m }) => {
      if (m.type === 'load') self.postMessage({ type: 'ready' });
      if (m.type === 'transcribe') self.postMessage({ type: 'result', jobId: m.jobId, segments: [{ start: m.offsetS, end: m.offsetS + 1, text: m.chunkLengthS ? 'Texte relu.' : 'Texte en direct.' }] });
    };
    self.postMessage({ type: 'boot' });` }));
  await page.goto('/micro-pc.html');
  await page.locator('#show').click();
  await expect(page.locator('#qr svg')).toBeVisible();
  return page.evaluate(() => window.__micro.run.url);
}

async function openPhone(page, url, name = 'Léa') {
  const phone = await page.context().newPage();
  phone.errors = [];
  phone.on('pageerror', (e) => phone.errors.push(e.message));
  await phone.setViewportSize({ width: 390, height: 780 });
  await phone.goto(url);
  await phone.fill('#name', name);
  await phone.locator('#join button').click();
  return phone;
}
const level = (page) => page.evaluate(() => Number(document.querySelector('#level').style.getPropertyValue('--v')));

test('la voix du téléphone arrive sur le PC, s’écrit, et se réécoute à la fin', async ({ page }) => {
  const url = await openPc(page);
  expect(url).toMatch(/\/micro\.html#[\w-]{22}$/);
  const phone = await openPhone(page, url);
  await expect(phone.locator('#phone-title')).toHaveText('Ton micro est actif');
  await expect(page.locator('#who')).toHaveText('Micro de Léa');
  await expect(page.locator('#live-text')).toContainText('Connecté en direct');
  await page.bringToFront();
  await expect.poll(() => level(page), 'la voix est entendue par le PC').toBeGreaterThan(0.1);
  await expect(page.locator('#text')).toContainText('Texte en direct.');
  // Couper son micro depuis le téléphone : le PC le dit, et n'entend plus rien
  await phone.locator('#mute').click();
  await expect(phone.locator('#phone-title')).toHaveText('Ton micro est coupé');
  await expect(page.locator('#live-text')).toHaveText('Micro coupé sur le téléphone.');
  await expect.poll(() => level(page)).toBeLessThan(0.01);
  await phone.locator('#mute').click();
  await expect.poll(() => level(page)).toBeGreaterThan(0.1);
  // Fin : le micro du téléphone est relâché, le son se réécoute, le texte est relu
  await page.locator('#stop').click();
  await expect(phone.locator('#end-title')).toHaveText('C’est terminé');
  await expect(page.locator('#done-text')).toHaveText('Le texte est prêt.');
  await expect(page.locator('#text')).toContainText('Texte relu.');
  expect(await page.evaluate(() => fetch(document.querySelector('#save').href).then((r) => r.blob()).then((b) => b.size))).toBeGreaterThan(5000);
  expect(phone.errors).toEqual([]);
});

test('sécurité : messages illisibles sans le QR code, un seul téléphone, mauvais QR code refusé', async ({ page }) => {
  const url = await openPc(page);
  const phone = await openPhone(page, url, 'Léa');
  await expect(phone.locator('#phone-title')).toHaveText('Ton micro est actif');
  // Ce que voit le service de mise en relation : ni le prénom, ni les adresses réseau, ni le secret
  const seen = (await page.evaluate(() => window.__relayed)).join('');
  expect(seen.length).toBeGreaterThan(500);
  for (const secret of ['Léa', 'offer', 'candidate', url.split('#')[1]]) expect(seen).not.toContain(secret);
  const other = await openPhone(page, url, 'Marc');
  await expect(other.locator('#end-title')).toHaveText('Un téléphone est déjà connecté');
  await expect(page.locator('#who')).toHaveText('Micro de Léa');
  // Un message fabriqué sans le secret est ignoré ; un message modifié aussi
  const read = await page.evaluate(async () => {
    const { derive, newSecret, seal, unseal } = await import('/js/micro-link.js');
    const a = await derive(newSecret()), b = await derive(newSecret());
    const m = await seal(a.key, { type: 'offer' });
    return [await unseal(a.key, m), await unseal(b.key, m), await unseal(a.key, { ...m, data: `A${m.data.slice(1)}B` }), await unseal(a.key, {}), a.room !== b.room];
  });
  expect(read).toEqual([{ type: 'offer' }, null, null, null, true]);
  await other.goto('/micro.html');
  await expect(other.locator('#end-title')).toHaveText('QR code introuvable');
});

test('coupure : le téléphone se reconnecte tout seul, dans le même enregistrement', async ({ page }) => {
  const url = await openPc(page);
  const phone = await openPhone(page, url);
  await expect(page.locator('#who')).toHaveText('Micro de Léa');
  await page.bringToFront();
  await expect.poll(() => level(page)).toBeGreaterThan(0.1);
  const before = await page.evaluate(() => { const { host, rec } = window.__micro.run; window.__rec = rec; window.__old = host.pc; host.pc.close(); host.onState({ ...host.info, phase: 'lost' }); return rec._elapsed; });
  await expect(page.locator('#live-text')).toContainText('Connexion perdue');
  await expect(phone.locator('#phone-title')).toHaveText('Connexion perdue', { timeout: 30_000 });
  await expect(page.locator('#live-text')).toContainText('Connecté en direct', { timeout: 40_000 });
  await expect.poll(() => level(page)).toBeGreaterThan(0.1);
  expect(await page.evaluate((t) => window.__rec === window.__micro.run.rec && window.__old !== window.__micro.run.host.pc && window.__rec._elapsed > t, before)).toBe(true);
});

test('page rechargée ou réunion quittée : le PC le dit, et la personne peut revenir', async ({ page }) => {
  const url = await openPc(page);
  const phone = await openPhone(page, url);
  await expect(page.locator('#who')).toHaveText('Micro de Léa');
  await phone.locator('#leave').click();
  await expect(page.locator('#live-text')).toContainText('Léa a quitté la réunion');
  await phone.reload();
  await phone.fill('#name', 'Léa B');
  await phone.locator('#join button').click();
  await expect(phone.locator('#phone-title')).toHaveText('Ton micro est actif');
  await expect(page.locator('#who')).toHaveText('Micro de Léa B');
  await page.bringToFront();
  await expect.poll(() => level(page)).toBeGreaterThan(0.1);
});

test('mise en relation impossible : message clair, et on peut réessayer', async ({ page }) => {
  await page.context().addInitScript({ path: 'tests/e2e/mocks/realtime.js' });
  await page.goto('/micro-pc.html');
  await page.evaluate(() => localStorage.setItem('mock.rt.down', '1'));
  await page.locator('#show').click();
  await expect(page.locator('#alert')).toContainText('Impossible de préparer le QR code');
  await page.evaluate(() => localStorage.removeItem('mock.rt.down'));
  await page.locator('#show').click();
  await expect(page.locator('#qr svg')).toBeVisible();
  await expect(page.locator('#alert')).toBeHidden();
});

test.describe('accessibilité', () => {
  test.use({ bypassCSP: true });
  test('0 défaut sur les deux pages, en clair et en sombre', async ({ page }) => {
    const url = await openPc(page);
    const phone = await openPhone(page, url);
    await expect(page.locator('#who')).toHaveText('Micro de Léa');
    const other = await page.context().newPage();
    await other.goto(url);
    const start = await page.context().newPage();
    await start.goto('/micro-pc.html');
    for (const p of [page, phone, other, start]) for (const colorScheme of ['light', 'dark']) {
      await p.emulateMedia({ colorScheme });
      await p.evaluate((s) => { if (!window.axe) (0, eval)(s); }, AXE);
      const v = await p.evaluate(async () => (await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'best-practice'], resultTypes: ['violations'] })).violations.map((x) => `${x.id} : ${x.nodes.map((n) => n.target).join(' ')}`));
      expect(v, `${p.url()} ${colorScheme}`).toEqual([]);
      expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'rien ne dépasse').toBe(true);
    }
  });
});
