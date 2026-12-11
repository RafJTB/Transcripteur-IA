// Carte du projet pour Obsidian : une note par module JS, reliée aux modules qu'elle utilise.
// La vue graphique d'Obsidian montre alors l'architecture réelle de l'appli.
//
//   node tools/carte.mjs          → régénère le dossier carte/
//   node tools/carte.mjs --check  → vérifie seulement que carte/ est à jour (sortie 1 sinon)
//
// Les liens viennent du code : toute chaîne './x.js' ou '../x.js' d'un module
// (import, import() dynamique, new Worker(new URL(...)), constantes d'adresse).

import { readFileSync, readdirSync, writeFileSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OUT = 'carte';
const DIRS = [
  { dir: 'js', group: 'moteur' },
  { dir: 'js/ui', group: 'interface' },
  { dir: 'js/vendor', group: 'bibliotheques' },
];

function listModules() {
  const mods = [];
  for (const { dir, group } of DIRS) {
    for (const f of readdirSync(path.join(ROOT, dir)).filter((f) => f.endsWith('.js')).sort()) {
      mods.push({ file: `${dir}/${f}`, base: f.slice(0, -3), group });
    }
  }
  // Deux modules du même nom (js/spaces.js et js/ui/spaces.js) : celui de l'interface prend « (interface) ».
  const count = {};
  for (const m of mods) count[m.base] = (count[m.base] || 0) + 1;
  for (const m of mods) m.name = count[m.base] > 1 && m.group === 'interface' ? `${m.base} (interface)` : m.base;
  return mods;
}

// Première ligne de commentaire du fichier, pour dire en une phrase à quoi il sert.
function describe(src) {
  const lines = src.split('\n');
  const out = [];
  for (const raw of lines) {
    const l = raw.trim();
    if (l.startsWith('//')) {
      const t = l.replace(/^\/\/\s?/, '');
      if (/^\s/.test(t) || !t) break; // exemple de code indenté ou ligne vide : fin de la description
      out.push(t);
    }
    else if (l.startsWith('/*')) { out.push(l.replace(/^\/\*+\s?/, '').replace(/\*\/.*$/, '')); break; }
    else if (out.length || l) break;
  }
  let text = out.join(' ').trim();
  if (text.length > 300) text = `${text.slice(0, 297)}…`;
  // Un « [[ » venu du code deviendrait un faux lien dans Obsidian : on l'échappe.
  return text.replace(/\[\[/g, '\\[\\[').replace(/\]\]/g, '\\]\\]');
}

export function buildCarte() {
  const mods = listModules();
  const byFile = new Map(mods.map((m) => [m.file, m]));
  const notes = new Map();

  for (const m of mods) {
    const src = readFileSync(path.join(ROOT, m.file), 'utf8');
    const deps = new Set();
    for (const [, rel] of src.matchAll(/['"](\.{1,2}\/[^'"\s]+\.js)['"]/g)) {
      const target = path.posix.normalize(path.posix.join(path.posix.dirname(m.file), rel));
      const d = byFile.get(target);
      if (d && d !== m) deps.add(d.name);
    }
    const lines = src.split('\n').length;
    const desc = describe(src);
    const body = [
      '<!-- Note générée par node tools/carte.mjs : ne pas modifier à la main. -->',
      '',
      desc || '_Pas de description en tête du fichier._',
      '',
      `Fichier : \`${m.file}\` (${lines} lignes)`,
      '',
      '## Utilise',
      ...(deps.size ? [...deps].sort().map((d) => `- [[${d}]]`) : ['_Aucun autre module._']),
      '',
    ].join('\n');
    notes.set(`${OUT}/${m.group}/${m.name}.md`, body);
  }

  notes.set(`${OUT}/Carte du projet.md`, [
    '<!-- Note générée par node tools/carte.mjs : ne pas modifier à la main. -->',
    '',
    'Une note par module JavaScript de l\'appli. Chaque lien `[[...]]` correspond à un module que le fichier utilise.',
    'Ouvre la vue graphique (`Ctrl + G`) pour voir l\'architecture.',
    '',
    '## Points d\'entrée',
    '- [[boot]] : chargé en premier par `index.html` (version, mode hors connexion).',
    '- [[app]] : démarre l\'interface.',
    '',
    '## Les trois familles',
    '- `moteur/` : la logique (audio, transcription, IA, stockage, export).',
    '- `interface/` : ce qu\'on voit à l\'écran, découpé par thème.',
    '- `bibliotheques/` : le code externe copié dans `js/vendor/`.',
    '',
    '## Mettre à jour',
    'Ces notes sont produites par `node tools/carte.mjs`. Un test vérifie qu\'elles suivent le code.',
    '',
  ].join('\n'));
  return notes;
}

function listExisting(dir, acc = []) {
  if (!existsSync(path.join(ROOT, dir))) return acc;
  for (const e of readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const p = `${dir}/${e.name}`;
    if (e.isDirectory()) listExisting(p, acc);
    else acc.push(p);
  }
  return acc;
}

// Différences entre le dossier carte/ et ce que le code donne aujourd'hui.
export function staleNotes() {
  const notes = buildCarte();
  const bad = [];
  for (const [p, body] of notes) {
    const f = path.join(ROOT, p);
    if (!existsSync(f) || readFileSync(f, 'utf8') !== body) bad.push(p);
  }
  for (const p of listExisting(OUT)) if (!notes.has(p)) bad.push(p);
  return bad;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  if (process.argv.includes('--check')) {
    const bad = staleNotes();
    if (bad.length) { console.error(`Carte périmée (${bad.length}) : lance node tools/carte.mjs\n${bad.join('\n')}`); process.exit(1); }
    console.log('Carte à jour.');
  } else {
    const notes = buildCarte();
    rmSync(path.join(ROOT, OUT), { recursive: true, force: true });
    for (const [p, body] of notes) {
      mkdirSync(path.dirname(path.join(ROOT, p)), { recursive: true });
      writeFileSync(path.join(ROOT, p), body);
    }
    console.log(`${notes.size} notes écrites dans ${OUT}/.`);
  }
}
