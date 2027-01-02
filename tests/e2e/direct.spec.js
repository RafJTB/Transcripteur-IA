// Pastille rouge de l'interface simple : le son reste sur le téléphone, puis passe directement au PC (js/relay.js, js/ui/direct.js).
// Deux appareils séparés (chacun son stockage), un même faux Google Drive, et une vraie liaison WebRTC entre eux.
// Seule la mise en relation par Supabase est imitée.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { test, expect, boot, noModels } from './helpers.js';
import { fakeDrive } from './mocks/drive.js';

const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
test.use({ launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] } });

const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, permissions: ['microphone'], bypassCSP: true };
const PC = { viewport: { width: 1400, height: 900 } };

/** Un appareil relié au compte. `net` : ce que les appareils partagent ({ files, pages, said }). */
async function device(browser, net, options) {
  const context = await browser.newContext(options), page = await context.newPage();
  await fakeDrive(context, net.files);
  await noModels(page);
  await context.exposeBinding('__say', async ({ page: from }, name, payload) => {
    net.said.push(JSON.stringify(payload));
    for (const p of net.pages) if (p !== from) await p.evaluate(([n, m]) => window.__hear?.(n, m), [name, payload]).catch(() => {});
  });
  await context.addInitScript(() => {
    localStorage.setItem('transcripteur.welcome', '1');
    localStorage.setItem('transcripteur.cloud.user', JSON.stringify({ email: 'raf@exemple.fr', name: 'Raf', picture: '' }));
    sessionStorage.setItem('transcripteur.cloud.silent', '1');
    sessionStorage.setItem('transcripteur.cloud.token', JSON.stringify({ value: 'faux', exp: Date.now() + 3600e3 }));
    const open = new Set();
    window.__hear = (name, payload) => open.forEach((c) => c.name === name && c.cb?.({ payload }));
    window.__microClient = {
      channel: (name) => {
        const c = { name, on(_t, _f, cb) { c.hear = cb; return c; }, subscribe(cb) { c.cb = c.hear; open.add(c); setTimeout(() => cb('SUBSCRIBED'), 10); return c; }, send: (m) => window.__say(name, m.payload) };
        return c;
      },
      removeChannel: (c) => open.delete(c),
    };
  });
  net.pages.push(page);
  page.shut = async () => { net.pages.splice(net.pages.indexOf(page), 1); await context.close(); };
  return page;
}
const network = () => ({ files: new Map(), pages: [], said: [] });
const kinds = (net) => [...net.files.values()].map((f) => f.appProperties.kind);
const sync = (page) => page.evaluate(() => window.__app.syncNow({ quiet: true }));
/** Empreinte de chaque son gardé sur cet appareil : { id: [taille, empreinte] }. */
const sounds = (page) => page.evaluate(async () => {
  const out = {};
  for (const d of await window.__app.History.list()) {
    const b = d.audioId && (await window.__app.Audios.get(d.audioId))?.blob;
    if (b) out[d.id] = [b.size, [...new Uint8Array(await crypto.subtle.digest('SHA-256', await b.arrayBuffer()))].join()];
  }
  return out;
});
async function record(page) {
  await page.bringToFront();
  await page.locator('#rec-main').tap();
  await expect.poll(() => page.evaluate(() => window.__app.recorderState())).toBe('recording');
  await page.waitForTimeout(1500);
  await page.locator('#fx-stop').tap();
  await expect(page.locator('#focus')).toBeHidden();
}
/** La pastille passe au rouge, et le code partagé est rangé dans le Drive. */
async function red(phone, net) {
  await expect(phone.locator('#ph-where')).toHaveText('Relié à ton Google Drive');
  await phone.locator('#ph-where').tap();
  await expect(phone.locator('#ph-where')).toHaveText('Gardé sur ce téléphone');
  await expect(phone.locator('#ph-where')).toHaveClass(/red/);
  await expect.poll(() => kinds(net).filter((k) => k === 'pair').length).toBe(1);
}

test('pastille rouge : l’enregistrement passe du téléphone au PC sans toucher Google Drive', async ({ browser }) => {
  const net = network();
  const phone = await device(browser, net, PHONE);
  await boot(phone);
  await red(phone, net);
  await expect(phone.locator('#ph-sub')).toHaveText('Le son ira directement sur ton PC.');

  // Le PC n'est pas ouvert : gardé ici, et l'écran dit quoi faire
  await record(phone);
  await expect(phone.locator('#modal')).toBeHidden(); // (aucune question sur Google Drive)
  await expect(phone.locator('#ph-sub')).toContainText('est gardé sur ce téléphone. Ouvre l’appli sur ton PC : il y arrivera tout seul.');
  const before = await sounds(phone);
  expect(Object.keys(before)).toHaveLength(1);

  // Il s'ouvre : l'enregistrement arrive tout seul, entier
  const pc = await device(browser, net, PC);
  await boot(pc);
  await expect(pc.locator('#toasts')).toContainText('est arrivé sur ce PC, prêt à transcrire.', { timeout: 30_000 });
  expect(await sounds(pc)).toEqual(before);
  await expect(phone.locator('#ph-sub')).toHaveText(/^\d+ s, bien arrivées? sur ton PC, sans passer par Google Drive\.$/);
  expect(await sounds(phone)).toEqual({}); // (place rendue au téléphone)
  expect(await pc.evaluate(() => window.__app.History.list().then((l) => l.map((d) => [d.status, d.owner, d.audioWhere])))).toEqual([['waiting', 'raf@exemple.fr', 'local']]);

  // Le suivant part sans attendre, le PC étant déjà ouvert
  await record(phone);
  await expect.poll(async () => Object.keys(await sounds(pc)).length, { timeout: 30_000 }).toBe(2);
  await expect.poll(async () => Object.keys(await sounds(phone)).length).toBe(0);

  // Aucun son dans le Drive, même après une synchronisation des deux côtés ; et rien de lisible dans la mise en relation
  await sync(phone);
  await sync(pc);
  expect(kinds(net)).not.toContain('audio');
  expect(Object.keys(await sounds(pc))).toHaveLength(2);
  expect(net.said.length).toBeGreaterThan(3);
  expect(net.said.join()).not.toMatch(/offer|answer|sdp|candidate|ready/);
  await phone.shut();
  await pc.shut();
});

test('revenir au vert : ce qui attend part sur Google Drive, après accord', async ({ browser }) => {
  const net = network(), phone = await device(browser, net, PHONE);
  await boot(phone);
  await red(phone, net);
  await record(phone);
  await expect(phone.locator('#ph-sub')).toContainText('est gardé sur ce téléphone.');
  await phone.locator('#ph-where').tap();
  await expect(phone.locator('#modal-title')).toHaveText('Envoyer sur Google Drive ?');
  await phone.locator('#modal-cancel').tap();
  await expect(phone.locator('#ph-where')).toHaveClass(/red/);
  expect(kinds(net)).not.toContain('audio');
  await phone.locator('#ph-where').tap();
  await phone.locator('#modal-ok').tap();
  await expect.poll(() => kinds(net).filter((k) => k === 'audio').length).toBe(1);
  await expect(phone.locator('#ph-sub')).toContainText('sur ton Google Drive. Ouvre l’appli sur ton PC');
  await phone.shut();
});

test('le PC n’arrive pas à le ranger : le téléphone garde le sien et le dit', async ({ browser }) => {
  const net = network(), phone = await device(browser, net, PHONE), pc = await device(browser, net, PC);
  await boot(phone);
  await red(phone, net);
  await boot(pc);
  await pc.evaluate(() => { window.__put = window.__app.Audios.put; window.__app.Audios.put = async () => { throw new DOMException('plein', 'QuotaExceededError'); }; });
  await record(phone);
  await expect(phone.locator('#ph-sub')).toContainText('Ton PC n’a pas pu le garder', { timeout: 30_000 });
  expect(Object.keys(await sounds(phone))).toHaveLength(1);
  expect(await sounds(pc)).toEqual({});
  // De la place sur le PC, retour dans l'appli : il repart
  await pc.evaluate(() => { window.__app.Audios.put = window.__put; });
  await phone.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect.poll(async () => Object.keys(await sounds(pc)).length, { timeout: 30_000 }).toBe(1);
  await expect.poll(async () => Object.keys(await sounds(phone)).length).toBe(0);
  await phone.shut();
  await pc.shut();
});

test('long enregistrement, PC fermé en plein envoi : rien n’est perdu, il repart à la réouverture', async ({ browser }) => {
  const net = network(), phone = await device(browser, net, PHONE);
  let pc = await device(browser, net, PC);
  await boot(phone);
  await red(phone, net);
  await boot(pc);
  // (60 Mo : environ deux heures de réunion)
  await phone.evaluate(async () => {
    const part = crypto.getRandomValues(new Uint8Array(65536)), blob = new Blob(Array.from({ length: 960 }, (_, i) => { const p = part.slice(); p[0] = i; p[1] = i >> 8; return p; }), { type: 'audio/mp4' });
    await window.__app.Audios.put({ id: 'long', blob, name: 'Réunion', durationS: 7200, createdAt: Date.now() });
    await window.__app.History.put({ id: 'long', title: 'Réunion de chantier', audioId: 'long', audioWhere: 'local', status: 'waiting', durationS: 7200, createdAt: Date.now(), updatedAt: Date.now(), owner: 'raf@exemple.fr', segments: [] });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(phone.locator('#ph-foot')).toContainText('Envoi vers ton PC…', { timeout: 20_000 });
  await expect(phone.locator('#ph-foot')).toHaveText(/Envoi vers ton PC… ([1-9]|[1-9]\d) %/, { timeout: 20_000 });
  await pc.shut();
  const sub = phone.locator('#ph-sub');
  await expect(sub).toContainText('Ton enregistrement (2 h 00) est gardé sur ce téléphone.', { timeout: 30_000 });
  const before = await sounds(phone);
  expect(before.long[0]).toBe(960 * 65536);
  pc = await device(browser, net, PC);
  await boot(pc);
  await expect.poll(() => sounds(pc), { timeout: 45_000 }).toEqual(before);
  await expect.poll(() => sounds(phone)).toEqual({});
  await expect(pc.locator('#toasts')).toContainText('« Réunion de chantier » est arrivé sur ce PC');
  await phone.shut();
  await pc.shut();
});

for (const theme of ['dark', 'light']) {
  test(`accessibilité : pastille rouge (thème ${theme === 'dark' ? 'sombre' : 'clair'})`, async ({ browser }) => {
    const net = network(), phone = await device(browser, net, PHONE);
    await phone.context().addInitScript((t) => localStorage.setItem('transcripteur.theme', t), theme);
    await boot(phone);
    await red(phone, net);
    await phone.addScriptTag({ content: AXE });
    const r = await phone.evaluate(() => window.axe.run(document, { resultTypes: ['violations'] }));
    expect(r.violations.map((v) => `${v.id} : ${v.nodes.map((n) => n.target).join(', ')}`)).toEqual([]);
    await phone.shut();
  });
}
