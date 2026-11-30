// IA en ligne (ChatGPT, Gemini) : choix du modèle par défaut et lecture des flux.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chatModels, pickDefault, sseData } from '../../js/ai-providers.js';

test('OpenAI : garde les modèles de conversation, propose le plus récent « complet »', () => {
  const ids = ['gpt-5.6-sol', 'gpt-6.2-sol', 'gpt-6.2-astra', 'gpt-6.2-mini', 'gpt-6.2-astra-2026-11-17', 'gpt-image-2', 'gpt-realtime-6', 'text-embedding-4', 'whisper-2', 'o4-mini', 'gpt-6.1-terra'];
  const chat = chatModels('openai', ids);
  assert.ok(!chat.some((id) => /image|realtime|embedding|whisper/.test(id)));
  assert.equal(chat[0].startsWith('gpt-6.2'), true);
  assert.equal(pickDefault('openai', ids), 'gpt-6.2-astra'); // à version égale : le plus puissant
});

test('Gemini : pro avant flash, sans aperçu ni lite ni modèle d’image', () => {
  const ids = ['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-4-argon', 'gemini-4-pro-preview', 'gemini-pro-latest', 'gemini-3.1-flash-tts-preview', 'gemini-2.5-flash-image', 'text-embedding-005'];
  const chat = chatModels('gemini', ids);
  assert.ok(!chat.some((id) => /tts|image|embedding/.test(id)));
  assert.equal(pickDefault('gemini', ids), 'gemini-4-argon');
  assert.equal(pickDefault('gemini', ['gemini-4-flash', 'gemini-4-pro']), 'gemini-4-pro');
});

test('sans liste : modèle de secours', () => {
  assert.ok(pickDefault('openai', []).startsWith('gpt-'));
  assert.ok(pickDefault('gemini', []).startsWith('gemini-'));
});

test('flux SSE : découpe les données, même coupées en morceaux, et s’arrête à [DONE]', async () => {
  const chunks = ['data: {"a":1}\n', '\ndata: {"a"', ':2}\r\n\r\n', ': commentaire\n\n', 'data: [DONE]\n\ndata: {"a":3}\n\n'];
  const body = new ReadableStream({ start(c) { for (const s of chunks) c.enqueue(new TextEncoder().encode(s)); c.close(); } });
  const out = [];
  for await (const d of sseData(body)) out.push(JSON.parse(d).a);
  assert.deepEqual(out, [1, 2]);
});
