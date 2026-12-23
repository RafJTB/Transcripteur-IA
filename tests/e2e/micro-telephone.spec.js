// Un téléphone comme micro : l'appli et la page du téléphone, reliées par une vraie liaison WebRTC.
// Imités : la mise en relation par Supabase, le micro (un son enregistré) et le moteur de transcription.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, expect, boot, noModels, toRecord } from './helpers.js';
import { makeWav } from './cloud-fixtures.js';

const VOICE = join(tmpdir(), 'telephone-test.wav');
writeFileSync(VOICE, makeWav(20));
test.use({
  launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-audio-capture=${VOICE}`] },
  permissions: ['microphone'],
});
const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');

const source = (page, name) => page.getByRole('toolbar', { name: 'Source et réglages' }).getByRole('button', { name, exact: true });
const phoneMod = (page, fn, arg) => page.evaluate(`import('/js/ui/phone-mic.js').then((m) => (${fn})(m, ${JSON.stringify(arg)}))`);
const joinUrl = (page) => phoneMod(page, (m) => m.phoneLink()?.url);
/** Le son reçu par l'enregistreur (0 à 1). */
const level = (page) => page.evaluate(() => Number(document.querySelector('#rec-hero').style.getPropertyValue('--lvl')));

async function openPc(page) {
  await page.context().addInitScript({ path: 'tests/e2e/mocks/realtime.js' });
  await noModels(page);
  await boot(page);
  await toRecord(page);
  await source(page, 'Téléphone').click();
  await expect(page.locator('#phone-qr svg')).toBeVisible();
  await expect(page.locator('#phone-state')).toHaveText('En attente d’un téléphone…');
  return joinUrl(page);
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

async function record(page) {
  await page.bringToFront();
  await page.locator('#rec-main').click();
  await expect(page.locator('#focus')).toBeVisible();
  await expect.poll(() => level(page), 'la voix du téléphone est entendue par le PC').toBeGreaterThan(0.1);
}

test('le QR code prend la place du micro, puis la voix du téléphone est enregistrée dans un projet', async ({ page }) => {
  // Le micro du PC ne doit pas servir : ni diagnostic du son, ni enregistrement
  await page.addInitScript(() => {
    window.__mics = 0;
    const get = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = (c) => { window.__mics++; return get(c); };
  });
  const url = await openPc(page);
  expect(url).toMatch(/\/micro\.html#[\w-]{22}$/);
  await expect(source(page, 'Téléphone')).toHaveAttribute('aria-pressed', 'true');
  await expect(source(page, 'Ma voix')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#video-opt')).toBeHidden();
  await expect(page.locator('#rec-main')).toBeHidden();
  const phone = await openPhone(page, url);
  await expect(phone.locator('#phone-title')).toHaveText('Ton micro est actif');
  // Connecté : le micro revient
  await expect(page.locator('#phone-join')).toBeHidden();
  await expect(page.locator('#rec-main')).toBeVisible();
  await expect(page.locator('#rec-state')).toHaveText('Téléphone de Léa connecté');
  await expect(page.locator('#rec-state')).toHaveAttribute('data-phone', 'ok');
  await record(page);
  expect(await page.evaluate(() => window.__mics)).toBe(0);
  await expect(page.locator('#rec-state')).toContainText('Enregistrement du téléphone de Léa');
  // Micro coupé depuis le téléphone : le PC le dit, et n'entend plus rien
  await phone.locator('#mute').click();
  await expect(page.locator('.toast', { hasText: 'Téléphone de Léa : micro coupé' })).toBeVisible();
  await expect(page.locator('#rec-state')).toHaveAttribute('data-phone', 'bad');
  await expect.poll(() => level(page)).toBeLessThan(0.02);
  await phone.locator('#mute').click();
  await expect.poll(() => level(page)).toBeGreaterThan(0.1);
  await page.waitForTimeout(1500); // (de quoi écrire un peu de son)
  // Fin : le micro du téléphone est relâché, l'audio est gardé, la source habituelle revient
  await page.locator('#fx-stop').click();
  await expect(phone.locator('#end-title')).toHaveText('C’est terminé');
  expect(phone.errors).toEqual([]);
  await expect.poll(() => page.evaluate(async () => {
    const { Audios } = await import('/js/history.js');
    const { state } = await import('/js/ui/core.js');
    return state.audio?.audioId ? (await Audios.get(state.audio.audioId)).blob.size : 0;
  })).toBeGreaterThan(5000);
  expect(await joinUrl(page)).toBeFalsy();
  expect(await page.evaluate(async () => (await import('/js/ui/core.js')).state.capture)).toBe('mic');
});

test('choisir une autre source ferme le QR code ; il n’est pas retenu pour la prochaine visite', async ({ page }) => {
  const url = await openPc(page);
  const phone = await openPhone(page, url);
  await expect(page.locator('#rec-state')).toHaveText('Téléphone de Léa connecté');
  await source(page, 'Visio seule').click();
  await expect(phone.locator('#end-title')).toHaveText('C’est terminé');
  await expect(page.locator('#rec-state')).toHaveText('Prêt : son de la visio');
  await expect(page.locator('#rec-main')).toBeVisible();
  // Un nouveau QR code à chaque fois
  await source(page, 'Téléphone').click();
  await expect(page.locator('#phone-qr svg')).toBeVisible();
  expect(await joinUrl(page)).not.toBe(url);
  // « Importer » garde le QR code prêt ; on y revient en un clic
  await source(page, 'Importer').click();
  await expect(page.locator('#phone-join')).toBeHidden();
  await source(page, 'Téléphone').click();
  await expect(page.locator('#phone-qr svg')).toBeVisible();
  await page.reload();
  await toRecord(page);
  await expect(source(page, 'Visio seule')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#phone-join')).toBeHidden();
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
  await expect(page.locator('#rec-state')).toHaveText('Téléphone de Léa connecté');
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
  await expect(page.locator('#rec-state')).toHaveText('Téléphone de Léa connecté');
  await record(page);
  await phoneMod(page, (m) => { const { host } = m.phoneLink(); window.__old = host.pc; host.pc.close(); host.onState({ ...host.info, phase: 'lost' }); });
  await expect(page.locator('.toast', { hasText: 'connexion perdue, il réessaie tout seul. L’enregistrement continue.' })).toBeVisible();
  await expect(phone.locator('#phone-title')).toHaveText('Connexion perdue', { timeout: 30_000 });
  await expect(page.locator('.toast', { hasText: 'On entend de nouveau Léa.' })).toBeVisible({ timeout: 40_000 });
  await expect.poll(() => level(page)).toBeGreaterThan(0.1);
  expect(await phoneMod(page, (m) => window.__old !== m.phoneLink().host.pc)).toBe(true);
  await expect(page.locator('#focus')).toBeVisible(); // jamais arrêté
});

test('réunion quittée avant de démarrer : le QR code revient, et la personne aussi', async ({ page }) => {
  const url = await openPc(page);
  const phone = await openPhone(page, url);
  await expect(page.locator('#rec-state')).toHaveText('Téléphone de Léa connecté');
  await phone.locator('#leave').click();
  await expect(page.locator('#phone-state')).toHaveText('Léa a quitté. En attente d’un téléphone…');
  await expect(page.locator('#phone-qr svg')).toBeVisible();
  await phone.reload();
  await phone.fill('#name', 'Anna');
  await phone.locator('#join button').click();
  await expect(phone.locator('#phone-title')).toHaveText('Ton micro est actif');
  await expect(page.locator('#rec-state')).toHaveText('Téléphone d’Anna connecté');
  await record(page);
});

test('mise en relation impossible : message clair, le micro revient, et on peut réessayer', async ({ page }) => {
  await page.context().addInitScript({ path: 'tests/e2e/mocks/realtime.js' });
  await noModels(page);
  await boot(page);
  await toRecord(page);
  await page.evaluate(() => localStorage.setItem('mock.rt.down', '1'));
  await source(page, 'Téléphone').click();
  await expect(page.locator('.toast', { hasText: 'Impossible de préparer le QR code' })).toBeVisible();
  await expect(source(page, 'Ma voix')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#rec-main')).toBeVisible();
  await page.evaluate(() => localStorage.removeItem('mock.rt.down'));
  await source(page, 'Téléphone').click();
  await expect(page.locator('#phone-qr svg')).toBeVisible();
});

for (const [w, h] of [[1876, 1000], [1280, 720], [820, 1180]]) {
  test(`QR code ${w}×${h} : assez grand, rien ne se chevauche ni ne dépasse`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await openPc(page);
    const box = (sel) => page.locator(sel).boundingBox();
    const [scene, join, qr] = await Promise.all(['#rec-hero', '#phone-join', '#phone-qr'].map(box));
    expect(qr.width).toBeGreaterThanOrEqual(w === 1876 ? 280 : 150);
    expect(Math.abs(qr.width - qr.height)).toBeLessThan(1);
    expect(join.y).toBeGreaterThanOrEqual(scene.y - 1);
    expect(join.y + join.height).toBeLessThanOrEqual(scene.y + scene.height + 1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}

test.describe('accessibilité', () => {
  test.use({ bypassCSP: true });
  test('0 défaut sur le QR code et sur la page du téléphone, en clair et en sombre', async ({ page }) => {
    const url = await openPc(page);
    const waiting = await page.context().newPage();
    await waiting.goto(url);
    const check = async (p, theme) => {
      await p.emulateMedia({ colorScheme: theme });
      await p.evaluate(([s, t]) => { if (!window.axe) (0, eval)(s); if (document.documentElement.dataset.theme) document.documentElement.dataset.theme = t; }, [AXE, theme]);
      await p.waitForTimeout(400);
      const v = await p.evaluate(async () => (await window.axe.run(document.querySelector('#step-source') || document, { runOnly: ['wcag2a', 'wcag2aa', 'best-practice'], resultTypes: ['violations'] })).violations.map((x) => `${x.id} : ${x.nodes.map((n) => n.target).join(', ')}`));
      expect(v, `${p.url()} ${theme}`).toEqual([]);
    };
    for (const t of ['light', 'dark']) { await check(page, t); await check(waiting, t); }
    const phone = await openPhone(page, url);
    await expect(page.locator('#rec-state')).toHaveText('Téléphone de Léa connecté');
    for (const t of ['light', 'dark']) { await check(page, t); await check(phone, t); }
  });
});
