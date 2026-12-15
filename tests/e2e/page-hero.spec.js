// En-tête « Bonjour » sur l'onglet Modèles (ordinateur) : l'en-tête de l'Accueil y passe et porte le titre de l'onglet,
// avec le vocal animé et ses filaments (barre → vocal, logo → Assistant) ; il revient sur l'Accueil ensuite.
import { test, expect, boot, nav } from './helpers.js';

const rect = (page, sel) => page.locator(sel).first().evaluate((e) => { const r = e.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; });

/** Le filament de la barre arrive sur la première barre du vocal, à sa hauteur, là où se rejoignent les lueurs. */
const atVocal = async (page) => {
  const f = await page.evaluate(() => {
    const l = document.querySelector('.aura-link').getBoundingClientRect(), sb = document.querySelector('.sidebar').getBoundingClientRect();
    const ym = parseFloat(getComputedStyle(document.querySelector('.sidebar')).getPropertyValue('--ym'));
    return { right: l.right, y: l.top + l.height / 2, ymY: sb.top + (ym / 100) * sb.height };
  });
  const e = await rect(page, '.hero-eq'), b = await rect(page, '.hero-eq i');
  return Math.abs(f.right - b.left) <= 6 && Math.abs(f.y - (e.top + e.bottom) / 2) <= 4 && Math.abs(f.ymY - f.y) <= 3;
};

/** Le filament du logo part d'un anneau et arrive sur le bord de l'Assistant, à la hauteur de son cube. */
const linked = (page) => page.evaluate(() => {
  const mid = (e) => { const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
  const s = mid(document.querySelector('.logo-link .ll-src')), d = mid(document.querySelector('.logo-link .ll-dst'));
  let ring = Infinity;
  for (const p of document.querySelectorAll('.hero-scene .hs-back .hs-ring, .hero-scene .hs-front .hs-ring')) {
    const m = p.getScreenCTM(), L = p.getTotalLength();
    for (let i = 0; i <= 600; i++) {
      const q = p.getPointAtLength((L * i) / 600);
      ring = Math.min(ring, Math.hypot(m.a * q.x + m.c * q.y + m.e - s.x, m.b * q.x + m.d * q.y + m.f - s.y));
    }
  }
  const card = document.querySelector('.pcard.assistant').getBoundingClientRect();
  const cubes = document.querySelectorAll('#chat .bot-ico.cube');
  const cube = mid(cubes[cubes.length - 1]);
  return ring <= 2 && Math.abs(d.x - card.left) <= 2 && Math.abs(d.y - cube.y) <= 2;
});

/** Plus grand écart (ms) entre les animations de l'en-tête (rythme de l'aura) et l'aura de la barre. */
const phase = (page) => page.evaluate(() => {
  const ref = document.querySelector('.side-aura .sa-run').getAnimations()[0], T = ref.effect.getTiming().duration;
  const anims = document.querySelector('.hero').getAnimations({ subtree: true }).filter((a) => a.effect.getTiming().duration === T && a.playState === 'running');
  if (!anims.length) return Infinity;
  return Math.max(...anims.map((a) => { const d = Math.abs((ref.currentTime % T) - (a.currentTime % T)); return Math.min(d, T - d); }));
});

test('ordinateur : sur Modèles, l’en-tête de l’Accueil porte le titre de l’onglet, avec le vocal animé et ses filaments', async ({ page }) => {
  await page.setViewportSize({ width: 1872, height: 1084 });
  await boot(page);
  await nav(page, 'models');
  const hero = page.locator('.hero');
  await expect(page.locator('[data-page="models"] > .hero')).toHaveCount(1);
  // Le salut en surtitre, puis le titre, la phrase et le bouton de l'onglet (une seule fois dans la page)
  await expect(page.locator('.hero-hi')).toHaveText(/^(Bonjour|Bonsoir).* ! 👋$/);
  await expect(page.locator('#hero-hello')).toBeHidden();
  await expect(page.locator('#hero-sub')).toBeHidden();
  await expect(hero.locator('.mdl-head h2')).toHaveText('Modèles');
  await expect(hero.locator('.mdl-head p')).toBeVisible();
  await expect(page.locator('.mdl-head')).toHaveCount(1);
  await expect(page.locator('[data-compare]:visible')).toHaveCount(1);
  await expect(hero.getByRole('button', { name: 'Comparer les modèles' })).toBeVisible();
  // Le texte s'arrête avant le logo
  expect((await rect(page, '.hero .mdl-cmp')).right).toBeLessThan((await rect(page, '.hs-tile')).left);
  expect((await rect(page, '.hero .mdl-head p')).right).toBeLessThan((await rect(page, '.hs-tile')).left);
  // Le vocal s'anime, et ses filaments le relient à la barre et à l'Assistant
  expect(await page.locator('.hero-eq i').first().evaluate((e) => getComputedStyle(e).animationName)).toBe('hero-eq');
  await expect(page.locator('.aura-link')).toBeVisible();
  await expect.poll(() => atVocal(page)).toBe(true);
  await expect(page.locator('.logo-link')).toBeVisible();
  await expect.poll(() => linked(page)).toBe(true);
  // Reparti de zéro en changeant d'onglet, l'en-tête est recalé sur l'aura de la barre
  await expect.poll(() => phase(page)).toBeLessThan(20);
  // Le bouton de l'onglet marche toujours
  await hero.getByRole('button', { name: 'Comparer les modèles' }).click();
  await expect(page.locator('#cmp')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#cmp')).toBeHidden();

  // Retour sur l'Accueil : l'en-tête y revient tel qu'avant, le titre de Modèles retourne sur sa page
  await nav(page, 'home');
  await expect(page.locator('[data-page="home"] > .hero')).toHaveCount(1);
  await expect(page.locator('[data-page="models"] > .mdl-head')).toHaveCount(1);
  await expect(page.locator('#hero-hello')).toBeVisible();
  await expect(page.locator('#hero-sub')).toBeVisible();
  await expect(page.locator('.hero-hi')).toBeHidden();
  await expect.poll(() => atVocal(page)).toBe(true);
  await expect.poll(() => linked(page)).toBe(true);

  // Onglet sans en-tête : il reste sur l'Accueil, ses filaments sont masqués
  await nav(page, 'models');
  await expect(page.locator('[data-page="models"] > .hero')).toHaveCount(1);
  await nav(page, 'analytics');
  await expect(page.locator('[data-page="home"] > .hero')).toHaveCount(1);
  await expect(page.locator('[data-page="models"] > .mdl-head')).toHaveCount(1);
  await expect(page.locator('.aura-link')).toBeHidden();
  await expect(page.locator('.logo-link')).toBeHidden();
});

test('téléphone : Modèles garde son propre titre ; la fenêtre élargie, l’en-tête « Bonjour » y vient (et repart)', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await boot(page);
  await nav(page, 'models');
  await expect(page.locator('[data-page="home"] > .hero')).toHaveCount(1);
  await expect(page.locator('[data-page="models"] > .mdl-head')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Comparer les modèles' })).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.locator('[data-page="models"] > .hero')).toHaveCount(1);
  await expect(page.locator('.hero .mdl-head h2')).toBeVisible();
  await expect.poll(() => atVocal(page)).toBe(true);
  await page.setViewportSize({ width: 700, height: 900 });
  await expect(page.locator('[data-page="home"] > .hero')).toHaveCount(1);
  await expect(page.locator('[data-page="models"] > .mdl-head')).toBeVisible();
});

test('écran étroit ou peu haut : l’en-tête de Modèles se resserre, rien ne passe sous le logo ni sous le bas de l’écran', async ({ page }) => {
  for (const [w, h] of [[1536, 864], [1280, 900]]) {
    await page.setViewportSize({ width: w, height: h });
    if (w === 1536) { await boot(page); await nav(page, 'models'); }
    await expect(page.locator('[data-page="models"] > .hero')).toHaveCount(1);
    const tile = await rect(page, '.hs-tile');
    expect((await rect(page, '.hero .mdl-cmp')).right, `${w}`).toBeLessThan(tile.left);
    expect((await rect(page, '.hero .mdl-head p')).right, `${w}`).toBeLessThan(tile.left);
    // Phrase sur une ligne
    const p = await rect(page, '.hero .mdl-head p');
    expect(p.bottom - p.top, `${w}`).toBeLessThan(26);
    // Bouton entier à 1536 px, « Comparer » seul à 1280 px (même nom pour les lecteurs d'écran)
    await expect(page.locator('.hero .mdl-cmp-more')).toBeVisible({ visible: w === 1536 });
    await expect(page.getByRole('button', { name: 'Comparer les modèles' })).toBeVisible();
    await expect.poll(() => page.locator('.view.active').evaluate((v) => v.scrollHeight - v.clientHeight), { message: `${w}` }).toBeLessThanOrEqual(0);
  }
});
