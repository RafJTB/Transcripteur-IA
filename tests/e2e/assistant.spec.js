// Assistant : recherche simple, Claude (serveur simulé), périmètre (dossier ou réunion).
import { test, expect, boot, seedMeetings } from './helpers.js';

async function ask(page, q) {
  const n = await page.locator('#chat .msg.bot').count();
  await page.fill('#chat-input', q);
  await page.press('#chat-input', 'Enter');
  await expect(page.locator('#chat .msg.bot')).toHaveCount(n + 1);
  await expect(page.locator('#chat-form')).not.toHaveClass(/busy/);
  return page.locator('#chat .msg.bot .bubble').last();
}

/** Faux serveur Claude : répond en flux (SSE) et garde les requêtes reçues. */
async function fakeClaude(page, replies) {
  const bodies = [];
  await page.route('https://api.anthropic.com/**', (route) => {
    const body = JSON.parse(route.request().postData());
    bodies.push(body);
    const text = replies[Math.min(bodies.length - 1, replies.length - 1)];
    const ev = (t, d) => `event: ${t}\ndata: ${JSON.stringify(d)}\n\n`;
    route.fulfill({
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
      body: ev('message_start', { type: 'message_start', message: { id: `m${bodies.length}`, type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, usage: { input_tokens: 10, output_tokens: 0 } } })
        + ev('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } })
        + ev('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } })
        + ev('content_block_stop', { type: 'content_block_stop', index: 0 })
        + ev('message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 20 } })
        + ev('message_stop', { type: 'message_stop' }),
    });
  });
  return bodies;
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
  expect(r1.model).toBe('claude-opus-5-5');
  expect(r1.output_config).toEqual({ effort: 'medium' });
  expect(r1.cache_control).toEqual({ type: 'ephemeral' });
  expect(r1.system).toContain('<extraits>');
  expect(r1.system).toContain('scan 3D');
  expect(r2.system).toBe(r1.system); // mêmes extraits : le cache sert au 2e tour
  expect(r2.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
  expect(r2.messages.at(-1).content).toContain('C’est Julie');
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
  await expect(pop.locator('.ai-opt')).toHaveText([/Claude/, /ChatGPT/, /Gemini/, /Local/]);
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
