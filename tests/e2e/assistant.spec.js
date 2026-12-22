// Assistant : recherche simple, Claude (serveur simulé), périmètre (dossier ou réunion).
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test, expect, boot, seedMeetings, fakeClaude } from './helpers.js';

async function ask(page, q) {
  const n = await page.locator('#chat .msg.bot').count();
  await page.fill('#chat-input', q);
  await page.press('#chat-input', 'Enter');
  await expect(page.locator('#chat .msg.bot')).toHaveCount(n + 1);
  await expect(page.locator('#chat-form')).not.toHaveClass(/busy/);
  return page.locator('#chat .msg.bot .bubble').last();
}

test('recherche simple : trouve l’action et ouvre le passage', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('assistant.engine', 'search'));
  await boot(page);
  await seedMeetings(page);
  const b = await ask(page, 'Qui doit intégrer le scan dans Revit ?');
  await expect(b).toContainText('Revit');
  await b.locator('[data-open="d1"]').first().click();
  await expect.poll(() => page.evaluate(() => window.__app.state.doc?.id)).toBe('d1');
});

test('recherche simple : une demande de quiz renvoie les décisions récentes et explique pourquoi', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('assistant.engine', 'search'));
  await boot(page);
  await seedMeetings(page);
  const b = await ask(page, 'Questionne-moi sur ces réunions');
  await expect(b).toContainText('demande un modèle de langage');
  await expect(b.locator('.chat-hits li').first()).toBeVisible();
  await expect(b).not.toContainText('${', { useInnerText: true });
});

test('Claude : quiz en deux tours, extraits en cache, historique transmis', async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem('assistant.engine', 'claude'); localStorage.setItem('assistant.key', 'sk-ant-test'); });
  const bodies = await fakeClaude(page, [
    'Question 1 : qui doit intégrer les données du scan dans Revit, et pour quand ?',
    'Juste ! C’est Julie, avant vendredi [R3]. Score : 1/1. Question 2 : quelle solution pour les menuiseries ?',
  ]);
  await boot(page);
  await seedMeetings(page);
  const b1 = await ask(page, 'Questionne-moi sur ces réunions');
  await expect(b1).toContainText('Question 1');
  await expect(b1.locator('.chat-src')).toHaveCount(0); // pas de source qui donnerait la réponse
  const b2 = await ask(page, 'C’est Julie, avant vendredi');
  await expect(b2).toContainText('Score : 1/1');
  await expect(b2.locator('.src')).toHaveCount(1);

  expect(bodies).toHaveLength(2);
  const [r1, r2] = bodies;
  expect(r1.model).toBe('claude-opus-5-6');
  expect(r1.output_config).toEqual({ effort: 'medium' });
  expect(r1.cache_control).toEqual({ type: 'ephemeral' });
  expect(r1.system).toContain('<extraits>');
  expect(r1.system).toContain('scan 3D');
  expect(r2.system).toBe(r1.system); // mêmes extraits : le cache sert au 2e tour
  expect(r2.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
  expect(r2.messages.at(-1).content).toContain('C’est Julie');
});

test('Claude : « Sonnet 5.5 » enregistré devient Sonnet 5.6, dans les Paramètres et dans la demande envoyée', async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem('assistant.engine', 'claude'); localStorage.setItem('assistant.key', 'sk-ant-test'); localStorage.setItem('assistant.model', 'claude-sonnet-5-5'); });
  const bodies = await fakeClaude(page, ['Réponse.']);
  await boot(page);
  await seedMeetings(page);
  await expect(page.locator('#asst-model')).toHaveValue('claude-sonnet-5-6');
  await expect(page.locator('#asst-model option')).toHaveText([/Opus 5\.6/, /Sonnet 5\.6/, /Haiku 5\.5/]);
  await ask(page, 'Qui gère Revit ?');
  expect(bodies[0].model).toBe('claude-sonnet-5-6');
  expect(bodies[0].fallbacks).toBe('default');
});

test('Claude : clé refusée → message clair', async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem('assistant.engine', 'claude'); localStorage.setItem('assistant.key', 'sk-ant-mauvaise'); });
  await page.route('https://api.anthropic.com/**', (r) => r.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }) }));
  await boot(page);
  await seedMeetings(page);
  const b = await ask(page, 'Qui gère Revit ?');
  await expect(b.locator('.chat-err')).toContainText('Clé API Claude refusée');
});

test('périmètre : choisir une réunion limite les extraits à celle-ci', async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem('assistant.engine', 'claude'); localStorage.setItem('assistant.key', 'sk-ant-test'); });
  const bodies = await fakeClaude(page, ['Réponse.']);
  await boot(page);
  await seedMeetings(page);
  await page.locator('#asst-scope').click();
  await page.locator('#sp-search').fill('chantier');
  await page.locator('#sp-list [data-scope="doc"]').first().click();
  await expect(page.locator('#asst-scope')).toContainText('Gros Œuvre');
  await ask(page, 'Résume cette réunion');
  expect(bodies[0].system).toContain('« Réunion chantier – Lot Gros Œuvre » (1 réunion)');
  expect(bodies[0].system).toContain('dalle du R+2');
  expect(bodies[0].system).not.toContain('scan 3D');
});

/** Faux OpenAI : liste des modèles et réponses en flux (SSE), requêtes gardées. */
async function fakeOpenAI(page, reply) {
  const seen = { chat: [], models: 0 };
  await page.route('https://api.openai.com/v1/models', (route) => {
    seen.models++;
    seen.modelsAuth = route.request().headers().authorization;
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: ['gpt-5.6-sol', 'gpt-6.2-sol', 'gpt-6.2-astra', 'gpt-6.2-mini', 'gpt-image-2', 'whisper-2'].map((id) => ({ id })) }) });
  });
  await page.route('https://api.openai.com/v1/chat/completions', (route) => {
    seen.chat.push({ body: JSON.parse(route.request().postData()), auth: route.request().headers().authorization });
    const half = Math.ceil(reply.length / 2);
    const d = (t) => `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: t } }] })}\n\n`;
    route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream' }, body: d(reply.slice(0, half)) + d(reply.slice(half)) + 'data: [DONE]\n\n' });
  });
  return seen;
}

/** Faux Gemini : liste des modèles et réponses en flux (SSE). */
async function fakeGemini(page, reply) {
  const seen = { chat: [] };
  await page.route('https://generativelanguage.googleapis.com/v1beta/models?**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ models: [
    { name: 'models/gemini-3.8-flash', supportedGenerationMethods: ['generateContent'] },
    { name: 'models/gemini-4-argon', supportedGenerationMethods: ['generateContent', 'countTokens'] },
    { name: 'models/text-embedding-005', supportedGenerationMethods: ['embedContent'] },
  ] }) }));
  await page.route('https://generativelanguage.googleapis.com/v1beta/models/*:streamGenerateContent**', (route) => {
    seen.chat.push({ url: route.request().url(), body: JSON.parse(route.request().postData()), key: route.request().headers()['x-goog-api-key'] });
    const d = (t) => `data: ${JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: t }] } }] })}\r\n\r\n`;
    route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream' }, body: d(reply.slice(0, 10)) + d(reply.slice(10)) });
  });
  return seen;
}

test('Brancher une IA : ChatGPT avec une clé saisie dans la conversation, modèle le plus récent choisi', async ({ page }) => {
  await page.addInitScript(() => { if (!localStorage.getItem('assistant.engine')) localStorage.setItem('assistant.engine', 'search'); });
  const seen = await fakeOpenAI(page, 'C’est Julie qui intègre le scan dans Revit, avant vendredi [R1].');
  await boot(page);
  await seedMeetings(page);
  await expect(page.locator('#ai-badge')).toHaveText('Recherche');
  await page.locator('#ai-connect').click();
  const pop = page.locator('#ai-pop');
  await expect(pop).toBeVisible();
  await expect(pop.locator('.ai-opt')).toHaveText([/Claude/, /ChatGPT/, /Gemini/, /Mistral/, /Local/]);
  await pop.locator('[data-ai="openai"]').click();
  // Pas encore de clé : elle est demandée sur place
  await pop.locator('.ai-key input').fill('sk-test-openai');
  await pop.locator('.ai-key button[type="submit"]').click();
  await expect(pop).toBeHidden();
  await expect(page.locator('#ai-badge')).toHaveText('ChatGPT');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('assistant.model.openai.auto'))).toBe('gpt-6.2-astra');
  expect(seen.modelsAuth).toBe('Bearer sk-test-openai');

  const b = await ask(page, 'Qui doit intégrer le scan dans Revit ?');
  await expect(b).toContainText('C’est Julie qui intègre le scan');
  await expect(b.locator('.src')).toHaveCount(1);
  await expect(b).toContainText('ChatGPT · gpt-6.2-astra');
  const { body, auth } = seen.chat[0];
  expect(auth).toBe('Bearer sk-test-openai');
  expect(body.model).toBe('gpt-6.2-astra');
  expect(body.stream).toBe(true);
  expect(body.messages[0].role).toBe('system');
  expect(body.messages[0].content).toContain('<extraits>');
  expect(body.messages.at(-1)).toMatchObject({ role: 'user' });
  // La clé ne sort pas du navigateur vers un autre service
  expect(await page.evaluate(() => localStorage.getItem('assistant.key.openai'))).toBe('sk-test-openai');
});

/** Faux Mistral (API au format OpenAI) : liste des modèles, et réponse en flux dont le contenu est une liste de blocs (réflexion + texte). */
async function fakeMistral(page, reply) {
  const seen = { chat: [] };
  await page.route('https://api.mistral.ai/v1/models', (route) => {
    seen.modelsAuth = route.request().headers().authorization;
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ object: 'list', data: ['mistral-large-2512', 'mistral-5-nano', 'mistral-5-flash', 'mistral-5-0-flash', 'ministral-8b-latest', 'mistral-embed', 'mistral-ocr-latest'].map((id) => ({ id })) }) });
  });
  await page.route('https://api.mistral.ai/v1/chat/completions', (route) => {
    seen.chat.push({ body: JSON.parse(route.request().postData()), auth: route.request().headers().authorization });
    const d = (content) => `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content } }] })}\n\n`;
    route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream' }, body: d([{ type: 'thinking', thinking: [{ type: 'text', text: 'Je cherche dans les extraits…' }] }]) + d([{ type: 'text', text: reply.slice(0, 12) }]) + d(reply.slice(12)) + 'data: [DONE]\n\n' });
  });
  return seen;
}

test('Brancher une IA : Mistral avec sa clé, Mistral 5 Flash choisi, sa réflexion n’est pas affichée', async ({ page }) => {
  await page.addInitScript(() => { if (!localStorage.getItem('assistant.engine')) localStorage.setItem('assistant.engine', 'search'); });
  const seen = await fakeMistral(page, 'Julie intègre le scan dans Revit avant vendredi [R1].');
  await boot(page);
  await seedMeetings(page);
  await page.locator('#ai-connect').click();
  const pop = page.locator('#ai-pop');
  await pop.locator('[data-ai="mistral"]').click();
  await expect(pop.locator('.ai-key small')).toContainText('console.mistral.ai');
  await pop.locator('.ai-key input').fill('mistral-test-cle');
  await pop.locator('.ai-key button[type="submit"]').click();
  await expect(page.locator('#ai-badge')).toHaveText('Mistral');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('assistant.model.mistral.auto'))).toBe('mistral-5-flash');
  expect(seen.modelsAuth).toBe('Bearer mistral-test-cle');
  const b = await ask(page, 'Qui intègre le scan dans Revit ?');
  await expect(b).toContainText('Julie intègre le scan dans Revit avant vendredi');
  await expect(b).not.toContainText('Je cherche dans les extraits');
  await expect(b).toContainText('Mistral · mistral-5-flash');
  const { body, auth } = seen.chat[0];
  expect(auth).toBe('Bearer mistral-test-cle');
  expect(body).toMatchObject({ model: 'mistral-5-flash', stream: true });
  expect(body.messages[0]).toMatchObject({ role: 'system' });
  expect(body.messages[0].content).toContain('<extraits>');
});

test('Brancher une IA : le vrai logo de chaque IA (fichiers de assets/logos, bien chargés) ; « Local » garde son icône', async ({ page }) => {
  await boot(page);
  await page.locator('#ai-connect').click();
  const pop = page.locator('#ai-pop');
  for (const id of ['claude', 'openai', 'gemini', 'mistral']) {
    const img = pop.locator(`[data-ai="${id}"] .ai-logo img`);
    await expect(img).toHaveAttribute('src', `assets/logos/${id}.svg`);
    await expect.poll(() => img.evaluate((i) => i.complete && i.naturalWidth)).toBeGreaterThan(0);
  }
  await expect(pop.locator('[data-ai="local"] .ai-logo svg')).toHaveCount(1);
  await expect(pop.locator('[data-ai="local"] .ai-logo img')).toHaveCount(0);
});

test('Mistral : clé refusée → message clair', async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem('assistant.engine', 'mistral'); localStorage.setItem('assistant.key.mistral', 'mauvaise'); });
  await page.route('https://api.mistral.ai/v1/chat/completions', (r) => r.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ detail: 'Unauthorized' }) }));
  await boot(page);
  await seedMeetings(page);
  const b = await ask(page, 'Qui gère Revit ?');
  await expect(b.locator('.chat-err')).toContainText('Clé API Mistral refusée');
});

test('Gemini : réponse en flux, consigne système et clé dans l’en-tête', async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem('assistant.engine', 'gemini'); localStorage.setItem('assistant.key.gemini', 'AIza-test'); localStorage.setItem('assistant.model.gemini.auto', 'gemini-4-argon'); });
  const seen = await fakeGemini(page, 'La dalle du R+2 est coulée [R1].');
  await boot(page);
  await seedMeetings(page);
  await expect(page.locator('#ai-badge')).toHaveText('Gemini');
  const b = await ask(page, 'Où en est la dalle ?');
  await expect(b).toContainText('La dalle du R+2 est coulée');
  const { url, body, key } = seen.chat[0];
  expect(url).toContain('/models/gemini-4-argon:streamGenerateContent?alt=sse');
  expect(url).not.toContain('AIza'); // la clé passe dans l'en-tête, pas dans l'adresse
  expect(key).toBe('AIza-test');
  expect(body.systemInstruction.parts[0].text).toContain('<extraits>');
  expect(body.contents.at(-1).role).toBe('user');
});

test('ChatGPT : clé refusée → message clair ; « Local » ramène l’assistant sur l’appareil', async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem('assistant.engine', 'openai'); localStorage.setItem('assistant.key.openai', 'sk-mauvaise'); });
  await page.route('https://api.openai.com/v1/chat/completions', (r) => r.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: { message: 'Incorrect API key provided' } }) }));
  await boot(page);
  await seedMeetings(page);
  const b = await ask(page, 'Qui gère Revit ?');
  await expect(b.locator('.chat-err')).toContainText('Clé API ChatGPT refusée');
  await page.locator('#ai-badge').click();
  await page.locator('#ai-pop [data-ai="local"]').click();
  await expect(page.locator('#ai-badge')).toHaveText('Local');
  expect(await page.evaluate(() => localStorage.getItem('assistant.engine'))).toBe('auto');
});

/**
 * Faux Claude qui écrit mot à mot, au rythme voulu : `thinkMs` avant le premier mot, puis un mot tous les `wordMs`.
 * Remplace fetch dans la page (page.route rend la réponse d'un seul bloc). « Arrêter » coupe le flux.
 */
async function streamClaude(page, text, { thinkMs = 300, wordMs = 20 } = {}) {
  await page.addInitScript(([text, thinkMs, wordMs]) => {
    const realFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = String(typeof input === 'string' ? input : input.url);
      if (!url.startsWith('https://api.anthropic.com')) return realFetch(input, init);
      const enc = new TextEncoder();
      const ev = (t, d) => enc.encode(`event: ${t}\ndata: ${JSON.stringify({ type: t, ...d })}\n\n`);
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      let stop = false;
      const body = new ReadableStream({
        async start(c) {
          init?.signal?.addEventListener('abort', () => { stop = true; try { c.error(new DOMException('Arrêté', 'AbortError')); } catch { /* déjà fermé */ } });
          c.enqueue(ev('message_start', { message: { id: 'm1', type: 'message', role: 'assistant', model: 'claude-opus-5-6', content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 0 } } }));
          c.enqueue(ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } }));
          await sleep(thinkMs);
          for (const w of text.match(/\S+\s*/g)) { if (stop) return; c.enqueue(ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: w } })); await sleep(wordMs); }
          if (stop) return;
          c.enqueue(ev('content_block_stop', { index: 0 }));
          c.enqueue(ev('message_delta', { delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 9 } }));
          c.enqueue(ev('message_stop', {}));
          c.close();
        },
      });
      return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream', 'request-id': 'req_1' } });
    };
  }, [text, thinkMs, wordMs]);
}
const claudeOn = (page) => page.addInitScript(() => { localStorage.setItem('assistant.engine', 'claude'); localStorage.setItem('assistant.key', 'sk-ant-test'); });

test('question longue : envoyée en entier ; Maj + Entrée va à la ligne, la zone grandit puis se vide', async ({ page }) => {
  await claudeOn(page);
  const bodies = await fakeClaude(page, ['Voici le mail.']);
  await boot(page);
  await seedMeetings(page);
  const input = page.locator('#chat-input');
  const long = `Rédige un mail au BET fluides pour le projet Ledona. ${'Rappelle les diamètres des réseaux à confirmer, le planning du lot et la date de la prochaine réunion de synthèse. '.repeat(4)}`;
  expect(long.length).toBeGreaterThan(300); // l'ancienne limite
  const h0 = await input.evaluate((e) => e.offsetHeight);
  await input.fill(long);
  await input.press('Shift+Enter');
  await input.pressSequentially('Signé Raf');
  await expect(page.locator('#chat .msg.me')).toHaveCount(0); // Maj + Entrée n'envoie pas
  expect(await input.evaluate((e) => e.offsetHeight)).toBeGreaterThan(h0 + 20);
  await input.press('Enter');
  await expect(page.locator('#chat .msg.bot .bubble').last()).toContainText('Voici le mail.');
  expect(bodies[0].messages.at(-1).content).toContain(`${long}\nSigné Raf`);
  await expect(input).toHaveValue('');
  expect(await input.evaluate((e) => e.offsetHeight)).toBeLessThanOrEqual(h0 + 1);
});

test('changer de projet pendant une réponse : la réponse arrive dans sa bulle, le message du projet reste', async ({ page }) => {
  await claudeOn(page);
  await streamClaude(page, 'Le scan 3D intérieur est validé [R1].', { thinkMs: 1500 });
  await boot(page);
  await seedMeetings(page);
  await page.fill('#chat-input', 'Quelles décisions cette semaine ?');
  await page.press('#chat-input', 'Enter');
  await expect(page.locator('#chat-form')).toHaveClass(/busy/);
  await expect(page.locator('#chat')).toHaveAttribute('aria-busy', 'true'); // lecteurs d'écran : lu une fois fini
  await page.locator('#asst-scope').click();
  await page.locator('#sp-list [data-scope="doc"]').first().click();
  await expect(page.locator('#chat .msg-sys')).toContainText('Je réponds maintenant sur');
  await expect(page.locator('#chat-form')).not.toHaveClass(/busy/);
  await expect(page.locator('#chat')).toHaveAttribute('aria-busy', 'false');
  await expect(page.locator('#chat .msg.bot .bubble').last()).toContainText('Le scan 3D intérieur est validé');
  await expect(page.locator('#chat .msg-sys')).toContainText('Je réponds maintenant sur');
  await expect(page.locator('#chat .chat-err')).toHaveCount(0);
});

test('défilement : remonter lire n’est pas interrompu par la réponse, et la fin ne fait pas sauter la conversation', async ({ page }) => {
  await claudeOn(page);
  const answer = `Voici le point sur la semaine [R1].\n${Array.from({ length: 14 }, (_, i) => `- Point ${i + 1} : une décision ou une action à suivre sur le chantier [R1].`).join('\n')}\nC’est tout pour cette semaine.`;
  await streamClaude(page, answer, { thinkMs: 200, wordMs: 25 });
  await boot(page);
  await seedMeetings(page);
  const box = page.locator('#chat');
  const gap = () => box.evaluate((b) => b.scrollHeight - b.scrollTop - b.clientHeight);
  // 1. On reste en bas pendant l'écriture : la conversation suit le texte
  await page.fill('#chat-input', 'Fais le point');
  await page.press('#chat-input', 'Enter');
  await expect(page.locator('#chat .msg.bot .bubble').last()).toContainText('Point 6');
  expect(await gap()).toBeLessThan(40);
  await expect(page.locator('#chat-form')).not.toHaveClass(/busy/);
  // À la fin, les sources s'ajoutent sous la réponse sans faire défiler : on voit toujours la fin du texte
  await expect(page.locator('#chat .chat-src')).toBeVisible();
  expect(await gap()).toBeGreaterThan(20);
  // 2. On remonte lire pendant l'écriture : la conversation ne redescend pas
  await page.fill('#chat-input', 'Et la semaine prochaine ?');
  await page.press('#chat-input', 'Enter');
  // La 2e réponse (la 1re contient déjà « Point 3 » : on remonterait avant que la nouvelle bulle n'arrive)
  const second = page.locator('#chat .msg.bot .bubble').nth(1);
  await expect(second).toContainText('Point 3');
  await box.evaluate((b) => { b.scrollTop = 0; });
  await expect(second).toContainText('Point 12');
  expect(await box.evaluate((b) => b.scrollTop)).toBe(0);
  await expect(page.locator('#chat-form')).not.toHaveClass(/busy/);
  expect(await box.evaluate((b) => b.scrollTop)).toBe(0);
});

test('Échap arrête la réponse en cours', async ({ page }) => {
  await claudeOn(page);
  await streamClaude(page, 'Une réponse qui n’arrivera jamais.', { thinkMs: 20000 });
  await boot(page);
  await seedMeetings(page);
  await page.fill('#chat-input', 'Quelles décisions ?');
  await page.press('#chat-input', 'Enter');
  await expect(page.locator('#chat-form')).toHaveClass(/busy/);
  await page.press('#chat-input', 'Escape');
  await expect(page.locator('#chat-form')).not.toHaveClass(/busy/, { timeout: 3000 });
});

const FORMATTED = '## Points clés\n1. Scan 3D *validé* [R1]\n2. Revit\n   - export `IFC`\n\n| Lot | Responsable |\n|---|---|\n| CVC | BET fluides [R1] |';

test('réponse mise en forme (titre, liste numérotée, tableau) ; « Copier » donne un texte propre', async ({ page }) => {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await claudeOn(page);
  await fakeClaude(page, [FORMATTED]);
  await boot(page);
  await seedMeetings(page);
  const bubble = await ask(page, 'Fais le point');
  await expect(bubble.locator('h4')).toHaveText('Points clés');
  await expect(bubble.locator('ol > li')).toHaveCount(2);
  await expect(bubble.locator('ol > li').first().locator('i')).toHaveText('validé');
  await expect(bubble.locator('ol li ul li')).toHaveText('export IFC');
  await expect(bubble.locator('ol li code')).toHaveText('IFC');
  await expect(bubble.locator('table th')).toHaveText(['Lot', 'Responsable']);
  await expect(bubble.locator('table td').nth(1).locator('.src')).toHaveText('1');
  await expect(bubble).not.toContainText('##');
  await expect(bubble).not.toContainText('|');
  await bubble.getByRole('button', { name: 'Copier la réponse' }).click();
  await expect(page.locator('#toasts')).toContainText('Réponse copiée');
  const clip = await page.evaluate(async () => {
    const [it] = await navigator.clipboard.read();
    return { plain: await (await it.getType('text/plain')).text(), html: await (await it.getType('text/html')).text() };
  });
  expect(clip.plain).toBe('Points clés\n1. Scan 3D validé\n2. Revit\n  - export IFC\n\nLot\tResponsable\nCVC\tBET fluides');
  expect(clip.html).toContain('<table border="1"');
  expect(clip.html).not.toContain('class="src"');
});

test('nouvelle conversation : on repart de zéro, « Annuler » remet la conversation et sa suite', async ({ page }) => {
  await claudeOn(page);
  const bodies = await fakeClaude(page, ['Première réponse [R1].', 'Deuxième réponse.']);
  await boot(page);
  await seedMeetings(page);
  await expect(page.locator('#chat-new')).toBeHidden(); // rien à effacer
  await ask(page, 'Quelles décisions cette semaine ?');
  await page.getByRole('button', { name: 'Nouvelle conversation' }).click();
  await expect(page.locator('#chat .chat-hello')).toBeVisible();
  await expect(page.locator('#chat-new')).toBeHidden();
  await expect(page.locator('#chat-input')).toBeFocused();
  await page.locator('#toasts .t-act').click(); // Annuler
  await expect(page.locator('#chat .msg.bot .bubble')).toContainText('Première réponse');
  // La conversation remise continue avec son historique…
  await ask(page, 'Et pour le lot CVC ?');
  expect(bodies[1].messages.length).toBe(3);
  // … une nouvelle conversation part sans
  await page.locator('#chat-new').click();
  await ask(page, 'Et pour le lot CVC ?');
  expect(bodies[2].messages.length).toBe(1);
  await expect(page.locator('#chat .msg.me')).toHaveCount(1);
});

test('nouvelle conversation pendant une réponse : la réponse s’arrête', async ({ page }) => {
  await claudeOn(page);
  await streamClaude(page, 'Une réponse qui n’arrivera jamais.', { thinkMs: 20000 });
  await boot(page);
  await seedMeetings(page);
  await page.fill('#chat-input', 'Quelles décisions ?');
  await page.press('#chat-input', 'Enter');
  await expect(page.locator('#chat-form')).toHaveClass(/busy/);
  await page.locator('#chat-new').click();
  await expect(page.locator('#chat-form')).not.toHaveClass(/busy/, { timeout: 3000 });
  await expect(page.locator('#chat .chat-hello')).toBeVisible();
});

/** Nouvelle conversation, et attend que l'accueil ait affiché ses conversations récentes. */
async function newConv(page, n) {
  await page.locator('#chat-new').click();
  await expect(page.locator('#chat .hx-recent .hx-open')).toHaveCount(n);
}

test('historique : rangé après chaque réponse, gardé au rechargement, rouvert et continué ; « Tout voir », recherche, suppression', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('assistant.engine', 'search'));
  await boot(page);
  await seedMeetings(page);
  const recent = page.locator('#chat .hx-recent');
  await expect(page.locator('#chat .chat-hello')).toBeVisible();
  await expect(recent).toBeHidden(); // pas encore de conversation
  await ask(page, 'Qui doit intégrer le scan dans Revit ?');
  await ask(page, 'Et pour les menuiseries ?');
  await newConv(page, 1);
  await expect(recent.getByRole('heading', { name: 'Conversations récentes' })).toBeVisible();
  await expect(recent.locator('.hx-open b')).toHaveText('Qui doit intégrer le scan dans Revit ?');
  await expect(recent.locator('.hx-open small')).toHaveText(/^Toutes les réunions · \d\d:\d\d$/);
  await expect(recent.locator('[data-conv-all]')).toHaveCount(0); // tout est déjà affiché
  // Gardée dans ce navigateur : toujours là après un rechargement
  await page.reload();
  await page.waitForFunction(() => window.__appBoot && window.__app);
  await expect(recent.locator('.hx-open')).toHaveCount(1);
  // Rouverte : ses échanges reviennent ; une nouvelle question la continue (pas de deuxième conversation)
  await recent.locator('.hx-open').click();
  await expect(page.locator('#chat .msg.me')).toHaveCount(2);
  await expect(page.locator('#chat .msg.bot')).toHaveCount(2);
  await expect(page.locator('#chat-input')).toBeFocused();
  await ask(page, 'Qui relance le BET fluides ?');
  await newConv(page, 1);
  // Cinq conversations : les 4 dernières sur l'accueil, la plus récente en haut, et « Tout voir (5) »
  for (const [i, q] of ['Décisions sur le scan', 'Actions de Marc', 'Planning du chantier', 'Familles BIM'].entries()) {
    await ask(page, q);
    await newConv(page, Math.min(4, i + 2));
  }
  await expect(recent.locator('.hx-open b').first()).toHaveText('Familles BIM');
  await expect(recent.locator('[data-conv-all]')).toHaveText('Tout voir (5)');
  await recent.locator('[data-conv-all]').click();
  const list = page.locator('#hx-list');
  await expect(list.locator('.hx-open')).toHaveCount(5);
  await expect(list.locator('.sp-label')).toHaveText(['Aujourd’hui']);
  await expect(page.locator('#hx-q')).toBeFocused();
  // Recherche : tous les mots, questions et réponses comprises, sans tenir compte des accents
  // (« Actions de Marc » : sa réponse cite « Marc relance le BET fluides »)
  await page.fill('#hx-q', 'bet FLUIDES');
  await expect(list.locator('.hx-open b')).toHaveText(['Actions de Marc', 'Qui doit intégrer le scan dans Revit ?']);
  await page.fill('#hx-q', 'planning zzz');
  await expect(list).toHaveText('Aucune conversation ne contient ces mots.');
  await page.fill('#hx-q', '');
  await expect(list.locator('.hx-open')).toHaveCount(5);
  // Supprimer (la corbeille apparaît au survol), puis « Annuler » la remet
  const first = list.locator('.hx-row').first();
  await page.mouse.move(0, 0);
  await expect(first.locator('.hx-del')).toHaveCSS('opacity', '0');
  await first.hover();
  await first.getByRole('button', { name: 'Supprimer la conversation « Familles BIM »' }).click();
  await expect(list.locator('.hx-open')).toHaveCount(4);
  await expect(list.locator('.hx-open').first()).toBeFocused(); // le focus passe à la voisine
  await page.locator('#toasts .toast', { hasText: 'Conversation supprimée.' }).locator('.t-act').click(); // Annuler
  await expect(list.locator('.hx-open')).toHaveCount(5);
  // Échap : retour à l'accueil de l'Assistant
  await page.locator('#hx-q').press('Escape');
  await expect(page.locator('#chat .chat-hello')).toBeVisible();
  await expect(recent.locator('.hx-open')).toHaveCount(4);
  // Une question posée depuis la liste complète la referme
  await recent.locator('[data-conv-all]').click();
  await ask(page, 'Qui valide les familles BIM ?');
  await expect(page.locator('#hx-list')).toHaveCount(0);
});

test('historique : rouvrir une conversation remet son projet ; celles d’un autre compte n’apparaissent pas', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('assistant.engine', 'search'));
  await boot(page);
  await seedMeetings(page);
  await page.evaluate(async () => {
    const { Convs, packConv } = await import('/js/conversations.js');
    const now = Date.now();
    const log = (q) => [{ role: 'me', html: q, text: q }, { role: 'bot', html: '<p>Réponse rangée.</p>' }];
    await Convs.put(packConv({ id: 'c-doc', created: now - 3e5, now: now - 3e5, scope: { type: 'doc', id: 'd1', label: 'Point équipe projet Ledona' }, log: log('Où en est le scan ?'), conv: null }));
    await Convs.put(packConv({ id: 'c-autre', owner: 'autre@exemple.fr', created: now, now, scope: { type: 'all' }, log: log('Question d’un autre compte'), conv: null }));
  });
  await page.reload();
  await page.waitForFunction(() => window.__appBoot && window.__app);
  const recent = page.locator('#chat .hx-recent');
  await expect(recent.locator('.hx-open')).toHaveCount(1);
  await expect(recent.locator('.hx-open b')).toHaveText('Où en est le scan ?');
  await expect(recent.locator('.hx-open small')).toContainText('Point équipe projet Ledona · ');
  await recent.locator('.hx-open').click();
  await expect(page.locator('#chat .msg.bot .bubble')).toHaveText('Réponse rangée.');
  await expect(page.locator('#asst-scope')).toContainText('Point équipe projet Ledona');
});

const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
test.describe('accessibilité', () => {
  test.use({ bypassCSP: true }); // le navigateur de test seulement : pour injecter axe
  for (const theme of ['dark', 'light']) {
    test(`réponse mise en forme : aucune violation WCAG (thème ${theme === 'dark' ? 'sombre' : 'clair'})`, async ({ page }) => {
      await page.addInitScript((t) => localStorage.setItem('transcripteur.theme', t), theme);
      await claudeOn(page);
      await fakeClaude(page, [`${FORMATTED}\n| Élec | Bureau d’études électricité, avec une très longue remarque qui oblige le tableau à défiler dans la bulle |`]);
      await page.setViewportSize({ width: 1600, height: 1000 });
      await boot(page);
      await seedMeetings(page);
      await ask(page, 'Fais le point');
      await page.addStyleTag({ content: '.view.active, .view.active > * { animation: none !important; } .hover-glow { display: none !important; }' });
      await page.mouse.move(1599, 999);
      await page.waitForTimeout(400);
      await page.evaluate((s) => { if (!window.axe) (0, eval)(s); }, AXE);
      const v = await page.evaluate(async () => (await window.axe.run('.pcard.assistant', { runOnly: ['wcag2a', 'wcag2aa', 'best-practice'], resultTypes: ['violations'] }))
        .violations.map((x) => `${x.id} (${x.nodes.length}) : ${x.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`));
      expect(v).toEqual([]);
    });
    test(`historique (accueil et liste complète) : aucune violation WCAG (thème ${theme === 'dark' ? 'sombre' : 'clair'})`, async ({ page }) => {
      await page.addInitScript((t) => { localStorage.setItem('transcripteur.theme', t); localStorage.setItem('assistant.engine', 'search'); }, theme);
      await page.setViewportSize({ width: 1600, height: 1000 });
      await boot(page);
      await seedMeetings(page);
      for (const [i, q] of ['Qui doit intégrer le scan dans Revit ?', 'Actions de Marc', 'Planning du chantier', 'Familles BIM', 'Décisions'].entries()) { await ask(page, q); await newConv(page, Math.min(4, i + 1)); }
      await page.addStyleTag({ content: '.view.active, .view.active > * { animation: none !important; } .hover-glow { display: none !important; }' });
      await page.evaluate((s) => { if (!window.axe) (0, eval)(s); }, AXE);
      const run = () => page.evaluate(async () => (await window.axe.run('.pcard.assistant', { runOnly: ['wcag2a', 'wcag2aa', 'best-practice'], resultTypes: ['violations'] }))
        .violations.map((x) => `${x.id} (${x.nodes.length}) : ${x.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`));
      await page.locator('#chat .hx-row').first().hover(); // corbeille visible
      await page.waitForTimeout(300);
      expect(await run()).toEqual([]);
      await page.locator('[data-conv-all]').click();
      await expect(page.locator('#hx-list .hx-open')).toHaveCount(5);
      await page.locator('#hx-list .hx-row').nth(1).hover();
      await page.waitForTimeout(300);
      expect(await run()).toEqual([]);
    });
  }
});

test('questions de suite : proposées sous la dernière réponse, un clic les pose', async ({ page }) => {
  await claudeOn(page);
  const bodies = await fakeClaude(page, ['Le scan 3D intérieur est validé [R1].\nSuites : Qui valide la maquette ? | Pour quand est le rendu ?', 'Julie valide la maquette [R1].\nSuites : Et le planning ?']);
  await boot(page);
  await seedMeetings(page);
  const bubble = await ask(page, 'Quelles décisions cette semaine ?');
  expect(bodies[0].messages.at(-1).content).toContain('Suites :'); // demandé à Claude
  await expect(bubble).not.toContainText('Suites');
  const next = bubble.getByRole('group', { name: 'Questions de suite' }).getByRole('button');
  await expect(next).toHaveText(['Qui valide la maquette ?', 'Pour quand est le rendu ?']);
  await next.first().click();
  await expect(page.locator('#chat .msg.me').last()).toHaveText('Qui valide la maquette ?');
  await expect(page.locator('#chat .msg.bot .bubble').last()).toContainText('Julie valide la maquette');
  expect(bodies[1].messages.at(-1).content).toMatch(/^Qui valide la maquette \?/);
  expect(bodies[1].messages.at(-2).content).toBe('Le scan 3D intérieur est validé [R1].'); // l'historique sans la ligne de suites
  // Seules les suites de la dernière réponse restent affichées
  await expect(page.locator('#chat .chat-next:visible button')).toHaveText(['Et le planning ?']);
});

// ---------- Cube animé à côté de la réponse ----------
/** Mouvements en cours dans la conversation (Web Animations et animations CSS ; le fondu du halo, une transition, n'en est pas un). */
const chatAnims = (page) => page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running' && !(a instanceof CSSTransition) && document.querySelector('#chat').contains(a.effect?.target)).length);
/** Animations qui tournent encore sur un élément retiré de la page (fuite). */
const lostAnims = (page) => page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running' && a.effect?.target && !a.effect.target.isConnected).length);

test('cube : il réfléchit, s’active quand les mots arrivent, suit la conversation réaffichée, puis tourne doucement', async ({ page }) => {
  await claudeOn(page);
  await streamClaude(page, Array.from({ length: 40 }, (_, i) => `mot${i}`).join(' '), { thinkMs: 1500, wordMs: 60 });
  await boot(page);
  await seedMeetings(page);
  // Au repos : « Pose-moi une question », et le cube tourne doucement, en continu
  await expect(page.locator('#chat .chat-hello p')).toHaveText('Comment je peux t’aider aujourd’hui\u00a0?');
  await expect(page.locator('#chat .chat-hello .bot-ico.cube .tcube')).toHaveAttribute('data-state', 'calm');
  expect(await chatAnims(page)).toBeGreaterThan(1);
  // Les couches tournent pour de vrai : un petit cube a bougé au bout de quelques secondes
  const pose = () => page.locator('#chat .chat-hello .tc-cb').evaluateAll((els) => els.map((e) => getComputedStyle(e).transform).join('|'));
  const p0 = await pose();
  await expect.poll(pose, { timeout: 6000 }).not.toBe(p0);
  await page.fill('#chat-input', 'Quelles décisions ?');
  await page.press('#chat-input', 'Enter');
  const live = page.locator('#chat .msg.tc-live .bot-ico .tcube');
  await expect(live).toHaveAttribute('data-state', 'think');
  await expect(page.locator('#chat .msg.tc-live .think-txt')).toHaveText('Claude réfléchit…');
  await expect.poll(() => chatAnims(page)).toBeGreaterThan(0);
  // Changer de projet réaffiche la conversation : le cube animé reste à côté de la réponse
  await page.locator('#asst-scope').click();
  await page.locator('#sp-list [data-scope="doc"]').first().click();
  await expect(page.locator('#chat .msg-sys')).toContainText('Je réponds maintenant sur');
  await expect(live).toHaveCount(1);
  await expect(live).toHaveAttribute('data-state', 'speak');
  await expect(page.locator('#chat-form')).not.toHaveClass(/busy/);
  await expect(page.locator('#chat .msg.tc-live')).toHaveCount(0);
  // Le cube se résout, se pose, puis continue de tourner doucement à côté de la dernière réponse (un seul cube animé)
  await expect(page.locator('#chat .msg.bot .tcube[data-state="calm"]')).toHaveCount(1, { timeout: 8000 });
  await expect(page.locator('#chat .tcube')).toHaveCount(1);
  expect(await chatAnims(page)).toBeGreaterThan(1);
  expect(await lostAnims(page)).toBe(0);
  // Nouvelle question : l'ancien cube redevient un dessin fixe, rien ne continue de tourner hors de la page
  await page.fill('#chat-input', 'Et ensuite ?');
  await page.press('#chat-input', 'Enter');
  await expect(page.locator('#chat .msg.tc-live .tcube')).toHaveCount(1);
  await expect(page.locator('#chat .tcube')).toHaveCount(1);
  expect(await lostAnims(page)).toBe(0);
  await expect(page.locator('#chat .msg.bot .tcube[data-state="calm"]')).toHaveCount(1, { timeout: 15000 });
  await expect(page.locator('#chat .msg.bot .bot-ico .tc-svg')).toHaveCount(1);
  expect(await lostAnims(page)).toBe(0);
});

test('cube : rien ne bouge quand le système demande de réduire les animations', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await claudeOn(page);
  await streamClaude(page, Array.from({ length: 30 }, (_, i) => `mot${i}`).join(' '), { thinkMs: 800, wordMs: 60 });
  await boot(page);
  await seedMeetings(page);
  // Au repos : le cube dessiné, immobile
  await expect(page.locator('#chat .chat-hello .bot-ico.cube .tc-svg')).toHaveCount(1);
  expect(await chatAnims(page)).toBe(0);
  await page.fill('#chat-input', 'Quelles décisions ?');
  await page.press('#chat-input', 'Enter');
  await expect(page.locator('#chat .msg.tc-live .tcube')).toHaveAttribute('data-state', 'think');
  expect(await chatAnims(page)).toBe(0);
  await expect(page.locator('#chat .msg.tc-live .tcube')).toHaveAttribute('data-state', 'speak');
  expect(await chatAnims(page)).toBe(0);
  await expect(page.locator('#chat-form')).not.toHaveClass(/busy/);
  await page.waitForTimeout(1500);
  expect(await chatAnims(page)).toBe(0);
});

test('Bouton sous la conversation : « Brancher une IA » sans clé, « Changer d’IA » quand une IA est branchée', async ({ page }) => {
  await boot(page);
  const button = page.locator('#ai-connect');
  const pop = page.locator('#ai-pop');
  await expect(button).toHaveText('Brancher une IA');
  await button.click();
  await expect(pop.locator('.ai-pop-title')).toHaveText('Brancher une IA');
  await pop.locator('[data-ai="claude"]').click();
  await pop.locator('.ai-key input').fill('sk-ant-test');
  await pop.locator('.ai-key button[type="submit"]').click();
  await expect(button).toHaveText('Changer d’IA');
  await button.click();
  await expect(pop.locator('.ai-pop-title')).toHaveText('Changer d’IA');
  await expect(pop).toHaveAttribute('aria-label', 'Changer d’IA');
  // Clé effacée : Claude reste choisi, mais n'est plus branché
  await pop.locator('[data-ai-settings]').click();
  await page.locator('#asst-key-clear').click();
  await expect(button).toHaveText('Brancher une IA');
});
