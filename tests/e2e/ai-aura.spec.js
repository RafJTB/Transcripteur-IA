// IA au travail : l'aura de la barre alimente le bloc où l'IA travaille (transcription…), puis revient au vocal de
// l'Accueil. L'Assistant, lui, est relié au logo de l'en-tête (des anneaux à la hauteur de son cube).
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { test, expect, boot, nav, seedMeetings, toRecord, toDoc } from './helpers.js';

/** Faux serveur Claude qui met `ms` à répondre : l'Assistant « rédige » pendant ce temps. */
async function slowClaude(page, ms) {
  await page.route('https://api.anthropic.com/**', async (route) => {
    await new Promise((r) => setTimeout(r, ms));
    const ev = (t, d) => `event: ${t}\ndata: ${JSON.stringify(d)}\n\n`;
    route.fulfill({
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
      body: ev('message_start', { type: 'message_start', message: { id: 'm1', type: 'message', role: 'assistant', model: 'x', content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 0 } } })
        + ev('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } })
        + ev('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Cette semaine : le scan 3D est validé [R1].' } })
        + ev('content_block_stop', { type: 'content_block_stop', index: 0 })
        + ev('message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 5 } })
        + ev('message_stop', { type: 'message_stop' }),
    });
  });
}

async function home(page, w = 1180, h = 820) {
  await page.setViewportSize({ width: w, height: h });
  await boot(page);
  await seedMeetings(page);
  await page.reload();
  await page.waitForFunction(() => window.__appBoot && window.__app);
}

/** Où arrive le filament, et où se rejoignent les deux lueurs de la barre (--ym). */
const filament = (page) => page.evaluate(() => {
  const l = document.querySelector('.aura-link').getBoundingClientRect(), sb = document.querySelector('.sidebar').getBoundingClientRect();
  const ym = parseFloat(getComputedStyle(document.querySelector('.sidebar')).getPropertyValue('--ym'));
  return { left: l.left, right: l.right, y: l.top + l.height / 2, ymY: sb.top + (ym / 100) * sb.height, sbRight: sb.right };
});
const rect = (page, sel) => page.locator(sel).first().evaluate((e) => { const r = e.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; });

/** Le filament est revenu au début du vocal, et l'en-tête est de nouveau alimenté. */
async function atVocal(page) {
  await expect.poll(async () => {
    const f = await filament(page), e = await rect(page, '.hero-eq'), b = await rect(page, '.hero-eq i');
    return Math.abs(f.right - b.left) <= 6 && Math.abs(f.y - (e.top + e.bottom) / 2) <= 4 && Math.abs(f.ymY - f.y) <= 3;
  }).toBe(true);
  await expect(page.locator('.hero')).not.toHaveClass(/ai-away/);
}

/** Filament du logo : distance de son départ aux anneaux, écart de son arrivée au bord de l'Assistant et au cube. */
const logoLink = (page) => page.evaluate(() => {
  const mid = (e) => { const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
  const s = mid(document.querySelector('.logo-link .ll-src')), d = mid(document.querySelector('.logo-link .ll-dst'));
  let ring = Infinity;
  for (const p of document.querySelectorAll('.hero-scene .hs-back .hs-ring, .hero-scene .hs-front .hs-ring')) {
    const m = p.getScreenCTM(), L = p.getTotalLength();
    for (let i = 0; i <= 600; i++) {
      const q = p.getPointAtLength((L * i) / 600);
      ring = Math.min(ring, Math.hypot(m.a * q.x + m.c * q.y + m.e - s.x, m.b * q.x + m.d * q.y + m.f - s.y));
    }
  }
  const card = document.querySelector('.pcard.assistant').getBoundingClientRect();
  const cubes = document.querySelectorAll('#chat .bot-ico.cube');
  const cube = mid(document.querySelector('#chat .msg.tc-live .bot-ico.cube') || cubes[cubes.length - 1]);
  return { ring, dx: d.x - card.left, dy: d.y - cube.y, dstY: d.y, anims: [...document.querySelectorAll('.logo-link *')].flatMap((e) => e.getAnimations()).filter((a) => !(a instanceof CSSTransition)).length };
});
const linked = async (page) => { const g = await logoLink(page); return g.ring <= 2 && Math.abs(g.dx) <= 2 && Math.abs(g.dy) <= 2; };
const ON = /(^|\s)on(\s|$)/;
/** Opacité du halo de l'Assistant (aura douce au repos, pleine quand il rédige). */
const halo = (page) => page.locator('.pcard.assistant > .ai-halo').evaluate((e) => +(+getComputedStyle(e).opacity).toFixed(2));
/** L'impulsion du filament et les lueurs de l'Assistant battent avec l'aura de la barre. */
const inPhase = (page) => page.evaluate(() => {
  const ref = document.querySelector('.side-aura .sa-run').getAnimations()[0].currentTime;
  const ts = [document.querySelector('.logo-link .ll-run'), ...document.querySelectorAll('.pcard.assistant > .ai-ring > .ai-run')].map((r) => r.getAnimations()[0]?.currentTime);
  return ts.length === 3 && ts.every((t) => { if (t == null) return false; const d = Math.abs((t % 3200) - (ref % 3200)); return Math.min(d, 3200 - d) < 30; });
});

test('Assistant : relié au logo, des anneaux à la hauteur de son cube ; quand il rédige, le logo l’alimente et la barre reste au vocal', async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem('assistant.engine', 'claude'); localStorage.setItem('assistant.key', 'sk-ant-test'); });
  await slowClaude(page, 3000);
  await home(page);
  await atVocal(page);
  // Au repos : un filament discret part d'un anneau du logo et arrive sur le bord de l'Assistant, à la hauteur de son
  // cube. Ses impulsions l'alimentent en permanence : l'Assistant garde une aura douce, qui bat avec celle de la barre
  const ll = page.locator('.logo-link');
  await expect(ll).toBeVisible();
  await expect(ll).not.toHaveClass(ON);
  await expect.poll(() => linked(page)).toBe(true);
  expect((await logoLink(page)).anims).toBe(3);
  const card = page.locator('.pcard.assistant');
  await expect(card).toHaveClass(/ai-on/);
  await expect(card).toHaveClass(/ai-calm/);
  await expect.poll(() => halo(page)).toBe(0.55);
  await expect.poll(() => inPhase(page)).toBe(true);
  // La colonne de droite défile (elle rogne ce qui dépasse) : le halo y rayonne vers l'intérieur, sinon il était invisible
  expect(await card.locator(':scope > .ai-halo').evaluate((e) => getComputedStyle(e).boxShadow.split(/,(?![^(]*\))/).every((x) => x.includes('inset')))).toBe(true);
  await page.fill('#chat-input', 'Quelles décisions cette semaine ?');
  await page.press('#chat-input', 'Enter');
  // Il rédige : le filament s'illumine, l'aura passe à pleine intensité
  await expect(card).not.toHaveClass(/ai-calm/);
  await expect(ll).toHaveClass(ON);
  await expect.poll(() => halo(page)).toBe(1);
  // La barre ne part pas vers l'Assistant : son filament reste sur le vocal, l'en-tête reste alimenté
  await expect(page.locator('.hero')).not.toHaveClass(/ai-away/);
  await atVocal(page);
  // Le filament suit le cube de la réponse en cours ; ses impulsions et les lueurs de l'Assistant battent avec l'aura
  await expect.poll(() => linked(page)).toBe(true);
  await expect.poll(() => inPhase(page)).toBe(true);
  // Réponse prête : l'Assistant revient à son aura douce, le filament redevient discret (au cube de la réponse),
  // toujours traversé d'impulsions
  await expect(page.locator('#chat-form')).not.toHaveClass(/busy/, { timeout: 15_000 });
  await expect(card).toHaveClass(/ai-calm/);
  await expect(ll).not.toHaveClass(ON);
  await expect.poll(() => halo(page)).toBe(0.55);
  await expect(page.locator('.ai-ring')).toHaveCount(1);
  await expect(card.locator(':scope > .ai-ring')).toHaveCount(1);
  await expect.poll(() => linked(page)).toBe(true);
  expect((await logoLink(page)).anims).toBe(3);
  await expect.poll(() => inPhase(page)).toBe(true);
  await atVocal(page);
});

test('filament du logo : suit le menu réduit et la conversation qui défile, sur chaque page avec l’en-tête et l’Assistant', async ({ page }) => {
  await home(page, 1650, 900);
  await expect.poll(() => linked(page)).toBe(true);
  // Menu réduit : l'en-tête s'élargit, le filament se recale
  await page.locator('#side-toggle').click();
  await page.waitForTimeout(600);
  await expect.poll(() => linked(page)).toBe(true);
  await page.locator('#side-toggle').click();
  await page.waitForTimeout(600);
  // Longue conversation : en bas, le filament arrive au dernier cube ; défilée vers le haut (dernier cube hors de vue),
  // il reste en bas de la zone visible
  await page.locator('#chat').evaluate((box) => {
    box.innerHTML = Array.from({ length: 12 }, (_, i) => `<div class="msg bot"><span class="bot-ico cube"></span><div class="bubble">${'Réponse '.repeat(30)} ${i}</div></div>`).join('');
    box.scrollTop = box.scrollHeight;
  });
  await expect.poll(() => linked(page)).toBe(true);
  await page.locator('#chat').evaluate((box) => { box.scrollTop = 0; });
  const chat = await rect(page, '#chat');
  await expect.poll(async () => Math.abs((await logoLink(page)).dstY - (chat.bottom - 12)) <= 1).toBe(true);
  await toRecord(page); // « Nouvelle transcription » a l'en-tête et l'Assistant : le filament y est
  await expect(page.locator('.logo-link')).toBeVisible();
  await toDoc(page); // réunion ouverte : son titre dans l'en-tête, l'Assistant à droite, le filament aussi
  await expect(page.locator('.logo-link')).toBeVisible();
  await nav(page, 'home');
  await expect(page.locator('.logo-link')).toBeVisible();
});

test('transcription lancée : sa ligne de l’Accueil montre l’avancement et reçoit l’aura, puis retour au vocal', async ({ page }) => {
  // Modèle long à charger (puis indisponible) : la transcription reste « en cours » quelques secondes
  await page.route(/huggingface\.co|hf\.co/, async (r) => { await new Promise((x) => setTimeout(x, 7000)); r.abort(); });
  await home(page);
  await page.locator('#nav-rec').click();
  await page.locator('[data-tab="file"]').click();
  const sr = 16000, n = sr * 2, ab = Buffer.alloc(44 + n * 2);
  ab.write('RIFF', 0); ab.writeUInt32LE(36 + n * 2, 4); ab.write('WAVEfmt ', 8); ab.writeUInt32LE(16, 16); ab.writeUInt16LE(1, 20); ab.writeUInt16LE(1, 22); ab.writeUInt32LE(sr, 24); ab.writeUInt32LE(sr * 2, 28); ab.writeUInt16LE(2, 32); ab.writeUInt16LE(16, 34); ab.write('data', 36); ab.writeUInt32LE(n * 2, 40);
  await page.setInputFiles('#file-input', { name: 'Synthèse CVC.wav', mimeType: 'audio/wav', buffer: ab });
  await expect.poll(() => page.evaluate(() => !!window.__app.state.audio)).toBe(true);
  await page.locator('#btn-transcribe').click();
  await expect(page.locator('.store-box')).toBeVisible();
  await page.keyboard.press('Escape'); // audio gardé sur ce PC
  const job = () => page.evaluate(async () => (await import('/js/ui/ai-aura.js')).aiJob('transcribe')?.doc || null);
  await expect.poll(job).not.toBeNull();
  // Page du document : c'est la barre d'avancement qui est illuminée
  await expect(page.locator('#progress-block')).toHaveClass(/ai-on/);
  await page.locator('#nav [data-nav="home"]').click();
  const row = page.locator('#dash-recent .recent-row.is-live');
  await expect(row).toHaveCount(1);
  expect(await row.getAttribute('data-doc')).toBe(await job());
  await expect(row.locator('.r-live')).toHaveText('Transcription en cours');
  await expect(row.locator('.r-status')).toBeHidden(); // pas de doublon « En cours »
  await expect(row).toHaveClass(/ai-on/);
  await expect(page.locator('.hero')).toHaveClass(/ai-away/);
  await expect.poll(async () => {
    const f = await filament(page), r = await rect(page, '#dash-recent .recent-row.is-live');
    return Math.abs(f.right - r.left) <= 4 && Math.abs(f.y - (r.top + r.bottom) / 2) <= 2 && Math.abs(f.ymY - f.y) <= 3;
  }).toBe(true);
  // Avancement transmis par le moteur
  await page.evaluate(async () => (await import('/js/ui/ai-aura.js')).aiProgress('transcribe', 42.7));
  await expect(row.locator('.r-live')).toHaveText('Transcription en cours · 42 %');
  expect(await row.locator('[data-ai-bar]').evaluate((b) => b.style.width)).toBe('42.7%');
  // Fin (ici : modèle introuvable) : plus de travail en cours, l'aura revient au vocal
  await expect.poll(job, { timeout: 30_000 }).toBeNull();
  await nav(page, 'home');
  await expect(page.locator('#dash-recent .recent-row.is-live')).toHaveCount(0);
  await expect(page.locator('.ai-on')).toHaveCount(1); // seulement l'Assistant, toujours alimenté par le logo
  await expect(page.locator('.pcard.assistant')).toHaveClass(/ai-calm/);
  await atVocal(page);
});

test('point d’arrivée : invisible au repos, posé sur le bord du bloc pendant que l’IA travaille', async ({ page }) => {
  await home(page, 1486, 850);
  const dst = page.locator('.aura-link .al-dst');
  const op = () => dst.evaluate((e) => +getComputedStyle(e).opacity);
  expect(await op()).toBe(0); // au repos, le filament va au vocal : pas de point d'arrivée
  const ROW = '#dash-recent .recent-row[data-doc="d1"]';
  await page.evaluate(async (sel) => (await import('/js/ui/ai-aura.js')).aiStart('transcribe', () => document.querySelector(sel), { doc: 'd1' }), ROW);
  await expect.poll(op, { timeout: 5000 }).toBe(1);
  // Une fois arrivé, son centre est sur le bord gauche du bloc, à la hauteur du filament
  await page.waitForTimeout(1200);
  const g = await page.evaluate((sel) => {
    const d = document.querySelector('.al-dst').getBoundingClientRect(), c = document.querySelector(sel).getBoundingClientRect();
    const s = document.querySelector('.al-src').getBoundingClientRect();
    return { dx: d.left + d.width / 2 - c.left, y: d.top + d.height / 2, top: c.top, bottom: c.bottom, srcY: s.top + s.height / 2 };
  }, ROW);
  expect(Math.abs(g.dx)).toBeLessThan(5);
  expect(g.y).toBeGreaterThan(g.top);
  expect(g.y).toBeLessThan(g.bottom);
  expect(Math.abs(g.y - g.srcY)).toBeLessThan(3); // filament horizontal : même hauteur que le point de départ
  // Il s'illumine à chaque impulsion, au rythme de l'aura
  expect(await page.locator('.al-dst i').evaluate((e) => e.getAnimations()[0]?.effect.getTiming().duration)).toBe(3200);
  await page.evaluate(async () => (await import('/js/ui/ai-aura.js')).aiStop('transcribe'));
  await expect.poll(op, { timeout: 5000 }).toBe(0);
});

test('mouvements réduits : le filament du logo s’illumine quand l’Assistant travaille, sans impulsions', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await home(page, 1650, 900);
  await expect.poll(() => linked(page)).toBe(true);
  // Au repos : l'aura douce de l'Assistant, fixe
  await expect(page.locator('.pcard.assistant')).toHaveClass(/ai-calm/);
  expect((await logoLink(page)).anims).toBe(0);
  await page.evaluate(async () => (await import('/js/ui/ai-aura.js')).aiStart('assistant', () => document.querySelector('.pcard.assistant')));
  await expect(page.locator('.logo-link')).toHaveClass(ON);
  await expect(page.locator('.pcard.assistant')).toHaveClass(/ai-on/);
  expect((await logoLink(page)).anims).toBe(0);
  await page.evaluate(async () => (await import('/js/ui/ai-aura.js')).aiStop('assistant'));
  await expect(page.locator('.logo-link')).not.toHaveClass(ON);
});

test('tablette en portrait : pas de filament du logo (l’Assistant est sous l’en-tête)', async ({ page }) => {
  await home(page, 820, 1180);
  await expect(page.locator('.aura-link')).toBeVisible();
  await expect(page.locator('.logo-link')).toBeHidden();
});

test('autre onglet (l’en-tête y est aussi) : le bloc qui travaille garde son aura, relié au logo comme sur l’Accueil ; mouvements réduits : contour fixe', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await home(page, 1650, 900);
  await nav(page, 'projects');
  await page.evaluate(async () => (await import('/js/ui/ai-aura.js')).aiStart('assistant', () => document.querySelector('.pcard.assistant')));
  const card = page.locator('.pcard.assistant');
  await expect(card).toHaveClass(/ai-on/);
  await expect(page.locator('.logo-link')).toHaveClass(ON);
  await expect(page.locator('.logo-link')).toBeVisible();
  await expect(card.locator('.ai-halo')).toBeVisible();
  // Pas de lueurs en mouvement
  expect(await card.locator('.ai-run').evaluateAll((rs) => rs.flatMap((r) => r.getAnimations()).length)).toBe(0);
  await page.evaluate(async () => (await import('/js/ui/ai-aura.js')).aiStop('assistant'));
  // Fini : l'Assistant garde son aura douce, toujours alimentée par le logo
  await expect(card).toHaveClass(/ai-calm/);
  await expect(card).toHaveClass(/ai-on/);
  await expect(card.locator('.ai-ring')).toHaveCount(1);
});

test('téléphone : pas d’aura (il n’y a pas de barre), mais l’avancement de la transcription reste affiché', async ({ page }) => {
  await home(page, 390, 844);
  await page.evaluate(async () => {
    // (comme runJob : le travail en cours désigne la réunion)
    const m = await import('/js/ui/ai-aura.js');
    m.aiStart('transcribe', () => document.querySelector('#dash-recent .recent-row[data-doc="d1"]'), { doc: 'd1' });
    m.aiProgress('transcribe', 10);
  });
  await nav(page, 'projects');
  await nav(page, 'home');
  await expect(page.locator('#dash-recent .recent-row.is-live .r-live')).toHaveText('Transcription en cours · 10 %');
  await expect(page.locator('.ai-ring')).toHaveCount(0);
  await expect(page.locator('.ai-on')).toHaveCount(0);
  await expect(page.locator('.logo-link')).toBeHidden();
});

const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
test.describe('accessibilité', () => {
  test.use({ bypassCSP: true }); // le navigateur de test seulement : pour injecter axe
  for (const theme of ['dark', 'light']) {
    test(`ligne en transcription et Assistant alimentés : aucune violation WCAG (thème ${theme === 'dark' ? 'sombre' : 'clair'})`, async ({ page }) => {
      await page.addInitScript((t) => localStorage.setItem('transcripteur.theme', t), theme);
      await home(page, 1600, 1000);
      await page.addStyleTag({ content: '.view.active, .view.active > * { animation: none !important; } .hover-glow { display: none !important; }' });
      await page.evaluate(async () => {
        // (comme runJob : le travail en cours désigne la réunion)
        const m = await import('/js/ui/ai-aura.js');
        m.aiStart('transcribe', () => document.querySelector('#dash-recent .recent-row[data-doc="d1"]'), { doc: 'd1' });
        m.aiProgress('transcribe', 58);
        m.aiStart('assistant', () => document.querySelector('.pcard.assistant'));
      });
      await nav(page, 'projects');
      await nav(page, 'home');
      await expect(page.locator('#dash-recent .recent-row.is-live.ai-on')).toHaveCount(1);
      await page.mouse.move(1599, 999);
      await page.waitForTimeout(800);
      await page.evaluate((s) => { if (!window.axe) (0, eval)(s); }, AXE);
      const v = await page.evaluate(async () => (await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'best-practice'], resultTypes: ['violations'] }))
        .violations.map((x) => `${x.id} (${x.nodes.length}) : ${x.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`));
      expect(v).toEqual([]);
    });
  }
});
