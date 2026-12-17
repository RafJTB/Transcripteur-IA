// iPad (et tablettes) : barre d'icônes avec libellés ; panneau à droite en paysage, sous la page en portrait.
import { test, expect, boot, nav, seedMeetings, toDoc } from './helpers.js';

const box = (page, sel) => page.locator(sel).first().evaluate((e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, r: r.right, b: r.bottom }; });
const noSideScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);

for (const [name, w, h, panelRight] of [['paysage', 1180, 820, true], ['portrait', 820, 1180, false]]) {
  test(`iPad ${name} : barre d'icônes, rien de coupé ni de superposé`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await boot(page);
    await seedMeetings(page);
    await page.reload();
    await page.waitForFunction(() => window.__appBoot && window.__app);
    // Barre d'icônes de 84 px, libellés courts visibles, toutes les pages présentes
    const side = await box(page, '.sidebar');
    // Menu flottant en verre (comme sur ordinateur) : 90 px, décollé de 12 px
    expect(Math.round(side.w)).toBe(90);
    expect(Math.round(side.x)).toBe(12);
    // Libellés courts : rien de coupé
    expect(await page.locator('#nav [data-nav="projects"]').evaluate((b) => getComputedStyle(b, '::after').content)).toBe('"Projets"');
    // Logo 3D avec sa scène (anneaux, sphères)
    await expect(page.locator('.hero-scene')).toBeVisible();
    // Tuiles : 4 sur une ligne en paysage, 2 × 2 en portrait
    const tops = await page.locator('#dash-stats > .stat-tile').evaluateAll((els) => new Set(els.map((e) => Math.round(e.getBoundingClientRect().top))).size);
    expect(tops).toBe(w >= 1024 ? 1 : 2);
    await expect(page.locator('#nav [data-nav="actions"]')).toBeVisible();
    expect(await page.locator('#nav [data-nav="actions"]').evaluate((b) => getComputedStyle(b, '::after').content)).toBe('"Actions"');
    for (const n of ['home', 'projects', 'actions', 'spaces', 'calendar', 'history', 'analytics', 'models', 'custom', 'settings', 'help']) await expect(page.locator(`#nav [data-nav="${n}"]`)).toBeVisible();
    // Décor de l'en-tête conservé sur tablette (pas d'ondes ni d'anneaux ici)
    await expect(page.locator('.hero-waves')).toBeVisible();
    // Le compte reste accessible en bas
    const user = await box(page, '#user-card');
    expect(user.b).toBeLessThanOrEqual(h);
    // En-tête : le logo ne chevauche ni le texte ni les boutons
    const tile = await box(page, '.hero-art > .hero-tile');
    for (const sel of ['.hero p', '.hero-eq']) { const t = await box(page, sel); expect(t.r <= tile.x || t.y >= tile.b).toBe(true); }
    // Panneau : à droite en paysage, sous la page en portrait
    const views = await box(page, '.views'), panel = await box(page, '.panel');
    if (panelRight) expect(panel.x).toBeGreaterThanOrEqual(views.r);
    else expect(panel.y).toBeGreaterThanOrEqual(views.b - 1);
    // « Mes derniers projets » : les deux réunions sont entières
    for (const r of await page.locator('#dash-recent .recent-row').all()) {
      const rb = await r.boundingBox(), cb = await box(page, '.dash-recent-card');
      expect(rb.y + rb.height).toBeLessThanOrEqual(cb.b + 1);
    }
    // Aucune page ne déborde sur le côté
    for (const v of ['home', 'projects', 'actions', 'settings', 'custom', 'calendar']) {
      await nav(page, v);
      expect(await noSideScroll(page), v).toBe(true);
    }
  });
}

test('ordinateur (1440 px) : la barre latérale complète est conservée', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await boot(page);
  expect(Math.round((await box(page, '.sidebar')).w)).toBeGreaterThan(200);
  await expect(page.locator('.nav-head').first()).toBeVisible();
});

test('iPad : glisser la pastille au doigt dans la barre d’icônes, puis lâcher ouvre la page', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true });
  await ctx.addInitScript(() => localStorage.setItem('transcripteur.theme', 'dark'));
  const page = await ctx.newPage();
  await boot(page);
  const cdp = await ctx.newCDPSession(page);
  const from = await page.locator('#nav [data-nav="home"]').boundingBox();
  const to = await page.locator('#nav [data-nav="calendar"]').boundingBox();
  const x = from.x + from.width / 2;
  let y = from.y + from.height / 2;
  const endY = to.y + to.height / 2;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  while (y < endY) {
    y = Math.min(endY, y + 12);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] });
    await page.waitForTimeout(16);
  }
  // Pendant le glisser : la pastille suit le doigt
  await expect(page.locator('#nav')).toHaveClass(/lg-dragging/);
  const pill = await page.locator('#nav > .lg-pill').boundingBox();
  expect(Math.abs(pill.y + pill.height / 2 - endY)).toBeLessThan(20);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(page.locator('body')).toHaveAttribute('data-page', 'calendar');
  await ctx.close();
});

test('téléphone : glisser la pastille au doigt dans la barre du bas, puis lâcher ouvre la page', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await ctx.addInitScript(() => localStorage.setItem('transcripteur.theme', 'dark'));
  const page = await ctx.newPage();
  await boot(page);
  const cdp = await ctx.newCDPSession(page);
  const from = await page.locator('#nav [data-nav="home"]').boundingBox();
  const to = await page.locator('#nav [data-nav="history"]').boundingBox();
  let x = from.x + from.width / 2;
  const y = from.y + from.height / 2, endX = to.x + to.width / 2;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  while (x < endX) {
    x = Math.min(endX, x + 10);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] });
    await page.waitForTimeout(16);
  }
  await expect(page.locator('#nav')).toHaveClass(/lg-dragging/);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(page.locator('body')).toHaveAttribute('data-page', 'history');
  await ctx.close();
});

test('ordinateur : menu flottant réductible en icônes, choix mémorisé', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await boot(page);
  const toggle = page.locator('#side-toggle');
  await expect(toggle).toBeVisible();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  // Panneau décollé des bords
  const side = await box(page, '.sidebar');
  expect(side.x).toBeGreaterThan(8);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(toggle).toHaveAttribute('aria-label', 'Ouvrir le menu');
  await expect.poll(async () => Math.round((await box(page, '.sidebar')).w)).toBe(84);
  // Libellés courts sous les icônes, rubriques masquées
  expect(await page.locator('#nav [data-nav="projects"]').evaluate((b) => getComputedStyle(b, '::after').content)).toBe('"Projets"');
  await expect(page.locator('.nav-head').first()).toBeHidden();
  // Toujours réduit après rechargement (sans saut à l'affichage)
  await page.reload();
  await page.waitForFunction(() => window.__appBoot && window.__app);
  expect(await page.evaluate(() => document.documentElement.classList.contains('side-mini'))).toBe(true);
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  await expect.poll(async () => Math.round((await box(page, '.sidebar')).w)).toBeGreaterThan(200);
  expect(await page.evaluate(() => localStorage.getItem('transcripteur.side.mini'))).toBe('0');
});

test('ordinateur : le menu est en verre transparent et suit le réglage de transparence des panneaux', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await boot(page);
  // Opacité la plus forte parmi les couches du fond du menu
  const alpha = () => page.locator('.sidebar').evaluate((e) => Math.max(...[...getComputedStyle(e).backgroundImage.matchAll(/rgba\(\d+, \d+, \d+, ([\d.]+)\)/g)].map((x) => +x[1])));
  expect(await alpha()).toBeLessThan(0.5);
  // Panneaux plus transparents dans la Personnalisation → menu plus transparent aussi
  const before = await alpha();
  await page.evaluate(() => document.documentElement.style.setProperty('--panel-k', '0.4'));
  expect(await alpha()).toBeLessThan(before);
});

test('Accueil : forme d’onde animée en continu à la place des boutons, « Transcrire » dans le menu', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await boot(page);
  await expect(page.locator('.hero-btns')).toHaveCount(0);
  const bars = page.locator('.hero-eq i');
  await expect(bars).toHaveCount(56);
  // Animation en boucle, barres décalées (pas toutes au même rythme)
  const anim = await bars.evaluateAll((els) => els.map((e) => { const s = getComputedStyle(e); return [s.animationName, s.animationIterationCount, s.animationDuration]; }));
  expect(anim.every(([n, c]) => n === 'hero-eq' && c === 'infinite')).toBe(true);
  expect(await bars.first().evaluate((e) => getComputedStyle(e, '::after').animationName)).toBe('eq-lit');
  expect(new Set(anim.map((a) => a[2])).size).toBeGreaterThan(5);
  // Le bouton du menu ouvre la page d'enregistrement, menu ouvert comme réduit
  await expect(page.locator('#nav-rec')).toContainText('Transcrire');
  await page.locator('#nav-rec').click();
  await expect(page.locator('body')).toHaveAttribute('data-page', 'record');
  await page.locator('#side-toggle').click();
  await page.waitForTimeout(400); // fin de l'animation du menu
  await nav(page, 'home');
  await expect(page.locator('#nav-rec span')).toBeHidden();
  // Largeur une fois l'animation du menu finie : plus ou moins longue selon la charge de la machine
  await expect.poll(async () => Math.round((await page.locator('#nav-rec').boundingBox()).width)).toBe(54);
  await page.locator('#nav-rec').click();
  await expect(page.locator('body')).toHaveAttribute('data-page', 'record');
});

test('Accueil : forme d’onde immobile si l’utilisateur limite les animations', async ({ browser }) => {
  const ctx = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await boot(page);
  expect(await page.locator('.hero-eq i').first().evaluate((e) => getComputedStyle(e).animationName)).toBe('none');
  await ctx.close();
});

test('téléphone : « Transcrire » en bouton flottant au-dessus de la barre du bas', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await boot(page);
  const fab = await page.locator('#nav-rec').boundingBox(), bar = await page.locator('.sidebar').boundingBox();
  expect(fab.y + fab.height).toBeLessThan(bar.y);
  expect(fab.x + fab.width).toBeLessThanOrEqual(390);
  await page.locator('#nav-rec').tap();
  await expect(page.locator('body')).toHaveAttribute('data-page', 'record');
  await expect(page.locator('#nav-rec')).toBeHidden();
  await ctx.close();
});

test('Accueil : sur grand écran, la forme d’onde s’allonge jusqu’aux ondes, et se raccourcit si la fenêtre rétrécit', async ({ page }) => {
  const measure = () => page.evaluate(() => {
    const bars = [...document.querySelectorAll('.hero-eq i')];
    const f = document.querySelector('.hero-flow').getBoundingClientRect(), ring = document.querySelector('.hs-front .r0').getBoundingClientRect();
    return {
      n: bars.length, last: bars.at(-1).getBoundingClientRect().right, flowX: f.left, flowW: f.width, flowR: f.right, ring: ring.left,
      idx: bars.map((e) => Number(getComputedStyle(e).getPropertyValue('--i'))),
      delays: bars.map((e) => parseFloat(getComputedStyle(e, '::after').animationDelay)),
    };
  });
  // Grand écran (celui de Raf) : bien plus de barres, et les ondes gardent ~160 px pour aller frapper les anneaux
  await page.setViewportSize({ width: 1869, height: 1000 });
  await boot(page);
  await expect.poll(async () => (await measure()).n).toBeGreaterThan(100);
  const wide = await measure();
  expect(wide.flowW).toBeGreaterThanOrEqual(150);
  expect(wide.flowW).toBeLessThan(170);
  expect(Math.abs(wide.flowX - wide.last)).toBeLessThan(8);
  expect(Math.abs(wide.flowR - wide.ring)).toBeLessThan(12);
  expect(wide.idx).toEqual(wide.idx.map((_, i) => i));
  // Tête de lecture : de gauche à droite, sur le même temps (38 % du cycle de 3,2 s) quel que soit le nombre de barres
  expect(wide.delays[0]).toBe(0);
  expect(wide.delays.every((d, i) => !i || d > wide.delays[i - 1])).toBe(true);
  expect(wide.delays.at(-1)).toBeCloseTo((3.2 * 0.38 * (wide.n - 1)) / wide.n, 2);
  // Fenêtre plus petite : on revient aux 56 barres d'origine, les ondes partent toujours du bout
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect.poll(async () => (await measure()).n).toBe(56);
  const narrow = await measure();
  expect(Math.abs(narrow.flowX - narrow.last)).toBeLessThan(8);
  expect(narrow.flowW).toBeGreaterThan(100);
});

test('Accueil : logo 3D en orbite ; les ondes partent de la forme d’onde et frappent les anneaux', async ({ browser }) => {
  for (const [w, reducedMotion] of [[1650, 'no-preference'], [1440, 'no-preference'], [1650, 'reduce']]) {
    const ctx = await browser.newContext({ reducedMotion, viewport: { width: w, height: 900 } });
    const page = await ctx.newPage();
    await boot(page);
    // Logo : le T est centré sur sa face
    const t = await box(page, '.hs-tile'), g = await box(page, '.hs-tile svg');
    expect(Math.abs(t.x + t.w / 2 - (g.x + g.w / 2))).toBeLessThan(3);
    // Tête de lecture : ce sont les barres du vocal qui s'éclairent tour à tour (de gauche à droite), donc à leur propre hauteur
    const delays = await page.locator('.hero-eq i').evaluateAll((els) => els.map((e) => parseFloat(getComputedStyle(e, '::after').animationDelay)));
    if (reducedMotion !== 'reduce') { expect(delays[0]).toBe(0); expect(delays.every((d, i) => !i || d > delays[i - 1])).toBe(true); }
    expect(await page.locator('.hero-waves').isVisible()).toBe(false); // traits de fond retirés sur ordinateur
    // Logo 3D aux dimensions demandées : face 130 px sur ordinateur (112 px agrandis de 16 %), coins 35 px, T 79 px, flottement de 6 s
    if (w === 1650) {
      expect(await page.locator('.hs-tile').evaluate((e) => [e.offsetWidth, e.offsetHeight, getComputedStyle(e).borderRadius])).toEqual([130, 130, '34.8px']);
      expect(await page.locator('.hs-tile svg').evaluate((e) => e.width.baseVal.value || parseFloat(getComputedStyle(e).width))).toBeCloseTo(78.88, 1);
      expect(await page.locator('.hs-tile').evaluate((e) => [getComputedStyle(e).animationName, getComputedStyle(e).animationDuration])).toEqual(reducedMotion === 'reduce' ? ['none', '0s'] : ['tile-float', '6s']);
    }
    // Logo net : ni zoom d'image sur la scène, ni filtre sur le logo et son T
    expect(await page.evaluate(() => [getComputedStyle(document.querySelector('.hero-scene')).transform, getComputedStyle(document.querySelector('.hs-tile')).filter, getComputedStyle(document.querySelector('.hs-tile svg')).filter])).toEqual(['none', 'none', 'none']);
    // Les ondes commencent au bout de la forme d'onde, à sa hauteur, et finissent sur l'anneau extérieur
    const eq = await box(page, '.hero-eq'), flow = await box(page, '.hero-flow');
    const lastBar = await page.locator('.hero-eq i').last().evaluate((e) => e.getBoundingClientRect().right);
    expect(Math.abs(flow.x - lastBar)).toBeLessThan(8);
    expect(Math.abs(flow.y + flow.h / 2 - (eq.y + eq.h / 2))).toBeLessThan(3);
    const ringLeft = await page.locator('.hs-front .r0').evaluate((e) => e.getBoundingClientRect().left);
    expect(Math.abs(flow.r - ringLeft)).toBeLessThan(12);
    const anim = await page.evaluate(() => [...['.hf-run', '.hs-hitl', '.hs-ripple', '.hs-ox'].map((s) => getComputedStyle(document.querySelector(s)).animationName), getComputedStyle(document.querySelector('.hs-tile'), '::after').animationName]);
    if (reducedMotion === 'reduce') expect(anim).toEqual(['none', 'none', 'none', 'none', 'none']);
    else expect(anim).toEqual(['hf-run-1', 'hs-hitl', 'hs-ripple', 'hs-ox', 'hs-flash']);
    await ctx.close();
  }
});

test('Accueil : logo et orbite calés à droite, orbite entière dans le bloc', async ({ page }) => {
  await page.setViewportSize({ width: 1650, height: 900 });
  await boot(page);
  const hero = await box(page, '.hero');
  const orbit = await page.locator('.hs-front .r0').evaluate((e) => { const b = e.getBoundingClientRect(); return { l: b.left, r: b.right }; });
  const tile = await box(page, '.hs-tile');
  expect(hero.r - orbit.r).toBeGreaterThan(16); // l'orbite reste entière, avec une petite marge
  expect(hero.r - orbit.r).toBeLessThan(36); // mais calée à droite du bloc
  const ratio = (tile.x + tile.w / 2 - hero.x) / hero.w;
  expect(ratio).toBeGreaterThan(0.79);
  expect(ratio).toBeLessThan(0.85);
});

test('Accueil : la phrase de l’en-tête donne l’information du moment (slogan si aucune réunion)', async ({ page }) => {
  await page.setViewportSize({ width: 1650, height: 900 });
  await boot(page);
  await expect(page.locator('#hero-sub')).toHaveText('Transforme tes réunions en informations exploitables, 100 % sur ton appareil.');
  await seedMeetings(page);
  await page.reload();
  await page.waitForFunction(() => window.__appBoot && window.__app);
  const sub = page.locator('#hero-sub');
  await expect(sub).toHaveAttribute('data-kind', /week|overdue/);
  await expect(sub.locator('.hero-link').first()).toBeVisible();
  // Le lien mène à la bonne page
  const first = sub.locator('.hero-link').first();
  const to = await first.getAttribute('data-nav');
  await first.click();
  await expect(page.locator('body')).toHaveAttribute('data-page', to === 'projects' ? 'history' : to);
});

test('Accueil : les animations de l’en-tête ne sollicitent pas le processeur (tout sur la carte graphique)', async ({ page, context }) => {
  await page.setViewportSize({ width: 1650, height: 900 });
  await boot(page);
  await page.mouse.move(800, 895);
  // On mesure le repos, pas le démarrage : sur une machine lente (CI), le verre liquide du menu prépare encore
  // ses images quelques secondes après l'arrivée, et ces recalculs passaient dans la mesure.
  await expect(page.locator('#nav > .lg-pill')).toHaveClass(/lg-gl/, { timeout: 15_000 });
  await page.waitForTimeout(1500);
  const cdp = await context.newCDPSession(page);
  await cdp.send('Performance.enable');
  const get = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));
  const a = await get();
  await page.waitForTimeout(4000);
  const b = await get();
  // Aucune animation calculée par le processeur : pas de recalcul de styles ni de mise en page à chaque image
  expect((b.RecalcStyleCount - a.RecalcStyleCount) / 4).toBeLessThan(5);
  expect(b.LayoutCount - a.LayoutCount).toBeLessThan(5);
  // Autre page sans l'en-tête (petit écran : il reste sur l'Accueil, masqué) : ses animations sont arrêtées par le
  // navigateur, sans marque « en pause » (sinon, au retour, toutes ses animations étaient recalculées une seconde
  // fois : arrivée en saccades). Sur ordinateur, chaque page a l'en-tête, réunion ouverte comprise.
  await expect(page.locator('.hero')).not.toHaveClass(/hs-off/);
  await seedMeetings(page);
  await page.setViewportSize({ width: 740, height: 900 });
  await toDoc(page);
  await expect(page.locator('[data-page="home"] > .hero')).toHaveCount(1);
  await page.waitForTimeout(300);
  expect(await page.locator('.hero').evaluate((h) => h.getAnimations({ subtree: true }).length)).toBe(0);
  await expect(page.locator('.hero')).not.toHaveClass(/hs-off/);
  await page.setViewportSize({ width: 1650, height: 900 });
  await nav(page, 'home');
  await expect.poll(() => page.locator('.hero').evaluate((h) => h.getAnimations({ subtree: true }).filter((a) => a.playState === 'running').length)).toBeGreaterThan(50);
  // En-tête sorti de l'écran par le défilement : animations en pause, relancées quand il revient
  await page.setViewportSize({ width: 1650, height: 520 });
  await page.locator('.view-dash.active').evaluate((v) => { v.scrollTop = v.scrollHeight; });
  await expect(page.locator('.hero')).toHaveClass(/hs-off/);
  expect(await page.locator('.hs-ox').first().evaluate((e) => getComputedStyle(e).animationPlayState)).toBe('paused');
  await page.locator('.view-dash.active').evaluate((v) => { v.scrollTop = 0; });
  await expect(page.locator('.hero')).not.toHaveClass(/hs-off/);
});

test('ordinateur : réduire / ouvrir le menu sans recalculer la page à chaque image', async ({ page }) => {
  await page.setViewportSize({ width: 1650, height: 900 });
  await boot(page);
  // La largeur n'est plus animée (elle forçait une mise en page à chaque image)
  expect(await page.locator('.app').evaluate((e) => getComputedStyle(e).transitionProperty)).not.toContain('grid-template-columns');
  // À la place : le contenu glisse et le panneau s'étire (transformations), l'en-tête est en pause le temps du changement.
  // Relevé dans la foulée du clic : la pause ne dure que 380 ms, moins qu'un aller-retour avec le navigateur de test
  // quand la machine est chargée (le test échouait alors sans que l'appli soit en cause).
  const now = await page.evaluate(() => {
    document.querySelector('#side-toggle').click();
    return { anims: document.querySelector('.main').getAnimations().length, busy: document.querySelector('.hero').classList.contains('hs-busy') };
  });
  expect(now).toEqual({ anims: 1, busy: true });
  await expect(page.locator('.hero')).not.toHaveClass(/hs-busy/);
});

for (const [w, h] of [[1650, 900], [1440, 900], [1180, 820], [1133, 720]]) {
  test(`${w}×${h} : temps de parole dans « Vos insights » (période sur la même ligne, légendes entières), Assistant sur toute la hauteur`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await boot(page);
    await seedMeetings(page);
    await page.reload();
    await page.waitForFunction(() => window.__appBoot && window.__app);
    await expect(page.locator('.dash-ins #quick .ins-talk-head h4')).toHaveText('Temps de parole');
    await expect(page.locator('#quick-legend li')).not.toHaveCount(0);
    const t = await page.locator('#quick .ins-talk-head h4').boundingBox(), s = await page.locator('#quick-range').boundingBox();
    expect(Math.abs(t.y + t.height / 2 - (s.y + s.height / 2))).toBeLessThan(6);
    expect(s.x).toBeGreaterThan(t.x + t.width - 2);
    // Aucune légende coupée (noms de personnes et de sujets)
    expect(await page.locator('.dash-ins .legend li span').evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent))).toEqual([]);
    // Le panneau ne contient plus que l'Assistant : du haut de l'en-tête au bas des insights
    await expect(page.locator('.panel-dash > section')).toHaveCount(1);
    const a = await page.locator('.pcard.assistant').boundingBox(), hero = await page.locator('.hero').boundingBox(), ins = await page.locator('.dash-ins').boundingBox();
    expect(Math.abs(a.y - hero.y)).toBeLessThan(2);
    expect(Math.abs(a.y + a.height - (ins.y + ins.height))).toBeLessThan(2);
  });
}

for (const [w, h] of [[1180, 788], [1133, 720]]) {
  test(`iPad paysage ${w}×${h} : tous les blocs et tous les onglets visibles sans défiler`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await boot(page);
    await seedMeetings(page);
    await page.reload();
    await page.waitForFunction(() => window.__appBoot && window.__app);
    const bottom = (s) => page.locator(s).first().evaluate((e) => e.getBoundingClientRect().bottom);
    // Menu : le dernier onglet (Aide) et le compte tiennent dans l'écran
    expect(await bottom('#nav [data-nav="help"]')).toBeLessThanOrEqual(h);
    expect(await bottom('#user-card')).toBeLessThanOrEqual(h);
    // Accueil : en-tête, tuiles, derniers projets, insights (temps de parole compris) et assistant sont tous à l'écran
    for (const s of ['.hero', '#dash-stats', '.dash-recent-card', '.view-dash > :last-child', '#quick', '.assistant']) expect(await bottom(s), s).toBeLessThanOrEqual(h);
    // Les lignes de « Mes derniers projets » gardent leur hauteur (la liste défile si besoin)
    for (const r of await page.locator('#dash-recent .recent-row').all()) expect((await r.boundingBox()).height).toBeGreaterThan(44);
  });
}

test('iPad : le texte de l’en-tête s’arrête avant le logo, et l’orbite reste dans le bloc', async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 788 });
  await boot(page);
  await seedMeetings(page);
  await page.reload();
  await page.waitForFunction(() => window.__appBoot && window.__app);
  const r = await page.evaluate(() => { const g = (s) => document.querySelector(s).getBoundingClientRect(); const rg = document.createRange(); rg.selectNodeContents(document.querySelector('.hero-sub')); return { texte: rg.getBoundingClientRect().right, logo: g('.hs-tile').left, anneau: g('.hs-front .r0').right, bloc: g('.hero').right }; });
  expect(r.logo - r.texte).toBeGreaterThan(20);
  expect(r.anneau).toBeLessThanOrEqual(r.bloc);
});

test('verre liquide : la pastille se déplace par transformations (sa taille n’est pas animée)', async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 788 });
  await boot(page);
  await nav(page, 'settings');
  // La pastille part à l'image qui suit l'affichage de la page (plus ou moins tard selon la charge) : on la guette
  const moves = () => page.locator('#nav > .lg-pill').evaluate((p) => JSON.stringify(p.getAnimations().filter((a) => !(a instanceof CSSTransition)).map((a) => Object.keys(a.effect.getKeyframes()[0]).filter((k) => !['offset', 'easing', 'composite', 'computedOffset'].includes(k)))));
  await expect.poll(moves, { intervals: [30] }).toBe(JSON.stringify([['transform']]));
  expect(await page.locator('#nav > .lg-pill').evaluate((p) => getComputedStyle(p).transitionProperty)).toBe('opacity');
  // Arrivée (fin du déplacement, plus ou moins longue selon la charge de la machine) : posée exactement sur l'onglet choisi
  await expect.poll(() => page.evaluate(() => {
    const [p, t] = [document.querySelector('#nav > .lg-pill'), document.querySelector('#nav [data-nav="settings"]')].map((e) => { const b = e.getBoundingClientRect(); return [Math.round(b.top), Math.round(b.height)]; });
    return JSON.stringify(p) === JSON.stringify(t);
  })).toBe(true);
});

for (const [w, h] of [[1180, 788], [1133, 720], [820, 1150], [1440, 900]]) {
  test(`en-tête ${w}×${h} : la phrase tient sur une seule ligne, avant le logo`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await boot(page);
    await seedMeetings(page);
    await page.reload();
    await page.waitForFunction(() => window.__appBoot && window.__app);
    // La phrase la plus longue possible du bilan de la semaine
    await page.evaluate(() => { document.querySelector('#hero-sub').innerHTML = 'Cette semaine : <button class="hero-link">12 réunions</button>, <b>12 h 40</b> transcrites et <button class="hero-link">128 actions à suivre</button>.'; });
    await page.evaluate(() => import('./js/ui/dashboard.js').then((m) => m.fitHeroLine()));
    const r = await page.evaluate(() => {
      const el = document.querySelector('#hero-sub'), rg = document.createRange(); rg.selectNodeContents(el);
      const t = [...document.querySelectorAll('.hs-tile, .hero-art > .hero-tile')].find((x) => x.offsetWidth).getBoundingClientRect();
      return { lignes: rg.getClientRects().length && Math.round(rg.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)), fin: rg.getBoundingClientRect().right, logo: t.left, taille: parseFloat(getComputedStyle(el).fontSize) };
    });
    expect(r.lignes).toBe(1);
    expect(r.fin).toBeLessThan(r.logo - 8);
    expect(r.taille).toBeGreaterThanOrEqual(12);
  });
}

for (const [w, h] of [[1024, 768], [1080, 810], [1280, 800]]) {
  test(`en-tête ${w}×${h} : trop étroit pour une ligne, la phrase passe sur deux lignes au lieu de glisser sous le logo`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await boot(page);
    await page.evaluate(() => import('./js/ui/dashboard.js').then((m) => m.fitHeroLine(true)));
    const r = await page.evaluate(() => {
      const el = document.querySelector('#hero-sub'), rg = document.createRange(); rg.selectNodeContents(el);
      const t = document.querySelector('.hs-tile').getBoundingClientRect();
      return { lignes: new Set([...rg.getClientRects()].map((x) => Math.round(x.top))).size, fin: rg.getBoundingClientRect().right, logo: t.left, taille: parseFloat(getComputedStyle(el).fontSize) };
    });
    expect(r.lignes).toBe(2);
    expect(r.fin).toBeLessThan(r.logo - 24);
    expect(r.taille).toBeGreaterThanOrEqual(13);
  });
}

test('iPad : un tap avec un léger glissement du doigt ne fait pas sauter la pastille (pas de glisser)', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1180, height: 788 }, hasTouch: true });
  const page = await ctx.newPage();
  await boot(page);
  const cdp = await ctx.newCDPSession(page);
  const b = await page.locator('#nav [data-nav="actions"]').boundingBox();
  const x = b.x + b.width / 2, y = b.y + b.height / 2;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  for (let k = 1; k <= 3; k++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + 2 * k, y: y + 4 * k }] });
  expect(await page.locator('#nav').evaluate((n) => n.classList.contains('lg-dragging'))).toBe(false);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(page.locator('body')).toHaveAttribute('data-page', 'actions');
  await ctx.close();
});

for (const [w, h, mini] of [[1180, 788, 0], [1650, 900, 0], [1650, 900, 1]]) {
  test(`aura ${w}×${h}${mini ? ' (menu réduit)' : ''} : le filament part du bord de la barre, à la hauteur du vocal, jusqu'à sa première barre`, async ({ page }) => {
    await page.addInitScript((m) => localStorage.setItem('transcripteur.side.mini', m ? '1' : '0'), mini);
    await page.setViewportSize({ width: w, height: h });
    await boot(page);
    await seedMeetings(page);
    await page.reload();
    await page.waitForFunction(() => window.__appBoot && window.__app);
    await expect(page.locator('.side-aura')).toBeVisible();
    await expect(page.locator('.aura-link')).toBeVisible();
    await expect.poll(() => page.evaluate(() => {
      const l = document.querySelector('.aura-link').getBoundingClientRect(), s = document.querySelector('.sidebar').getBoundingClientRect();
      const e = document.querySelector('.hero-eq').getBoundingClientRect(), b = document.querySelector('.hero-eq i').getBoundingClientRect();
      return Math.abs(l.left - s.right) <= 1 && Math.abs(l.top + l.height / 2 - (e.top + e.height / 2)) <= 4 && Math.abs(l.right - b.left) <= 6;
    })).toBe(true);
    // Même rythme que la tête de lecture, animé par transformations / transparence
    expect(await page.locator('.al-run').evaluate((e) => [getComputedStyle(e).animationName, getComputedStyle(e).animationDuration])).toEqual(['al-run', '3.2s']);
    // Filament sous l'en-tête, qui est sur chaque page (onglets du menu, réunion ouverte) ; aura sur toutes les pages
    const atBar = () => page.evaluate(() => {
      const l = document.querySelector('.aura-link').getBoundingClientRect(), b = document.querySelector('.hero-eq i').getBoundingClientRect();
      return Math.abs(l.right - b.left) <= 6;
    });
    await nav(page, 'settings');
    await expect.poll(atBar).toBe(true);
    await toDoc(page);
    await expect.poll(atBar).toBe(true);
    await expect(page.locator('.side-aura')).toBeVisible();
  });
}

for (const [w, h] of [[1180, 788], [1650, 900]]) {
  test(`aura ${w}×${h} : deux lueurs partent du côté opposé et se rejoignent en même temps sur le point du filament`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await boot(page);
    await seedMeetings(page);
    await page.reload();
    await page.waitForFunction(() => window.__appBoot && window.__app);
    await page.waitForTimeout(800);
    const at = (f) => page.evaluate((f) => {
      for (const a of document.getAnimations()) if (/^(sa-|al-)/.test(a.animationName)) { a.pause(); a.currentTime = f * 3200; }
      const c = (e) => { const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
      return { lueurs: [...document.querySelectorAll('.sa-run i')].map(c), point: c(document.querySelector('.al-src')) };
    }, f);
    // En route : l'une par le haut, l'autre par le bas
    const mid = await at(0.7);
    expect(mid.lueurs[0][1]).toBeLessThan(mid.point[1]);
    expect(mid.lueurs[1][1]).toBeGreaterThan(mid.point[1]);
    // Arrivée : toutes les deux sur le point, au même instant (quand l'impulsion part)
    const end = await at(0.88);
    for (const g of end.lueurs) expect(Math.hypot(g[0] - end.point[0], g[1] - end.point[1])).toBeLessThan(4);
  });
}

test('aura : continue sans repartir de zéro quand on change de page ; l’en-tête se cale sur elle au retour', async ({ page }) => {
  await page.setViewportSize({ width: 1650, height: 900 });
  await boot(page);
  await seedMeetings(page);
  await page.reload();
  await page.waitForFunction(() => window.__appBoot && window.__app);
  const aura = () => page.evaluate(() => document.querySelector('.side-aura .sa-run').getAnimations()[0].currentTime);
  await nav(page, 'projects');
  await page.waitForTimeout(700);
  const before = await aura();
  await nav(page, 'home');
  await page.waitForTimeout(300);
  // L'aura a continué son chemin (pas de retour à zéro) et ne s'est pas arrêtée
  expect(await aura()).toBeGreaterThan(before + 200);
  // L'impulsion et la tête de lecture de l'en-tête sont à la même phase que l'aura
  await expect.poll(() => page.evaluate(() => {
    const a = document.querySelector('.side-aura .sa-run').getAnimations()[0].currentTime;
    const h = document.querySelector('.al-run').getAnimations()[0].currentTime;
    const d = Math.abs((a % 3200) - (h % 3200));
    return Math.min(d, 3200 - d);
  })).toBeLessThan(20);
  // Même après avoir réduit le menu
  await page.locator('#side-toggle').click();
  await page.waitForTimeout(600);
  expect(await page.evaluate(() => document.querySelector('.side-aura .sa-run').getAnimations()[0].playState)).toBe('running');
  await expect.poll(() => page.evaluate(() => {
    const a = document.querySelector('.side-aura .sa-run').getAnimations()[0].currentTime, h = document.querySelector('.al-run').getAnimations()[0].currentTime;
    const d = Math.abs((a % 3200) - (h % 3200)); return Math.min(d, 3200 - d);
  })).toBeLessThan(20);
  // Aucune animation de l'ancien affichage ramenée à la vie (figée, elle passait par-dessus la vraie impulsion)
  expect(await page.evaluate(() => [...document.querySelectorAll('.hero *, .aura-link *')].filter((e) => e.getAnimations().length > 1).length)).toBe(0);
});

test('verre liquide : la goutte s’étire en montée exactement comme en descente (déplacement et étirement séparés)', async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 788 });
  await boot(page);
  await nav(page, 'projects');
  await page.waitForTimeout(700);
  const run = async (to) => page.evaluate((to) => {
    const pill = document.querySelector('#nav > .lg-pill');
    document.querySelector(`#nav [data-nav="${to}"]`).click();
    // (la goutte part à l'image suivante : on attend que son animation existe)
    const drop = (cb) => { const step = () => { const a = pill.getAnimations().find((x) => !(x instanceof CSSTransition)); if (a) cb(a); else requestAnimationFrame(step); }; requestAnimationFrame(step); };
    return new Promise((res) => drop((a) => {
      const props = Object.keys(a.effect.getKeyframes()[0]).filter((k) => !['offset', 'easing', 'composite', 'computedOffset'].includes(k)).sort();
      const edges = [0, 0.3, 1].map((f) => { a.pause(); a.currentTime = f * 520; const b = pill.getBoundingClientRect(); return [Math.round(b.top), Math.round(b.bottom)]; });
      a.finish();
      const shapes = a.effect.getKeyframes().map((k) => /^translate\(-?[\d.]+px, -?[\d.]+px\) scale\([\d.]+, [\d.]+\)$/.test(k.transform));
      res({ props, shapes, origin: getComputedStyle(pill).transformOrigin, edges });
    }));
  }, to);
  const down = await run('analytics');
  await page.waitForTimeout(700);
  const up = await run('projects');
  for (const r of [down, up]) {
    // Une seule transformation (animée par la carte graphique, Safari compris), toujours de la même forme
    // « translate puis scale » : chaque valeur est interpolée de son côté, ancrage fixe en haut à gauche
    expect(r.props).toEqual(['transform']);
    expect(r.shapes).toEqual([true, true, true]);
    expect(r.origin).toBe('0px 0px');
  }
  // La goutte s'étire : le bord de départ reste en place, l'autre bord atteint le nouvel onglet
  expect(down.edges[1][0]).toBe(down.edges[0][0]);
  expect(down.edges[1][1]).toBeGreaterThanOrEqual(down.edges[2][1] - 1);
  expect(up.edges[1][1]).toBe(up.edges[0][1]);
  expect(up.edges[1][0]).toBeLessThanOrEqual(up.edges[2][0] + 1);
  // Même étirement dans les deux sens
  expect(down.edges[1][1] - down.edges[1][0]).toBe(up.edges[1][1] - up.edges[1][0]);
  // Arrivée : posée sur l'onglet, plus d'animation en cours
  await page.waitForTimeout(100);
  expect(await page.locator('#nav > .lg-pill').evaluate((p) => { const m = new DOMMatrix(getComputedStyle(p).transform); return [m.a, m.d, p.getAnimations().filter((a) => !(a instanceof CSSTransition)).length]; })).toEqual([1, 1, 0]);
});

test('verre liquide : changer d’onglet en plein mouvement repart de la position affichée (pas de saut)', async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 788 });
  await boot(page);
  await nav(page, 'analytics');
  await page.waitForTimeout(700);
  const jump = await page.evaluate(() => new Promise((res) => {
    const pill = document.querySelector('#nav > .lg-pill');
    document.querySelector('#nav [data-nav="projects"]').click();
    setTimeout(() => {
      // On fige le mouvement en cours, on change d'onglet : le nouveau mouvement doit partir de là
      const olds = pill.getAnimations();
      olds.forEach((x) => x.pause());
      Promise.all(olds.map((x) => x.ready)).then(() => {
      const before = pill.getBoundingClientRect();
      document.querySelector('#nav [data-nav="models"]').click();
      // Pendant l'image où le nouveau mouvement se prépare, la pastille ne bouge pas
      requestAnimationFrame(() => {
        const wait = pill.getBoundingClientRect();
        const step = () => {
          const a = pill.getAnimations().find((x) => !(x instanceof CSSTransition) && !olds.includes(x));
          if (!a) return requestAnimationFrame(step);
          a.pause(); a.currentTime = 0;
          const after = pill.getBoundingClientRect();
          res(Math.max(...[after, wait].flatMap((r) => [Math.abs(r.top - before.top), Math.abs(r.bottom - before.bottom)])));
        };
        step();
      });
      });
    }, 180);
  }));
  expect(jump).toBeLessThan(2);
});

test('retour sur l’Accueil sans calcul superflu : la goutte du menu n’est plus « mangée » par l’affichage de la page (iPad)', async ({ browser }) => {
  // Bug vu sur iPad : en revenant sur l'Accueil (page la plus lourde), la pastille sautait d'un coup sur l'onglet.
  // Le navigateur recalculait plusieurs fois toute la page (panneau d'analyse redessiné pour rien, phrase de l'en-tête
  // remesurée, animations de l'en-tête relancées deux fois…) pendant que la goutte devait bouger.
  const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true });
  const page = await ctx.newPage();
  await boot(page);
  await seedMeetings(page);
  await page.reload();
  await page.waitForFunction(() => window.__appBoot && window.__app);
  await nav(page, 'custom');
  await page.waitForTimeout(900);
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Performance.enable');
  const get = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));
  const a = await get();
  // La goutte part à l'image qui suit le premier affichage de la page (jamais pendant celui-ci)
  const first = await page.evaluate(() => new Promise((res) => {
    const pill = document.querySelector('#nav > .lg-pill'), b0 = pill.getBoundingClientRect();
    document.querySelector('#nav [data-nav="home"]').click();
    requestAnimationFrame(() => setTimeout(() => {
      const b = pill.getBoundingClientRect();
      res({ moved: Math.abs(b.top - b0.top) + Math.abs(b.bottom - b0.bottom), anims: pill.getAnimations().filter((x) => !(x instanceof CSSTransition)).length });
    }));
  }));
  expect(first).toEqual({ moved: 0, anims: 0 });
  await expect.poll(() => page.locator('#nav > .lg-pill').evaluate((p) => p.getAnimations().filter((x) => !(x instanceof CSSTransition)).length)).toBe(1);
  await page.waitForTimeout(1200);
  const b = await get();
  // Avant : 9 mises en page à chaque retour ; maintenant 4 (affichage de la page et de la goutte)
  expect(b.LayoutCount - a.LayoutCount).toBeLessThanOrEqual(6);
  // Et la goutte est posée sur l'Accueil
  const [p, t] = await page.evaluate(() => [document.querySelector('#nav > .lg-pill'), document.querySelector('#nav [data-nav="home"]')].map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.bottom)]; }));
  expect(p).toEqual(t);
  await ctx.close();
});

test('mesure de fluidité : chaque changement de page par le menu est relevé (page Aide ou « ?fluide »)', async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 820 });
  await boot(page);
  await nav(page, 'help');
  await page.locator('summary', { hasText: 'Le menu saccade' }).click();
  await page.locator('#help-fluid').click();
  const panel = page.locator('.fluid-panel');
  await expect(panel).toContainText('Mesure de fluidité');
  // Version de l'appli (méta app-version), pas une date écrite ici : elle change à chaque livraison
  await expect(panel).toContainText(await page.locator('meta[name="app-version"]').getAttribute('content'));
  await nav(page, 'home');
  await expect(panel.locator('li').first()).toContainText('Aide → Accueil', { timeout: 5000 });
  await expect(panel.locator('li').first()).toContainText(/pendant le mouvement : \d+ étapes · image la plus longue \d+ ms/);
  await expect(panel.locator('li').first()).toContainText(/page affichée à \+\d+ ms · partie à \+\d+ ms, déjà à \d+ \/ 520 ms/);
  await nav(page, 'projects');
  await expect(panel.locator('li')).toHaveCount(2, { timeout: 5000 });
  // Le cadre ne gêne pas le menu, et se ferme
  await panel.locator('[data-fl="close"]').click();
  await expect(panel).toHaveCount(0);
  await nav(page, 'home');
  // Par l'adresse
  await page.goto('/?fluide');
  await page.waitForFunction(() => window.__appBoot && window.__app);
  await expect(page.locator('.fluid-panel')).toBeVisible();
});
