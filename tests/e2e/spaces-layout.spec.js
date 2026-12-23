// Espaces partagés, table ronde : les membres autour de la table, leurs réunions et la conversation dessous.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { test, expect, boot, holdTable, nav, pngImage } from './helpers.js';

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

const seat = (page, id) => page.locator(`[data-seat="${id}"]`);
async function pick(page, id) { await holdTable(page); await seat(page, id).locator('.rt-av').click(); }
/** Clic au centre de la table : tout le monde. */
async function everyone(page) { await holdTable(page); await page.locator('.rt-core .rt-ico').click(); }
const settled = (page) => expect(page.locator('#spc-table')).not.toHaveClass(/moving/);
/** Qui est assis devant : la place la plus basse à l'écran. */
const inFront = (page) => page.locator('.rt-seat').evaluateAll((els) => els.map((e) => ({ id: e.dataset.seat, y: e.getBoundingClientRect().top })).sort((a, b) => b.y - a.y)[0].id);

/** Images demandées par la table en 400 ms. */
const frames = (page) => page.evaluate(() => new Promise((ok) => {
  let n = 0;
  const mo = new MutationObserver(() => { n += 1; });
  mo.observe(document.querySelector('.rt-seat'), { attributes: true });
  setTimeout(() => { mo.disconnect(); ok(n); }, 400);
}));

test('table ronde : une place par membre, choisir quelqu’un le fait venir devant avec ses réunions et ses messages', async ({ page, context }) => {
  await open(page, context);
  await expect(page.locator('.rt-seat b')).toHaveText(['Toi', 'Julie', 'Thomas', 'Inviter']);
  await expect(page.locator('.rt-core')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#spc-head')).toContainText('3 membres · 3 réunions');
  await expect(page.locator('.spc-doc')).toHaveCount(3);
  // Chaque membre a sa propre couleur
  const bgs = await page.locator('.rt-seat:not(.add) .rt-av').evaluateAll((els) => els.map((e) => getComputedStyle(e).backgroundColor));
  expect(new Set(bgs).size).toBe(3);
  // Au départ, la dernière personne à avoir écrit est devant
  await settled(page);
  expect(await inFront(page)).toBe(RAF.email);

  await pick(page, JULIE.email);
  await expect(seat(page, JULIE.email)).toHaveAttribute('aria-pressed', 'true');
  await settled(page);
  expect(await inFront(page)).toBe(JULIE.email);
  await expect(page.locator('#spc-who')).toContainText('Julie Martin');
  await expect(page.locator('#spc-who')).toContainText(JULIE.email);
  await expect(page.locator('.spc-doc')).toHaveCount(2);
  await expect(page.locator('.cm')).toHaveCount(1);
  await expect(page.locator('.cm')).toContainText('Bonjour à tous');
  // Quelqu'un qui n'a rien partagé ni écrit
  await pick(page, 'thomas@exemple.fr');
  await expect(page.locator('#spc-docs')).toContainText('n’a pas encore partagé');
  await expect(page.locator('#chat-msgs')).toContainText('Aucun message récent de thomas');
  // Le centre : tout le monde ; un second clic sur une personne aussi
  await everyone(page);
  await expect(page.locator('.cm')).toHaveCount(2);
  await expect(page.locator('.spc-doc')).toHaveCount(3);
  await settled(page);
  await pick(page, JULIE.email);
  await settled(page);
  await pick(page, JULIE.email);
  await expect(page.locator('.rt-core')).toHaveAttribute('aria-pressed', 'true');
  // Répondre depuis les messages d'une personne : on revient à la conversation entière
  await settled(page);
  await pick(page, JULIE.email);
  await page.locator('#chat-text').fill('Bien reçu');
  await page.locator('#chat-text').press('Enter');
  await expect(page.locator('.cm')).toHaveCount(3);
  await expect(page.locator('.rt-core')).toHaveAttribute('aria-pressed', 'true');
});

test('table ronde : au clavier et en la faisant glisser ; rien ne tourne quand quelqu’un est choisi', async ({ page, context }) => {
  await open(page, context);
  await settled(page);
  await seat(page, RAF.email).focus();
  await page.keyboard.press('ArrowLeft'); // place de gauche
  await expect(seat(page, JULIE.email)).toBeFocused();
  await expect(seat(page, JULIE.email)).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('ArrowRight');
  await expect(seat(page, RAF.email)).toHaveAttribute('aria-pressed', 'true');
  await settled(page);
  // Glisser : un quart de table vers la droite amène la place de gauche devant
  const box = await page.locator('#spc-table').boundingBox();
  const x = box.x + box.width * 0.3, y = box.y + box.height * 0.5;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 20, y);
  await page.mouse.move(x + 20 + box.width / 2, y, { steps: 5 });
  await page.mouse.up();
  await expect(seat(page, JULIE.email)).toHaveAttribute('aria-pressed', 'true');
  await settled(page);
  expect(await inFront(page)).toBe(JULIE.email);
  // Un petit glisser qui revient sur la même personne la garde choisie
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 20, y);
  await page.mouse.move(x + 40, y, { steps: 3 });
  await page.mouse.up();
  await settled(page);
  await expect(seat(page, JULIE.email)).toHaveAttribute('aria-pressed', 'true');
  // « Inviter » ne s'ouvre jamais en glissant, même amené devant
  await seat(page, RAF.email).press('Enter');
  await settled(page);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 20, y);
  await page.mouse.move(x + 20 + box.width / 2, y, { steps: 5 });
  await page.mouse.up();
  await settled(page);
  await expect(page.locator('#spc-invite')).toHaveCount(0);
  // Quelqu'un est choisi : plus aucune image demandée par la table
  expect(await frames(page)).toBe(0);
});

test('la table tourne toute seule, doucement ; elle s’arrête à la souris, au clavier, sur une personne et hors de l’écran', async ({ page, context }) => {
  await open(page, context);
  const table = page.locator('#spc-table');
  await page.mouse.move(2, 2);
  await expect(table).toHaveClass(/spin/);
  // Tour complet en une cinquantaine de secondes : ça bouge, mais lentement
  const at = () => seat(page, JULIE.email).evaluate((e) => { const m = new DOMMatrixReadOnly(getComputedStyle(e).transform); return [m.m41, m.m42]; });
  await page.waitForTimeout(600);
  const [a, t0] = [await at(), Date.now()];
  await page.waitForTimeout(1500);
  const b = await at();
  const speed = Math.hypot(b[0] - a[0], b[1] - a[1]) / ((Date.now() - t0) / 1000);
  expect(speed).toBeGreaterThan(1); // (sur une machine très chargée, elle peut prendre du retard)
  expect(speed).toBeLessThan(80);
  // Souris dessus : elle s'arrête ; souris partie : elle repart
  await holdTable(page);
  expect(await frames(page)).toBe(0);
  await page.mouse.move(2, 2);
  await expect(table).toHaveClass(/spin/);
  // Au clavier : elle attend
  await page.keyboard.press('Tab');
  await seat(page, RAF.email).focus();
  await expect(table).not.toHaveClass(/spin/);
  await page.evaluate(() => document.activeElement.blur());
  await expect(table).toHaveClass(/spin/);
  // Quelqu'un de choisi reste devant ; revenir à tout le monde la relance
  await pick(page, JULIE.email);
  await page.mouse.move(2, 2);
  await settled(page);
  expect(await inFront(page)).toBe(JULIE.email);
  expect(await frames(page)).toBe(0);
  await everyone(page);
  await page.mouse.move(2, 2);
  await expect(table).toHaveClass(/spin/);
  // À plat, puis sur une autre page : plus rien ne tourne
  await page.locator('#chat-big').click();
  await settled(page);
  await expect(table).not.toHaveClass(/spin/);
  await page.locator('#chat-big').click();
  await page.mouse.move(2, 2);
  await expect(table).toHaveClass(/spin/);
  await nav(page, 'home');
  await page.waitForTimeout(700);
  expect(await frames(page)).toBe(0);
  await nav(page, 'spaces');
  await page.mouse.move(2, 2);
  await expect(table).toHaveClass(/spin/);
});

test('la table tourne sans trembler : trajet joué par la carte graphique, et rien ne saute quand elle s’arrête', async ({ page, context }) => {
  await open(page, context);
  await page.mouse.move(2, 2);
  const rides = () => page.evaluate(() => document.getAnimations().filter((a) => a.id === 'rt-spin').length);
  await expect.poll(rides).toBe((await page.locator('#spc-table .rt-seat').count()) * 3); // la place, l'avatar, le prénom
  // Seules des propriétés jouées par la carte graphique sont animées
  const props = await page.evaluate(() => [...new Set(document.getAnimations().filter((a) => a.id === 'rt-spin').flatMap((a) => a.effect.getKeyframes().flatMap((k) => Object.keys(k))))]);
  expect(props.filter((k) => !['offset', 'computedOffset', 'easing', 'composite'].includes(k)).sort()).toEqual(['opacity', 'scale', 'transform']);
  // La page ne calcule plus chaque image : seulement qui passe devant qui, 4 fois par seconde (image par image : 24 en 0,4 s)
  expect(await frames(page)).toBeLessThanOrEqual(3);
  // À l'arrêt, chacun reste où il était : même place, même taille, même hauteur de prénom (mesuré dans la même image)
  const jump = await page.evaluate(() => {
    const t = document.querySelector('#spc-table');
    const at = () => [...t.querySelectorAll('.rt-seat, .rt-seat .rt-av, .rt-seat b')].map((e) => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width]; });
    const before = at();
    t.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
    const after = at();
    return Math.max(...before.flatMap((b, i) => b.map((v, j) => Math.abs(v - after[i][j]))));
  });
  expect(jump).toBeLessThan(0.3);
  expect(await rides()).toBe(0);
});

for (const [w, h] of [[1366, 768], [1280, 720]]) {
  test(`${w}×${h} : pendant tout un tour, aucun prénom ne passe sur la ligne du dessous`, async ({ page, context }) => {
    await page.setViewportSize({ width: w, height: h });
    await open(page, context);
    await page.mouse.move(2, 2);
    await expect.poll(() => page.evaluate(() => document.getAnimations().filter((a) => a.id === 'rt-spin').length)).toBeGreaterThan(0);
    const hits = await page.evaluate(() => {
      const anims = document.getAnimations().filter((a) => a.id === 'rt-spin');
      const from = anims.map((a) => a.currentTime);
      anims.forEach((a) => a.pause());
      const line = [...document.querySelectorAll('#spc-who > *, #spc-who button')].filter((e) => !e.matches('.spc-who-r') && e.offsetParent);
      const out = new Set();
      for (let k = 0; k < 96; k += 1) { // un tour de 48 s, par pas d'une demi-seconde
        anims.forEach((a, i) => { a.currentTime = from[i] + k * 500; });
        const boxes = line.map((e) => e.getBoundingClientRect());
        for (const e of document.querySelectorAll('.rt-seat b, .rt-av')) {
          if (e.matches('b') && getComputedStyle(e).opacity < 0.1) continue;
          const r = e.getBoundingClientRect();
          if (boxes.some((b) => r.left < b.right && r.right > b.left && r.top < b.bottom - 1 && r.bottom > b.top + 1)) out.add(e.textContent);
        }
      }
      return { lines: line.length, names: [...out] };
    });
    expect(hits.lines).toBeGreaterThan(0);
    expect(hits.names).toEqual([]);
  });
}

test('le contenu de l’espace ne peut pas glisser sur le côté : le halo qui dépasse ne rend pas le bloc défilable', async ({ page, context }) => {
  await open(page, context);
  const slid = await page.locator('#spc-content').evaluate((c) => { c.scrollLeft = 60; c.scrollTop = 60; return [c.scrollLeft, c.scrollTop]; });
  expect(slid).toEqual([0, 0]);
});

test('la lueur de la table suit la couleur d’accent choisie, pas celle de l’espace', async ({ page, context }) => {
  await page.addInitScript(() => localStorage.setItem('transcripteur.perso', JSON.stringify({ accent: '#0891b2' })));
  await open(page, context);
  const m = await page.evaluate(() => {
    const css = (q, p, el) => getComputedStyle(document.querySelector(q), el)[p];
    const root = getComputedStyle(document.documentElement).getPropertyValue('--sel-a').trim().split(/[ ,]+/).join(', ');
    return { accent: root, disc: css('.rt-disc', 'backgroundImage'), edge: css('.rt-disc', 'boxShadow'), core: css('.rt-core .rt-ico', 'boxShadow'), card: css('#spc-content', 'backgroundImage', '::before') };
  });
  for (const k of ['disc', 'edge', 'core', 'card']) expect(m[k], k).toContain(m.accent);
});

test('la table ne tourne pas si le système demande moins d’animations', async ({ page, context }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page, context);
  await page.mouse.move(2, 2);
  await page.waitForTimeout(500);
  await expect(page.locator('#spc-table')).not.toHaveClass(/spin/);
  expect(await frames(page)).toBe(0);
  expect(await inFront(page)).toBe(RAF.email);
});

test('photos Google des membres : à la table et dans la conversation ; initiales sans photo, lien refusé ou base pas à jour', async ({ page, context }) => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPj/HwAEAQH/7yMK/gAAAABJRU5ErkJggg==', 'base64');
  const asked = [];
  await page.route(/googleusercontent\.com|pirate\.example/, (r) => { asked.push(r.request().url()); return r.request().url().includes('cassee') ? r.abort() : r.fulfill({ status: 200, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: png }); });
  // Base pas encore mise à jour : ma photo quand même, les initiales des autres
  await open(page, context, { user: { ...RAF, picture: 'https://lh3.googleusercontent.com/a/raf=s96-c' } });
  await expect(seat(page, RAF.email).locator('img.av-face')).toHaveAttribute('src', 'https://lh3.googleusercontent.com/a/raf=s192-c');
  await expect(seat(page, JULIE.email).locator('.rt-av')).toHaveText('JM');
  // Base à jour : celle de Julie aussi ; un lien qui ne vient pas de Google n'est jamais demandé
  const photos = (p) => page.evaluate((p) => { const d = JSON.parse(localStorage.getItem('mock.sb.db')); d.photos = p; localStorage.setItem('mock.sb.db', JSON.stringify(d)); }, p);
  await photos({ [JULIE.email]: 'https://lh3.googleusercontent.com/a/julie=s96-c', 'thomas@exemple.fr': 'https://pirate.example/.googleusercontent.com/x' });
  await nav(page, 'home');
  await nav(page, 'spaces');
  await expect(seat(page, JULIE.email).locator('img.av-face')).toHaveAttribute('src', 'https://lh3.googleusercontent.com/a/julie=s192-c');
  await expect(page.locator('.cm:not(.mine) .cm-av img.av-face')).toHaveCount(1);
  await expect(seat(page, 'thomas@exemple.fr').locator('img')).toHaveCount(0);
  await expect(seat(page, 'thomas@exemple.fr').locator('.rt-av')).toHaveText('T');
  expect(asked.some((u) => u.includes('pirate'))).toBe(false);
  // La photo remplit le rond
  const [im, av] = await seat(page, JULIE.email).locator('.rt-av').evaluate((e) => [e.querySelector('img').getBoundingClientRect().width, e.getBoundingClientRect().width]);
  expect(Math.abs(im - av)).toBeLessThan(1);
  // Photo introuvable : les initiales, à la même place
  await photos({ [JULIE.email]: 'https://lh3.googleusercontent.com/a/cassee=s96-c' });
  await nav(page, 'home');
  await nav(page, 'spaces');
  await expect(seat(page, JULIE.email).locator('span.av-face')).toHaveText('JM');
});

test('réunions : écoute sur place, ouverture au clavier, rien n’est copié ni écrit sur ce PC', async ({ page, context }) => {
  await open(page, context);
  const first = page.locator('.spc-doc').first();
  await expect(first).toContainText('toi · aujourd’hui · 25 min');
  await expect(page.locator('.spc-doc').nth(1)).toContainText('texte seul');
  await expect(page.locator('.spc-doc').nth(1).locator('[data-play]')).toHaveCount(0);
  // Écouter sans ouvrir : l'audio est téléchargé au clic, la page ne change pas
  await page.evaluate(() => { window.__plays = 0; const p = HTMLMediaElement.prototype.play; HTMLMediaElement.prototype.play = function () { window.__plays += 1; this.loop = true; return p.call(this); }; });
  const play = first.locator('[data-play]');
  await expect(play).toHaveAttribute('aria-label', 'Écouter « Point équipe projet Ledona »');
  await play.click();
  await expect(play).toHaveAttribute('aria-label', 'Mettre en pause « Point équipe projet Ledona »');
  await expect(first).toHaveClass(/listening/);
  expect(await page.evaluate(() => [window.__plays, window.__app.state.page])).toEqual([1, 'spaces']);
  await play.click();
  await expect(play).toHaveAttribute('aria-label', /^Écouter/);
  // Quitter la page arrête l'écoute
  await play.click();
  await expect(play).toHaveClass(/playing/);
  await nav(page, 'home');
  await nav(page, 'spaces');
  await expect(page.locator('.spc-doc.listening')).toHaveCount(0);

  await expect(page.locator('.cm')).toHaveCount(2);
  await page.locator('.spc-open').nth(1).focus(); // réunion sans audio : rien à télécharger
  await page.keyboard.press('Enter');
  await expect.poll(() => page.evaluate(() => window.__app.state.doc?.fromSpace?.name)).toBe('Projet Ledona');
  // Réunion partagée : ouverte, mais pas copiée dans « Mes projets »
  const id = await page.evaluate(() => window.__app.state.doc.id);
  expect(await page.evaluate(async () => (await window.__app.History.list()).filter((d) => d.fromSpace).length)).toBe(0);
  expect(await page.evaluate((i) => window.__app.History.get(i).then((d) => !!d), id)).toBe(true); // gardée le temps de la session
  await page.locator('[data-nav="projects"]').first().click();
  await expect(page.locator('.proj-row')).toHaveCount(await page.evaluate(async () => (await window.__app.History.list()).length));

  // Réunion avec audio : on peut la réécouter, mais rien n'est écrit sur ce PC
  await nav(page, 'spaces');
  await page.locator('.spc-open').first().click();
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

test('table à plat : conversation agrandie, ou toutes les réunions ; le choix d’une personne reste possible', async ({ page, context }) => {
  await open(page, context);
  const table = page.locator('#spc-table');
  const h = () => page.locator('#chat-msgs').evaluate((e) => e.clientHeight);
  const before = await h();
  const big = page.locator('#chat-big');
  await big.click();
  await expect(big).toHaveAttribute('aria-pressed', 'true');
  await expect(table).toHaveClass(/flat/);
  await expect(page.locator('#spc-docs')).toBeHidden();
  expect(await h()).toBeGreaterThan(before + 100);
  // Les places se rangent sur une ligne
  await settled(page);
  const tops = await page.locator('.rt-seat').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
  expect(new Set(tops).size).toBe(1);
  await pick(page, JULIE.email);
  await expect(page.locator('.cm')).toHaveCount(1);
  await big.click();
  await expect(table).not.toHaveClass(/flat/);
  await page.locator('#spc-who [data-spc="everyone"]').click();
  await expect(page.locator('.rt-core')).toBeFocused();

  await page.locator('#spc-who [data-spc="docs"]').click();
  await expect(page.locator('#chat-text')).toBeHidden();
  await expect(page.locator('#spc-who [data-spc="table"]')).toBeFocused();
  await expect(page.locator('.spc-doc')).toHaveCount(3);
  // « Inviter » ramène à la table, avec le formulaire
  await pick(page, '+');
  await expect(table).not.toHaveClass(/flat/);
  await expect(page.locator('#spc-email')).toBeFocused();
  // Une relecture de l'espace (retour sur la page) n'efface pas l'adresse en cours de saisie
  await page.locator('#spc-email').fill('nou');
  await nav(page, 'home');
  await nav(page, 'spaces');
  await expect(page.locator('.cm')).toHaveCount(2);
  await expect(page.locator('#spc-email')).toHaveValue('nou');
});

test('retirer quelqu’un, changer d’espace ; membre : pas d’invitation ni de retrait', async ({ page, context }) => {
  await open(page, context);
  await pick(page, 'thomas@exemple.fr');
  await page.locator('#spc-who [data-remove]').click();
  await expect(page.locator('#modal-text')).toContainText('thomas@exemple.fr');
  await page.locator('#modal-ok').click();
  await expect(page.locator('.rt-seat')).toHaveCount(3);
  await expect(page.locator('.rt-core')).toHaveAttribute('aria-pressed', 'true');

  await page.getByRole('button', { name: 'Ouvrir l’espace Équipe de Julie' }).click();
  await expect(page.locator('#spc-name')).toHaveText('Équipe de Julie');
  await expect(page.locator('.spc-item')).toHaveAttribute('title', 'Projet Ledona'); // l'espace ouvert quitte les raccourcis
  await expect(page.locator('.rt-seat')).toHaveCount(2);
  await expect(seat(page, '+')).toHaveCount(0);
  await pick(page, JULIE.email);
  await expect(page.locator('#spc-who')).toContainText('Propriétaire');
  await expect(page.locator('[data-remove]')).toHaveCount(0);
});

test('menu « ⋯ » : actions selon le rôle, Échap referme, déconnexion des espaces', async ({ page, context }) => {
  await open(page, context);
  const menu = page.locator('#spc-pop');
  await page.locator('[data-spc="menu"]').click();
  await expect(page.locator('#spc-pop')).toHaveCSS('position', 'fixed'); // vrai menu flottant, avec son fond
  await expect(page.locator('#spc-pop')).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(menu).toBeVisible();
  await expect(menu.locator('[role="menuitem"]')).toHaveText(['Renommer l’espace', 'Ajouter une photo', 'Supprimer l’espace', 'Se déconnecter des espaces']);
  await expect(menu).toContainText(RAF.email);
  await expect(menu).toContainText('Tu es propriétaire · 8 Mo d’audio partagé');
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
  await page.locator('.spc-item[title="Équipe de Julie"]').click();
  await expect(page.locator('#spc-name')).toHaveText('Équipe de Julie');
  await page.locator('[data-spc="menu"]').click();
  await expect(menu.locator('[role="menuitem"]')).toHaveText(['Quitter l’espace', 'Se déconnecter des espaces']);
  await expect(menu).toContainText('Tu es membre');
  // Clic ailleurs : referme
  await page.locator('#spc-name').click();
  await expect(menu).toHaveCount(0);
  // Se déconnecter des espaces
  await page.locator('[data-spc="menu"]').click();
  await menu.locator('[data-spc="signout"]').click();
  await expect(page.locator('#spc-login')).toBeVisible();
  await expect(page.locator('#spc-main')).toBeHidden();
});

test('non-lus : pastille au centre de la table quand on regarde une personne, lus en revenant à tout le monde', async ({ page, context }) => {
  await open(page, context);
  await pick(page, RAF.email);
  const julie = await context.newPage();
  await as(julie, JULIE);
  await boot(julie);
  await nav(julie, 'spaces');
  await expect(julie.locator('.cm')).toHaveCount(2);
  await julie.locator('#chat-text').fill('Tu as vu la réunion ?');
  await julie.locator('#chat-text').press('Enter');
  const badge = page.locator('#spc-core-unread');
  await expect(badge).toBeVisible();
  await expect(badge).toHaveText('1');
  await expect(page.locator('.rt-core')).toHaveAttribute('aria-label', 'Tous les membres, 1 message non lu');
  await expect(page.locator('[data-nav="spaces"].has-unread').first()).toHaveAttribute('data-unread', '1');
  await everyone(page);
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
  await expect(page.locator('#spc-top')).toBeHidden();
  await expect(page.locator('#spc-table')).toBeHidden();
  await expect(page.locator('#spc-talk')).toBeHidden();
  await expect(page.locator('button:visible', { hasText: /Nouvel espace/ })).toHaveCount(1);
});

for (const [w, h] of [[1486, 850], [1366, 768]]) {
  test(`${w}×${h} : tout tient dans la hauteur, « Envoyer » visible ; « Tout voir » défile seul`, async ({ page, context }) => {
    await page.setViewportSize({ width: w, height: h });
    await open(page, context, { nDocs: 14 });
    await settled(page);
    const measure = () => page.evaluate(() => {
      const v = document.querySelector('.view-page[data-page="spaces"]');
      const card = document.querySelector('#spc-content');
      const r = (q) => document.querySelector(q).getBoundingClientRect();
      const name = document.querySelector('#spc-name');
      const docs = document.querySelector('#spc-docs');
      return { over: v.scrollHeight - v.clientHeight, cardBottom: card.getBoundingClientRect().bottom, side: r('.sidebar').bottom, shadow: getComputedStyle(card).boxShadow, vh: innerHeight, cut: card.scrollHeight - card.clientHeight, send: r('.chat-go').bottom, table: r('#spc-table').height, name: name.scrollWidth - name.clientWidth, docsScroll: docs.scrollHeight > docs.clientHeight + 1 };
    });
    let m = await measure();
    expect(m.over).toBeLessThanOrEqual(1);
    expect(m.cut).toBeLessThanOrEqual(1);
    expect(m.cardBottom).toBeLessThanOrEqual(m.vh);
    expect(m.send).toBeLessThan(m.cardBottom);
    // Même niveau que le menu et l'Assistant, sans ombre coupée dessous
    expect(Math.abs(m.cardBottom - m.side)).toBeLessThanOrEqual(1);
    expect(m.shadow).not.toMatch(/-\d+px(?! inset)/);
    expect(m.table).toBeGreaterThanOrEqual(170);
    expect(m.name).toBeLessThanOrEqual(0);
    await expect(page.locator('[data-spc="share"]')).toHaveText('Partager');
    // Aucune place ne sort de la carte, et les prénoms ne recouvrent pas les boutons de la ligne dessous
    await pick(page, JULIE.email);
    await settled(page);
    const out = await page.evaluate(() => {
      const c = document.querySelector('#spc-content').getBoundingClientRect();
      const btns = [...document.querySelectorAll('#spc-who > *, #spc-who button')].filter((e) => !e.matches('.spc-who-r')).map((e) => e.getBoundingClientRect());
      return [...document.querySelectorAll('.rt-av, .rt-seat b')].filter((e) => {
        const r = e.getBoundingClientRect();
        return r.left < c.left || r.right > c.right || r.top < c.top || btns.some((b) => r.left < b.right && r.right > b.left && r.top < b.bottom - 2 && r.bottom > b.top + 2);
      }).map((e) => e.textContent);
    });
    expect(out).toEqual([]);
    await page.locator('#spc-who [data-spc="docs"]').click();
    m = await measure();
    expect(m.docsScroll).toBe(true);
    expect(m.over).toBeLessThanOrEqual(1);
  });
}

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
  test(`téléphone ${w} px : table entière, « Partager » à côté du menu, rien ne déborde`, async ({ page, context }) => {
    await page.setViewportSize({ width: w, height: 800 });
    await open(page, context);
    const m = await page.evaluate(() => {
      const share = document.querySelector('[data-spc="share"]').getBoundingClientRect();
      const more = document.querySelector('[data-spc="menu"]').getBoundingClientRect();
      const card = document.querySelector('#spc-content').getBoundingClientRect();
      return { seatsOut: [...document.querySelectorAll('.rt-av, .rt-seat b')].filter((e) => { const r = e.getBoundingClientRect(); return r.left < card.left || r.right > card.right; }).length, pageOver: document.documentElement.scrollWidth - innerWidth, sameRow: Math.abs(share.top + share.height / 2 - (more.top + more.height / 2)) < 1.5, inCard: share.right <= card.right && more.left > share.right - 1 && more.right <= card.right };
    });
    expect(m.seatsOut).toBe(0);
    expect(m.pageOver).toBeLessThanOrEqual(0);
    expect(m.sameRow).toBe(true);
    expect(m.inCard).toBe(true);
    await expect(page.locator('[data-spc="share"]')).toHaveAccessibleName('Partager');
  });
}

test.describe('accessibilité', () => {
  test.use({ bypassCSP: true });
  for (const theme of ['dark', 'light']) {
    test(`espaces, chaque vue et le menu : aucune violation WCAG (thème ${theme === 'dark' ? 'sombre' : 'clair'})`, async ({ page, context }) => {
      await page.setViewportSize({ width: 1486, height: 850 });
      await open(page, context, { theme });
      await page.addStyleTag({ content: '.view.active, .view.active > * { animation: none !important; } .hover-glow { display: none !important; }' });
      await page.evaluate((s) => { if (!window.axe) (0, eval)(s); }, AXE);
      const found = [];
      const steps = {
        tous: async () => {}, julie: () => pick(page, JULIE.email), vide: () => pick(page, 'thomas@exemple.fr'), inviter: () => pick(page, '+'),
        conversation: () => page.locator('#chat-big').click(),
        reunions: async () => { await page.locator('#chat-big').click(); await page.locator('[data-spc="docs"]').click(); },
        menu: () => page.locator('[data-spc="menu"]').click(),
      };
      for (const [k, go] of Object.entries(steps)) {
        await settled(page);
        await go();
        await settled(page);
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
  await expect(page.locator('.rt-core .spc-ico img.logo-photo')).toBeVisible();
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
