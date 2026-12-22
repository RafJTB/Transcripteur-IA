// Sécurité : données reçues d'autres personnes (espaces) ou de services (calendrier), politique de sécurité de la page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { sanitizeSharedDoc } from '../../js/spaces.js';
import { safeUrl, graphToEvent, meetingLink } from '../../js/calendar.js';
import { esc } from '../../js/html.js';

test('réunion partagée forgée : seuls les champs connus, bons types, tailles limitées', () => {
  const evil = JSON.parse(JSON.stringify({
    title: 'Point <img src=x onerror=alert(1)>', createdAt: 'pas un nombre', durationS: 60, language: 'fr"><script>',
    status: 'running', job: { modelId: 'turbo' }, audioId: 'aud-de-quelqu-un', owner: 'victime@exemple.fr', folderId: 'f1', audioWhere: 'drive',
    remoteSeen: false, verify: { changes: [{ before: '<b>' }] }, liveLag: { avg: '<script>' }, inconnu: 'x',
    segments: [{ text: { toString: 1 }, start: '3', spk: 999, conf: 7, lang: 'fr<', tr: 42 }, null, { text: 'Bonjour', start: 1, end: 2, spk: 1, conf: 0.8 }],
    speakers: [{ name: 'Raf', emb: [1, 2, 3] }, { name: { x: 1 } }],
    event: { title: 'Réunion', start: 1, end: 2, attendees: [{ email: 'client@x.fr' }], joinUrl: 'javascript:alert(1)' },
    actionState: { a: 'done', b: 'pwned', c: { x: 1 } }, actionWho: { a: 'Julie', b: 5 },
    __proto__: { polluted: true },
  }));
  const c = sanitizeSharedDoc(evil);
  for (const k of ['status', 'job', 'audioId', 'owner', 'folderId', 'audioWhere', 'remoteSeen', 'verify', 'liveLag', 'inconnu']) assert.ok(!(k in c), `champ ${k} retiré`);
  assert.equal(c.createdAt, undefined);
  assert.equal(c.language, undefined);
  assert.equal(c.title, 'Point <img src=x onerror=alert(1)>'); // texte gardé tel quel : il est échappé à l'affichage
  assert.equal(c.segments.length, 2);
  assert.equal(typeof c.segments[0].text, 'string');
  assert.equal(c.segments[0].start, 0);
  assert.ok(!('spk' in c.segments[0]) && !('lang' in c.segments[0]) && !('tr' in c.segments[0]));
  assert.ok(!('conf' in c.segments[0]) || c.segments[0].conf <= 1);
  assert.deepEqual(c.segments[1], { text: 'Bonjour', start: 1, end: 2, spk: 1, conf: 0.8 });
  assert.deepEqual(c.speakers, [{ name: 'Raf' }, { name: 'Personne 2' }]);
  assert.deepEqual(c.event, { title: 'Réunion', start: 1, end: 2 });
  assert.deepEqual(c.actionState, { a: 'done' });
  assert.deepEqual(c.actionWho, { a: 'Julie' });
  assert.equal({}.polluted, undefined, 'pas de pollution de prototype');
  assert.equal(sanitizeSharedDoc(null).segments.length, 0);
  assert.equal(sanitizeSharedDoc({ segments: Array(60000).fill({ text: 'a', start: 0 }) }).segments.length, 50000);
});

test('HTML fabriqué par le JS : aucun gestionnaire d’événement écrit dedans (la CSP le bloquerait)', () => {
  // Ex. onerror="…" sur une photo de profil : bloqué par la politique de sécurité, donc jamais exécuté
  const js = new URL('../../js/', import.meta.url);
  const found = readdirSync(js, { recursive: true })
    .filter((f) => f.endsWith('.js') && !f.startsWith('vendor'))
    .flatMap((f) => readFileSync(new URL(f, js), 'utf8').split('\n').flatMap((line, i) => (/\son[a-z]+=["'\\]/i.test(line) ? [`${f}:${i + 1}`] : [])));
  assert.deepEqual(found, []);
});

test('échappement HTML : une seule fonction, texte et attributs sûrs, null et undefined vides', () => {
  assert.equal(esc('<img src=x onerror="alert(1)"> & co'), '&lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; co');
  assert.equal(esc(null), '');
  assert.equal(esc(undefined), '');
  assert.equal(esc(0), '0');
  // Aucune autre copie dans l'appli : une correction faite ici vaut partout
  const js = new URL('../../js/', import.meta.url);
  const copies = readdirSync(js, { recursive: true })
    .filter((f) => f.endsWith('.js') && !f.startsWith('vendor') && readFileSync(new URL(f, js), 'utf8').includes("'&': '&amp;'"));
  assert.deepEqual(copies, ['html.js']);
});

test('bibliothèques : aucun script ne vient d’un CDN, seul le .wasm du moteur de calcul (vérifié)', () => {
  // Un CDN piraté aurait accès à la page (clés API comprises) : les bibliothèques sont copiées dans js/vendor/
  const js = new URL('../../js/', import.meta.url);
  const cdn = /https:\/\/(cdn\.jsdelivr\.net|unpkg\.com|esm\.sh|cdn\.skypack\.dev|cdnjs\.cloudflare\.com)\/[^'"`\s]*/g;
  const found = readdirSync(js, { recursive: true })
    .filter((f) => f.endsWith('.js'))
    .flatMap((f) => [...readFileSync(new URL(f, js), 'utf8').matchAll(cdn)].map((m) => `${f.replace(/\\/g, '/')} ${m[0]}`));
  assert.deepEqual(found, [
    // Le .wasm du moteur, utilisé seulement si son empreinte est la bonne
    'transformers-loader.js https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VERSION}/dist/',
    // Adresse par défaut de Transformers.js, remplacée par transformers-loader.js dès son chargement
    'vendor/transformers.js https://cdn.jsdelivr.net/npm/onnxruntime-web@${ft.versions.web}/dist/',
  ]);
});

test('moteur de calcul : chaque worker attend engineReady(), versions et empreintes cohérentes', () => {
  const read = (f) => readFileSync(new URL(`../../js/${f}`, import.meta.url), 'utf8');
  // Sans engineReady(), le moteur n'a pas son .wasm vérifié et échoue : chaque worker doit l'attendre
  const workers = readdirSync(new URL('../../js/', import.meta.url)).filter((f) => f.endsWith('.js') && read(f).includes('import(TRANSFORMERS_URL)'));
  assert.deepEqual(workers.sort(), ['asr-worker.js', 'llm-worker.js', 'speaker-worker.js', 'translate-worker.js']);
  for (const f of workers) {
    assert.match(read(f), /const \{ engineReady, [^}]*\} = await import\(TRANSFORMERS_URL\)/, f);
    assert.match(read(f), /\n {2}await engineReady\(\);\n/, f);
  }
  // La version du moteur et ses fichiers suivent la copie de Transformers.js
  const loader = read('transformers-loader.js');
  const ort = loader.match(/ORT_VERSION = '([^']+)'/)[1];
  const tf = read('config.js').match(/TRANSFORMERS_VERSION = '([^']+)'/)[1];
  const vendor = read('vendor/transformers.js');
  assert.ok(vendor.startsWith(`/*! @huggingface/transformers ${tf} (Apache-2.0), avec onnxruntime-web ${ort} (MIT)`), 'en-tête de js/vendor/transformers.js');
  assert.ok(vendor.includes(`"${tf}"`) && vendor.includes(`"${ort}"`), 'versions présentes dans la bibliothèque elle-même');
  const wasm = [...loader.matchAll(/'(ort-wasm-[a-z.-]+)': '([0-9a-f]+)'/g)];
  assert.deepEqual(wasm.map((m) => m[1]), ['ort-wasm-simd-threaded.asyncify', 'ort-wasm-simd-threaded']);
  for (const [, name, sha] of wasm) {
    assert.match(sha, /^[0-9a-f]{64}$/, name);
    assert.ok(read(`vendor/${name}.js`).startsWith(`/*! onnxruntime-web ${ort} (MIT), moteur pour ${name}.wasm`), name);
  }
});

test('liens : https uniquement', () => {
  assert.equal(safeUrl('https://teams.microsoft.com/l/meetup-join/x'), 'https://teams.microsoft.com/l/meetup-join/x');
  for (const u of ['javascript:alert(1)', 'JAVASCRIPT:alert(1)', 'data:text/html,<script>', 'http://exemple.fr', 'https://x" onmouseover="a', '', null]) assert.equal(safeUrl(u), '', String(u));
  const e = graphToEvent({ id: '1', subject: 'x', start: { dateTime: '2026-11-20T08:00:00', timeZone: 'UTC' }, end: { dateTime: '2026-11-20T09:00:00', timeZone: 'UTC' }, onlineMeeting: { joinUrl: 'javascript:alert(document.cookie)' }, webLink: 'javascript:1' });
  assert.equal(e.joinUrl, '');
  assert.equal(e.webLink, '');
  assert.equal(meetingLink('javascript:https://teams.microsoft.com/l/meetup-join/x'), 'https://teams.microsoft.com/l/meetup-join/x');
});

test('page : politique de sécurité stricte, aucun script intégré', async () => {
  const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  const csp = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)?.[1] || '';
  assert.match(csp, /script-src 'self' 'wasm-unsafe-eval';/);
  assert.ok(!/script-src[^;]*'unsafe-inline'/.test(csp), 'pas de script intégré autorisé');
  assert.ok(!/script-src[^;]*'unsafe-eval'/.test(csp.replace("'wasm-unsafe-eval'", '')), 'pas d’eval');
  assert.match(csp, /object-src 'none'/);
  assert.match(csp, /base-uri 'self'/);
  assert.ok(!/connect-src[^;]*\s\*[\s;]/.test(csp), 'envois limités aux services utilisés');
  // Transcription en ligne : chaque service appelé depuis le navigateur est autorisé (et seulement son API)
  const { MS_REGIONS } = await import('../../js/cloud-asr.js');
  for (const host of ['api.openai.com', 'generativelanguage.googleapis.com', 'api.mistral.ai', 'api.groq.com', 'api.elevenlabs.io', 'api.gladia.io', ...MS_REGIONS.map((r) => `${r}.api.cognitive.microsoft.com`)]) {
    assert.match(csp, new RegExp(`connect-src[^;]*https://${host.replace(/\./g, '\\.')}[\\s;]`), host);
  }
  assert.ok(html.indexOf('Content-Security-Policy') < html.indexOf('<script'), 'politique avant le premier script');
  const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>/g)];
  assert.equal(inline.length, 0, 'aucun <script> sans src');
  assert.ok(!/\son[a-z]+="/i.test(html), 'aucun gestionnaire d’événement dans le HTML');
  assert.match(html, /<meta name="referrer" content="no-referrer"/);
});

test('workers : leur propre politique de sécurité, ajoutée par le service worker (la balise meta ne les couvre pas)', () => {
  const sw = readFileSync(new URL('../../sw.js', import.meta.url), 'utf8');
  const csp = sw.match(/const WORKER_CSP = "([^"]+)";/)?.[1];
  assert.equal(csp, "script-src 'self' 'wasm-unsafe-eval'", 'code du site seulement, WebAssembly permis, pas d’eval');
  assert.match(sw, /if \(req\.destination === 'worker' \|\| req\.destination === 'sharedworker'\) headers\.set\('Content-Security-Policy', WORKER_CSP\);/);
});

test('adresse Supabase : celle de l’API (/rest/v1/) ou avec « / » final est ramenée à la racine du projet', async () => {
  const { normalizeUrl } = await import('../../js/spaces.js');
  assert.equal(normalizeUrl(' https://AbCd.supabase.co/rest/v1/ '), 'https://abcd.supabase.co');
  assert.equal(normalizeUrl('https://abcd.supabase.co/'), 'https://abcd.supabase.co');
  assert.equal(normalizeUrl('https://abcd.supabase.in'), 'https://abcd.supabase.in');
  assert.equal(normalizeUrl('https://pirate.example.com/'), 'https://pirate.example.com'); // non reconnue : refusée ensuite
});
