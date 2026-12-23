// Mesures des IA (page Analyses) : cohérentes avec les modèles réellement proposés, et duel honnête.
import test from 'node:test';
import assert from 'node:assert/strict';
import { LOCAL, ONLINE, SILENCES, TESTS, UNTESTED, duel, isTie } from '../../js/benchmarks.js';
import { MODELS } from '../../js/config.js';
import { ASR_CLOUD, ASR_IDS } from '../../js/cloud-asr.js';

test('chaque IA de l’appli est là : mesurée, ou dite « pas encore testée »', () => {
  assert.deepEqual([...LOCAL, ...UNTESTED].map((m) => m.id).sort(), MODELS.map((m) => m.id).sort());
  assert.deepEqual(ONLINE.map((o) => o.id).sort(), [...ASR_IDS].sort());
  for (const m of LOCAL) {
    for (const t of TESTS) assert.ok(m.scores[t.id] > 0 && m.scores[t.id] <= 100, `${m.id} ${t.id}`);
    assert.ok(m.invented >= 0 && m.invented <= SILENCES);
  }
});

test('IA en ligne : le chiffre affiché est celui du modèle utilisé (modèle changé = chiffre à refaire)', () => {
  for (const o of ONLINE) assert.equal(o.model.toLowerCase(), ASR_CLOUD[o.id].model.toLowerCase(), o.id);
});

test('duel : un écart trop petit ne donne pas de point, et l’ordre ne change pas le résultat', () => {
  assert.deepEqual(duel('cohere-max', 'turbo').score, [3, 0]);
  assert.equal(duel('cohere-max', 'turbo').rows.find((r) => r.id === 'name').win, null);
  assert.deepEqual(duel('cohere', 'turbo').score, [2, 0]);
  assert.deepEqual(duel('turbo', 'cohere').score, [0, 2]);
  assert.ok(isTie('read', 'turbo', 'cohere') && !isTie('far', 'turbo', 'cohere'));
});
