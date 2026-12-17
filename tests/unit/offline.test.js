// Mode hors connexion : le service worker doit garder une copie de chaque fichier de l'appli.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import vm from 'node:vm';

const src = readFileSync(new URL('../../sw.js', import.meta.url), 'utf8');
const sandbox = { self: { addEventListener() {}, location: { href: 'https://exemple.fr/' } }, caches: {}, URL, Request: class {}, Headers: class {}, Response: class {} };
vm.runInNewContext(`${src}\nthis.__files = APP_FILES; this.__cdn = CDN;`, sandbox);
const files = Array.from(sandbox.__files); // tableau du bac à sable recopié dans ce contexte
const root = new URL('../../', import.meta.url);

test('chaque module de js/ est gardé pour le mode hors connexion', () => {
  const all = [
    ...readdirSync(new URL('js/', root)).filter((f) => f.endsWith('.js')).map((f) => `js/${f}`),
    ...readdirSync(new URL('js/ui/', root)).filter((f) => f.endsWith('.js')).map((f) => `js/ui/${f}`),
    ...readdirSync(new URL('js/vendor/', root)).filter((f) => f.endsWith('.js')).map((f) => `js/vendor/${f}`),
  ];
  const missing = all.filter((f) => !files.includes(f));
  assert.deepEqual(missing, [], `à ajouter dans APP_FILES (sw.js) : ${missing.join(', ')}`);
});

test('chaque module est retéléchargé par le filet de sécurité du démarrage (FILES de boot.js)', () => {
  // Si l'appli ne démarre pas, boot.js retélécharge ces fichiers : un module oublié resterait dans sa vieille version
  const boot = readFileSync(new URL('js/boot.js', root), 'utf8');
  const list = boot.match(/var FILES = \[([^\]]*)\]/);
  assert.ok(list, 'liste FILES introuvable dans js/boot.js');
  const listed = [...list[1].matchAll(/'([^']+)'/g)].map((m) => m[1].replace(/\?v=.*$/, ''));
  const missing = files.filter((f) => f.endsWith('.js') && f !== 'sw.js' && !listed.includes(f));
  assert.deepEqual(missing, [], `à ajouter dans FILES (js/boot.js) : ${missing.join(', ')}`);
});

test('chaque fichier de la liste existe (sinon l’appli serait incomplète hors connexion)', () => {
  const ghosts = files.filter((f) => f !== './' && !existsSync(new URL(f, root)));
  assert.deepEqual(ghosts, []);
  assert.ok(files.includes('./') && files.includes('index.html') && files.includes('styles.css'));
});

test('chaque fond d’écran du catalogue est gardé', () => {
  const fonds = readdirSync(new URL('assets/fonds/', root)).filter((f) => f.endsWith('.webp')).map((f) => `assets/fonds/${f}`);
  assert.deepEqual(fonds.filter((f) => !files.includes(f)), []);
});

test('chaque logo d’IA (page Modèles) est gardé', () => {
  const logos = readdirSync(new URL('assets/logos/', root)).filter((f) => f.endsWith('.svg')).map((f) => `assets/logos/${f}`);
  assert.ok(logos.length >= 7);
  assert.deepEqual(logos.filter((f) => !files.includes(f)), []);
});

test('chaque police (chrono) est gardée', () => {
  const fonts = readdirSync(new URL('assets/fonts/', root)).filter((f) => f.endsWith('.woff2')).map((f) => `assets/fonts/${f}`);
  assert.ok(fonts.length >= 1);
  assert.deepEqual(fonts.filter((f) => !files.includes(f)), []);
});

test('CDN : seules les adresses avec un numéro de version sont gardées', () => {
  const cdn = sandbox.__cdn;
  assert.ok(cdn.test('https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2/dist/transformers.min.js'));
  assert.ok(cdn.test('https://cdn.jsdelivr.net/npm/docx@9.15.2/+esm'));
  assert.ok(cdn.test('https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/ort-wasm-simd-threaded.jsep.wasm'));
  assert.ok(!cdn.test('https://cdn.jsdelivr.net/npm/docx/+esm'), 'sans version : peut changer, pas gardé');
  assert.ok(!cdn.test('https://cdn.jsdelivr.net/npm/docx@latest/+esm'));
  assert.ok(!cdn.test('https://huggingface.co/onnx-community/whisper-base/resolve/main/config.json'));
});
