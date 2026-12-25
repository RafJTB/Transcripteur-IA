// Page Paramètres : rail de 7 catégories à gauche, une scène interactive à droite.
import { test, expect, boot, nav } from './helpers.js';

test('Paramètres : rail, scènes, lexique en aperçu, choix retenu, réglages qui marchent', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('transcripteur.lexique.v1', JSON.stringify([{ from: 'BET', to: 'B.E.T.' }, { from: 'revite', to: 'Revit' }, { from: 'off', to: 'non', enabled: false }])));
  await boot(page);
  await nav(page, 'settings');
  // Une seule scène visible : Compte par défaut, avec le schéma de synchro (pas connecté)
  await expect(page.locator('.set-sec:not([hidden])')).toHaveCount(1);
  await expect(page.locator('[data-sec="compte"]')).toBeVisible();
  await expect(page.locator('#acc-login')).toBeVisible();
  await expect(page.locator('#cp-flow')).toHaveAttribute('data-sync', 'off');
  await expect(page.locator('#acc-chip')).toHaveText('Pas connecté');
  await expect(page.locator('[data-dot="compte"]')).toHaveClass(/off/);
  // Le nom de chaque catégorie reste lisible au survol et pour les lecteurs d'écran
  await expect(page.locator('#set-nav [data-set="lexique"]')).toHaveAccessibleName('Lexique');

  // Lexique : aperçu des mots actifs seulement
  await page.locator('#set-nav [data-set="lexique"]').click();
  await expect(page.locator('[data-sec="lexique"]')).toBeVisible();
  await expect(page.locator('#lex-count')).toHaveText('2 mots');
  await expect(page.locator('#lex-preview')).toContainText('BET');
  await expect(page.locator('#lex-preview')).not.toContainText('non');

  // Voix : l'interrupteur marche toujours (enregistré)
  await page.locator('#set-nav [data-set="voix"]').click();
  await expect(page.locator('#voice-chip')).toHaveText('Aucune voix');
  const was = await page.locator('#toggle-voiceid').isChecked();
  await page.locator('[data-sec="voix"] label.sx-row').click();
  await expect(page.locator('#toggle-voiceid')).toBeChecked({ checked: !was });

  // Stockage : les 4 cartes « où garder les audios » (une seule cochée), et l'anneau de la place utilisée
  await page.locator('#set-nav [data-set="stockage"]').click();
  await expect(page.locator('#audio-policy input:checked')).toHaveValue('ask');
  await page.locator('#audio-policy label', { hasText: 'Sur cet appareil' }).click();
  await expect(page.locator('#audio-policy input:checked')).toHaveValue('local');
  expect(await page.evaluate(() => Object.entries(localStorage).some(([k, v]) => /audio/i.test(k) && v === 'local'))).toBe(true);
  await expect(page.locator('#st-total')).not.toHaveText('…');
  await expect(page.locator('#st-ring svg circle').first()).toBeAttached();

  // Flèche bas : catégorie suivante ; choix retenu après rechargement
  await page.locator('#set-nav [data-set="stockage"]').focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('[data-sec="apropos"]')).toBeVisible();
  await expect(page.locator('#app-ver')).toHaveText(await page.locator('meta[name="app-version"]').getAttribute('content'));
  await page.reload();
  await page.waitForFunction(() => window.__appBoot && window.__app);
  await nav(page, 'settings');
  await expect(page.locator('[data-sec="apropos"]')).toBeVisible();
  // Moteur : jauge et pastille selon le matériel détecté
  await page.locator('#set-nav [data-set="moteur"]').click();
  await expect(page.locator('#pill-engine')).toBeVisible();
  await expect(page.locator('[data-dot="moteur"]')).toHaveClass(/ok|warn/);
  await expect(page.locator('#eng-gauge')).toHaveAttribute('data-level', /fast|slow/);
  await expect(page.locator('#eng-hw li')).toHaveCount(3);
});

test('Paramètres → Lexique : la phrase d’essai se corrige en direct, un mot se retire d’un clic', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('transcripteur.lexique.v1', JSON.stringify([{ from: 'bim', to: 'BIM' }, { from: 'revite', to: 'Revit' }])));
  await boot(page);
  await nav(page, 'settings');
  await page.locator('#set-nav [data-set="lexique"]').click();
  // Phrase d'exemple faite avec les mots du lexique, déjà corrigée
  await expect(page.locator('#lex-try')).toHaveValue('On fait le point avec bim et revite.');
  await expect(page.locator('#lex-out mark')).toHaveText(['BIM', 'Revit']);
  await expect(page.locator('#lex-out del')).toHaveText(['bim', 'revite']);
  // Ta propre phrase : corrigée pendant la frappe (mots entiers, majuscules ou non)
  await page.locator('#lex-try').fill('La maquette REVITE du projet');
  await expect(page.locator('#lex-out')).toHaveText(/La maquette\s*REVITE\s*Revit du projet/);
  await expect(page.locator('#lex-out mark')).toHaveText(['Revit']);
  // Retirer « bim » : enregistré, et l'aperçu suit
  await page.locator('#lex-preview [aria-label="Retirer bim du lexique"]').click();
  await expect(page.locator('#lex-count')).toHaveText('1 mot');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('transcripteur.lexique.v1')).map((e) => e.from))).toEqual(['revite']);
  // « + Ajouter un mot » : ouvre le lexique avec une ligne vide prête à remplir
  await page.locator('#lex-preview [data-lex-new]').click();
  await expect(page.locator('#drawer-lexicon')).toHaveAttribute('aria-hidden', 'false');
  await expect(page.locator('#lex-list input')).not.toHaveCount(0);
});

test('Paramètres → Assistant IA : l’IA se choisit en cliquant sur son logo', async ({ page }) => {
  await boot(page);
  await nav(page, 'settings');
  await page.locator('#set-nav [data-set="ia"]').click();
  const rail = page.locator('#asst-rail');
  // Les vrais logos, « Sur l'appareil » choisi par défaut, avec le choix de la taille du modèle
  await expect(rail.locator('[data-engine]')).toHaveCount(6);
  await expect(rail.locator('[data-engine="claude"] img')).toHaveAttribute('src', 'assets/logos/claude.svg');
  await expect(rail.locator('[data-engine="local"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#asst-local')).toBeVisible();
  await expect(page.locator('#asst-chip')).toHaveText('Rien n’est envoyé');
  await page.locator('#asst-size').selectOption('local-small');
  expect(await page.evaluate(() => localStorage.getItem('transcripteur.assistant.engine') || localStorage.getItem('assistant.engine'))).toContain('local-small');
  // Claude sans clé : le champ de la clé s'ouvre, prêt à coller (Claude : pas de liste de modèles à lire en ligne)
  await rail.locator('[data-engine="claude"]').click();
  await expect(rail.locator('[data-engine="claude"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#asst-local')).toBeHidden();
  await expect(page.locator('#asst-claude')).toBeVisible();
  await expect(page.locator('#asst-key')).toBeFocused();
  await expect(page.locator('#asst-chip')).toHaveText('Clé à ajouter');
  // Clé collée : coche verte sur le logo
  await page.locator('#asst-key').fill('sk-ant-test-0123456789');
  await page.locator('#asst-key').press('Tab');
  await expect(rail.locator('[data-engine="claude"] .ai-ok')).toBeVisible();
  await expect(page.locator('#asst-chip')).toHaveText('Claude branché');
  // Retour sur l'appareil : la taille choisie avant est gardée
  await rail.locator('[data-engine="local"]').click();
  await expect(page.locator('#asst-size')).toHaveValue('local-small');
});

test('Assistant IA : les 6 logos sur une ligne, grands à 1440 px, resserrés à 1280 px', async ({ page }) => {
  await boot(page);
  await nav(page, 'settings');
  await page.locator('#set-nav [data-set="ia"]').click();
  const chosen = page.locator('#asst-rail .ai-eng.on .ai-b');
  for (const [width, size] of [[1440, 88], [1280, 70]]) {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(() => chosen.evaluate((e) => e.offsetWidth)).toBe(size);
    // Alignés en bas : même bord inférieur = une seule ligne
    const bottoms = await page.locator('#asst-rail .ai-eng').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().bottom)));
    expect(Math.max(...bottoms) - Math.min(...bottoms)).toBeLessThanOrEqual(1);
  }
});
