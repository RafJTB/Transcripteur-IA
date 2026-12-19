// Espaces partagés, mise en page « onglets » : liste des espaces, en-tête, onglets Conversation · Réunions · Membres.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { test, expect, boot, nav, pngImage } from './helpers.js';

const MOCK = readFileSync(new URL('./mocks/supabase.js', import.meta.url), 'utf8');
const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const RAF = { id: 'u-raf', email: 'raf@exemple.fr', name: 'Raf' };
const JULIE = { id: 'u-julie', email: 'julie@exemple.fr', name: 'Julie Martin' };
const as = (page, u) => page.addInitScript((u) => sessionStorage.setItem('mock.sb.user', JSON.stringify(u)), u);

/** 1 s de silence en WAV (pour l'audio partagé de la 1re réunion). */
function wavB64() {
  const n = 16000, b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(16000, 24); b.writeUInt32LE(32000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  return b.toString('base64');
}

/** Base de démonstration : un espace de Raf (3 membres, n réunions, 2 messages) et un espace de Julie. */
function seed(nDocs = 3) {
  const t = Date.now();
  const iso = (ms) => new Date(t - ms).toISOString();
  // Réunion la plus récente : aujourd'hui à toute heure (« il y a une heure » tombait hier entre minuit et 1 h)
  const today = Math.min(3600e3, (t - new Date(t).setHours(0, 0, 0, 0)) / 2);
  const docs = Array.from({ length: nDocs }, (_, i) => ({
    id: `d${i}`, space_id: 's1', title: i ? `Réunion de synthèse n°${i}` : 'Point équipe projet Ledona', duration_s: 1500 + i * 60,
    audio_path: i % 2 ? null : `a/${i}.ogg`, audio_bytes: i % 2 ? 0 : 4e6, created_by: i ? 'u-julie' : 'u-raf',
    author_name: i ? 'Julie Martin' : 'Raf', author_email: i ? JULIE.email : RAF.email, created_at: iso(i * 86400e3 + today), doc: { title: 'x', segments: [] },
  }));
  return {
    spaces: [{ id: 's1', name: 'Projet Ledona', owner: 'u-raf', created_at: iso(9e9) }, { id: 's2', name: 'Équipe de Julie', owner: 'u-julie', created_at: iso(8e9) }],
    space_members: [
      { space_id: 's1', email: RAF.email, role: 'owner', created_at: iso(9e9) },
      { space_id: 's1', email: JULIE.email, role: 'member', created_at: iso(8.9e9) },
      { space_id: 's1', email: 'thomas@exemple.fr', role: 'member', created_at: iso(8.8e9) },
      { space_id: 's2', email: JULIE.email, role: 'owner', created_at: iso(8e9) },
      { space_id: 's2', email: RAF.email, role: 'member', created_at: iso(7.9e9) },
    ],
    space_docs: docs,
    space_messages: [
      { id: 'm1', space_id: 's1', author: 'u-julie', author_name: 'Julie Martin', author_email: JULIE.email, body: 'Bonjour à tous', doc_id: null, created_at: iso(7200e3) },
      { id: 'm2', space_id: 's1', author: 'u-raf', author_name: 'Raf', author_email: RAF.email, body: 'Salut Julie', doc_id: null, created_at: iso(3600e3) },
    ],
    files: { 'a/0.ogg': { type: 'audio/wav', b64: wavB64() } },
  };
}

async function open(page, context, { nDocs = 3, user = RAF, theme } = {}) {
  await context.addInitScript(MOCK);
  await context.addInitScript(([db, theme]) => {
    if (!localStorage.getItem('mock.sb.seeded')) { localStorage.setItem('mock.sb.db', JSON.stringify(db)); localStorage.setItem('mock.sb.seeded', '1'); }
    localStorage.setItem('transcripteur.spaces.current', 's1');
    if (theme) localStorage.setItem('transcripteur.theme', theme);
  }, [seed(nDocs), theme || '']);
  await as(page, user);
  await boot(page);
  await nav(page, 'spaces');
  await expect(page.locator('#spc-name')).toHaveText('Projet Ledona');
  await expect(page.locator('.cm')).toHaveCount(2);
}

test('onglets : Conversation par défaut, compteurs, flèches du clavier, réunion ouverte au clavier', async ({ page, context }) => {
  await open(page, context);
  const tab = (k) => page.locator(`[data-stab="${k}"]`);
  await expect(tab('chat')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#spc-pane-chat')).toBeVisible();
  await expect(page.locator('#spc-pane-docs')).toBeHidden();
  await expect(page.locator('#spc-n-docs')).toHaveText('3');
  await expect(page.locator('#spc-n-members')).toHaveText('3');
  // Chaque membre de l'espace a sa propre couleur d'avatar
  const bgs = await page.locator('.spc-stack i:not(.more)').evaluateAll((els) => els.map((e) => getComputedStyle(e).backgroundColor));
  expect(bgs).toHaveLength(3);
  expect(new Set(bgs).size).toBe(3);
  // Un seul onglet dans l'ordre de tabulation ; les flèches passent d'un onglet à l'autre
  await expect(tab('docs')).toHaveAttribute('tabindex', '-1');
  await tab('chat').focus();
  await page.keyboard.press('ArrowRight');
  await expect(tab('docs')).toBeFocused();
  await expect(tab('docs')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#spc-pane-docs')).toBeVisible();
  await expect(page.locator('#spc-pane-chat')).toBeHidden();
  await page.keyboard.press('End');
  await expect(tab('members')).toBeFocused();
  await page.keyboard.press('ArrowRight'); // retour au début
  await expect(tab('chat')).toBeFocused();
  // Réunions : lignes compactes
  await tab('docs').click();
  await expect(page.locator('.spc-doc')).toHaveCount(3);
  await expect(page.locator('.spc-doc').first()).toContainText('toi · aujourd’hui');
  await expect(page.locator('.spc-doc').first().locator('.au')).toHaveText('audio');
  await page.locator('.spc-doc').nth(1).focus(); // réunion sans audio : rien à télécharger
  await page.keyboard.press('Enter');
  await expect.poll(() => page.evaluate(() => window.__app.state.doc?.fromSpace?.name)).toBe('Projet Ledona');
  // Réunion partagée : ouverte, mais pas copiée dans « Mes projets »
  const id = await page.evaluate(() => window.__app.state.doc.id);
  expect(await page.evaluate(async () => (await window.__app.History.list()).filter((d) => d.fromSpace).length)).toBe(0);
  expect(await page.evaluate((i) => window.__app.History.get(i).then((d) => !!d), id)).toBe(true); // gardée le temps de la session
  await page.locator('[data-nav="projects"]').first().click();
  await expect(page.locator('.proj-row')).toHaveCount(await page.evaluate(async () => (await window.__app.History.list()).length));
  await expect(page.locator('.proj-row .pr-chip.shared')).toHaveCount(0);

  // Réunion avec audio : on peut la réécouter, mais rien n'est écrit sur ce PC
  await nav(page, 'spaces');
  await page.locator('[data-stab="docs"]').click();
  await page.locator('.spc-doc').first().click();
  await expect.poll(() => page.evaluate(() => window.__app.state.audio?.audioId || '')).toMatch(/^sp-aud-/);
  const kept = await page.evaluate(() => new Promise((ok) => {
    const r = indexedDB.open('transcripteur');
    r.onsuccess = () => {
      const t = r.result.transaction(['transcriptions', 'audios']);
      const a = t.objectStore('transcriptions').getAllKeys(), b = t.objectStore('audios').getAllKeys();
      t.oncomplete = () => ok([...a.result, ...b.result].filter((k) => String(k).startsWith('sp-')));
    };
  }));
  expect(kept).toEqual([]);
});

test('changer d’espace revient sur la conversation ; membre : pas d’invitation ni de retrait', async ({ page, context }) => {
  await open(page, context);
  await page.locator('[data-stab="members"]').click();
  await expect(page.locator('.spc-member')).toHaveCount(3);
  await expect(page.locator('.spc-member').nth(1)).toContainText('Julie Martin'); // nom repris de ses messages
  await expect(page.locator('#spc-invite')).toBeVisible();
  await page.locator('.spc-item', { hasText: 'Équipe de Julie' }).click();
  await expect(page.locator('#spc-name')).toHaveText('Équipe de Julie');
  await expect(page.locator('[data-stab="chat"]')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#spc-head')).toContainText('Tu es membre');
  await page.locator('[data-stab="members"]').click();
  await expect(page.locator('#spc-invite')).toHaveCount(0);
  await expect(page.locator('[data-remove]')).toHaveCount(0);
  await expect(page.locator('[data-spc="invite"]')).toHaveCount(0); // les avatars ouvrent seulement la liste
  await page.locator('[data-spc="members"]').click();
  await expect(page.locator('[data-stab="members"]')).toBeFocused();
});

test('menu « ⋯ » : actions selon le rôle, Échap referme, déconnexion des espaces', async ({ page, context }) => {
  await open(page, context);
  const menu = page.locator('#spc-pop');
  await page.locator('[data-spc="menu"]').click();
  await expect(menu).toBeVisible();
  await expect(menu.locator('[role="menuitem"]')).toHaveText(['Renommer l’espace', 'Ajouter une photo', 'Supprimer l’espace', 'Se déconnecter des espaces']);
  await expect(menu).toContainText(RAF.email);
  await expect(menu.locator('[role="menuitem"]').first()).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(menu.locator('[role="menuitem"]').nth(1)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(page.locator('[data-spc="menu"]')).toBeFocused();
  // Renommer depuis le menu
  await page.locator('[data-spc="menu"]').click();
  await menu.locator('[data-spc="rename"]').click();
  await page.locator('.modal input.text-input').fill('Projet Ledona — lot 2');
  await page.locator('.modal [data-ok]').click();
  await expect(page.locator('#spc-name')).toHaveText('Projet Ledona — lot 2');
  // Espace dont on est membre : « Quitter »
  await page.locator('.spc-item', { hasText: 'Équipe de Julie' }).click();
  await expect(page.locator('#spc-name')).toHaveText('Équipe de Julie');
  await page.locator('[data-spc="menu"]').click();
  await expect(menu.locator('[role="menuitem"]')).toHaveText(['Quitter l’espace', 'Se déconnecter des espaces']);
  // Clic ailleurs : referme
  await page.locator('#spc-name').click();
  await expect(menu).toHaveCount(0);
  // Se déconnecter des espaces
  await page.locator('[data-spc="menu"]').click();
  await menu.locator('[data-spc="signout"]').click();
  await expect(page.locator('#spc-login')).toBeVisible();
  await expect(page.locator('#spc-main')).toBeHidden();
});

test('non-lus : pastille sur l’onglet Conversation quand on regarde les réunions, lus en y revenant', async ({ page, context }) => {
  await open(page, context);
  await page.locator('[data-stab="docs"]').click();
  const julie = await context.newPage();
  await as(julie, JULIE);
  await boot(julie);
  await nav(julie, 'spaces');
  await expect(julie.locator('.cm')).toHaveCount(2);
  await julie.locator('#chat-text').fill('Tu as vu la réunion ?');
  await julie.locator('#chat-text').press('Enter');
  const badge = page.locator('#spc-tab-unread');
  await expect(badge).toBeVisible();
  await expect(badge).toHaveText('1');
  await expect(page.locator('[data-nav="spaces"].has-unread').first()).toHaveAttribute('data-unread', '1');
  await page.locator('[data-stab="chat"]').click();
  await expect(badge).toBeHidden();
  await expect(page.locator('[data-nav="spaces"].has-unread')).toHaveCount(0);
  await expect(page.locator('.cm:not(.mine)').last()).toContainText('Tu as vu la réunion ?');
  await expect.poll(() => page.evaluate(() => { const b = document.querySelector('#chat-msgs'); return b.scrollHeight - b.scrollTop - b.clientHeight; })).toBeLessThan(4);
});

test('aucun espace : une seule invitation à créer, sans liste vide à côté', async ({ page, context }) => {
  await context.addInitScript(MOCK);
  await as(page, RAF);
  await boot(page);
  await page.evaluate(() => localStorage.removeItem('mock.sb.db'));
  await nav(page, 'spaces');
  await expect(page.locator('#spc-none')).toContainText('Crée ton premier espace');
  await expect(page.locator('#spc-none')).toContainText(RAF.email);
  await expect(page.locator('.spc-side')).toBeHidden();
  await expect(page.locator('#spc-bar')).toBeHidden();
  await expect(page.locator('button:visible', { hasText: /Nouvel espace/ })).toHaveCount(1);
});

test('1486×850 : la carte tient dans la hauteur, la page ne défile pas, la liste des réunions défile seule', async ({ page, context }) => {
  await page.setViewportSize({ width: 1486, height: 850 });
  await open(page, context, { nDocs: 14 });
  await page.locator('[data-stab="docs"]').click();
  const m = await page.evaluate(() => {
    const v = document.querySelector('.view-page[data-page="spaces"]');
    const card = document.querySelector('#spc-content').getBoundingClientRect();
    const pane = document.querySelector('#spc-pane-docs');
    const bar = document.querySelector('#spc-bar');
    return { over: v.scrollHeight - v.clientHeight, cardBottom: card.bottom, vh: innerHeight, paneScroll: pane.scrollHeight > pane.clientHeight, barOver: bar.scrollWidth - bar.clientWidth };
  });
  expect(m.over).toBeLessThanOrEqual(1);
  expect(m.cardBottom).toBeLessThanOrEqual(m.vh);
  expect(m.paneScroll).toBe(true);
  expect(m.barOver).toBeLessThanOrEqual(0);
  // L'en-tête ne coupe ni le nom ni « Inviter »
  const head = await page.evaluate(() => { const h = document.querySelector('#spc-name'); return h.scrollWidth - h.clientWidth; });
  expect(head).toBeLessThanOrEqual(0);
  await expect(page.locator('[data-spc="invite"]')).toContainText('Inviter');
  await expect(page.locator('[data-spc="share"]')).toHaveText('Partager');
});

// Pendant l'arrivée, les blocs montent : le bloc du bas ne doit pas dépasser de la page, sinon une barre de
// défilement apparaît ~0,2 s puis disparaît (et la carte se décale de 10 px sur Windows). On mesure dès la 1re image.
for (const [w, h] of [[1486, 850], [390, 800]]) {
  test(`${w}×${h} : arrivée sur chaque page sans barre de défilement qui clignote`, async ({ page, context }) => {
    await page.setViewportSize({ width: w, height: h });
    await open(page, context, { nDocs: 14 });
    const flashes = [];
    for (const name of ['spaces', 'home', 'projects', 'settings', 'actions', 'analytics', 'calendar', 'models', 'custom', 'help']) {
      await nav(page, name === 'home' ? 'help' : 'home');
      await page.waitForTimeout(650);
      const m = await page.evaluate((n) => new Promise((ok) => {
        document.querySelector(`[data-nav="${n}"]`).click();
        const t0 = performance.now(); let during = 0;
        const tick = () => {
          const v = document.querySelector('.view.active');
          const over = v.scrollHeight - v.clientHeight;
          if (performance.now() - t0 < 650) { during = Math.max(during, over); requestAnimationFrame(tick); }
          else ok({ during, rest: over, scrolls: /auto|scroll/.test(getComputedStyle(v).overflowY) });
        };
        requestAnimationFrame(tick);
      }), name);
      if (m.scrolls && m.rest <= 1 && m.during > 1) flashes.push(`${name} : déborde de ${m.during} px pendant l'arrivée`);
    }
    expect(flashes).toEqual([]);
  });
}

for (const w of [390, 360]) {
  test(`téléphone ${w} px : onglets entiers, « Partager » à côté du menu, rien ne déborde`, async ({ page, context }) => {
    await page.setViewportSize({ width: w, height: 800 });
    await open(page, context);
    const m = await page.evaluate(() => {
      const tabs = document.querySelector('.spc-tabs');
      const share = document.querySelector('[data-spc="share"]').getBoundingClientRect();
      const more = document.querySelector('[data-spc="menu"]').getBoundingClientRect();
      const card = document.querySelector('#spc-content').getBoundingClientRect();
      return { tabsOver: tabs.scrollWidth - tabs.clientWidth, pageOver: document.documentElement.scrollWidth - innerWidth, sameRow: Math.abs(share.top + share.height / 2 - (more.top + more.height / 2)) < 1.5, inCard: share.right <= card.right && share.left > more.right - 1 };
    });
    expect(m.tabsOver).toBeLessThanOrEqual(0);
    expect(m.pageOver).toBeLessThanOrEqual(0);
    expect(m.sameRow).toBe(true);
    expect(m.inCard).toBe(true);
    await expect(page.locator('[data-spc="share"]')).toHaveAccessibleName('Partager');
  });
}

test.describe('accessibilité', () => {
  test.use({ bypassCSP: true });
  for (const theme of ['dark', 'light']) {
    test(`espaces, les trois onglets et le menu : aucune violation WCAG (thème ${theme === 'dark' ? 'sombre' : 'clair'})`, async ({ page, context }) => {
      await page.setViewportSize({ width: 1486, height: 850 });
      await open(page, context, { theme });
      await page.addStyleTag({ content: '.view.active, .view.active > * { animation: none !important; } .hover-glow { display: none !important; }' });
      await page.evaluate((s) => { if (!window.axe) (0, eval)(s); }, AXE);
      const found = [];
      for (const k of ['chat', 'docs', 'members', 'menu']) {
        if (k === 'menu') await page.locator('[data-spc="menu"]').click();
        else await page.locator(`[data-stab="${k}"]`).click();
        await page.mouse.move(1485, 849);
        await page.waitForTimeout(300);
        await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))));
        const v = await page.evaluate(async () => (await window.axe.run(document.querySelector('.view-page[data-page="spaces"]').closest('body'), { runOnly: ['wcag2a', 'wcag2aa', 'best-practice'], resultTypes: ['violations'] }))
          .violations.map((x) => `${x.id} (${x.nodes.length}) : ${x.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`));
        found.push(...v.map((x) => `${k} → ${x}`));
      }
      expect(found).toEqual([]);
    });
  }
});

test('photo de l’espace : la propriétaire l’ajoute (logo ou menu), un membre la voit sans pouvoir la changer', async ({ page, context }) => {
  await open(page, context);
  const img = await pngImage(page);
  const logo = page.locator('#spc-head .spc-logo-btn');
  await expect(logo).toHaveAttribute('aria-label', 'Ajouter une photo à l’espace');
  const chooser = page.waitForEvent('filechooser');
  await logo.click();
  await (await chooser).setFiles(img);
  await expect(page.locator('#spc-head .spc-ico.has-photo img.logo-photo')).toBeVisible();
  await expect(page.locator('.toast')).toContainText('Photo ajoutée');
  await expect(page.locator('.spc-item.active .spc-ico img.logo-photo')).toBeVisible();
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('mock.sb.db')).spaces.find((s) => s.id === 's1').photo);
  expect(saved).toMatch(/^data:image\/(webp|jpeg);base64,/);

  // Julie (membre) : voit la photo, pas de bouton pour la changer
  const j = await context.newPage();
  await as(j, JULIE);
  await boot(j);
  await nav(j, 'spaces');
  await expect(j.locator('#spc-head .spc-ico img.logo-photo')).toBeVisible();
  await expect(j.locator('#spc-head .spc-logo-btn')).toHaveCount(0);
  await j.locator('[data-spc="menu"]').click();
  await expect(j.locator('#spc-pop [data-spc="photo"]')).toHaveCount(0);

  // Retirer depuis le menu « ⋯ »
  await page.locator('[data-spc="menu"]').click();
  await expect(page.locator('#spc-pop [data-spc="photo"]')).toHaveText('Changer la photo');
  await page.locator('#spc-pop [data-spc="nophoto"]').click();
  await expect(page.locator('#spc-head .spc-ico img')).toHaveCount(0);
  await expect(page.locator('#spc-head .spc-ico')).toHaveText('PL');
});

test('photo de l’espace : base pas encore mise à jour → les espaces s’affichent, message clair à l’ajout', async ({ page, context }) => {
  await context.addInitScript(() => { window.__mockNoPhotoColumn = true; });
  await open(page, context);
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#spc-head .spc-logo-btn').click();
  await (await chooser).setFiles(await pngImage(page));
  await expect(page.locator('.toast')).toContainText('supabase/schema.sql');
  await expect(page.locator('#spc-head .spc-ico img')).toHaveCount(0);
});

test('photo de l’espace : le serveur refuse sans erreur → message, la photo n’est pas affichée', async ({ page, context }) => {
  await context.addInitScript(() => { window.__mockRefuseSpaceUpdate = true; });
  await open(page, context);
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#spc-head .spc-logo-btn').click();
  await (await chooser).setFiles(await pngImage(page));
  await expect(page.locator('.toast')).toContainText('Seule la personne qui a créé l’espace');
  await expect(page.locator('#spc-head .spc-ico img')).toHaveCount(0);
});
