// Page Modèles en carrousel : carte du centre, voisines en perspective, flèches, points groupés, clavier, glisser.
import { test, expect, boot, nav } from './helpers.js';

const center = (page) => page.locator('#models-page .mcar-card.is-center');
/** Nom complet de la carte du centre (« Whisper Base » : le titre dit l'IA, la ligne dessous le modèle). */
const centerName = (page) => center(page);
/** Cartes affichées (centre et voisines), de gauche à droite. */
const shown = (page) => page.evaluate(() => [...document.querySelectorAll('#models-page .mcar-card:not(.is-gone)')].map((c) => c.dataset.name));
/** Attend la fin du mouvement des cartes. */
const settled = (page) => page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.target?.closest?.('#models-page .mcar-stage')).map((a) => a.finished.catch(() => {}))));

test('carrousel : moteur utilisé au centre, flèches, points, groupes, clavier et Espace', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await boot(page);
  await nav(page, 'models');
  await expect(centerName(page)).toHaveAttribute('data-name', 'Cohere Nano');
  await expect(center(page).locator('.mcar-go')).toHaveText('Modèle actuel');
  await expect(page.locator('#models-page .mcar-live')).toHaveText('Cohere Nano, 2 sur 12');
  // Un seul modèle marqué « recommandé » (sans texte affiché) : celui que le réglage automatique conseille pour cet appareil
  await expect(page.locator('#models-page .mcar-card[data-reco]')).toHaveCount(1);
  await expect(page.locator('#models-page .mcar-card[data-reco]')).toHaveAttribute('data-group', 'local');
  // Flèches : précédente grisée sur la première carte
  await page.locator('#models-page .mcar-arrow.prev').click();
  await expect(centerName(page)).toHaveAttribute('data-name', 'Whisper Base');
  await expect(page.locator('#models-page .mcar-arrow.prev')).toBeDisabled();
  await page.locator('#models-page .mcar-arrow.next').click();
  await page.locator('#models-page .mcar-arrow.next').click();
  await expect(centerName(page)).toHaveAttribute('data-name', 'Cohere Transcribe 2');
  // Points groupés : « En ligne » amène la première IA en ligne ; le groupe affiché est mis en avant
  await expect(page.locator('#models-page .mcar-grp[data-grp="local"]')).toHaveClass(/on/);
  await page.locator('#models-page .mcar-glabel', { hasText: 'En ligne' }).click();
  await expect(centerName(page)).toHaveAttribute('data-name', 'Gemini');
  await expect(page.locator('#models-page .mcar-grp[data-grp="cloud"]')).toHaveClass(/on/);
  await expect(page.locator('#models-page .mcar-dot[aria-label="Gemini"]')).toHaveAttribute('aria-current', 'true');
  await page.locator('#models-page .mcar-dot[aria-label="Gladia"]').click();
  await expect(centerName(page)).toHaveAttribute('data-name', 'Gladia');
  // Clavier sur le carrousel : ← → Début Fin
  await page.locator('#models-page .mcar').focus();
  await page.keyboard.press('ArrowLeft');
  await expect(centerName(page)).toHaveAttribute('data-name', 'ElevenLabs');
  await page.keyboard.press('End');
  await expect(centerName(page)).toHaveAttribute('data-name', 'Claude');
  await expect(page.locator('#models-page .mcar-arrow.next')).toBeDisabled();
  // Espace : carte suivante, et retour au début après la dernière ; Maj + Espace : carte précédente
  await page.keyboard.press('Space');
  await expect(centerName(page)).toHaveAttribute('data-name', 'Whisper Base');
  await page.keyboard.press('Shift+Space');
  await expect(centerName(page)).toHaveAttribute('data-name', 'Claude');
  await page.keyboard.press('Home');
  await expect(centerName(page)).toHaveAttribute('data-name', 'Whisper Base');
  // Espace marche aussi juste après avoir cliqué « Modèles » dans le menu (sans cliquer dans la page)
  await nav(page, 'home');
  await page.locator('#nav [data-nav="models"]').click();
  await expect(page.locator('#nav [data-nav="models"]')).toBeFocused();
  await page.keyboard.press('Space');
  await expect(centerName(page)).toHaveAttribute('data-name', 'Cohere Nano');
  await expect(page.locator('body')).toHaveAttribute('data-page', 'models');
});

test('carrousel : une carte de côté vient au centre d’un clic, sans que son bouton agisse ; seul le centre se lit et se tabule', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await boot(page);
  await nav(page, 'models');
  await expect(centerName(page)).toHaveAttribute('data-name', 'Cohere Nano');
  await expect(page.locator('#models-page .mcar-card[data-reco]')).toHaveCount(1); // appareil connu : la page ne se redessine plus
  // Les cartes de côté sont cachées aux lecteurs d'écran et hors de la tabulation
  await expect(page.locator('#models-page .mcar-card[data-id="base"]')).toHaveAttribute('aria-hidden', 'true');
  await expect(page.locator('#models-page .mcar-card[data-id="base"] [data-use]')).toHaveAttribute('tabindex', '-1');
  await expect(center(page)).not.toHaveAttribute('aria-hidden', 'true');
  // Clic sur le bouton « Sélectionner » d'une carte de côté : elle vient au centre, le modèle ne change pas
  await settled(page);
  const btn = page.locator('#models-page .mcar-card[data-id="base"] [data-use]');
  const r = await btn.boundingBox();
  await page.mouse.click(r.x + 20, r.y + r.height / 2);
  await expect(centerName(page)).toHaveAttribute('data-name', 'Whisper Base');
  await expect(page.locator('#models-page .mcar-card[data-id="cohere"]')).toHaveClass(/current/);
  await expect(btn).not.toHaveAttribute('tabindex', '-1');
  await expect(page.locator('#models-page .mcar-card[data-id="cohere"]')).toHaveAttribute('aria-hidden', 'true');
  // Au centre, son bouton choisit le modèle, et la carte Transcription suit
  await btn.click();
  await expect(page.locator('#models-page .mcar-card[data-id="base"]')).toHaveClass(/current/);
  await expect(center(page).locator('.mcar-go')).toHaveText('Modèle actuel');
  await expect(page.locator('#models input[value="base"]')).toBeChecked();
  expect(await page.evaluate(() => localStorage.getItem('transcripteur.model'))).toBe('base');
  // La note sous le carrousel suit la carte du centre
  await expect(page.locator('#models-page .mcar-note')).toContainText('Ton audio reste sur ton appareil.');
  await page.locator('#models-page .mcar-dot[aria-label="Groq"]').click();
  await expect(page.locator('#models-page .mcar-note')).toContainText('Ton audio part chez Groq avec ta clé, sans passer par l’appli');
});

test('carrousel : glisser à la souris change de carte ; la touche Espace écrit dans le champ de la clé', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await boot(page);
  await nav(page, 'models');
  await expect(page.locator('#models-page .mcar-card[data-reco]')).toHaveCount(1); // appareil connu : la page ne se redessine plus
  await settled(page);
  const st = await page.locator('#models-page .mcar-stage').boundingBox();
  const y = st.y + 120;
  await page.mouse.move(st.x + st.width / 2 + 120, y);
  await page.mouse.down();
  await page.mouse.move(st.x + st.width / 2 - 40, y, { steps: 6 });
  await page.waitForTimeout(150); // une pause avant de lâcher : glisser simple, sans lancer (qui sauterait plusieurs cartes)
  await page.mouse.up();
  await expect(centerName(page)).toHaveAttribute('data-name', 'Cohere Transcribe 2');
  // Gemini sans clé : le champ s'ouvre ; Espace y écrit une espace au lieu de faire défiler les cartes
  await page.locator('#models-page .mcar-dot[aria-label="Gemini"]').click();
  await center(page).locator('[data-use]').click();
  const input = center(page).locator('.eng-key input');
  await expect(input).toBeFocused();
  await page.keyboard.type('a b');
  await expect(input).toHaveValue('a b');
  await expect(centerName(page)).toHaveAttribute('data-name', 'Gemini');
});

test('carrousel : 2 voisines de chaque côté sur grand écran, 1 sur portable, la carte seule sur téléphone (sans débordement)', async ({ page }) => {
  await page.setViewportSize({ width: 1900, height: 1000 });
  await boot(page);
  await nav(page, 'models');
  await page.locator('#models-page .mcar-dot[aria-label="Voxtral Realtime"]').click();
  await expect.poll(() => shown(page)).toEqual(['Cohere Transcribe 2', 'Whisper Large v3 Turbo', 'Voxtral Realtime', 'Gemini', 'ChatGPT']);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect.poll(() => shown(page)).toEqual(['Whisper Large v3 Turbo', 'Voxtral Realtime', 'Gemini']);
  // Tout tient à l'écran, note comprise : la page ne défile pas (sinon un clic sur un point la décale)
  await expect(page.locator('#models-page .mcar-note')).toBeInViewport();
  await page.locator('#models-page .mcar-dot[aria-label="ChatGPT"]').click(); // note sur deux lignes
  await expect.poll(() => page.evaluate(() => { const v = document.querySelector('.view.active'); return v.scrollHeight - v.clientHeight; })).toBeLessThanOrEqual(0);
  await page.locator('#models-page .mcar-dot[aria-label="Voxtral Realtime"]').click();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => shown(page)).toEqual(['Voxtral Realtime']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await expect(page.locator('#models-page .mcar-arrow.next')).toBeHidden(); // au doigt : on fait glisser, ou on touche un point
});

test('carrousel : le mouvement ne passe que par la carte graphique (transform, opacité) ; aucun mouvement si on le demande', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await boot(page);
  await nav(page, 'models');
  await page.locator('#models-page .mcar-arrow.next').click();
  // Les cartes elles-mêmes : déplacement, apparition et lueur (le bouton change seulement de couleur)
  const props = await page.evaluate(() => [...new Set(document.getAnimations().filter((a) => a.effect?.target?.classList?.contains('mcar-card')).map((a) => a.transitionProperty))].sort());
  expect(props).toContain('transform');
  expect(props.every((p) => ['transform', 'opacity', 'visibility', 'box-shadow'].includes(p))).toBe(true);
  await settled(page);
  // Rien ne tourne au repos
  expect(await page.evaluate(() => document.getAnimations().filter((a) => a.effect?.target?.closest?.('#models-page .mcar-stage') && a.playState === 'running').length)).toBe(0);
  // Mouvements réduits : les cartes changent de place sans glisser
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.locator('#models-page .mcar-arrow.next').click();
  await expect(centerName(page)).toHaveAttribute('data-name', 'Whisper Large v3 Turbo');
  const moving = await page.evaluate(() => document.getAnimations().filter((a) => a.effect?.target?.closest?.('#models-page .mcar-stage') && a.transitionProperty === 'transform').length);
  expect(moving).toBe(0);
});

/** Position horizontale (centre) de la carte nommée, à l'écran. */
const cardX = (page, name) => page.locator(`#models-page .mcar-card[data-name="${name}"]`).evaluate((c) => { const r = c.getBoundingClientRect(); return r.left + r.width / 2; });
/** Glisse lentement (sans lancer) de dx pixels depuis (x, y), sans relâcher. */
async function slowDrag(page, x, y, dx) {
  await page.mouse.move(x, y);
  await page.mouse.down();
  const n = Math.max(3, Math.round(Math.abs(dx) / 10));
  for (let i = 1; i <= n; i++) { await page.mouse.move(x + (dx * i) / n, y); await page.waitForTimeout(30); }
}

test('glisser à la souris : les cartes suivent le pointeur en continu, puis la plus proche se pose au centre', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await boot(page);
  await nav(page, 'models');
  await expect(page.locator('#models-page .mcar-card[data-reco]')).toHaveCount(1);
  await settled(page);
  const h = await center(page).locator('h3').boundingBox();
  const x0 = await cardX(page, 'Cohere Nano');
  // Pendant le geste : la carte suit la souris (pas de saut d'une carte à l'autre)
  await slowDrag(page, h.x + h.width / 2, h.y + h.height / 2, -90);
  await expect(page.locator('#models-page .mcar-stage')).toHaveClass(/dragging/);
  const mid = await cardX(page, 'Cohere Nano');
  expect(mid).toBeLessThan(x0 - 50);
  expect(mid).toBeGreaterThan(x0 - 130);
  await expect(centerName(page)).toHaveAttribute('data-name', 'Cohere Nano'); // rien n'est posé tant qu'on tient
  // Pause puis relâcher : pas de lancer, la carte la plus proche (la suivante) se pose
  await page.waitForTimeout(150);
  await page.mouse.up();
  await expect(centerName(page)).toHaveAttribute('data-name', 'Cohere Transcribe 2');
  await expect(page.locator('#models-page .mcar-stage')).not.toHaveClass(/dragging/);
  // Un tout petit glisser : la carte revient au centre
  await settled(page);
  const h2 = await center(page).locator('h3').boundingBox();
  await slowDrag(page, h2.x + h2.width / 2, h2.y + h2.height / 2, -25);
  await page.waitForTimeout(150);
  await page.mouse.up();
  await settled(page);
  await expect(centerName(page)).toHaveAttribute('data-name', 'Cohere Transcribe 2');
  // Au repos, la carte du centre n'a aucune transformation (texte net) et n'est plus « en mouvement »
  await expect(center(page)).toHaveCSS('transform', 'none');
  await expect(page.locator('#models-page .mcar-stage')).not.toHaveClass(/moving/);
  // Lancer rapide (150 px en 40 ms : l'heure de chaque événement est fixée, une machine lente n'y change rien) :
  // porte plus loin que la carte la plus proche
  const h3 = await center(page).locator('h3').boundingBox();
  await page.evaluate(async ([x, y]) => {
    const t = document.elementFromPoint(x, y);
    const t0 = performance.now();
    const ev = (type, dx, ms) => {
      const e = new PointerEvent(type, { pointerId: 7, pointerType: 'mouse', isPrimary: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: x + dx, clientY: y, bubbles: true, cancelable: true });
      Object.defineProperty(e, 'timeStamp', { value: t0 + ms });
      t.dispatchEvent(e);
    };
    ev('pointerdown', 0, 0);
    for (let i = 1; i <= 5; i++) { await new Promise((r) => setTimeout(r, 8)); ev('pointermove', -30 * i, 8 * i); }
    ev('pointerup', -150, 40);
  }, [h3.x + h3.width / 2, h3.y + h3.height / 2]);
  await expect.poll(() => page.evaluate(() => [...document.querySelectorAll('#models-page .mcar-card')].findIndex((c) => c.classList.contains('is-center')))).toBeGreaterThanOrEqual(4);
});

test('pavé tactile : les cartes suivent les deux doigts, puis la plus proche se pose', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await boot(page);
  await nav(page, 'models');
  await expect(page.locator('#models-page .mcar-card[data-reco]')).toHaveCount(1);
  await settled(page);
  const h = await center(page).locator('h3').boundingBox();
  const x0 = await cardX(page, 'Cohere Nano');
  // Deux doigts vers la gauche : des petits pas de molette horizontale, toutes les 16 ms (comme un pavé tactile)
  const swipe = (total, step) => page.evaluate(async ([total, step, x, y]) => {
    const t = document.elementFromPoint(x, y);
    for (let d = 0; d < total; d += step) {
      t.dispatchEvent(new WheelEvent('wheel', { deltaX: step, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 16));
    }
    await new Promise(requestAnimationFrame);
    // Lu dans la page, à l'instant même : un aller-retour avec le test peut dépasser la pause qui pose la carte
    const r = document.querySelector('#models-page .mcar-card[data-name="Cohere Nano"]').getBoundingClientRect();
    return { x: r.left + r.width / 2, name: document.querySelector('#models-page .mcar-card.is-center').dataset.name, dragging: document.querySelector('#models-page .mcar-stage').classList.contains('dragging') };
  }, [total, step, h.x + h.width / 2, h.y + h.height / 2]);
  // En plein geste : la carte s'est déplacée d'autant (elle suit les doigts), sans encore changer de carte.
  // Machine saturée : une pause de plus de 140 ms entre deux pas pose la carte (voulu) ; on refait alors le geste.
  await expect(async () => {
    await expect(page.locator('#models-page .mcar-stage')).not.toHaveClass(/dragging/);
    if (await center(page).getAttribute('data-name') !== 'Cohere Nano') await page.locator('#models-page .mcar-dot[aria-label="Cohere Nano"]').click();
    await expect(centerName(page)).toHaveAttribute('data-name', 'Cohere Nano');
    await settled(page);
    const mid = await swipe(120, 10);
    expect(mid.x).toBeLessThan(x0 - 80);
    expect(mid.x).toBeGreaterThan(x0 - 160);
    expect(mid.name).toBe('Cohere Nano');
    expect(mid.dragging).toBe(true);
  }).toPass({ timeout: 30_000 });
  await expect(centerName(page)).toHaveAttribute('data-name', 'Cohere Transcribe 2'); // les doigts s'arrêtent : la suivante se pose
  await expect(page.locator('#models-page .mcar-stage')).not.toHaveClass(/dragging/);
  // Un petit mouvement ne change pas de carte
  await settled(page);
  await swipe(20, 5);
  await page.waitForTimeout(400);
  await expect(centerName(page)).toHaveAttribute('data-name', 'Cohere Transcribe 2');
  await expect(center(page)).toHaveCSS('transform', 'none');
});

test('lueur au survol : sur un ordinateur lent, elle attend que la carte soit vraiment posée', async ({ page }) => {
  await page.setViewportSize({ width: 1872, height: 1084 });
  await boot(page);
  await nav(page, 'models');
  await page.locator('#models-page .mcar-dot[aria-label="ElevenLabs"]').click();
  await settled(page);
  const stage = page.locator('#models-page .mcar-stage');
  await expect(stage).not.toHaveClass(/moving/);
  const c = await center(page).boundingBox();
  await page.mouse.move(c.x + c.width / 2, c.y + 60);
  await expect(page.locator('.hover-glow')).toHaveClass(/\bon\b/);
  // Déplacement rallongé (comme quand la machine traîne) : à la fin du mouvement, plus aucune carte ne bouge
  await page.addStyleTag({ content: '#models-page .mcar-stage > .mcar-card { transition-duration: 1.5s !important; }' });
  await page.locator('#models-page .mcar').focus();
  const left = await page.evaluate(() => new Promise((done) => {
    const st = document.querySelector('#models-page .mcar-stage');
    const o = new MutationObserver(() => {
      if (st.classList.contains('moving')) return;
      o.disconnect();
      const card = st.querySelector('.is-center'), tr = getComputedStyle(card).transform;
      done(tr === 'none' ? 0 : Math.abs(new DOMMatrix(tr).m41));
    });
    document.querySelector('#models-page .mcar').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    o.observe(st, { attributes: true, attributeFilter: ['class'] });
  }));
  expect(left).toBeLessThan(0.5);
  await expect(centerName(page)).toHaveAttribute('data-name', 'Gladia');
  await expect(page.locator('.hover-glow')).toHaveClass(/\bon\b/);
  expect(Math.abs((await page.locator('.hover-glow').boundingBox()).x - (await center(page).boundingBox()).x)).toBeLessThan(2);
});

test('lueur au survol : jamais sur une carte de côté (en partie cachée) ni pendant le mouvement', async ({ page }) => {
  await page.setViewportSize({ width: 1872, height: 1084 });
  await boot(page);
  await nav(page, 'models');
  await page.locator('#models-page .mcar-dot[aria-label="ElevenLabs"]').click();
  await settled(page);
  await expect(page.locator('#models-page .mcar-stage')).not.toHaveClass(/moving/);
  const glow = page.locator('.hover-glow');
  const c = await center(page).boundingBox();
  const g = await page.locator('#models-page .mcar-card[data-name="Gladia"]').boundingBox();
  // Sur la partie visible de la voisine : pas de lueur (son cadre traverserait la carte du centre)
  await page.mouse.move(c.x + c.width + 30, g.y + g.height / 2);
  await page.waitForTimeout(120);
  await expect(glow).not.toHaveClass(/\bon\b/);
  // Sur la carte du centre, au repos : la lueur, calée sur elle
  await page.mouse.move(c.x + c.width / 2, c.y + 60);
  await expect(glow).toHaveClass(/\bon\b/);
  expect(Math.abs((await glow.boundingBox()).x - c.x)).toBeLessThan(2);
  // Souris immobile sur la carte du centre, on change de carte au clavier : la lueur s'efface pendant
  // le mouvement, puis revient d'elle-même, calée sur la nouvelle carte du centre
  await page.locator('#models-page .mcar').focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#models-page .mcar-stage')).toHaveClass(/moving/);
  await expect(glow).not.toHaveClass(/\bon\b/);
  await expect(centerName(page)).toHaveAttribute('data-name', 'Gladia');
  await expect(page.locator('#models-page .mcar-stage')).not.toHaveClass(/moving/);
  await expect(glow).toHaveClass(/\bon\b/);
  const c2 = await center(page).boundingBox();
  expect(Math.abs((await glow.boundingBox()).x - c2.x)).toBeLessThan(2);
  // Clic sur la voisine : elle vient au centre, sans lueur pendant le mouvement
  const n = await page.locator('#models-page .mcar-card[data-name="Claude"]').boundingBox();
  await page.mouse.click(c2.x + c2.width + 30, n.y + n.height / 2);
  await expect(page.locator('#models-page .mcar-stage')).toHaveClass(/moving/);
  await expect(glow).not.toHaveClass(/\bon\b/);
  await expect(centerName(page)).toHaveAttribute('data-name', 'Claude');
});

test('écran d’ordinateur : le carrousel au milieu de la place libre, la note sur une ligne tout en bas', async ({ page }) => {
  await page.setViewportSize({ width: 1872, height: 1084 });
  await boot(page);
  await nav(page, 'models');
  await settled(page);
  const geo = () => page.evaluate(() => {
    const r = (s) => document.querySelector(s).getBoundingClientRect();
    const n = document.querySelector('#models-page .mcar-note'), v = document.querySelector('.view.active');
    return { head: r('.hero').bottom, stage: r('#models-page .mcar-stage').top, tip: r('#models-page .mcar').bottom, note: r('#models-page .mcar-note'), view: r('.view.active').bottom, cut: n.scrollWidth > n.clientWidth, scroll: v.scrollHeight - v.clientHeight };
  });
  for (const name of ['Cohere Nano', 'Gemini', 'Microsoft', 'ElevenLabs', 'Gladia', 'Claude']) {
    await page.locator(`#models-page .mcar-dot[aria-label="${name}"]`).click();
    const g = await geo();
    expect(g.note.height, name).toBeLessThan(24); // une seule ligne
    expect(g.cut, name).toBe(false);
    expect(g.view - g.note.bottom, name).toBeLessThan(20); // tout en bas
    // Sous l'en-tête de l'Accueil (page-hero.spec.js) : autant de place au-dessus du carrousel qu'en dessous de l'astuce
    expect(g.stage - g.head).toBeGreaterThan(30);
    expect(Math.abs((g.stage - g.head) - (g.note.top - g.tip))).toBeLessThan(30);
    expect(g.scroll).toBeLessThanOrEqual(0);
  }
  // Portable courant (1536 × 864) et petit écran (1280 px de large) : la page tient, la note entière sur une ligne
  for (const [w, hh] of [[1536, 864], [1280, 900]]) {
    await page.setViewportSize({ width: w, height: hh });
    for (const name of ['Whisper Base', 'ElevenLabs', 'Gladia']) {
      await page.locator(`#models-page .mcar-dot[aria-label="${name}"]`).click();
      const g = await geo();
      expect(g.cut, `${w} ${name}`).toBe(false);
      expect(g.note.height).toBeLessThan(24);
      expect(g.scroll, `${w}`).toBeLessThanOrEqual(0);
    }
  }
});

test('cartes : le vrai logo de chaque IA et son nom, rien d’autre ; la carte du centre prend la couleur du logo', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await boot(page);
  await nav(page, 'models');
  await expect(page.locator('#models-page .mcar-card[data-reco]')).toHaveCount(1); // appareil connu : la page ne se redessine plus
  await settled(page);
  // Chaque carte : le logo (fichier local), le nom, le bouton ; ni description, ni points forts, ni pastille
  const cards = await page.evaluate(() => [...document.querySelectorAll('#models-page .mcar-card')].map((c) => ({
    name: c.dataset.name, title: c.querySelector('h3').textContent, model: c.querySelector('.mdl-model').textContent, logo: c.querySelector('img.mdl-logo').getAttribute('src'), alt: c.querySelector('img.mdl-logo').alt,
    parts: [...c.children].map((e) => e.tagName.toLowerCase() + (e.classList.length ? `.${e.classList[0]}` : '')).join(' '),
  })));
  const logo = (f) => `assets/logos/${f}.svg`;
  expect(cards.map((c) => [c.name, c.logo])).toEqual([
    ['Whisper Base', logo('openai')], ['Cohere Nano', logo('cohere')], ['Cohere Transcribe 2', logo('cohere')], ['Whisper Large v3 Turbo', logo('openai')], ['Voxtral Realtime', logo('mistral')],
    ['Gemini', logo('gemini')], ['ChatGPT', logo('openai')], ['Microsoft', logo('microsoft')], ['Groq', logo('groq')], ['ElevenLabs', logo('elevenlabs')], ['Gladia', logo('gladia')], ['Claude', logo('claude')],
  ]);
  // Le nom de l'IA en titre, le modèle utilisé dessous ; plus d'astuce « Espace » sous le carrousel
  expect(cards.map((c) => [c.title, c.model])).toEqual([['Whisper', 'Base'], ['Cohere', 'Transcribe 2 Nano'], ['Cohere', 'Transcribe 2'], ['Whisper', 'Large v3 Turbo'], ['Voxtral', 'Mini 4B Realtime'],
    ['Gemini', '3.5 Transcribe'], ['ChatGPT', 'GPT Transcribe'], ['Microsoft', 'MAI Transcribe 2.5'], ['Groq', 'Whisper Large v3 Turbo'], ['ElevenLabs', 'Scribe v3'], ['Gladia', 'Solaria 3'], ['Claude', 'Opus 5.6']]);
  await expect(page.locator('#models-page .mcar-tip')).toHaveCount(0);
  for (const c of cards) {
    expect(c.parts, c.name).toBe('span.mdl-mark h3 small.mdl-model div.mcar-act');
    expect(c.alt, c.name).toBe(''); // le nom est écrit juste dessous : le logo n'est pas relu
  }
  // Les logos se chargent (fichiers présents)
  expect(await page.evaluate(() => Promise.all([...document.querySelectorAll('#models-page img.mdl-logo')].map((i) => i.decode().then(() => i.naturalWidth > 0, () => false))))).not.toContain(false);
  const look = () => center(page).evaluate((c) => {
    const s = getComputedStyle(c), b = c.querySelector('.btn.primary');
    return { border: s.borderTopColor, button: b ? getComputedStyle(b).backgroundImage : '', text: b ? getComputedStyle(b).color : '' };
  });
  // Cohere (modèle actuel) : le corail de son logo
  await expect.poll(async () => (await look()).border).toBe('rgba(255, 119, 89, 0.6)');
  // Logo noir et blanc (OpenAI) : carte neutre, blanche en thème sombre, bouton blanc à texte foncé
  await page.locator('#models-page .mcar-dot[aria-label="Whisper Base"]').click();
  await expect.poll(async () => (await look()).border).toBe('rgba(236, 236, 242, 0.6)');
  await expect.poll(async () => (await look()).text).toBe('rgb(11, 11, 16)');
  expect((await look()).button).toContain('rgb(255, 255, 255)');
  // Groq : orange, comme son logo (bouton assez foncé pour un texte blanc lisible)
  await page.locator('#models-page .mcar-dot[aria-label="Groq"]').click();
  await expect.poll(async () => (await look()).border).toBe('rgba(244, 62, 1, 0.6)');
  let l = await look();
  expect(l.button).toContain('rgb(215, 55, 1)');
  expect(l.text).toBe('rgb(255, 255, 255)');
  // Gemini : bleu, assombri pour le bouton
  await page.locator('#models-page .mcar-dot[aria-label="Gemini"]').click();
  await expect.poll(async () => (await look()).border).toBe('rgba(49, 134, 255, 0.6)');
  expect((await look()).button).toContain('rgb(41, 113, 214)');
  // Thème clair : ElevenLabs (noir et blanc) donne une carte et un bouton noirs
  await page.locator('#btn-theme').click();
  await page.locator('#models-page .mcar-dot[aria-label="ElevenLabs"]').click();
  await expect.poll(async () => (await look()).border).toBe('rgba(24, 24, 27, 0.45)');
  l = await look();
  expect(l.button).toContain('rgb(39, 39, 42)');
  expect(l.text).toBe('rgb(255, 255, 255)');
});

test('barre sous le carrousel : « Sur ton appareil » et « En ligne » sur une ligne, flèches entières, même sur une page étroite', async ({ page }) => {
  await page.setViewportSize({ width: 1872, height: 1084 });
  await boot(page);
  await nav(page, 'models');
  // Ordinateur : libellés sur une ligne (la barre se resserre si la place manque) ; téléphone (sans flèches) : rien ne déborde
  for (const [w, h] of [[1872, 1084], [1280, 900], [1024, 768], [390, 844]]) {
    await page.setViewportSize({ width: w, height: h });
    await expect.poll(() => page.evaluate((pc) => {
      const bar = document.querySelector('#models-page .mcar-nav'), mcar = document.querySelector('#models-page .mcar').getBoundingClientRect(), r = bar.getBoundingClientRect();
      const inside = (b) => b.left >= mcar.left - 0.5 && b.right <= mcar.right + 0.5;
      const bad = [];
      if (pc && ![...bar.querySelectorAll('#models-page .mcar-glabel')].every((l) => l.getBoundingClientRect().height < 34)) bad.push('libellé sur deux lignes');
      for (const a of [...bar.querySelectorAll('#models-page .mcar-arrow')].filter((x) => x.offsetWidth).map((x) => x.getBoundingClientRect())) {
        if (a.width < 40 || Math.abs(a.width - a.height) > 0.5) bad.push(`flèche écrasée (${a.width})`);
        if (!inside(a)) bad.push('flèche hors du carrousel');
      }
      if (bar.scrollWidth > bar.clientWidth || !inside(r)) bad.push(`barre qui déborde (${bar.scrollWidth} > ${bar.clientWidth})`);
      return bad.join(', ');
    }, w > 760), { message: `${w} × ${h}` }).toBe('');
  }
});

test('carrousel : tous les points restent là sur ordinateur et tablette, même si la police est plus large', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await boot(page);
  await nav(page, 'models');
  await expect(page.locator('#models-page .mcar-card[data-reco]')).toHaveCount(1);
  const bar = page.locator('#models-page .mcar-nav');
  for (const width of [1920, 1440, 1300, 1280, 1024, 768]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(bar.locator('.mcar-dot').last(), `${width} px`).toBeVisible();
    // Une police plus large (PC sans Segoe UI ni Inter) : rien ne déborde
    const over = await bar.evaluate((n) => {
      const l = [...n.querySelectorAll('.mcar-glabel')];
      l.forEach((e) => { e.style.fontFamily = 'DejaVu Sans, Verdana, sans-serif'; });
      const o = n.scrollWidth - n.clientWidth;
      l.forEach((e) => { e.style.fontFamily = ''; });
      return o;
    });
    expect(over, `${width} px, police large`).toBeLessThanOrEqual(1);
  }
  // Téléphone : les points sont là aussi, plus serrés
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(bar.locator('.mcar-dot').last()).toBeVisible();
});
