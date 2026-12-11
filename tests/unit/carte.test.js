// La carte Obsidian (dossier carte/) doit suivre le code : sinon, lancer node tools/carte.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCarte, staleNotes } from '../../tools/carte.mjs';

test('carte du projet à jour (sinon : node tools/carte.mjs)', () => {
  assert.deepEqual(staleNotes(), []);
});

test('carte : chaque lien pointe vers une note qui existe', () => {
  const notes = buildCarte();
  const names = new Set([...notes.keys()].map((p) => p.split('/').pop().slice(0, -3)));
  for (const [p, body] of notes) {
    for (const [, link] of body.replace(/`[^`]*`/g, "").matchAll(/(?<!\\)\[\[([^\]]+)\]\]/g)) assert.ok(names.has(link), `${p} → [[${link}]] introuvable`);
  }
});

test('carte : les modules connus sont reliés comme dans le code', () => {
  const notes = buildCarte();
  const pages = notes.get('carte/interface/pages.md');
  assert.match(pages, /\[\[glass-gl\]\]/);
  assert.match(notes.get('carte/interface/glass-gl.md'), /\[\[liquidglass\]\]/);
  assert.match(notes.get('carte/bibliotheques/fast-png.md'), /\[\[pako\]\]/);
});
