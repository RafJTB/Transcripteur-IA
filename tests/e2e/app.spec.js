// Démarrage, navigation, téléphone, thème et personnalisation.
import { test, expect, boot, nav, seedMeetings } from './helpers.js';

const PAGES = ['home', 'projects', 'analytics', 'models', 'help', 'settings', 'custom', 'spaces', 'calendar', 'actions', 'news'];

test('l’appli démarre sur l’Accueil, sans erreur', async ({ page }) => {
  await boot(page);
  await expect(page.locator('body')).toHaveAttribute('data-page', 'home');
  await expect(page).toHaveTitle(/Transcripteur/);
});

test('chaque page s’ouvre sans erreur', async ({ page }) => {
  await boot(page);
  await seedMeetings(page);
  for (const p of PAGES) await nav(page, p);
});

test('Accueil : dernière réunion et ouverture d’un projet', async ({ page }) => {
  await boot(page);
  await seedMeetings(page);
  await nav(page, 'projects');
  await nav(page, 'home');
  await expect(page.locator('#dash-last')).toContainText('Ledona');
  await page.locator('#dash-last [data-td="open"]').click();
  await expect.poll(() => page.evaluate(() => window.__app.state.doc?.id)).toBe('d1');
});

// (sur un vrai téléphone, il n'y a qu'un écran : phone-home.spec)
test('tablette en écran partagé (fenêtre étroite) : aucune page ne déborde en largeur', async ({ browser }) => {
  const ctx = await browser.newContext({ screen: { width: 820, height: 1180 }, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await boot(page);
  await seedMeetings(page);
  // Police normale, puis police plus large (comme un téléphone avec un texte agrandi)
  for (const font of [null, 'DejaVu Sans']) {
    if (font) await page.addStyleTag({ content: `*{font-family:"${font}" !important}` });
    for (const p of ['home', 'projects', 'settings', 'spaces', 'help']) {
      await page.evaluate((n) => document.querySelector(`[data-nav="${n}"]`).click(), p);
      await page.waitForTimeout(150);
      const r = await page.evaluate(() => {
        const W = document.documentElement.clientWidth;
        const out = [...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > W + 0.5 && e.offsetParent)
          .map((e) => `${e.tagName.toLowerCase()}.${[...e.classList].join('.')}`).slice(0, 5);
        return { over: document.documentElement.scrollWidth - W, out };
      });
      expect(r.over, `débordement sur « ${p} »${font ? ` (police ${font})` : ''} : ${r.out.join(', ')}`).toBeLessThanOrEqual(0);
    }
  }
  expect(errors).toEqual([]);
  await ctx.close();
});

test('personnalisation : couleur d’accent et opacité gardées après rechargement', async ({ page }) => {
  await boot(page);
  await nav(page, 'custom');
  await page.locator('[data-accent="#059669"]').click();
  await page.locator('#perso-panel').fill('250');
  await page.locator('#perso-panel').dispatchEvent('input');
  await page.reload();
  await page.waitForFunction(() => window.__appBoot);
  const css = await page.evaluate(() => {
    const s = getComputedStyle(document.documentElement);
    return { sel: s.getPropertyValue('--sel-b').trim(), panel: s.getPropertyValue('--panel-k').trim() };
  });
  expect(css.sel).toBe('5 150 105');
  expect(Number(css.panel)).toBeCloseTo(2.5, 1);
});

test('aucune barre de défilement visible, sur aucune page', async ({ page }) => {
  await boot(page);
  await seedMeetings(page);
  for (const name of PAGES) {
    await nav(page, name);
    const r = await page.evaluate(() => {
      const els = [document.documentElement, ...document.querySelectorAll('body *')];
      // Ni réglage de barre, ni place prise par une barre dans un bloc qui défile
      const visible = els.filter((e) => getComputedStyle(e).scrollbarWidth !== 'none').map((e) => e.className || e.tagName);
      const space = els.filter((e) => {
        const cs = getComputedStyle(e);
        if (!/(auto|scroll)/.test(cs.overflowY + cs.overflowX) || e.offsetWidth === 0) return false;
        const bx = parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth);
        const by = parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth);
        return e.offsetWidth - e.clientWidth - bx > 1 || e.offsetHeight - e.clientHeight - by > 1;
      }).map((e) => e.className || e.tagName);
      return { visible: visible.slice(0, 5), space: space.slice(0, 5) };
    });
    expect(r, name).toEqual({ visible: [], space: [] });
  }
});

test('téléphone : le logo en haut est le T blanc sur sa tuile violette, lisible en thème clair comme en sombre', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const theme of ['light', 'dark']) {
    await page.addInitScript((t) => localStorage.setItem('transcripteur.theme', t), theme);
    await boot(page);
    const logo = page.locator('.m-brand');
    await expect(logo).toBeVisible();
    expect(await logo.evaluate((e) => getComputedStyle(e).backgroundImage)).toContain('linear-gradient');
    expect(await logo.locator('svg path').evaluate((e) => getComputedStyle(e).stroke)).toBe('none');
  }
});

test('menu : la page ouverte ou sa page parente est allumée (Transcrire, Mes projets, Paramètres sur téléphone)', async ({ page }) => {
  const lit = () => page.evaluate(() => [...document.querySelectorAll('#nav [data-nav].active, #nav-rec.active')].map((b) => b.dataset.nav || b.id));
  await boot(page);
  await seedMeetings(page);
  // Ordinateur : Nouvelle transcription allume « Transcrire », pas l'Accueil
  await page.locator('#nav-rec').click();
  await expect(page.locator('body')).toHaveAttribute('data-page', 'record');
  expect(await lit()).toEqual(['nav-rec']);
  await expect(page.locator('#nav-rec')).toHaveAttribute('aria-current', 'page');
  await nav(page, 'actions');
  expect(await lit()).toEqual(['actions']);
  await expect(page.locator('#nav [data-nav="actions"]')).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('#nav-rec')).not.toHaveAttribute('aria-current', 'page');
  // Une réunion ouverte : Mes projets
  await page.evaluate(() => window.__app.History.get('d1').then((d) => window.__app.showDoc(d)));
  await expect(page.locator('body')).toHaveAttribute('data-page', 'doc');
  expect(await lit()).toEqual(['projects']);
  // Téléphone : les pages absentes de la barre du bas allument Paramètres, d'où on les ouvre
  await page.setViewportSize({ width: 390, height: 844 });
  for (const p of ['calendar', 'analytics', 'models', 'custom', 'spaces', 'help']) {
    await nav(page, p);
    expect(await lit(), p).toEqual(['settings']);
  }
  await nav(page, 'home');
  expect(await lit()).toEqual(['home']);
  // Retour sur ordinateur sur une page de Paramètres : elle retrouve son bouton dans le menu
  await nav(page, 'calendar');
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect.poll(lit).toEqual(['calendar']);
});
