// Des téléphones comme micros : l'appli et les pages des téléphones, reliées par une vraie liaison WebRTC.
// Imités : la mise en relation par Supabase, le micro (un son enregistré) et le moteur de transcription.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, expect, boot, noModels, toRecord } from './helpers.js';
import { makeWav } from './cloud-fixtures.js';

const VOICE = join(tmpdir(), 'telephone-test.wav');
// (une seconde de son, une de silence : un son continu serait pris pour le bruit de la pièce)
const wav = makeWav(20);
for (let i = 0; i < 20 * 16000; i++) if (i % 32000 >= 16000) wav.writeInt16LE(Math.round(wav.readInt16LE(44 + i * 2) / 100), 44 + i * 2);
writeFileSync(VOICE, wav);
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

/** Attend que les téléphones soient connectés (le bouton de départ le dit). */
const ready = (page, n = 1) => expect(page.locator('#phone-go')).toHaveText(`Commencer avec ${n} téléphone${n > 1 ? 's' : ''}`, { timeout: 15_000 });

async function record(page) {
  await page.bringToFront();
  await page.locator('#phone-go').click();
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
  // Connecté : le QR code reste, pour les suivants ; Léa a sa pastille
  await ready(page);
  await expect(page.locator('#phone-qr svg')).toBeVisible();
  await expect(page.locator('#phone-list li')).toHaveText(['LLéa']);
  await record(page);
  await expect(page.locator('#phone-join')).toBeHidden();
  await expect(page.locator('#rec-state')).toHaveAttribute('data-phone', 'ok');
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
  await ready(page);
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

test('sécurité : messages illisibles sans le QR code, nombre de téléphones limité, mauvais QR code refusé', async ({ page }) => {
  const url = await openPc(page);
  const phone = await openPhone(page, url, 'Léa');
  await expect(phone.locator('#phone-title')).toHaveText('Ton micro est actif');
  // Ce que voit le service de mise en relation : ni le prénom, ni les adresses réseau, ni le secret
  const seen = (await page.evaluate(() => window.__relayed)).join('');
  expect(seen.length).toBeGreaterThan(500);
  for (const secret of ['Léa', 'offer', 'candidate', url.split('#')[1]]) expect(seen).not.toContain(secret);
  await phoneMod(page, (m) => { m.phoneLink().host.max = 1; });
  const other = await openPhone(page, url, 'Marc');
  await expect(other.locator('#end-title')).toHaveText('La réunion est complète');
  await ready(page);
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
  await ready(page);
  await record(page);
  await phoneMod(page, (m) => { const { host } = m.phoneLink(); const [p] = host.phones.values(); window.__old = p.pc; p.pc.close(); p.phase = 'lost'; host._tell(); });
  await expect(page.locator('.toast', { hasText: 'connexion perdue, il réessaie tout seul. L’enregistrement continue.' })).toBeVisible();
  await expect(phone.locator('#phone-title')).toHaveText('Connexion perdue', { timeout: 30_000 });
  await expect(page.locator('.toast', { hasText: 'On entend de nouveau Léa.' })).toBeVisible({ timeout: 40_000 });
  await expect.poll(() => level(page)).toBeGreaterThan(0.1);
  expect(await phoneMod(page, (m) => window.__old !== [...m.phoneLink().host.phones.values()][0].pc)).toBe(true);
  await expect(page.locator('#focus')).toBeVisible(); // jamais arrêté
});

test('réunion quittée avant de démarrer : la pastille disparaît, et la personne peut revenir', async ({ page }) => {
  const url = await openPc(page);
  const phone = await openPhone(page, url);
  await ready(page);
  await phone.locator('#leave').click();
  await expect(page.locator('#phone-state')).toHaveText('En attente d’un téléphone…');
  await expect(page.locator('#phone-list')).toBeHidden();
  await expect(page.locator('#phone-go')).toBeHidden();
  await phone.reload();
  await phone.fill('#name', 'Anna');
  await phone.locator('#join button').click();
  await expect(phone.locator('#phone-title')).toHaveText('Ton micro est actif');
  await ready(page);
  await record(page);
  await expect(page.locator('#rec-state')).toContainText('Enregistrement du téléphone d’Anna');
});

test('plusieurs téléphones : départs, retardataire par le mode focus, un seul enregistrement', async ({ page }) => {
  const url = await openPc(page);
  const lea = await openPhone(page, url, 'Léa');
  const marc = await openPhone(page, url, 'Marc');
  await ready(page, 2);
  await expect(page.locator('#phone-list li > span')).toHaveText(['Léa', 'Marc']);
  // Micro coupé avant le départ : c'est écrit sur la pastille
  await marc.locator('#mute').click();
  await expect(page.locator('#phone-list li').nth(1)).toContainText('micro coupé');
  await marc.locator('#mute').click();
  await expect(page.locator('#phone-list li em')).toHaveCount(0);
  await record(page);
  await expect(page.locator('#rec-state')).toContainText('Enregistrement de 2 téléphones');
  // Retardataire : le QR code se remontre par-dessus le texte, sans arrêter l'enregistrement
  await page.locator('#fx-phone').click();
  await expect(page.locator('#fx-phone')).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('#focus #phone-qr svg')).toBeVisible();
  await expect(page.locator('#phone-go')).toBeHidden();
  const anna = await openPhone(page, url, 'Anna');
  await expect(anna.locator('#phone-title')).toHaveText('Ton micro est actif');
  await page.bringToFront();
  await expect(page.locator('.toast', { hasText: 'Anna a rejoint la réunion.' })).toBeVisible();
  await expect(page.locator('#phone-list li > span')).toHaveText(['Léa', 'Marc', 'Anna']);
  await page.keyboard.press('Escape'); // ferme d'abord le QR code, pas le mode focus
  await expect(page.locator('#phone-join')).toBeHidden();
  await expect(page.locator('#focus')).toBeVisible();
  // Départ de l'un : les autres sont toujours entendus
  await lea.locator('#leave').click();
  await expect(page.locator('.toast', { hasText: 'Léa a quitté la réunion. L’enregistrement continue.' })).toBeVisible();
  await expect(page.locator('#rec-state')).toContainText('Enregistrement de 2 téléphones');
  await expect.poll(() => level(page)).toBeGreaterThan(0.1);
  await page.locator('#fx-stop').click();
  for (const p of [marc, anna]) await expect(p.locator('#end-title')).toHaveText('C’est terminé');
  for (const p of [lea, marc, anna]) expect(p.errors).toEqual([]);
  // Tout est remis en place pour la prochaine fois
  await expect(page.locator('#rec-hero #phone-join')).toBeHidden();
  await expect(page.locator('#fx-phone')).toBeHidden();
});

test('qui parle : les prénoms des téléphones sont écrits, un invité sans téléphone reste « Personne N »', async ({ page }) => {
  const url = await openPc(page);
  const lea = await openPhone(page, url, 'Léa');
  const marc = await openPhone(page, url, 'Marc');
  await ready(page, 2);
  // Chacun son tour : le micro de l'autre est coupé
  await marc.locator('#mute').click();
  await expect(page.locator('#phone-list li').nth(1)).toContainText('micro coupé');
  await record(page);
  const seconds = () => page.evaluate(async () => (await import('/js/ui/recording.js')).recorder.seconds);
  await expect.poll(seconds).toBeGreaterThan(4);
  await marc.locator('#mute').click();
  await lea.locator('#mute').click();
  await expect(page.locator('.toast', { hasText: 'Téléphone de Léa : micro coupé' })).toBeVisible();
  const cut = await seconds();
  await expect.poll(seconds).toBeGreaterThan(cut + 4);
  await page.locator('#fx-stop').click();
  // Le suivi est gardé avec l'audio, puis avec la réunion
  const got = await page.evaluate(async (at) => {
    const { state } = await import('/js/ui/core.js');
    for (let i = 0; i < 100 && !(state.audio?.phones || state.doc?.phones); i++) await new Promise((r) => setTimeout(r, 100));
    const raw = state.audio?.phones || state.doc?.phones;
    const { readTrack } = await import('/js/phone-track.js');
    const t = readTrack(raw);
    return { raw, names: t.names, before: t.profile([[1, at - 1.5]]), after: t.profile([[at + 1, at + 3.5]]) };
  }, cut);
  expect(got.names).toEqual(['Léa', 'Marc']);
  expect(got.before[0], JSON.stringify(got)).toBeGreaterThan(0.9);
  expect(got.after[1], JSON.stringify(got)).toBeGreaterThan(0.9);
  await expect(page.locator('.store-box')).toBeVisible();
  await page.keyboard.press('Escape'); // audio gardé sur ce PC
  // La transcription de cet enregistrement se termine d'abord (sinon sa fiche remplace la réunion d'essai)
  await expect.poll(() => page.evaluate(() => window.__app.state.finishing || window.__app.state.phase), { timeout: 20_000 }).toBe('idle');
  // Attribution : même code que « Qui parle ? », avec des voix fabriquées (le module des voix n'est pas chargé ici)
  await page.evaluate(async () => {
    const { newDoc, showDoc } = await import('/js/ui/doc.js').then(async (d) => ({ ...d, ...(await import('/js/ui/transcription.js')) }));
    const { applySpeakers, spkCache } = await import('/js/ui/speakers.js');
    const { PhoneTrack } = await import('/js/phone-track.js');
    const tr = new PhoneTrack();
    for (let t = 0; t < 30; t += 0.1) tr.add(t, [['a', 'Léa', t < 10 ? 0.9 : t < 20 ? 0.1 : 0.58], ['b', 'Marc', t < 10 ? 0.1 : t < 20 ? 0.9 : 0.42]].map(([id, name, share]) => ({ id, name, share, level: 1 })));
    const emb = (v) => Float32Array.from({ length: 8 }, (_, i) => Number(i === v));
    const items = [0, 1, 2].map((v) => ({ regions: [[v * 10 + 0.5, v * 10 + 9.5]], dur: 9, emb: emb(v) }));
    const segments = ['Bonjour à tous.', 'On commence par le planning.', 'Je n’ai pas de téléphone.'].map((text, v) => ({ start: v * 10 + 1, end: v * 10 + 9, text }));
    const doc = newDoc({ title: 'Point Ledona', status: 'done', durationS: 30, segments, phones: tr.toJSON() });
    spkCache.set(doc.id, items);
    showDoc(doc);
    applySpeakers(doc, items, null);
  });
  const names = () => page.locator('#spk-list input').evaluateAll((l) => l.map((i) => i.value));
  expect(await names()).toEqual(['Léa', 'Marc', 'Personne 3']);
  await page.locator('#step-result .dtabs [data-dtab="audio"]').click();
  // Un nom corrigé à la main survit à un nouveau calcul ; « 2 personnes » : l'invité rejoint le téléphone le plus proche
  await page.locator('#spk-list input').first().fill('Léa Martin');
  await page.locator('#spk-list input').nth(2).fill('Hugo');
  await page.locator('#spk-count').selectOption('3');
  await expect.poll(names).toEqual(['Léa Martin', 'Marc', 'Hugo']);
  await page.locator('#spk-count').selectOption('2');
  await expect.poll(names).toEqual(['Léa Martin', 'Marc']);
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
  test(`QR code ${w}×${h} : assez grand, rien ne se chevauche ni ne dépasse, même à 8 téléphones`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await openPc(page);
    const box = (sel) => page.locator(sel).boundingBox();
    const [scene, join, qr] = await Promise.all(['#rec-hero', '#phone-join', '#phone-qr'].map(box));
    expect(qr.width).toBeGreaterThanOrEqual(w === 1876 ? 280 : 150);
    expect(Math.abs(qr.width - qr.height)).toBeLessThan(1);
    expect(join.y).toBeGreaterThanOrEqual(scene.y - 1);
    expect(join.y + join.height).toBeLessThanOrEqual(scene.y + scene.height + 1);
    // 8 téléphones (liste fabriquée : la liaison est testée plus haut)
    await phoneMod(page, (m) => m.phoneLink().host.onState(['Léa', 'Marc', 'Anna', 'Jean-Christophe', 'Zoé', 'Paul', 'Inès', 'Hugo'].map((name, i) => ({ id: `t${i}`, name, phase: 'live', muted: false, hidden: false }))));
    await ready(page, 8);
    const all = await page.evaluate(() => {
      const r = (e) => e.getBoundingClientRect(), hero = r(document.querySelector('#rec-hero'));
      const parts = ['#phone-qr', '#phone-list', '#phone-go', '#phone-join h3'].map((s) => r(document.querySelector(s)));
      const inside = parts.every((b) => b.top >= hero.top - 1 && b.bottom <= hero.bottom + 1 && b.left >= hero.left - 1 && b.right <= hero.right + 1);
      const apart = parts.every((a, i) => parts.every((b, k) => k <= i || a.right <= b.left + 1 || b.right <= a.left + 1 || a.bottom <= b.top + 1 || b.bottom <= a.top + 1));
      return { inside, apart, qr: parts[0].width };
    });
    expect(all).toMatchObject({ inside: true, apart: true });
    expect(all.qr).toBeGreaterThanOrEqual(130);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}

test.describe('accessibilité', () => {
  test.use({ bypassCSP: true });
  test('0 défaut sur le QR code et sur la page du téléphone, en clair et en sombre', async ({ page }) => {
    const url = await openPc(page);
    const waiting = await page.context().newPage();
    await waiting.goto(url);
    const check = async (p, theme, part = '#step-source') => {
      await p.emulateMedia({ colorScheme: theme });
      await p.evaluate(([s, t]) => { if (!window.axe) (0, eval)(s); if (document.documentElement.dataset.theme) document.documentElement.dataset.theme = t; }, [AXE, theme]);
      await p.waitForTimeout(400);
      const v = await p.evaluate(async (sel) => (await window.axe.run(document.querySelector(sel) || document, { runOnly: ['wcag2a', 'wcag2aa', 'best-practice'], resultTypes: ['violations'] })).violations.map((x) => `${x.id} : ${x.nodes.map((n) => n.target).join(', ')}`), part);
      expect(v, `${p.url()} ${theme}`).toEqual([]);
    };
    for (const t of ['light', 'dark']) { await check(page, t); await check(waiting, t); }
    const phone = await openPhone(page, url);
    await ready(page);
    for (const t of ['light', 'dark']) { await check(page, t); await check(phone, t); }
    await record(page);
    await page.locator('#fx-phone').click();
    for (const t of ['light', 'dark']) await check(page, t, '#focus');
  });
});
