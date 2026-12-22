// Accueil de l'Assistant : la sphère et ses six bulles ; réponses en cartes, avec le passage à réécouter.
import { test, expect, boot, seedMeetings, fakeClaude } from './helpers.js';
import { makeWav } from './cloud-fixtures.js';

const engine = (page, e) => page.addInitScript((e) => { localStorage.setItem('assistant.engine', e); localStorage.setItem('assistant.key', 'sk-ant-test'); }, e);
const sat = (page, name) => page.locator('#chat .ao-sat', { hasText: name });
/** Centre d'une bulle, par rapport au centre de la sphère. */
const place = (page, name) => page.evaluate((n) => {
  const mid = (e) => { const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; };
  const [x, y] = mid([...document.querySelectorAll('.ao-sat')].find((b) => b.textContent === n).querySelector('i')), [cx, cy] = mid(document.querySelector('.ao-orb .ao-ball'));
  return { x: x - cx, y: y - cy, cx, cy };
}, name);
/** Les bulles sont sorties de la sphère et l'anneau est posé. */
const settled = (page) => expect.poll(() => page.evaluate(() => document.querySelector('.ao').getAnimations({ subtree: true }).filter((a) => a.playState === 'running').length)).toBe(0);
/** Audio des deux réunions d'exemple : celui de d2 a disparu. */
const withAudio = (page) => page.evaluate(async (wav) => {
  const { Audios, History } = window.__app;
  await Audios.put({ id: 'aud1', blob: new Blob([Uint8Array.from(atob(wav), (c) => c.charCodeAt(0))], { type: 'audio/wav' }), name: 'ledona.wav', durationS: 200, createdAt: Date.now() });
  await History.put({ ...(await History.get('d1')), audioId: 'aud1' });
  await History.put({ ...(await History.get('d2')), audioId: 'absent' });
}, makeWav(200).toString('base64'));
const free = (page) => expect(page.locator('#chat-form')).not.toHaveClass(/busy/);

test('sphère : six bulles, tout tient dans la carte à toutes les tailles ; une bulle pose sa question', async ({ page }) => {
  await engine(page, 'search');
  await page.setViewportSize({ width: 1869, height: 1084 });
  await boot(page);
  await seedMeetings(page);
  // Avec des conversations récentes en bas (le cas le plus chargé)
  await page.evaluate(async () => {
    const { Convs, packConv } = await import('/js/conversations.js');
    for (const [i, q] of ['Le scan ?', 'Le planning ?', 'La grue ?'].entries()) await Convs.put(packConv({ id: `c${i}`, created: Date.now() - i, now: Date.now() - i, scope: { type: 'all' }, log: [{ role: 'me', html: q, text: q }, { role: 'bot', html: '<p>Oui.</p>', text: 'Oui.' }], conv: null }));
  });
  await page.reload();
  await page.waitForFunction(() => window.__appBoot && window.__app);
  await expect(page.locator('#chat .hx-recent .hx-open')).toHaveCount(2);
  await expect(page.locator('#chat .ao-sat')).toHaveText(['Décisions', 'Actions', 'Rédiger un mail', 'Me questionner', 'Résumer', 'Retrouver']);
  // Police du système, puis une police large (sans Segoe UI ni Inter, le navigateur prend la sienne)
  for (const [w, h, font] of [[1869, 1084], [1366, 720], [1180, 820], [820, 1180], [820, 1180, 'wide'], [1366, 720, 'wide']]) {
    if (font) await page.addStyleTag({ content: ':root { --font: "DejaVu Sans", Verdana, sans-serif !important; --font-display: var(--font) !important; }' });
    await page.setViewportSize({ width: w, height: h });
    await settled(page);
    expect(await page.evaluate(() => {
      const c = document.querySelector('#chat'), r = c.getBoundingClientRect(), ball = document.querySelector('.ao-orb .ao-ball').getBoundingClientRect();
      const out = [...document.querySelectorAll('.ao-sat span, .ao-sat i')].filter((e) => { const b = e.getBoundingClientRect(); return b.left < r.left || b.right > r.right; }).length;
      return { out, scroll: c.scrollHeight - c.clientHeight, round: Math.abs(ball.width - ball.height) < 1 };
    }), `${w} × ${h} ${font || ''}`).toEqual({ out: 0, scroll: 0, round: true });
  }
  await sat(page, 'Décisions').click();
  await expect(page.locator('#chat .msg.me')).toHaveText('Quelles décisions cette semaine\u00a0?');
  await free(page);
  await expect(page.locator('#chat .an-card.dec').first()).toBeVisible();
});

test('sphère : glisser fait tourner l’anneau, qui se cale, sans poser de question ; « Retrouver » amène au champ', async ({ page }) => {
  await engine(page, 'search');
  await page.setViewportSize({ width: 1869, height: 1084 });
  await boot(page);
  await settled(page);
  const a = await place(page, 'Décisions');
  expect(Math.abs(a.x)).toBeLessThan(1.5);
  expect(a.y).toBeLessThan(-80);
  const right = await place(page, 'Actions');
  // De la place « Décisions » (en haut) à un peu avant la place « Actions » : au lâcher, il finit sa course
  await page.mouse.move(a.cx + a.x, a.cy + a.y);
  await page.mouse.down();
  for (let d = -80; d <= -40; d += 10) await page.mouse.move(a.cx - a.y * Math.cos((d * Math.PI) / 180), a.cy - a.y * Math.sin((d * Math.PI) / 180));
  await page.mouse.up();
  await expect.poll(async () => { const p = await place(page, 'Décisions'); return Math.hypot(p.x - right.x, p.y - right.y); }).toBeLessThan(1.5);
  await expect(page.locator('#chat .msg')).toHaveCount(0);
  // Un vrai clic marche toujours après
  await sat(page, 'Retrouver').click();
  await expect(page.locator('#chat-input')).toBeFocused();
  await expect(page.locator('#chat-input')).toHaveAttribute('placeholder', 'Que veux-tu retrouver\u00a0?');
  await expect(page.locator('#chat .msg')).toHaveCount(0);
});

test('réponse en cartes : le bouton lit le passage au bon moment, sans quitter la conversation ; un seul à la fois', async ({ page }) => {
  await engine(page, 'claude');
  await fakeClaude(page, ['Deux points :\n- Le scan est à intégrer [R1]\n- Les menuiseries sont génériques [R2]']);
  await boot(page);
  await seedMeetings(page);
  await withAudio(page);
  await page.fill('#chat-input', 'Ledona : scan et familles BIM');
  await page.press('#chat-input', 'Enter');
  await free(page);
  await expect(page.locator('#chat .an-card')).toHaveCount(2);
  await expect(page.locator('#chat .chat-src')).toHaveCount(0); // les passages sont déjà sur les cartes
  const play = page.locator('#chat .an-play[data-clip="d1"]');
  expect(await play.count()).toBeGreaterThan(0);
  const t = Number(await play.first().getAttribute('data-t'));
  await play.first().click();
  await expect(play.first()).toHaveAttribute('aria-pressed', 'true');
  // L'heure avance à partir du moment cité
  const shown = async () => { const [m, s] = (await play.first().locator('time').textContent()).split(':').map(Number); return m * 60 + s; };
  await expect.poll(shown).toBeGreaterThan(t);
  expect(await shown()).toBeLessThan(t + 15);
  await expect(page.locator('#chat .an-card')).toHaveCount(2); // toujours dans la conversation
  // Pause, puis reprise au même endroit ; nouvelle conversation : silence
  await play.first().click();
  await expect(play.first()).toHaveAttribute('aria-pressed', 'false');
  await play.first().click();
  await expect(play.first()).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#chat-new').click();
  await expect(page.locator('#chat .chat-hello')).toBeVisible();
  // Rouverte : la conversation montre l'heure du passage, rien ne joue
  await page.locator('#chat .hx-recent .hx-open').first().click();
  await expect(play.first()).toHaveAttribute('aria-pressed', 'false');
  expect(await shown()).toBe(t);
  // La source, elle, ouvre la réunion
  await page.locator('#chat .an-open[data-open="d1"]').first().click();
  await expect.poll(() => page.evaluate(() => window.__app.state.doc?.id)).toBe('d1');
});

test('passage dont l’audio n’est plus là : un message simple, et le bouton redevient normal', async ({ page }) => {
  await engine(page, 'search');
  await boot(page);
  await seedMeetings(page);
  await withAudio(page);
  await page.fill('#chat-input', 'planning du chantier');
  await page.press('#chat-input', 'Enter');
  await free(page);
  const b = page.locator('#chat .an-play[data-clip="d2"]').first();
  await b.click();
  await expect(page.locator('.toast')).toContainText('n’est pas disponible sur cet appareil');
  await expect(b).toHaveAttribute('aria-pressed', 'false');
  await expect(b).not.toHaveClass(/busy/);
});

test('conversation enregistrée avant les cartes : ses sources s’affichent comme les nouvelles', async ({ page }) => {
  await engine(page, 'search');
  await boot(page);
  await seedMeetings(page);
  await page.evaluate(async () => {
    const { Convs, packConv } = await import('/js/conversations.js');
    const now = Date.now(), b = '<button type="button" data-open="d1" data-i="2">';
    const html = `<p>Le scan est à intégrer.</p><ul class="chat-src"><li>${b}<b>1</b><span>« Il faut intégrer les données »<small>Point équipe · hier · 02:00</small></span></button></li></ul><ul class="chat-hits"><li>${b}<i class="tag act">Action</i>Relancer le BET<small>Point équipe · hier · 06:00</small></button></li></ul>`;
    await Convs.put(packConv({ id: 'vieille', created: now, now, scope: { type: 'all' }, log: [{ role: 'me', html: 'Le scan ?', text: 'Le scan ?' }, { role: 'bot', html, text: 'Le scan est à intégrer.' }], conv: null }));
  });
  await page.reload();
  await page.waitForFunction(() => window.__appBoot && window.__app);
  await page.locator('#chat .hx-recent .hx-open').click();
  for (const list of ['.chat-src', '.chat-hits']) {
    const li = page.locator(`#chat ${list} > li`);
    await expect(li).toHaveCSS('border-left-width', '3px');
    await expect(li).toHaveCSS('list-style-type', 'none');
    await expect(li.locator('button')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  }
  await page.locator('#chat .chat-src button').click();
  await expect.poll(() => page.evaluate(() => window.__app.state.doc?.id)).toBe('d1');
});
