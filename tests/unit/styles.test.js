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

/** Chaque règle de la feuille : son contexte (@media, @container…) et son sélecteur, dans l'ordre. */
function rules() {
  const out = [];
  const stack = [];
  let buf = '';
  for (const ch of bare) {
    if (ch === '{') {
      const pre = buf.trim().replace(/\s+/g, ' ').replace(/\s*,\s*/g, ', ');
      if (!pre.startsWith('@') && !stack.some((p) => /^@(-webkit-)?keyframes\b/.test(p))) out.push({ ctx: stack.join(' > '), sel: pre });
      stack.push(pre);
      buf = '';
    } else if (ch === '}') { stack.pop(); buf = ''; } else if (ch === ';') buf = ''; else buf += ch;
  }
  return out;
}

// Sélecteurs écrits à plusieurs endroits (même contexte) : chaque retouche ajoutée plus loin rend la
// règle d'origine trompeuse. Le 13/12/2026, 116 doublons ont été ramenés à 81 sans rien changer à
// l'affichage ; ceux qui restent ne peuvent pas être regroupés sans changer l'ordre de la cascade.
const MAX_DOUBLONS = 74;
test('styles.css : pas de nouveau sélecteur écrit à deux endroits (regrouper avec la règle existante)', () => {
  const count = new Map();
  for (const { ctx, sel } of rules()) {
    if (/^:root(\[data-theme='\w+'\])?$/.test(sel)) continue; // variables : une section peut avoir les siennes
    const key = `${ctx ? ctx + ' → ' : ''}${sel}`;
    count.set(key, (count.get(key) || 0) + 1);
  }
  const dup = [...count].filter(([, n]) => n > 1).map(([k]) => k);
  assert.ok(dup.length <= MAX_DOUBLONS, `${dup.length} sélecteurs écrits à plusieurs endroits (au plus ${MAX_DOUBLONS}) : regroupe la nouvelle règle avec celle qui existe déjà.\n${dup.join('\n')}`);
  assert.equal(dup.length, MAX_DOUBLONS, `Il n'y a plus que ${dup.length} doublons : baisse MAX_DOUBLONS à ${dup.length} pour garder ce gain.`);
});
