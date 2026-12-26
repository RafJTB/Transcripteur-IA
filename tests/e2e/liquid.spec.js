// Onglets en verre liquide : une pastille sous l'onglet choisi, qui suit la sélection.
import { test, expect, boot, nav, seedMeetings } from './helpers.js';

const pillOn = async (page, host, item) => page.evaluate(([h, i]) => {
  const host = document.querySelector(h), pill = host.querySelector(':scope > .lg-pill'), on = host.querySelector(i);
  if (!pill || !on) return 'absente';
  const p = pill.getBoundingClientRect(), b = on.getBoundingClientRect();
  return pill.classList.contains('on') && Math.abs(p.x - b.x) < 2 && Math.abs(p.y - b.y) < 2 && Math.abs(p.width - b.width) < 2 ? 'ok' : `décalée ${p.x},${p.y},${p.width} / ${b.x},${b.y},${b.width}`;
}, [host, item]);

test('verre liquide : la pastille suit l’onglet choisi (menu, document, dossiers reconstruits)', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await boot(page);
  await seedMeetings(page);
  // Menu latéral
  await expect.poll(() => pillOn(page, '#nav', '[data-nav="home"]')).toBe('ok');
  await page.locator('.sidebar [data-nav="calendar"]').click();
  await expect.poll(() => pillOn(page, '#nav', '[data-nav="calendar"]')).toBe('ok');
  // L'onglet choisi laisse voir le verre (son fond propre est retiré)
  await expect(page.locator('#nav [data-nav="calendar"]')).toHaveAttribute('data-lg-on', '');
  // Dossiers (colonne des petits écrans ; sur ordinateur, ils sont en carrousel) : la liste est reconstruite, la pastille revient
  const vp = page.viewportSize();
  await page.setViewportSize({ width: 740, height: 900 });
  await nav(page, 'projects');
  await expect.poll(() => pillOn(page, '.proj-side .folder-bar', '.fchip.active')).toBe('ok');
  await page.setViewportSize(vp);
  // Onglets d'une réunion
  await page.locator('.proj-row').first().click();
  await page.locator('[data-dtab="audio"]').click();
  await expect.poll(() => pillOn(page, '.dtabs', '[data-dtab="audio"]')).toBe('ok');
});

const mid = async (loc) => { const b = await loc.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2, b]; };

test('verre liquide : rester appuyé et glisser, la pastille suit la souris ; au relâchement, l’onglet est ouvert', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await boot(page);
  await seedMeetings(page);
  const pill = page.locator('#nav > .lg-pill');
  const [hx, hy] = await mid(page.locator('#nav [data-nav="home"]'));
  const [, ay] = await mid(page.locator('#nav [data-nav="analytics"]'));
  await page.mouse.move(hx, hy);
  await page.mouse.down();
  // À mi-chemin : la pastille est sous la souris (pas encore sur un onglet), en mode « glisser »
  const midY = (hy + ay) / 2;
  await page.mouse.move(hx, midY, { steps: 8 });
  await expect(pill).toHaveClass(/drag/);
  const pb = await pill.boundingBox();
  expect(Math.abs(pb.y + pb.height / 2 - midY)).toBeLessThan(pb.height * 0.6);
  // Sur « Analyses » : il s'éclaire ; au relâchement, la page s'ouvre
  await page.mouse.move(hx, ay, { steps: 8 });
  await expect(page.locator('#nav [data-nav="analytics"]')).toHaveAttribute('data-lg-on', '');
  await page.mouse.up();
  await expect(page.locator('body')).toHaveAttribute('data-page', 'analytics');
  await expect(pill).not.toHaveClass(/drag/);
  await expect.poll(() => pillOn(page, '#nav', '[data-nav="analytics"]')).toBe('ok');

  // Revenir sur l'onglet de départ : rien ne change
  const [sx, sy] = await mid(page.locator('#nav [data-nav="analytics"]'));
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  await page.mouse.move(sx, sy - 120, { steps: 6 });
  await page.mouse.move(sx, sy, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator('body')).toHaveAttribute('data-page', 'analytics');

  // Onglets horizontaux d'une réunion
  await nav(page, 'projects');
  await page.locator('.proj-row').first().click();
  const [tx, ty] = await mid(page.locator('[data-dtab="tr"]'));
  const [ax2] = await mid(page.locator('[data-dtab="translation"]'));
  await page.mouse.move(tx, ty);
  await page.mouse.down();
  await page.mouse.move(ax2, ty, { steps: 10 });
  await page.mouse.up();
  await expect(page.locator('[data-dtab="translation"]')).toHaveAttribute('aria-selected', 'true');
  // Un simple clic marche toujours
  await page.locator('[data-dtab="audio"]').click();
  await expect(page.locator('[data-dtab="audio"]')).toHaveAttribute('aria-selected', 'true');
});

test('verre liquide : prend la couleur du bloc choisi, sinon reste neutre (couleur du fond)', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => { for (const n of ['Chantier A', 'Chantier B']) window.__app.Folders.add(n); });
  const vp = page.viewportSize();
  await page.setViewportSize({ width: 740, height: 900 }); // (colonne des dossiers : petits écrans)
  await nav(page, 'projects');
  const chip = page.locator('.proj-side .fchip[data-folder]').nth(2);
  await expect(chip).toBeVisible();
  const fc = await chip.evaluate((e) => getComputedStyle(e).getPropertyValue('--fc').trim().replace(/\s+/g, ' '));
  expect(fc).toMatch(/^\d+ \d+ \d+$/);
  await chip.click();
  const pill = page.locator('.proj-side .folder-bar > .lg-pill');
  await expect.poll(() => pill.evaluate((p) => p.style.getPropertyValue('--lg-a'))).toBe(fc);
  await expect(pill).not.toHaveClass(/neutral/);
  await page.setViewportSize(vp);
  // Barre latérale : icônes sans couleur propre → verre neutre, plus la couleur d'accent
  await expect(page.locator('#nav > .lg-pill')).toHaveClass(/neutral/);
  // Paramètres : la couleur de la catégorie
  await nav(page, 'settings');
  await page.locator('[data-set="voix"]').click();
  await expect.poll(() => page.locator('#set-nav > .lg-pill').evaluate((p) => p.style.getPropertyValue('--lg-a'))).toBe('16 185 129');
});

test('verre liquide WebGL : la pastille du menu passe en vrai verre sur ordinateur, et revient au verre CSS en barre mobile', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await boot(page);
  const pill = page.locator('#nav > .lg-pill');
  await expect(pill).toHaveClass(/lg-gl/, { timeout: 15_000 });
  // Le verre est dessiné dans un canevas, à partir d'une copie invisible du fond (photo, voile, barre latérale)
  await expect(pill.locator('canvas')).toHaveCount(1);
  const scene = await page.evaluate(() => {
    const c = document.querySelector('#nav > .lg-scene');
    if (!c || !c.width) return 'absente';
    const d = c.getContext('2d').getImageData(c.width / 2, c.height / 2, 1, 1).data;
    return getComputedStyle(c).opacity === '0' && d[3] > 0 ? 'ok' : `vide ou visible (${[...d]})`;
  });
  expect(scene).toBe('ok');
  // La pastille suit toujours l'onglet choisi
  await page.locator('.sidebar [data-nav="calendar"]').click();
  await expect.poll(() => pillOn(page, '#nav', '[data-nav="calendar"]')).toBe('ok');
  // Menu en barre (mobile) : retour à la pastille CSS, sans canevas
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(pill).not.toHaveClass(/lg-gl/, { timeout: 10_000 });
  await expect(page.locator('#nav > .lg-scene, #nav > .lg-pill canvas')).toHaveCount(0);
  // De retour sur grand écran, le verre revient
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(pill).toHaveClass(/lg-gl/, { timeout: 10_000 });
});

test('verre liquide WebGL : menu réduit puis rouvert, le verre de la rubrique choisie garde le bon fond (pas de bande grise)', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await boot(page);
  await expect(page.locator('#nav > .lg-pill')).toHaveClass(/lg-gl/, { timeout: 15_000 });
  // Le verre déforme une copie invisible du fond du menu : elle doit avoir la taille réelle du menu,
  // pas celle du menu étiré pendant l'animation (sinon une bande grise restait à droite de la pastille)
  const fits = () => page.evaluate(() => {
    const n = document.getElementById('nav'), c = n.querySelector('.lg-scene'), k = Math.min(2, devicePixelRatio || 1);
    return Math.abs(c.width - n.offsetWidth * k) <= 1 && Math.abs(c.height - n.offsetHeight * k) <= 1;
  });
  await expect.poll(fits).toBe(true);
  for (const mini of [true, false]) {
    await page.click('#side-toggle');
    await expect.poll(() => page.evaluate(() => document.documentElement.classList.contains('side-mini'))).toBe(mini);
    // Une fois l'animation du menu finie
    await page.waitForFunction(() => !document.querySelector('.sidebar').getAnimations().length);
    await expect.poll(fits, { timeout: 5_000 }).toBe(true);
  }
});

test('verre liquide WebGL : la pastille montre le fond de la rubrique choisie, pas celui de la précédente', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await boot(page);
  const pill = page.locator('#nav > .lg-pill');
  await expect(pill).toHaveClass(/lg-gl/, { timeout: 15_000 });
  // Le fond copié est remplacé par deux couleurs franches : rouge en haut du menu, bleu en bas
  await page.evaluate(() => {
    const c = document.querySelector('#nav > .lg-scene'), x = c.getContext('2d');
    x.setTransform(1, 0, 0, 1, 0, 0);
    x.fillStyle = '#c00'; x.fillRect(0, 0, c.width, c.height / 2);
    x.fillStyle = '#00c'; x.fillRect(0, c.height / 2, c.width, c.height / 2);
  });
  // Couleur dominante affichée au bord droit de la pastille (loin du texte)
  const seen = async () => {
    const b = await pill.boundingBox();
    const png = await page.screenshot({ clip: { x: b.x + b.width - 30, y: b.y + b.height / 2 - 4, width: 12, height: 8 } });
    return page.evaluate(async (s) => {
      const img = new Image(); img.src = `data:image/png;base64,${s}`; await img.decode();
      const c = document.createElement('canvas'); c.width = c.height = 1;
      const x = c.getContext('2d'); x.drawImage(img, 0, 0, 1, 1);
      const [r, , b2] = x.getImageData(0, 0, 1, 1).data;
      return r > b2 ? 'rouge' : 'bleu';
    }, png.toString('base64'));
  };
  await page.locator('.sidebar [data-nav="settings"]').click();
  await expect.poll(seen, { timeout: 10_000 }).toBe('bleu');
  await page.locator('.sidebar [data-nav="home"]').click();
  await expect.poll(seen, { timeout: 10_000 }).toBe('rouge');
});

test.describe('iPad (tactile)', () => {
  test.use({ viewport: { width: 1180, height: 820 }, hasTouch: true, isMobile: true });
  test('verre liquide : la pastille du menu a le même aspect que sur PC (ni reflet blanc ni contour marqué)', async ({ page }) => {
    await boot(page);
    const pill = page.locator('#nav > .lg-pill');
    await expect(pill).toHaveClass(/\bon\b/);
    await expect(pill).not.toHaveClass(/lg-gl/);
    const look = await pill.evaluate((p) => {
      const s = getComputedStyle(p);
      return { avant: getComputedStyle(p, '::before').display, apres: getComputedStyle(p, '::after').display, flou: s.backdropFilter, bord: Math.max(...[...s.boxShadow.matchAll(/rgba\(255, 255, 255, ([\d.]+)\)/g)].map((m) => +m[1])) };
    });
    expect(look).toEqual({ avant: 'none', apres: 'none', flou: 'none', bord: 0.05 });
  });
});
