// En-tête de l'Accueil sur l'onglet Modèles (ordinateur) : même bloc, même taille et même place, avec « Bienvenue dans
// Modèles » à la place du salut, le vocal animé et ses filaments (barre → vocal, logo → Assistant) ; il revient ensuite
// sur l'Accueil. La page Modèles n'a plus de bouton « Comparer » et ne défile jamais de côté. Même en-tête sur tous les
// onglets du menu (« Bienvenue dans Mes projets », « … dans Historique »…) ; seule « Nouvelle transcription » n'en a pas.
import { test, expect, boot, nav, seedMeetings, toRecord, toDoc } from './helpers.js';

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

const box = (page, sel) => page.locator(sel).first().evaluate((e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round); });
const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= 1);
/** Attend la fin de l'arrivée de l'en-tête (fondu et montée de la page). */
const settled = (page) => page.locator('.hero').evaluate((e) => Promise.all(e.getAnimations().filter((a) => a.effect.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))));

test('ordinateur : sur Modèles, l’en-tête de l’Accueil, même taille et même place, avec « Bienvenue dans Modèles » ; vocal animé et filaments', async ({ page }) => {
  await page.setViewportSize({ width: 1872, height: 1084 });
  await boot(page);
  await settled(page);
  const home = { hero: await box(page, '.hero'), title: await box(page, '#hero-hello'), size: await page.locator('#hero-hello').evaluate((e) => getComputedStyle(e).fontSize) };
  await nav(page, 'models');
  const hero = page.locator('.hero');
  await expect(page.locator('[data-page="models"] > .hero')).toHaveCount(1);
  // Le titre et la phrase de l'onglet à la place de ceux de l'Accueil (plus de « Bienvenue dans Transcripteur IA »)
  await expect(hero.locator('.hero-pt')).toHaveText('Bienvenue dans Modèles');
  await expect(hero.locator('.hero-pt')).toBeVisible();
  await expect(hero.locator('.hero-ps')).toHaveText('Choisis l’IA qui transcrit tes réunions.');
  await expect(page.locator('#hero-hello')).toBeHidden();
  await expect(page.locator('#hero-sub')).toBeHidden();
  await expect(page.locator('.view.active')).not.toContainText('Bienvenue dans Transcripteur IA', { useInnerText: true });
  await expect(page.getByRole('heading', { name: 'Modèles', exact: true })).toBeHidden();
  // Même bloc, même place, même taille ; titre aligné sur le salut de l'Accueil, à la même taille
  await settled(page);
  expect(near(await box(page, '.hero'), home.hero)).toBe(true);
  const t = await box(page, '.hero-pt');
  expect(near(t.slice(0, 2), home.title.slice(0, 2))).toBe(true);
  expect(await page.locator('.hero-pt').evaluate((e) => getComputedStyle(e).fontSize)).toBe(home.size);
  expect((await rect(page, '.hero-pt')).right).toBeLessThan((await rect(page, '.hs-tile')).left);
  // Plus de bouton « Comparer » sur la page
  await expect(page.locator('.view.active').getByRole('button', { name: /Comparer/ })).toHaveCount(0);
  // Pas de défilement de côté (les cartes cachées du carrousel dépassent de la page)
  expect(await page.locator('.view.active').evaluate((v) => getComputedStyle(v).overflowX)).toBe('hidden');
  expect(await page.locator('.view.active').evaluate((v) => v.scrollHeight - v.clientHeight)).toBeLessThanOrEqual(0);
  // Le vocal s'anime, et ses filaments le relient à la barre et à l'Assistant
  expect(await page.locator('.hero-eq i').first().evaluate((e) => getComputedStyle(e).animationName)).toBe('hero-eq');
  await expect(page.locator('.aura-link')).toBeVisible();
  await expect.poll(() => atVocal(page)).toBe(true);
  await expect(page.locator('.logo-link')).toBeVisible();
  await expect.poll(() => linked(page)).toBe(true);
  // Reparti de zéro en changeant d'onglet, l'en-tête est recalé sur l'aura de la barre
  await expect.poll(() => phase(page)).toBeLessThan(20);

  // Retour sur l'Accueil : l'en-tête y revient tel qu'avant
  await nav(page, 'home');
  await expect(page.locator('[data-page="home"] > .hero')).toHaveCount(1);
  await expect(page.locator('#hero-hello')).toBeVisible();
  await expect(page.locator('#hero-hello')).toHaveText('Bienvenue dans Transcripteur IA');
  await expect(page.locator('#hero-sub')).toBeVisible();
  await expect(page.locator('#hero-sub')).toHaveText('Votre tableau de bord pour garder une vue d’ensemble de votre activité.');
  await expect(page.locator('.hero-pt')).toBeHidden();
  await expect(page.locator('.hero-ps')).toBeHidden();
  await expect.poll(() => atVocal(page)).toBe(true);
  await expect.poll(() => linked(page)).toBe(true);

  // « Nouvelle transcription » a aussi l'en-tête
  await nav(page, 'models');
  await expect(page.locator('[data-page="models"] > .hero')).toHaveCount(1);
  await toRecord(page);
  await expect(page.locator('[data-page="record"] > .hero')).toHaveCount(1);
  await expect(page.locator('.hero-pt')).toHaveText('Nouvelle transcription');
  // Une réunion ouverte aussi : l'en-tête porte son titre (modifiable), le filament rejoint l'Assistant
  await seedMeetings(page);
  await toDoc(page);
  await expect(page.locator('[data-page="doc"] > .hero')).toHaveCount(1);
  await expect(page.locator('.hero #result-title')).toBeVisible();
  await expect(page.locator('.aura-link')).toBeVisible();
  await expect(page.locator('.logo-link')).toBeVisible();
});

test('téléphone : Modèles garde son propre titre ; la fenêtre élargie, l’en-tête de l’Accueil y vient (et repart)', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await boot(page);
  await nav(page, 'models');
  await expect(page.locator('[data-page="home"] > .hero')).toHaveCount(1);
  await expect(page.locator('[data-page="models"] > .mdl-head h2')).toHaveText('Modèles');
  await expect(page.locator('[data-page="models"] > .mdl-head')).toBeVisible();
  await expect(page.locator('.view.active').getByRole('button', { name: /Comparer/ })).toHaveCount(0);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.locator('[data-page="models"] > .hero')).toHaveCount(1);
  await expect(page.locator('.hero-pt')).toBeVisible();
  await expect(page.locator('[data-page="models"] > .mdl-head')).toBeHidden();
  await expect.poll(() => atVocal(page)).toBe(true);
  await page.setViewportSize({ width: 700, height: 900 });
  await expect(page.locator('[data-page="home"] > .hero')).toHaveCount(1);
  await expect(page.locator('[data-page="models"] > .mdl-head')).toBeVisible();
});

test('portables : l’en-tête de Modèles a la taille de celui de l’Accueil, son titre tient sur une ligne avant le logo, sans défilement', async ({ page }) => {
  for (const [w, h] of [[1536, 864], [1280, 900]]) {
    await page.setViewportSize({ width: w, height: h });
    if (w === 1536) await boot(page);
    await nav(page, 'home');
    await settled(page);
    const home = await box(page, '.hero');
    await nav(page, 'models');
    await expect(page.locator('[data-page="models"] > .hero')).toHaveCount(1);
    await settled(page);
    // Même largeur et même place (la hauteur de l'Accueil grandit si sa phrase passe sur deux lignes)
    const b = await box(page, '.hero');
    expect(near(b.slice(0, 3), home.slice(0, 3)) && b[3] <= home[3] + 1, `${w} : ${b} / ${home}`).toBe(true);
    const tile = await rect(page, '.hs-tile'), t = await rect(page, '.hero-pt'), p = await rect(page, '.hero-ps');
    expect(t.bottom - t.top, `${w}`).toBeLessThan(45);
    expect(t.right, `${w}`).toBeLessThan(tile.left);
    expect(p.right, `${w}`).toBeLessThan(tile.left);
    await expect.poll(() => page.locator('.view.active').evaluate((v) => v.scrollHeight - v.clientHeight), { message: `${w}` }).toBeLessThanOrEqual(0);
  }
});

test('ordinateur : sur Mes projets, l’en-tête de l’Accueil avec « Bienvenue dans Mes projets » ; dossiers et commandes dessous ; Historique a le sien', async ({ page }) => {
  await page.setViewportSize({ width: 1872, height: 1084 });
  await boot(page);
  await seedMeetings(page);
  await settled(page);
  const home = { hero: await box(page, '.hero'), title: await box(page, '#hero-hello'), size: await page.locator('#hero-hello').evaluate((e) => getComputedStyle(e).fontSize) };
  await nav(page, 'projects');
  const hero = page.locator('.hero');
  await expect(page.locator('#step-history > .hero')).toHaveCount(1);
  await expect(hero.locator('.hero-pt')).toHaveText('Bienvenue dans Mes projets');
  await expect(hero.locator('.hero-ps')).toHaveText('Retrouve toutes tes réunions, rangées par dossier.');
  await expect(page.locator('#hero-hello')).toBeHidden();
  await expect(hero).not.toContainText('Bienvenue dans Transcripteur IA', { useInnerText: true });
  await expect(page.locator('#h-hist')).toBeHidden();
  // Même bloc, même place, même taille ; titre aligné sur le salut de l'Accueil, à la même taille
  await settled(page);
  expect(near(await box(page, '.hero'), home.hero)).toBe(true);
  expect(near((await box(page, '.hero-pt')).slice(0, 2), home.title.slice(0, 2))).toBe(true);
  expect(await page.locator('.hero-pt').evaluate((e) => getComputedStyle(e).fontSize)).toBe(home.size);
  // Dessous, les dossiers en carrousel, puis sur une ligne : le titre de la liste, le filtre et « Tout supprimer »
  await expect(page.locator('#proj-list-title')).toContainText('Toutes les réunions');
  expect((await rect(page, '#proj-car')).top).toBeGreaterThan((await rect(page, '.hero')).bottom);
  const mid = async (sel) => { const r = await rect(page, sel); return (r.top + r.bottom) / 2; };
  const y = await mid('#proj-list-title');
  for (const sel of ['.proj-spk', '#hist-clear']) expect(Math.abs((await mid(sel)) - y), sel).toBeLessThan(3);
  expect((await rect(page, '.proj-head')).top).toBeGreaterThan((await rect(page, '#proj-car')).bottom);
  // Vocal animé et filaments
  expect(await page.locator('.hero-eq i').first().evaluate((e) => getComputedStyle(e).animationName)).toBe('hero-eq');
  await expect.poll(() => atVocal(page)).toBe(true);
  await expect.poll(() => linked(page)).toBe(true);
  await expect.poll(() => phase(page)).toBeLessThan(20);

  // Longue liste : sur Mes projets, la page ne défile pas (les réunions sont en frise, voir projects-carousel.spec)
  await page.evaluate(async () => {
    const base = await window.__app.History.get('d1');
    for (let i = 0; i < 14; i++) await window.__app.History.put({ ...base, id: `long${i}`, title: `Réunion ${i + 1}`, createdAt: Date.now() - (i + 5) * 86400000 });
  });
  await nav(page, 'home');
  await nav(page, 'projects');
  await expect(page.locator('.proj-row')).toHaveCount(16);
  const view = page.locator('#step-history');
  expect(await view.evaluate((v) => v.scrollHeight - v.clientHeight)).toBeLessThan(2);

  // Historique (même page) : l'en-tête reste en place, avec son propre titre ; la liste seule, sans les dossiers
  await nav(page, 'history');
  await expect(page.locator('#step-history > .hero')).toHaveCount(1);
  await expect(hero.locator('.hero-pt')).toHaveText('Bienvenue dans Historique');
  await expect(hero.locator('.hero-ps')).toHaveText('Toutes tes réunions, de la plus récente à la plus ancienne.');
  await expect(page.locator('#h-hist')).toBeHidden();
  await expect(page.locator('#proj-car')).toBeHidden();
  await expect(page.locator('#hist-count')).toBeVisible();
  await expect.poll(() => atVocal(page)).toBe(true);
  // Sa liste est verticale : la page défile, le filament suit le vocal, puis se rétracte quand l'en-tête est sorti
  await view.evaluate((v) => { v.scrollTop = 100; });
  await expect.poll(() => atVocal(page)).toBe(true);
  await view.evaluate((v) => { v.scrollTop = 600; });
  await expect.poll(() => page.locator('.aura-link').evaluate((e) => e.getBoundingClientRect().width)).toBeLessThan(1);
  await view.evaluate((v) => { v.scrollTop = 0; });
  await expect.poll(() => atVocal(page)).toBe(true);
  // Retour sur Mes projets, puis fenêtre étroite (téléphone) : l'en-tête repart sur l'Accueil, le titre revient
  await nav(page, 'projects');
  await expect(page.locator('#step-history > .hero')).toHaveCount(1);
  await page.setViewportSize({ width: 700, height: 900 });
  await expect(page.locator('[data-page="home"] > .hero')).toHaveCount(1);
  await expect(page.locator('#h-hist')).toHaveText('Mes projets');
  await expect(page.locator('#h-hist')).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.locator('#step-history > .hero')).toHaveCount(1);
});

test('portables : sur Mes projets, l’en-tête a la taille de celui de l’Accueil ; les commandes restent ensemble, sans défilement de côté', async ({ page }) => {
  for (const [w, h] of [[1536, 864], [1366, 768], [1280, 800]]) {
    await page.setViewportSize({ width: w, height: h });
    if (w === 1536) { await boot(page); await seedMeetings(page); }
    await nav(page, 'home');
    await settled(page);
    const home = await box(page, '.hero');
    await nav(page, 'projects');
    await expect(page.locator('#step-history > .hero')).toHaveCount(1);
    await settled(page);
    const b = await box(page, '.hero');
    expect(near(b.slice(0, 3), home.slice(0, 3)) && b[3] <= home[3] + 1, `${w} : ${b} / ${home}`).toBe(true);
    const tile = await rect(page, '.hs-tile'), t = await rect(page, '.hero-pt');
    expect(t.bottom - t.top, `${w}`).toBeLessThan(45);
    expect(t.right, `${w}`).toBeLessThan(tile.left);
    // Filtre et « Tout supprimer » sur la même ligne, dans la page
    const view = await rect(page, '#step-history');
    const tops = await Promise.all(['.proj-spk', '#hist-clear'].map(async (s) => { const r = await rect(page, s); return (r.top + r.bottom) / 2; }));
    expect(Math.max(...tops) - Math.min(...tops), `${w}`).toBeLessThan(3);
    expect((await rect(page, '#hist-clear')).right, `${w}`).toBeLessThanOrEqual(view.right);
    expect(await page.locator('#step-history').evaluate((v) => v.scrollWidth - v.clientWidth), `${w}`).toBeLessThanOrEqual(0);
  }
});

const TABS = { actions: 'Suivi des actions', calendar: 'Calendrier', history: 'Historique', spaces: 'Espaces partagés', analytics: 'Analyses', custom: 'Personnalisation', settings: 'Paramètres', help: 'Aide' };
/** Bord droit du texte lui-même (pas de sa boîte). */
const textRight = (page, sel) => page.locator(sel).evaluate((e) => { const r = document.createRange(); r.selectNodeContents(e); return Math.max(...[...r.getClientRects()].map((x) => x.right)); });

test('tous les onglets (ordinateur et portable) : l’en-tête de l’Accueil, « Bienvenue dans … » sur une ligne avant le logo ; le titre de la page masqué, ses commandes gardées', async ({ page }) => {
  for (const [w, h] of [[1872, 1000], [1280, 800]]) {
    await page.setViewportSize({ width: w, height: h });
    if (w === 1872) { await boot(page); await seedMeetings(page); }
    await nav(page, 'home');
    await settled(page);
    const home = await box(page, '.hero');
    for (const [name, label] of Object.entries(TABS)) {
      const at = `${name} ${w}`;
      await nav(page, name);
      const view = page.locator('.view.active');
      await expect(view.locator(':scope > .hero'), at).toHaveCount(1);
      await expect(page.locator('.hero-pt'), at).toHaveText(`Bienvenue dans ${label}`);
      await expect(page.locator('.hero-ps'), at).toHaveText(/\S/);
      await expect(page.locator('#hero-hello')).toBeHidden();
      // Le titre de la page, déjà dans l'en-tête, est masqué
      const own = view.locator('h2').filter({ hasText: new RegExp(`^${label}$`) });
      await expect(own, at).toHaveCount(1);
      await expect(own, at).toBeHidden();
      // Même bloc, même place, même taille que sur l'Accueil ; titre et phrase avant le logo, le titre sur une ligne
      await settled(page);
      const b = await box(page, '.hero');
      expect(near(b.slice(0, 3), home.slice(0, 3)) && b[3] <= home[3] + 1, `${at} : ${b} / ${home}`).toBe(true);
      const tile = await rect(page, '.hs-tile');
      await expect.poll(() => textRight(page, '.hero-pt'), { message: at }).toBeLessThan(tile.left);
      expect(await textRight(page, '.hero-ps'), at).toBeLessThan(tile.left);
      const t = await rect(page, '.hero-pt');
      expect(t.bottom - t.top, at).toBeLessThan(45);
      expect(await view.evaluate((v) => v.scrollWidth - v.clientWidth), at).toBeLessThanOrEqual(0);
    }
  }
  // Suivi des actions : le carrousel des états, sous l'en-tête (ni tuiles ni liste sur ordinateur)
  await nav(page, 'actions');
  await expect(page.locator('#ab-car')).toBeVisible();
  expect((await rect(page, '#ab-car')).top).toBeGreaterThan((await rect(page, '.hero')).bottom);
  await nav(page, 'help');
  await expect(page.locator('#help-tour')).toBeVisible();
  const [tour, list] = await Promise.all([rect(page, '#help-tour'), rect(page, '.help-list')]);
  expect(Math.abs(tour.right - list.right)).toBeLessThanOrEqual(1);
  // Paramètres : l'astuce du micro passe dans la phrase de l'en-tête
  await nav(page, 'settings');
  await expect(page.locator('.hero-ps')).toContainText('Le micro se règle au moment de transcrire');
  // Mes projets ↔ Historique (même page) : le titre change, l'en-tête ne bouge pas ; titre réduit puis rendu à sa taille
  await nav(page, 'custom');
  const small = await page.locator('.hero-pt').evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
  await nav(page, 'projects');
  await expect(page.locator('.hero-pt')).toHaveText('Bienvenue dans Mes projets');
  await expect.poll(() => page.locator('.hero-pt').evaluate((e) => parseFloat(getComputedStyle(e).fontSize))).toBeGreaterThan(small);
  await nav(page, 'history');
  await expect(page.locator('.hero-pt')).toHaveText('Bienvenue dans Historique');
  await expect(page.locator('#step-history > .hero')).toHaveCount(1);
});
