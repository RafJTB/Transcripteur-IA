// Feuille de styles : erreurs que le navigateur avale sans rien dire.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../../styles.css', import.meta.url), 'utf8');
// Sans commentaires, et sans les accolades et points-virgules écrits dans des chaînes (content: '}'),
// en gardant les sauts de ligne pour donner le bon numéro de ligne
const bare = css
  .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
  .replace(/"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g, (m) => m.replace(/[{};]/g, '_'));

test('styles.css : accolades équilibrées (une accolade en trop fait ignorer la règle suivante, sans erreur)', () => {
  // Déjà arrivé : une accolade restée après une retouche faisait ignorer @keyframes al-src (aura du menu)
  let depth = 0;
  let line = 1;
  for (const ch of bare) {
    if (ch === '\n') line++;
    else if (ch === '{') depth++;
    else if (ch === '}' && --depth < 0) assert.fail(`accolade fermante en trop, ligne ${line}`);
  }
  assert.equal(depth, 0, 'accolade ouvrante jamais fermée');
});
