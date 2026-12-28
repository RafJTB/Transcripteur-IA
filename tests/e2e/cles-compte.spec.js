// Clés d'IA enregistrées avec le compte Google (espace caché du Drive), avec un faux Google.
import { test as base, expect, boot, nav, noModels } from './helpers.js';
import { fakeDrive } from './mocks/drive.js';

const APPDATA = 'https://www.googleapis.com/auth/drive.appdata';
const RAF = 'raf@exemple.fr';
const KEY = 'sk-ant-essai-1';

/** Fausse page de connexion : accorde ce qui est demandé (sauf l'espace caché si `refuse`), et note les demandes. */
async function fakeGoogle(context, { refuse = false } = {}) {
  const asked = [];
  await context.route('https://accounts.google.com/**', (route) => {
    const u = new URL(route.request().url());
    const scope = u.searchParams.get('scope').split(' ').filter((s) => !refuse || s !== APPDATA).join(' ');
    asked.push({ scope: u.searchParams.get('scope'), prompt: u.searchParams.get('prompt') });
    return route.fulfill({ status: 302, headers: { location: `${u.searchParams.get('redirect_uri')}#state=${u.searchParams.get('state')}&access_token=neuf&expires_in=3599&scope=${encodeURIComponent(scope)}` } });
  });
  await context.route('https://oauth2.googleapis.com/revoke**', (r) => r.fulfill({ status: 200, body: '' }));
  return asked;
}

/** Compte déjà connecté ; `grant` : l'espace caché est déjà autorisé. (Posé une seule fois par navigateur.) */
const signedIn = (context, { grant = true, email = RAF, keys = {} } = {}) => context.addInitScript(({ grant, email, keys }) => {
  if (localStorage.getItem('essai.pret')) return;
  localStorage.setItem('essai.pret', '1');
  localStorage.setItem('transcripteur.cloud.user', JSON.stringify({ email, name: 'Raf', picture: '' }));
  if (grant) localStorage.setItem(`transcripteur.cloud.keys.grant.${email}`, '1');
  sessionStorage.setItem('transcripteur.cloud.token', JSON.stringify({ value: 'faux', exp: Date.now() + 3600e3 }));
  for (const [k, v] of Object.entries(keys)) localStorage.setItem(k, v);
}, { grant, email, keys });

const vault = (files) => { const f = [...files.values()].find((x) => x.hidden); return f ? JSON.parse(f.data.toString('utf8')) : null; };
const local = (page, name = 'assistant.key') => page.evaluate((n) => localStorage.getItem(n) || '', name);

const test = base.extend({
  /** Un autre appareil, sur le même Drive. */
  device: async ({ browser }, use) => {
    const open = [];
    await use(async (files, opts = {}) => {
      const context = await browser.newContext();
      open.push(context);
      await fakeDrive(context, files, opts);
      await context.route(/supabase\.co/, (r) => r.fulfill({ json: [] }));
      await context.addInitScript(() => localStorage.setItem('transcripteur.theme', 'dark'));
      const asked = await fakeGoogle(context, opts);
      if (opts.signed !== false) await signedIn(context, opts);
      const page = await context.newPage();
      await noModels(page);
      await boot(page);
      return { page, context, asked };
    });
    for (const c of open) await c.close();
  },
});

/** Choisit Claude dans Paramètres → Assistant IA et tape la clé. */
async function typeKey(page, v) {
  await nav(page, 'settings');
  await page.locator('[data-set="ia"]').click();
  await page.locator('#asst-rail [data-engine="claude"]').click();
  await page.locator('#asst-key').fill(v);
  await page.locator('#asst-key').blur();
}
const openAccount = async (page) => { await nav(page, 'settings'); await page.locator('[data-set="compte"]').click(); };

test('une clé tapée sur un appareil arrive toute seule sur l’autre, et s’efface partout', async ({ device }) => {
  const files = new Map();
  const a = await device(files);
  await typeKey(a.page, KEY);
  await expect(a.page.locator('.toast', { hasText: 'avec ton compte Google' })).toBeVisible();
  await expect(a.page.locator('#asst-key-small')).toHaveText('Enregistrée avec ton compte Google, envoyée seulement à Anthropic quand tu t’en sers');
  await expect.poll(() => vault(files)?.['assistant.key']?.v).toBe(KEY);
  // Jamais dans le dossier visible du Drive
  expect([...files.values()].filter((f) => !f.hidden && f.data.toString('utf8').includes(KEY))).toEqual([]);

  const b = await device(files);
  await expect.poll(() => local(b.page)).toBe(KEY);
  await openAccount(b.page);
  await expect(b.page.locator('#keys-sync')).toBeChecked();
  await expect(b.page.locator('#keys-sync-sub')).toContainText(/1\sclé/);

  // Effacée sur le deuxième : elle disparaît du compte, puis du premier
  await b.page.locator('[data-set="ia"]').click();
  await b.page.locator('#asst-rail [data-engine="claude"]').click();
  await b.page.locator('#asst-key-clear').click();
  await expect(b.page.locator('.toast', { hasText: 'de ton compte Google et de tous tes appareils' })).toBeVisible();
  await expect.poll(() => vault(files)['assistant.key'].v).toBe('');
  await a.page.evaluate(() => window.__app.syncNow());
  expect(await local(a.page)).toBe('');
});

test('compte connecté sans l’autorisation : l’appli propose, passe par Google, et enregistre la clé', async ({ device }) => {
  const files = new Map();
  const { page, asked } = await device(files, { grant: false, keys: { 'assistant.key.gemini': 'AIza-essai' } });
  expect(await local(page, 'assistant.key.gemini')).toBe('AIza-essai');
  await typeKey(page, KEY);
  await expect(page.locator('#modal-title')).toHaveText('Enregistrer ta clé avec ton compte Google ?');
  await expect(page.locator('#modal-text')).toContainText('Gemini'); // ce qui partira aussi est dit
  expect(vault(files)).toBeNull(); // rien n'est parti avant l'accord
  await page.locator('#modal-ok').click();
  await expect.poll(() => vault(files)?.['assistant.key']?.v, { timeout: 15_000 }).toBe(KEY);
  await expect.poll(() => vault(files)['assistant.key.gemini']?.v).toBe('AIza-essai');
  expect(asked).toHaveLength(1);
  expect(asked[0].scope).toContain(APPDATA);
});

test('proposition refusée, ou droit refusé chez Google : la clé reste dans ce navigateur, sans insister', async ({ device }) => {
  const files = new Map();
  const { page, asked } = await device(files, { grant: false, refuse: true });
  await typeKey(page, KEY);
  await page.locator('#modal-cancel').click();
  await page.locator('#asst-key').fill('sk-ant-essai-2');
  await page.locator('#asst-key').blur();
  await expect.poll(() => local(page)).toBe('sk-ant-essai-2');
  await expect(page.locator('#modal')).toBeHidden();
  await expect(page.locator('#asst-key-small')).toContainText('Gardée dans ce navigateur');
  expect(asked).toHaveLength(0);
  // L'interrupteur permet de changer d'avis ; ici, Google ne donne pas le droit
  await openAccount(page);
  await expect(page.locator('#keys-sync')).not.toBeChecked();
  await page.locator('#keys-sync-row').click();
  await expect(page.locator('.toast', { hasText: 'Google n’a pas donné l’accord' })).toBeVisible({ timeout: 15_000 });
  expect(await local(page)).toBe('sk-ant-essai-2');
  expect(vault(files)).toBeNull();
});

test('déconnexion : les clés du compte quittent le navigateur, et reviennent à la connexion', async ({ device }) => {
  const files = new Map();
  const { page } = await device(files);
  await typeKey(page, KEY);
  await expect.poll(() => vault(files)?.['assistant.key']?.v).toBe(KEY);
  await openAccount(page);
  await page.locator('#acc-logout').click();
  await expect(page.locator('#modal-text')).toContainText('Tes clés d’IA');
  await page.locator('#modal-ok').click();
  await expect(page.locator('#user-card')).toContainText('Se connecter');
  expect(await local(page)).toBe('');
  expect(vault(files)['assistant.key'].v).toBe(KEY); // toujours dans le compte
  await page.locator('#user-card').click();
  await expect.poll(() => local(page).catch(() => ''), { timeout: 15_000 }).toBe(KEY);
});

test('un autre compte sur le même navigateur ne reçoit pas les clés du premier', async ({ device }) => {
  const files = new Map();
  const { page } = await device(files, { email: 'lea@exemple.fr', signed: true });
  // Clé laissée ici par Raf, déjà dans son compte ; et une clé tapée sans compte, qui n'est à personne
  await page.evaluate(() => {
    localStorage.setItem('assistant.key', 'sk-ant-de-raf');
    localStorage.setItem('assistant.key.gemini', 'AIza-sans-compte');
    localStorage.setItem('transcripteur.cloud.keys', JSON.stringify({ 'assistant.key': { o: 'raf@exemple.fr', u: 1000, s: 1 } }));
  });
  await page.reload();
  await page.waitForFunction(() => window.__appBoot && window.__app);
  await page.evaluate(() => window.__app.syncNow());
  expect(await local(page)).toBe('');
  expect(await local(page, 'assistant.key.gemini')).toBe('AIza-sans-compte');
  expect(vault(files)).toBeNull();
  await openAccount(page);
  await expect(page.locator('#keys-sync-sub')).toContainText('seulement ici : Gemini');
});

test('arrêter : les clés restent ici, et peuvent être effacées du compte', async ({ device }) => {
  const files = new Map();
  const { page } = await device(files);
  await typeKey(page, KEY);
  await expect.poll(() => vault(files)?.['assistant.key']?.v).toBe(KEY);
  await openAccount(page);
  await page.locator('#keys-sync-row').click();
  await page.locator('#modal-check').click();
  await page.locator('#modal-ok').click();
  await expect.poll(() => vault(files)['assistant.key'].v).toBe('');
  await expect(page.locator('#keys-sync')).not.toBeChecked();
  expect(await local(page)).toBe(KEY);
  // Une nouvelle clé ne part plus
  await page.evaluate(() => window.__app.syncNow());
  expect(await local(page)).toBe(KEY);
  // Rallumé : elle rejoint le compte
  await page.locator('#keys-sync-row').click();
  await expect.poll(() => vault(files)['assistant.key'].v).toBe(KEY);
});

test('fichier abîmé ou double dans le Drive : rien de bizarre n’est enregistré, et il n’en reste qu’un', async ({ device }) => {
  const f = (id, o) => [id, { id, name: 'cles-ia.json', hidden: true, appProperties: { kind: 'keys', u: id }, data: Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)) }];
  const files = new Map([
    f('f1', { 'assistant.key': { v: 'ancienne', u: 1000 }, 'transcripteur.cloud.user': { v: 'pirate', u: 9e12 }, 'assistant.key.openai': { v: 42, u: 5 } }),
    f('f2', { 'assistant.key': { v: 'recente', u: 2000 } }),
  ]);
  const { page } = await device(files);
  await expect.poll(() => local(page)).toBe('recente');
  expect(await local(page, 'assistant.key.openai')).toBe('');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('transcripteur.cloud.user')).email)).toBe(RAF);
  await expect.poll(() => [...files.values()].filter((x) => x.hidden).length).toBe(1);
});
