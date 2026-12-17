// Mes projets (ordinateur) : les dossiers en carrousel, comme Modèles ; dessous, les réunions du dossier au centre.
import { test, expect, boot, nav, seedMeetings } from './helpers.js';

const car = (page) => page.locator('#proj-car');
const center = (page) => page.locator('#proj-car .mcar-card.is-center');
const names = (page) => page.evaluate(() => [...document.querySelectorAll('#proj-car .mcar-card')].map((c) => c.dataset.name));
/** Range la réunion d1 dans un nouveau dossier « Ledona », et crée « Hôpital Nord » (vide). */
const seedFolders = (page) => page.evaluate(async () => {
  const led = window.__app.Folders.add('Ledona');
  window.__app.Folders.add('Hôpital Nord');
  const d = await window.__app.History.get('d1');
  d.folderId = led.id;
  await window.__app.History.put(d);
});

test('Mes projets : dossiers en carrousel, le dossier au centre choisit les réunions montrées dessous', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await boot(page);
  await seedMeetings(page);
  await seedFolders(page);
  await nav(page, 'projects');
  // Le carrousel remplace la colonne des dossiers ; « Tous les projets » au centre
  await expect(car(page)).toBeVisible();
  await expect(page.locator('.proj-side')).toBeHidden();
  await expect(center(page).locator('h3')).toHaveText('Tous les projets');
  const order = await names(page);
  expect(order[0]).toBe('Tous les projets');
  expect(order.slice(1, 3).sort()).toEqual(['Hôpital Nord', 'Ledona']);
  expect(order.at(-1)).toBe('Sans dossier'); // (une réunion n'est rangée nulle part)
  // Chiffres de la carte : réunions, audio, personnes, actions à faire ; le décompte du haut s'efface (doublon)
  await expect(center(page).locator('.pc-stats b').first()).toHaveText('2');
  await expect(center(page).locator('.pc-stats b').nth(2)).toHaveText('3'); // Raf, Julie, Marc
  await expect(center(page).locator('.pc-todo')).toContainText('à faire');
  await expect(center(page).locator('.pc-last')).toHaveText('Point équipe projet Ledona');
  await expect(page.locator('#hist-count')).toBeHidden();
  // Titre de la liste, sur la ligne des commandes
  const title = page.locator('#proj-list-title');
  await expect(title).toBeVisible();
  await expect(title).toContainText('Toutes les réunions');
  await expect(title.locator('em')).toHaveText('2');
  await expect(page.locator('.proj-row')).toHaveCount(2);
  const [tb, nb] = await Promise.all([title.boundingBox(), page.locator('#hist-clear').boundingBox()]);
  expect(Math.abs(tb.y + tb.height / 2 - (nb.y + nb.height / 2))).toBeLessThan(6);

  // Un dossier au centre : ses réunions dessous, le titre à sa couleur
  await page.locator('#proj-car .mcar-dot[aria-label="Ledona"]').click();
  await expect(center(page).locator('h3')).toHaveText('Ledona');
  await expect(page.locator('.proj-row')).toHaveCount(1);
  await expect(title).toContainText('Réunions · Ledona');
  await expect(title.locator('em')).toHaveText('1');
  const [cardC, dotC] = await Promise.all([center(page).evaluate((e) => e.style.getPropertyValue('--c')), title.locator('i').evaluate((e) => e.style.getPropertyValue('--c'))]);
  expect(dotC).toBe(cardC);
  expect(await page.evaluate(() => window.__app.state.folder)).toBe(await center(page).getAttribute('data-fid'));
  // « Voir la réunion » descend jusqu'à la liste
  await page.evaluate(() => { document.querySelector('#step-history').scrollTop = 0; });
  await center(page).locator('[data-pc-list]').click();
  await expect(page.locator('.proj-row').first()).toBeInViewport();

  // Dossier vide : bouton grisé, page « Ce dossier est vide »
  await page.locator('#proj-car .mcar-dot[aria-label="Hôpital Nord"]').click();
  await expect(center(page).locator('[data-pc-list]')).toBeDisabled();
  await expect(center(page).locator('[data-pc-list]')).toHaveText('Dossier vide');
  await expect(page.locator('#hist-list')).toContainText('Ce dossier est vide');
  await expect(title.locator('em')).toHaveText('0');

  // Clavier sur le carrousel, et flèches
  await page.locator('#proj-car .mcar').focus();
  await page.keyboard.press('Home');
  await expect(center(page).locator('h3')).toHaveText('Tous les projets');
  await expect(page.locator('#proj-car .mcar-arrow.prev')).toBeDisabled();
  await page.keyboard.press('End');
  await expect(center(page).locator('h3')).toHaveText('Sans dossier');
  await expect(page.locator('.proj-row')).toHaveCount(1);
  await page.locator('#proj-car .mcar-arrow.prev').click();
  await expect(center(page).locator('[data-pc-list]')).toBeVisible();
  // Espace juste après avoir cliqué « Mes projets » dans le menu : dossier suivant
  await nav(page, 'home');
  await page.locator('#nav [data-nav="projects"]').click();
  await page.keyboard.press('Home');
  const before = await center(page).getAttribute('data-name');
  await page.keyboard.press('Space');
  await expect(center(page)).not.toHaveAttribute('data-name', before);
  await expect(page.locator('body')).toHaveAttribute('data-page', 'history');

  // Filtre par intervenant : le chiffre du titre suit les réunions montrées
  await page.locator('#proj-car .mcar-dot[aria-label="Tous les projets"]').click();
  await expect(center(page).locator('h3')).toHaveText('Tous les projets');
  await page.locator('#proj-speaker').selectOption('Julie');
  await expect(page.locator('.proj-row')).toHaveCount(1);
  await expect(title.locator('em')).toHaveText('1');
});

test('carrousel des dossiers : nouveau, renommer, supprimer puis Annuler', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await boot(page);
  await seedMeetings(page);
  await nav(page, 'projects');
  await page.locator('#proj-car [data-folder-new]').click();
  await page.locator('.modal input.text-input').fill('Ledona');
  await page.locator('.modal [data-ok]').click();
  await expect(center(page).locator('h3')).toHaveText('Ledona');
  await expect(center(page).locator('.mcar-sub')).toHaveText('Aucune réunion pour l’instant');
  // Ranger une réunion dedans depuis « Tous les projets »
  await page.locator('#proj-car .mcar-dot[aria-label="Tous les projets"]').click();
  const fid = await page.evaluate(() => window.__app.Folders.list()[0].id);
  await page.locator('.proj-row').first().locator('.hist-move').selectOption(fid);
  await expect(page.locator(`#proj-car .mcar-card[data-fid="${fid}"] .pc-stats b`).first()).toHaveText('1');
  // Renommer et supprimer : sur la carte du centre
  await page.locator('#proj-car .mcar-dot[aria-label="Ledona"]').click();
  await center(page).locator('[data-pc-rename]').click();
  await page.locator('.modal input.text-input').fill('Ledona – phase PRO');
  await page.locator('.modal [data-ok]').click();
  await expect(center(page).locator('h3')).toHaveText('Ledona – phase PRO');
  await expect(page.locator('#proj-list-title')).toContainText('Réunions · Ledona – phase PRO');
  await center(page).locator('[data-pc-delete]').click();
  await expect.poll(() => names(page)).not.toContain('Ledona – phase PRO');
  await expect(center(page).locator('h3')).toHaveText('Tous les projets');
  await page.locator('.toast.has-action .t-act').click();
  await expect(center(page).locator('h3')).toHaveText('Ledona – phase PRO');
  await expect(page.locator('.proj-row')).toHaveCount(1);
  // Une carte de côté n'agit pas : un clic l'amène au centre
  await page.locator('#proj-car .mcar-dot[aria-label="Tous les projets"]').click();
  await expect(page.locator(`#proj-car .mcar-card[data-fid="${fid}"]`)).not.toHaveClass(/is-center/);
  const r = await page.locator(`#proj-car .mcar-card[data-fid="${fid}"]`).boundingBox();
  await page.mouse.click(r.x + r.width - 24, r.y + r.height / 2); // (sa moitié gauche est sous la carte du centre)
  await expect(center(page)).toHaveAttribute('data-fid', fid);
  await expect(page.locator('.modal:visible')).toHaveCount(0); // (ni « Renommer » ni « Supprimer » de la carte de côté)
});

test('carrousel des dossiers : beaucoup de dossiers (position au lieu des points), Historique et petit écran sans carrousel', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await boot(page);
  await seedMeetings(page);
  await page.evaluate(() => { for (let i = 1; i <= 15; i++) window.__app.Folders.add(`Chantier ${i}`); });
  await nav(page, 'projects');
  const n = (await names(page)).length;
  expect(n).toBe(17); // Tous les projets, 15 dossiers, Sans dossier
  await expect(page.locator('#proj-car .mcar-dot')).toHaveCount(0);
  await expect(page.locator('#proj-car .pc-pos')).toHaveText(`1 / ${n}`);
  await page.locator('#proj-car .mcar-arrow.next').click();
  await expect(page.locator('#proj-car .pc-pos')).toHaveText(`2 / ${n}`);
  // Pas de barre de défilement horizontale avec les cartes rangées de côté
  expect(await page.evaluate(() => { const v = document.querySelector('#step-history'); return v.scrollWidth - v.clientWidth; })).toBeLessThanOrEqual(0);
  // Historique : la liste seule
  await nav(page, 'history');
  await expect(car(page)).toBeHidden();
  await expect(page.locator('#proj-list-title')).toBeHidden();
  await expect(page.locator('#hist-count')).toBeVisible();
  // Petit écran : la colonne des dossiers d'avant
  await page.setViewportSize({ width: 740, height: 900 });
  await nav(page, 'projects');
  await expect(car(page)).toBeHidden();
  await expect(page.locator('.proj-side .fchip').first()).toBeVisible();
});

test('compte vide : ni carrousel ni colonne des dossiers, la page vide et ses boutons', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await boot(page);
  await nav(page, 'projects');
  await expect(car(page)).toBeHidden();
  await expect(page.locator('.proj-side')).toBeHidden();
  await expect(page.locator('#hist-list')).toContainText('Aucune réunion pour l’instant');
});

test('Mes projets (ordinateur) : réunions en frise sous les dossiers, dans un panneau en verre ; la page ne défile pas, la molette fait défiler la frise', async ({ page }) => {
  await page.setViewportSize({ width: 1869, height: 1083 }); // (l'écran de Raf)
  await boot(page);
  // 12 réunions, sur plusieurs mois
  await page.evaluate(async () => {
    for (let i = 0; i < 12; i++) {
      await window.__app.History.put({ id: `f${i}`, title: `Réunion de chantier n° ${i + 1}`, createdAt: Date.now() - i * 9 * 86400000, durationS: 600, status: 'done', speakers: [{ name: 'Raf' }, { name: 'Léa' }],
        segments: [{ text: 'On fait le point sur le lot gros œuvre et les réservations du niveau R+1.', start: 0, end: 5, spk: 0, conf: 0.9 }, { text: 'Il faut relancer le bureau de contrôle.', start: 5, end: 9, spk: 1, conf: 0.9 }] });
    }
  });
  await nav(page, 'projects');
  const view = page.locator('#step-history');
  const list = page.locator('#hist-list');
  const rows = list.locator('.proj-row');
  await expect(rows).toHaveCount(12);
  // Tout tient à l'écran : une seule rangée de cartes, de même hauteur, avec leur extrait, sans rien qui déborde
  expect(await view.evaluate((v) => v.scrollHeight - v.clientHeight)).toBeLessThanOrEqual(1);
  expect(new Set(await rows.evaluateAll((rs) => rs.map((r) => Math.round(r.getBoundingClientRect().top)))).size).toBe(1);
  expect(new Set(await rows.evaluateAll((rs) => rs.map((r) => r.offsetHeight))).size).toBe(1);
  expect(await rows.evaluateAll((rs) => rs.filter((r) => r.scrollHeight > r.offsetHeight + 1).length)).toBe(0);
  await expect(rows.first().locator('.pr-txt small')).toBeVisible();
  // Une étiquette par période, sur la ligne du temps
  expect(await list.locator('.proj-group').count()).toBeGreaterThan(1);
  // Le tout dans un panneau en verre, le même que celui de Suivi des actions : titre, intervenants et corbeille compris
  const panel = page.locator('#step-history > .proj-layout');
  const pb = await panel.boundingBox();
  for (const sel of ['#proj-list-title', '.proj-spk', '#hist-clear']) {
    const b = await page.locator(sel).boundingBox();
    expect(b.y > pb.y + 8 && b.x > pb.x + 8 && b.x + b.width < pb.x + pb.width - 8, sel).toBe(true);
  }
  const fb = await list.boundingBox();
  expect(fb.x >= pb.x && fb.x + fb.width <= pb.x + pb.width + 0.5 && fb.y + fb.height <= pb.y + pb.height + 0.5).toBe(true);
  const look = (sel) => page.locator(sel).evaluate((e) => { const c = getComputedStyle(e); return [c.backgroundColor, c.borderTopColor, c.borderTopLeftRadius, c.boxShadow]; });
  expect(await look('#step-history > .proj-layout')).toEqual(await look('#ab-glass'));
  // Survol du panneau, sur la ligne du titre : la lueur fait le tour du panneau
  const tb = await page.locator('#proj-list-title').boundingBox();
  await page.mouse.move(pb.x + pb.width * 0.55, tb.y + tb.height / 2);
  await expect(page.locator('.hover-glow')).toHaveClass(/\bon\b/);
  await expect.poll(async () => { const g = await page.locator('.hover-glow').boundingBox(); return Math.abs(g.y - pb.y) + Math.abs(g.height - pb.height); }).toBeLessThan(2);
  // Au repos : fondu à droite seulement (il reste des réunions de ce côté)
  expect(await list.evaluate((l) => l.scrollWidth - l.clientWidth)).toBeGreaterThan(300);
  await expect(list).toHaveClass(/\bright\b/);
  await expect(list).not.toHaveClass(/\bleft\b/);
  const lb = await list.boundingBox();
  // La molette (de haut en bas) fait défiler la frise de côté, pas la page
  await page.mouse.move(lb.x + lb.width / 2, lb.y + lb.height / 2);
  await page.mouse.wheel(0, 400);
  await expect.poll(() => list.evaluate((l) => l.scrollLeft)).toBeGreaterThan(300);
  await expect(list).toHaveClass(/\bleft\b/);
  expect(await view.evaluate((v) => v.scrollTop)).toBe(0);
  await list.evaluate((l) => { l.scrollLeft = l.scrollWidth; });
  await expect(list).not.toHaveClass(/\bright\b/);
  // Liste refaite (réunion supprimée, rangée…) : la frise reste où on l'avait laissée
  await list.evaluate((l) => { l.scrollLeft = 500; });
  await page.evaluate(async () => { const { renderHistory } = await import('./js/ui/history.js'); await renderHistory(); });
  expect(await list.evaluate((l) => l.scrollLeft)).toBe(500);
  // Une carte à cheval sur le bord : sa lueur s'arrête au bord de la frise
  const y = await list.evaluate((l) => { const c = l.querySelectorAll('.proj-row')[4], r = c.getBoundingClientRect(); l.scrollLeft += r.left + r.width / 2 - l.getBoundingClientRect().right; return c.getBoundingClientRect().top + 60; });
  await page.mouse.move(lb.x + lb.width - 40, y);
  const glow = page.locator('.hover-glow');
  await expect(glow).toHaveClass(/\bon\b/);
  const shown = await glow.evaluate((g) => g.getBoundingClientRect().right - +(g.style.clipPath.match(/inset\(\S+ ([\d.]+)px/) || [0, 0])[1]);
  expect(shown).toBeLessThanOrEqual(lb.x + lb.width + 1);
  // « Voir les 12 réunions » : retour à la plus récente
  await page.locator('#proj-car .mcar-card.is-center [data-pc-list]').click();
  await expect.poll(() => list.evaluate((l) => l.scrollLeft)).toBe(0);
  // Une carte ouvre sa réunion
  await rows.first().locator('.pr-txt b').click();
  await expect(page.locator('body')).toHaveAttribute('data-page', 'doc');
  // Historique garde sa liste verticale
  await nav(page, 'history');
  const hr = page.locator('#hist-list .proj-row');
  await expect(hr.nth(1)).toBeVisible();
  await expect.poll(() => hr.evaluateAll((rs) => rs[1].getBoundingClientRect().top - rs[0].getBoundingClientRect().top)).toBeGreaterThan(20);
});
