// Page Modèles en carrousel : carte du centre, voisines en perspective, flèches, points groupés, clavier, glisser.
import { test, expect, boot, nav } from './helpers.js';

const center = (page) => page.locator('#models-page .mcar-card.is-center');
const centerName = (page) => center(page).locator('h3');
/** Cartes affichées (centre et voisines), de gauche à droite. */
const shown = (page) => page.evaluate(() => [...document.querySelectorAll('#models-page .mcar-card:not(.is-gone)')].map((c) => c.dataset.name));
/** Attend la fin du mouvement des cartes. */
const settled = (page) => page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.target?.closest?.('.mcar-stage')).map((a) => a.finished.catch(() => {}))));

test('carrousel : moteur utilisé au centre, flèches, points, groupes, clavier et Espace', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await boot(page);
  await nav(page, 'models');
  await expect(centerName(page)).toHaveText('Équilibré');
  await expect(center(page).locator('.mcar-cur')).toHaveText('Utilisé');
  await expect(page.locator('.mcar-live')).toHaveText('Équilibré, 2 sur 10');
  // Un seul « Recommandé » : le modèle que le réglage automatique conseille pour cet appareil
  await expect(page.locator('.mcar-reco')).toHaveCount(1);
  await expect(page.locator('.mcar-card:has(.mcar-reco)')).toHaveAttribute('data-group', 'local');
  // Flèches : précédente grisée sur la première carte
  await page.locator('.mcar-arrow.prev').click();
  await expect(centerName(page)).toHaveText('Rapide');
  await expect(page.locator('.mcar-arrow.prev')).toBeDisabled();
  await page.locator('.mcar-arrow.next').click();
  await page.locator('.mcar-arrow.next').click();
  await expect(centerName(page)).toHaveText('Précis');
  // Points groupés : « En ligne » amène la première IA en ligne ; le groupe affiché est mis en avant
  await expect(page.locator('.mcar-grp[data-grp="local"]')).toHaveClass(/on/);
  await page.locator('.mcar-glabel', { hasText: 'En ligne' }).click();
  await expect(centerName(page)).toHaveText('Gemini');
  await expect(page.locator('.mcar-grp[data-grp="cloud"]')).toHaveClass(/on/);
  await expect(page.locator('.mcar-dot[aria-label="Gemini"]')).toHaveAttribute('aria-current', 'true');
  await page.locator('.mcar-dot[aria-label="Gladia"]').click();
  await expect(centerName(page)).toHaveText('Gladia');
  // Clavier sur le carrousel : ← → Début Fin
  await page.locator('.mcar').focus();
  await page.keyboard.press('ArrowLeft');
  await expect(centerName(page)).toHaveText('ElevenLabs');
  await page.keyboard.press('End');
  await expect(centerName(page)).toHaveText('Claude');
  await expect(page.locator('.mcar-arrow.next')).toBeDisabled();
  // Espace : carte suivante, et retour au début après la dernière ; Maj + Espace : carte précédente
  await page.keyboard.press('Space');
  await expect(centerName(page)).toHaveText('Rapide');
  await page.keyboard.press('Shift+Space');
  await expect(centerName(page)).toHaveText('Claude');
  await page.keyboard.press('Home');
  await expect(centerName(page)).toHaveText('Rapide');
  // Espace marche aussi juste après avoir cliqué « Modèles » dans le menu (sans cliquer dans la page)
  await nav(page, 'home');
  await page.locator('#nav [data-nav="models"]').click();
  await expect(page.locator('#nav [data-nav="models"]')).toBeFocused();
  await page.keyboard.press('Space');
  await expect(centerName(page)).toHaveText('Équilibré');
  await expect(page.locator('body')).toHaveAttribute('data-page', 'models');
});

test('carrousel : une carte de côté vient au centre d’un clic, sans que son bouton agisse ; seul le centre se lit et se tabule', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await boot(page);
  await nav(page, 'models');
  await expect(centerName(page)).toHaveText('Équilibré');
  await expect(page.locator('.mcar-reco')).toHaveCount(1); // appareil connu : la page ne se redessine plus
  // Les cartes de côté sont cachées aux lecteurs d'écran et hors de la tabulation
  await expect(page.locator('.mcar-card[data-id="base"]')).toHaveAttribute('aria-hidden', 'true');
  await expect(page.locator('.mcar-card[data-id="base"] [data-use]')).toHaveAttribute('tabindex', '-1');
  await expect(center(page)).not.toHaveAttribute('aria-hidden', 'true');
  // Clic sur le bouton « Sélectionner » d'une carte de côté : elle vient au centre, le modèle ne change pas
  await settled(page);
  const btn = page.locator('.mcar-card[data-id="base"] [data-use]');
  const r = await btn.boundingBox();
  await page.mouse.click(r.x + 20, r.y + r.height / 2);
  await expect(centerName(page)).toHaveText('Rapide');
  await expect(page.locator('.mcar-card[data-id="small"]')).toHaveClass(/current/);
  await expect(btn).not.toHaveAttribute('tabindex', '-1');
  await expect(page.locator('.mcar-card[data-id="small"]')).toHaveAttribute('aria-hidden', 'true');
  // Au centre, son bouton choisit le modèle, et la carte Transcription suit
  await btn.click();
  await expect(page.locator('.mcar-card[data-id="base"]')).toHaveClass(/current/);
  await expect(center(page).locator('.mcar-go')).toHaveText('Modèle actuel');
  await expect(page.locator('#models input[value="base"]')).toBeChecked();
  expect(await page.evaluate(() => localStorage.getItem('transcripteur.model'))).toBe('base');
  // La note sous le carrousel suit la carte du centre
  await expect(page.locator('.mcar-note')).toContainText('Ton audio reste sur ton appareil.');
  await page.locator('.mcar-dot[aria-label="Groq"]').click();
  await expect(page.locator('.mcar-note')).toContainText('Ton audio part directement chez Groq');
});

test('carrousel : glisser à la souris change de carte ; la touche Espace écrit dans le champ de la clé', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await boot(page);
  await nav(page, 'models');
  await expect(page.locator('.mcar-reco')).toHaveCount(1); // appareil connu : la page ne se redessine plus
  await settled(page);
  const st = await page.locator('.mcar-stage').boundingBox();
  const y = st.y + 120;
  await page.mouse.move(st.x + st.width / 2 + 120, y);
  await page.mouse.down();
  await page.mouse.move(st.x + st.width / 2 - 40, y, { steps: 6 });
  await page.mouse.up();
  await expect(centerName(page)).toHaveText('Précis');
  // Gemini sans clé : le champ s'ouvre ; Espace y écrit une espace au lieu de faire défiler les cartes
  await page.locator('.mcar-dot[aria-label="Gemini"]').click();
  await center(page).locator('[data-use]').click();
  const input = center(page).locator('.eng-key input');
  await expect(input).toBeFocused();
  await page.keyboard.type('a b');
  await expect(input).toHaveValue('a b');
  await expect(centerName(page)).toHaveText('Gemini');
});

test('carrousel : 2 voisines de chaque côté sur grand écran, 1 sur portable, la carte seule sur téléphone (sans débordement)', async ({ page }) => {
  await page.setViewportSize({ width: 1900, height: 1000 });
  await boot(page);
  await nav(page, 'models');
  await page.locator('.mcar-dot[aria-label="Temps réel"]').click();
  await expect.poll(() => shown(page)).toEqual(['Équilibré', 'Précis', 'Temps réel', 'Gemini', 'ChatGPT']);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect.poll(() => shown(page)).toEqual(['Précis', 'Temps réel', 'Gemini']);
  // Tout tient à l'écran, note comprise : la page ne défile pas (sinon un clic sur un point la décale)
  await expect(page.locator('.mcar-tip .tip-key')).toBeInViewport();
  await page.locator('.mcar-dot[aria-label="ChatGPT"]').click(); // note sur deux lignes
  await expect.poll(() => page.evaluate(() => { const v = document.querySelector('.view.active'); return v.scrollHeight - v.clientHeight; })).toBeLessThanOrEqual(0);
  await page.locator('.mcar-dot[aria-label="Temps réel"]').click();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => shown(page)).toEqual(['Temps réel']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await expect(page.locator('.mcar-arrow.next')).toBeHidden(); // au doigt : on fait glisser, ou on touche un point
});

test('carrousel au doigt : l’astuce propose de faire glisser', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true });
  const page = await ctx.newPage();
  await boot(page);
  await nav(page, 'models');
  // Écran tactile sans souris : « Fais glisser » (seulement si le navigateur se déclare sans survol)
  const hoverNone = await page.evaluate(() => matchMedia('(hover: none)').matches);
  if (hoverNone) {
    await expect(page.locator('.mcar-tip .tip-touch')).toBeVisible();
    await expect(page.locator('.mcar-tip .tip-key')).toBeHidden();
  }
  await ctx.close();
});

test('carrousel : le mouvement ne passe que par la carte graphique (transform, opacité) ; aucun mouvement si on le demande', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await boot(page);
  await nav(page, 'models');
  await page.locator('.mcar-arrow.next').click();
  // Les cartes elles-mêmes : déplacement, apparition et lueur (le bouton change seulement de couleur)
  const props = await page.evaluate(() => [...new Set(document.getAnimations().filter((a) => a.effect?.target?.classList?.contains('mcar-card')).map((a) => a.transitionProperty))].sort());
  expect(props).toContain('transform');
  expect(props.every((p) => ['transform', 'opacity', 'visibility', 'box-shadow'].includes(p))).toBe(true);
  await settled(page);
  // Rien ne tourne au repos
  expect(await page.evaluate(() => document.getAnimations().filter((a) => a.effect?.target?.closest?.('.mcar-stage') && a.playState === 'running').length)).toBe(0);
  // Mouvements réduits : les cartes changent de place sans glisser
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.locator('.mcar-arrow.next').click();
  await expect(centerName(page)).toHaveText('Temps réel');
  const moving = await page.evaluate(() => document.getAnimations().filter((a) => a.effect?.target?.closest?.('.mcar-stage') && a.transitionProperty === 'transform').length);
  expect(moving).toBe(0);
});
