// Barre latérale (ordinateur) : la carte du compte (photo, nom) reste entière quelle que soit la hauteur de l'écran.
import { test, expect, boot } from './helpers.js';

const signedIn = (mini) => {
  localStorage.setItem('transcripteur.side.mini', mini);
  localStorage.setItem('transcripteur.cloud.user', JSON.stringify({ email: 'raf@exemple.fr', name: 'Rafael Jeantin-Bonnet', picture: '' }));
  sessionStorage.setItem('transcripteur.cloud.token', JSON.stringify({ value: 'faux', exp: Date.now() + 3600e3 }));
};

for (const mini of ['0', '1']) {
  for (const [w, h] of [[1920, 1080], [1486, 850], [1366, 768], [1280, 740], [1280, 720], [1440, 640]]) {
    test(`${w}×${h} menu ${mini === '1' ? 'réduit' : 'déplié'} : le compte est entier, sous la dernière page`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: h });
      await page.addInitScript(signedIn, mini);
      await boot(page);
      const m = await page.evaluate(() => {
        const sb = document.querySelector('.sidebar'), card = document.querySelector('#user-card'), nav = document.querySelector('#nav');
        const s = sb.getBoundingClientRect(), c = card.getBoundingClientRect(), n = nav.getBoundingClientRect();
        const av = card.querySelector('.avatar').getBoundingClientRect();
        return { inner: s.bottom - parseFloat(getComputedStyle(sb).paddingBottom), top: c.top, bottom: c.bottom, navBottom: n.bottom, avH: av.height, avBottom: av.bottom, vh: innerHeight };
      });
      expect(m.bottom, 'carte du compte dans la barre').toBeLessThanOrEqual(m.inner + 1);
      expect(m.bottom).toBeLessThanOrEqual(m.vh);
      expect(m.avBottom, 'photo entière').toBeLessThanOrEqual(m.inner + 1);
      expect(m.avH).toBeGreaterThanOrEqual(32);
      expect(m.navBottom, 'la liste des pages ne passe pas sous le compte').toBeLessThanOrEqual(m.top);
      if (mini === '0') {
        // Nom et état sur une seule ligne chacun
        const lines = await page.evaluate(() => ['#user-card b', '#user-card small'].map((s) => document.querySelector(s).getBoundingClientRect().height));
        for (const hh of lines) expect(hh).toBeLessThan(22);
      }
      // Toutes les pages restent accessibles (au pire, seule la liste défile)
      const help = page.locator('#nav [data-nav="help"]');
      await help.scrollIntoViewIfNeeded();
      await expect(help).toBeInViewport();
      expect((await page.locator('#user-card').boundingBox()).y + 1).toBeGreaterThan(m.navBottom - 1);
    });
  }
}

for (const mini of ['0', '1']) {
  test(`menu ${mini === '1' ? 'réduit' : 'déplié'} : une bulle de verre derrière le compte, centrée, qui ne gêne ni le clic ni la page ouverte`, async ({ page }) => {
    await page.setViewportSize({ width: 1486, height: 850 });
    await page.addInitScript(signedIn, mini);
    await boot(page);
    const m = await page.evaluate(() => {
      const r = (q) => document.querySelector(q).getBoundingClientRect();
      const glass = document.querySelector('.user-glass > .lg-pill'), g = glass.getBoundingClientRect(), c = r('#user-card'), a = r('#user-card .avatar');
      return { same: [g.left - c.left, g.right - c.right, g.top - c.top, g.bottom - c.bottom].map(Math.abs), up: a.top - g.top, down: g.bottom - a.bottom, inside: g.left >= r('.sidebar').left && g.right <= r('.sidebar').right, blur: getComputedStyle(glass).backdropFilter, active: document.querySelectorAll('#nav > .lg-pill').length,
        hits: [[0.15, 0.2], [0.85, 0.2], [0.15, 0.8], [0.85, 0.8]].map(([x, y]) => !!document.elementFromPoint(g.left + g.width * x, g.top + g.height * y)?.closest('#user-card')) };
    });
    for (const d of m.same) expect(d).toBeLessThanOrEqual(1);
    expect(Math.abs(m.up - m.down)).toBeLessThanOrEqual(2);
    expect(m.up).toBeGreaterThanOrEqual(5);
    expect(m.inside).toBe(true);
    expect(m.blur).toContain('blur');
    expect(m.active).toBe(1);
    expect(m.hits, 'toute la bulle est cliquable').toEqual([true, true, true, true]);
  });
}

test('Carte du compte : état court sur une ligne, détail complet au survol', async ({ page }) => {
  await page.setViewportSize({ width: 1486, height: 850 });
  await page.addInitScript(signedIn, '0');
  await boot(page);
  const card = page.locator('#user-card');
  await expect(card).toHaveAttribute('title', /Rafael Jeantin-Bonnet · raf@exemple\.fr/);
  const fits = await card.locator('small > span').evaluate((e) => e.scrollWidth <= e.clientWidth + 1);
  expect(fits).toBe(true);
});

test('Rubriques du menu : Collaboration, Préférences, et un style distinct des onglets', async ({ page }) => {
  await page.setViewportSize({ width: 1486, height: 850 });
  await page.addInitScript(signedIn, '0');
  await boot(page);
  // Ordre : chaque rubrique suivie de ses onglets
  const order = await page.evaluate(() => [...document.querySelectorAll('#nav > .nav-head, #nav > button.d-only, #nav > button:not(.m-only)')]
    .filter((e) => getComputedStyle(e).display !== 'none').map((e) => (e.matches('.nav-head') ? `# ${e.textContent.trim()}` : e.dataset.nav)));
  expect(order).toEqual(['home', 'news', '# Gestion', 'projects', 'actions', 'calendar', '# Collaboration', 'spaces', '# Intelligence', 'analytics', 'models', '# Préférences', 'custom', 'settings', 'help']);
  // Style : un trait de séparation, un repère dégradé, un texte plus petit et plus discret que les onglets
  const s = await page.evaluate(() => {
    const h = document.querySelector('#nav .nav-head'), b = document.querySelector('#nav [data-nav="projects"]');
    const hs = getComputedStyle(h), bs = getComputedStyle(b), mark = getComputedStyle(h, '::before');
    return { border: parseFloat(hs.borderTopWidth), mark: mark.backgroundImage, upper: hs.textTransform, hSize: parseFloat(hs.fontSize), bSize: parseFloat(bs.fontSize), hColor: hs.color, bColor: bs.color };
  });
  expect(s.border).toBeGreaterThan(0);
  expect(s.mark).toContain('linear-gradient');
  expect(s.upper).toBe('uppercase');
  expect(s.hSize).toBeLessThan(s.bSize);
  expect(s.hColor).not.toBe(s.bColor);
});

test('Rubriques : sur un écran bas, il reste les traits de séparation entre les groupes', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.addInitScript(signedIn, '0');
  await boot(page);
  const heads = await page.evaluate(() => [...document.querySelectorAll('#nav .nav-head')].map((h) => ({ h: h.getBoundingClientRect().height, line: parseFloat(getComputedStyle(h).borderTopWidth) })));
  expect(heads).toHaveLength(4);
  for (const x of heads) { expect(x.line).toBeGreaterThan(0); expect(x.h).toBeLessThanOrEqual(2); }
});

// Photo de profil Google : initiales si elle ne charge pas (bloqueur, Google indisponible), sans gestionnaire
// « onerror » dans le HTML (la politique de sécurité le bloquerait : image cassée et erreur dans la console).
const withPhoto = (picture) => {
  localStorage.setItem('transcripteur.cloud.user', JSON.stringify({ email: 'raf@exemple.fr', name: 'Rafael Jeantin', picture }));
  localStorage.setItem('transcripteur.cloud.accounts', JSON.stringify([
    { email: 'raf@exemple.fr', name: 'Rafael Jeantin', picture },
    { email: 'autre@exemple.fr', name: 'Camille Durand', picture: 'https://lh3.googleusercontent.com/a/autre-cassee' },
  ]));
  sessionStorage.setItem('transcripteur.cloud.token', JSON.stringify({ value: 'faux', exp: Date.now() + 3600e3 }));
};

test('photo de profil qui ne charge pas : initiales à la place, partout, et plus redemandée ensuite', async ({ page }) => {
  await page.addInitScript(withPhoto, 'https://lh3.googleusercontent.com/a/photo-cassee');
  await page.route(/googleapis\.com/, (r) => r.abort()); // pas de vraie synchronisation (le jeton de test resterait refusé)
  const asked = [];
  await page.route(/googleusercontent\.com/, (r) => { asked.push(r.request().url()); r.abort(); });
  await boot(page);
  const card = page.locator('#user-card .avatar');
  await expect(card).toHaveText('RJ');
  expect(await card.evaluate((e) => e.tagName)).toBe('SPAN');
  const before = asked.filter((u) => u.endsWith('photo-cassee')).length;
  // Menu du profil : le compte actuel (photo déjà connue comme cassée) et l'autre compte
  await page.locator('#user-card').click();
  await expect(page.locator('#user-menu')).toBeVisible();
  await expect(page.locator('.um-me .avatar')).toHaveText('RJ');
  await expect(page.locator('.um-acc .avatar')).toHaveText('CD');
  // Échec retenu : la photo n'est plus redemandée (pas d'image cassée le temps d'un aller-retour)
  expect(asked.filter((u) => u.endsWith('photo-cassee'))).toHaveLength(before);
  await expect(page.locator('#user-menu img')).toHaveCount(0);
});

test('photo de profil qui charge : elle reste affichée', async ({ page }) => {
  await page.addInitScript(withPhoto, 'https://lh3.googleusercontent.com/a/photo-ok');
  await page.route(/googleapis\.com/, (r) => r.abort());
  // Image PNG d'un pixel, avec l'autorisation de lecture qu'envoie Google (crossorigin="anonymous")
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  await page.route(/googleusercontent\.com\/a\/photo-ok/, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: png, headers: { 'Access-Control-Allow-Origin': '*' } }));
  await page.route(/googleusercontent\.com\/a\/autre-cassee/, (r) => r.abort());
  await boot(page);
  const card = page.locator('#user-card img.avatar');
  await expect.poll(() => card.evaluate((e) => e.complete && e.naturalWidth)).toBe(1);
  await expect(card).toHaveAttribute('src', 'https://lh3.googleusercontent.com/a/photo-ok');
});
