// Accessibilité (axe-core, WCAG 2 A/AA + bonnes pratiques) sur toutes les pages, thèmes sombre et clair,
// et repère visible au clavier. Toute régression fait échouer les tests.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { test as base, expect, boot, nav, seedMeetings } from './helpers.js';
import { fakeNews, post } from './mocks/news.js';

const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const test = base.extend({});
test.use({ bypassCSP: true }); // le navigateur de test seulement : pour injecter axe
test.setTimeout(120_000);

const PAGES = ['home', 'record', 'engine', 'projects', 'doc', 'doc-pdf', 'actions', 'news', 'news-edit', 'spaces', 'calendar', 'analytics', 'analytics-ai', 'models', 'models-cloud', 'compare', 'custom', 'custom-glow', 'custom-sync', 'settings', 'settings-ia', 'settings-voix', 'settings-moteur', 'settings-lexique', 'settings-stockage', 'settings-apropos', 'help'];

for (const theme of ['dark', 'light']) {
  test(`accessibilité : aucune violation WCAG (thème ${theme === 'dark' ? 'sombre' : 'clair'})`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem('transcripteur.theme', t), theme);
    await page.setViewportSize({ width: 1600, height: 1000 });
    await fakeNews(page, [post('a', 'Revérifier sans limite', 0), post('b', 'Mode réunion', 1, { kind: 'soon', icon: 'clock' })], { publisher: 'jeton' });
    await boot(page);
    await seedMeetings(page);
    // Un dossier (cartes du carrousel de Mes projets à sa couleur), avec une réunion
    await page.evaluate(async () => { const f = window.__app.Folders.add('Ledona'); const d = await window.__app.History.get('d1'); d.folderId = f.id; await window.__app.History.put(d); });
    // Mesure sur le rendu final : sans l'arrivée en fondu des pages ni la lueur au survol (effets passagers)
    await page.addStyleTag({ content: '.view.active, .view.active > * { animation: none !important; } .hover-glow { display: none !important; }' });
    const found = [];
    for (const p of PAGES) {
      if (p === 'record') { await nav(page, 'home'); await page.locator('#nav-rec').click(); }
      else if (p === 'engine') {
        // Choix du moteur ouvert, IA en ligne sans clé : liste, champ de la clé et avertissement d'envoi
        await page.locator('#model-pick summary').click();
        await page.locator('#models .eng-row', { hasText: 'Gemini' }).click();
        await expect(page.locator('#models .eng-key')).toBeVisible();
      }
      else if (p === 'analytics-ai') {
        // Analyses, « Les IA » : duel, avec l'explication d'un test ouverte
        await page.locator('#an-view [data-an="ai"]').click();
        await page.locator('#duel [data-test="read"] .duel-row').click();
      }
      else if (p === 'models') { await nav(page, 'models'); await page.locator('#models-page .mcar-glabel', { hasText: 'Sur ton appareil' }).click(); }
      else if (p === 'models-cloud') {
        // Gemini (choisi plus haut, sans clé) au centre du carrousel : champ de la clé ouvert dans sa carte
        await page.locator('#models-page .mcar-glabel', { hasText: 'En ligne' }).click();
        await expect(page.locator('#models-page .mcar-card.is-center .eng-key[data-p="gemini"]')).toBeVisible();
      }
      else if (p === 'compare') {
        // Fiche « Comparer » ouverte depuis « Transcrire avec »
        await nav(page, 'home'); await page.locator('#nav-rec').click();
        await page.locator('#model-pick').evaluate((d) => { d.open = true; });
        await page.locator('#models [data-compare]').click();
        await expect(page.locator('#cmp')).toBeVisible();
      }
      else if (p === 'custom') { await page.keyboard.press('Escape'); await nav(page, p); }
      else if (p === 'custom-glow' || p === 'custom-sync') {
        // Fenêtres du dock de Personnalisation : lueur au survol, synchronisation entre navigateurs
        await page.locator(`#pd-${p.slice(7)} > summary`).click();
        await expect(page.locator(`#pd-${p.slice(7)} .dk-sheet`)).toBeVisible();
      }
      // Paramètres : chaque scène du rail
      else if (p.startsWith('settings-')) await page.locator(`#set-nav [data-set="${p.slice(9)}"]`).click();
      else if (p === 'news') {
        // Annonces, vues par une personne qui peut publier ; puis l'écriture d'une annonce
        await page.evaluate(() => { window.__spacesClient = { auth: { getSession: async () => ({ data: { session: { access_token: 'jeton' } } }) } }; });
        await nav(page, 'news');
        await page.locator('#nws-new').waitFor();
      }
      else if (p === 'news-edit') { await page.locator('#nws-new').click(); await page.evaluate(() => { delete window.__spacesClient; }); }
      else if (p === 'doc') { await nav(page, 'projects'); await page.locator('.proj-row').first().click(); }
      else if (p === 'doc-pdf') {
        // Onglet PDF : aperçu des pages et menu « Autres formats » ouvert
        await page.locator('#step-result .dtabs [data-dtab="pdf"]').click();
        await page.locator('#pdf-more > summary').click();
        await expect(page.locator('#pdf-more .menu-list')).toBeVisible();
      }
      else await nav(page, p);
      // Souris hors du contenu : la lueur au survol, posée par-dessus un bloc, fausserait la mesure du contraste
      await page.mouse.move(1599, 999);
      await page.waitForTimeout(400);
      // Mesurer une fois les fondus d'apparition terminés (un texte en plein fondu paraît pâle) ; les animations en boucle sont ignorées
      // (au plus 5 s : une animation restée en attente ne doit pas bloquer toute la mesure ; elle est signalée dans le journal)
      const stuck = await page.evaluate(() => {
        const list = document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity);
        const done = Promise.all(list.map((a) => a.finished.catch(() => {}))).then(() => []);
        const late = new Promise((r) => setTimeout(() => r(list.filter((a) => a.playState !== 'finished' && a.playState !== 'idle')
          .map((a) => `${a.animationName || a.transitionProperty || 'script'} ${a.playState} ${a.effect?.target?.id || a.effect?.target?.className}`)), 5000));
        return Promise.race([done, late]);
      });
      if (stuck.length) console.log(`${p} : animations encore en cours après 5 s →`, stuck.join(' | '));
      await page.evaluate((s) => { if (!window.axe) (0, eval)(s); }, AXE);
      // Fiche « Comparer » : mesurée seule (la liste « Transcrire avec », ouverte dessous et voilée, est mesurée à l'étape engine)
      const v = await page.evaluate(async (only) => (await window.axe.run(only || document, { runOnly: ['wcag2a', 'wcag2aa', 'best-practice'], resultTypes: ['violations'] }))
        .violations.map((x) => `${x.id} (${x.nodes.length}) : ${x.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`), p === 'compare' ? '#cmp' : null);
      found.push(...v.map((x) => `${p} → ${x}`));
    }
    expect(found).toEqual([]);
  });
}

test('clavier : chaque élément atteint avec Tab a un repère visible', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await boot(page);
  await seedMeetings(page);
  const invisible = [];
  for (let i = 0; i < 45; i++) {
    await page.keyboard.press('Tab');
    const r = await page.evaluate(() => {
      const e = document.activeElement;
      if (!e || e === document.body) return null;
      const has = (x) => { const cs = getComputedStyle(x); return (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0) || /rgb/.test(cs.boxShadow); };
      return { el: `${e.tagName.toLowerCase()}${e.id ? '#' + e.id : ''}`, ok: has(e) || (e.parentElement && has(e.parentElement)) || (e.parentElement?.parentElement && has(e.parentElement.parentElement)) };
    });
    if (r && !r.ok) invisible.push(r.el);
  }
  expect(invisible).toEqual([]);
});
