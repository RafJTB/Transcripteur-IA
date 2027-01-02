// Service worker : en-têtes de sécurité et d'isolation, et mode hors connexion.
// - Isolation : ajoute COOP/COEP aux réponses du site pour activer crossOriginIsolated
//   (SharedArrayBuffer → WASM multithread). GitHub Pages ne permet pas d'envoyer ces en-têtes.
// - Fichiers du site : toujours redemandés au serveur d'abord (cache: 'no-cache'), pour ne jamais
//   mélanger ancienne et nouvelle version. La copie gardée ne sert que si le réseau ne répond pas.
// - Fichiers du CDN (adresses avec un numéro de version, donc qui ne changent jamais) : copie gardée
//   d'abord, réseau sinon. Il ne reste que le .wasm du moteur de calcul, vérifié par transformers-loader.js.
//   Les modèles d'IA sont gardés par la bibliothèque elle-même.
// - Workers (IA locale) : la CSP de index.html, écrite dans une balise meta, ne s'applique pas à eux.
//   Leur script reçoit ici la sienne (WORKER_CSP).
// Version : 2027-01-02-8
const APP_CACHE = 'rjb-app';
const CDN_CACHE = 'rjb-cdn';

// Tout ce qu'il faut pour ouvrir l'appli sans réseau. Un test vérifie que chaque fichier de js/ y est.
const APP_FILES = [
  './', 'index.html', 'confidentialite.html', 'styles.css', 'manifest.webmanifest', 'logo.svg',
  'icons/favicon-32.png', 'icons/apple-touch-icon.png', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/icon.svg', 'icons/logo-120.png',
  'assets/bg.webp', 'assets/fonts/sora-300.woff2',
  ...['aurore-boreale', 'beton-lumiere', 'bokeh', 'dunes', 'maquette-filaire', 'montagnes-brume', 'nebuleuse', 'ocean-profond',
    'plan-architecte', 'soie', 'topographie', 'ville-nuit'].flatMap((n) => [`assets/fonds/${n}.webp`, `assets/fonds/${n}-mini.webp`]),
  ...['claude', 'cohere', 'elevenlabs', 'gemini', 'gladia', 'groq', 'microsoft', 'mistral', 'openai'].map((n) => `assets/logos/${n}.svg`),
  ...['actionboard', 'actions', 'ai-providers', 'app', 'asr-worker', 'assistant', 'audio', 'benchmarks', 'boot', 'calendar', 'calibration',
    'claude-export', 'cloud-asr', 'cloud', 'config', 'conversations', 'exporters', 'history', 'html', 'key-vault', 'insights', 'today', 'langid', 'lexicon', 'live',
    'llm-worker', 'monitor', 'news', 'opus-ogg', 'outlook', 'pcm-worklet', 'pdf', 'perso', 'photo', 'player', 'presentation', 'projects', 'report', 'spaces',
    'speaker-worker', 'speakers', 'micro-link', 'relay', 'micro-phone', 'phone-mixer', 'phone-track', 'wake-lock', 'transformers-loader', 'translate-worker', 'translate', 'verify', 'voices', 'voxtral-engine', 'cohere-engine'].map((n) => `js/${n}.js`),
  ...['account', 'actions-board', 'ai-aura', 'assistant', 'assistant-size', 'calendar-ui', 'cloud-engine', 'compare', 'core', 'dashboard', 'diagnostic', 'duel', 'carousel', 'folder-carousel', 'page-hero', 'phone-mic', 'drawer', 'direct',
    'doc-tabs', 'doc', 'empty', 'engine', 'focus', 'fluidity', 'motion', 'history', 'keys-ui', 'glass-gl', 'hover-glow', 'liquid-tabs', 'news', 'notifs', 'phone-home', 'interface', 'side-tools', 'onboarding', 'pages',
    'pdf-tab', 'recording', 'report-ui', 'settings-ui', 'sound', 'round-table', 'orb', 'sphere', 'metal', 'metal-touch', 'grains', 'clips', 'today', 'dictation', 'space-audio', 'space-chat', 'spaces', 'speakers', 'storage-ui', 'transcription',
    'translation', 'undo', 'verify-ui', 'views'].map((n) => `js/ui/${n}.js`),
  ...['anthropic-sdk', 'docx', 'fast-png', 'helvetica-widths', 'iobuffer', 'jpeg-js', 'liquidglass', 'ort-wasm-simd-threaded', 'ort-wasm-simd-threaded.asyncify', 'pako',
    'qrcode', 'supabase', 'transformers'].map((n) => `js/vendor/${n}.js`),
];

// Une seule copie par fichier : « styles.css?v=… » et « styles.css » partagent la même place.
const keyOf = (url) => { const u = new URL(url); u.search = ''; u.hash = ''; return u.href; };
const CDN = /^https:\/\/cdn\.jsdelivr\.net\/npm\/(@[^/]+\/)?[^/@]+@\d/;
const MODELS_PATH = /\/models\//;

self.addEventListener('install', (event) => {
  self.skipWaiting();
  // Copie complète à chaque nouvelle version. Un fichier manquant ne bloque pas l'installation.
  event.waitUntil(caches.open(APP_CACHE).then((cache) => Promise.all(APP_FILES.map((f) =>
    fetch(new Request(f, { cache: 'reload' })).then((res) => (res.ok ? cache.put(keyOf(res.url || new URL(f, self.location).href), res) : null)).catch(() => null)
  ))));
});
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

// Workers : seulement le code du site (aucun import d'un autre site, aucun code fabriqué à partir de texte),
// plus la compilation du WebAssembly du moteur de calcul. Vérifié avec Whisper, sur processeur et en WebGPU.
const WORKER_CSP = "script-src 'self' 'wasm-unsafe-eval'";

function secure(res, req) {
  if (res.status === 0) return res;
  const headers = new Headers(res.headers);
  headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  headers.set('Cross-Origin-Embedder-Policy', 'credentialless');
  headers.set('Cross-Origin-Resource-Policy', 'same-origin');
  // Sécurité (GitHub Pages ne permet pas d'envoyer ces en-têtes) : pas d'interprétation hasardeuse des types,
  // pas de référent, et pour la page elle-même : jamais affichée dans le cadre d'un autre site, accès limités.
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Referrer-Policy', 'no-referrer');
  if (req.destination === 'worker' || req.destination === 'sharedworker') headers.set('Content-Security-Policy', WORKER_CSP);
  if (req.mode === 'navigate') {
    headers.set('X-Frame-Options', 'SAMEORIGIN');
    headers.set('Content-Security-Policy', "frame-ancestors 'self'");
    headers.set('Permissions-Policy', 'camera=(), geolocation=(), payment=(), usb=(), microphone=(self), display-capture=(self)');
  }
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

async function fromSite(req) {
  const cache = await caches.open(APP_CACHE);
  try {
    const res = await fetch(req, { cache: 'no-cache' });
    // models/ (Whisper Base, Qui parle ?, traduction de l’anglais : 217 Mo) : déjà gardé par Transformers.js dans son propre cache, pas en double ici
    if (res.ok && req.method === 'GET' && res.type === 'basic' && !MODELS_PATH.test(new URL(req.url).pathname)) cache.put(keyOf(req.url), res.clone()).catch(() => {});
    return secure(res, req);
  } catch (err) {
    // Hors connexion : la dernière copie gardée. Pour une page, l'appli elle-même.
    const kept = (await cache.match(keyOf(req.url))) || (req.mode === 'navigate' ? await cache.match(keyOf(new URL('./', self.location).href)) : null);
    if (kept) return secure(kept, req);
    throw err;
  }
}

async function fromCdn(req) {
  const cache = await caches.open(CDN_CACHE);
  const kept = await cache.match(req.url);
  if (kept) return kept;
  const res = await fetch(req);
  if (res.ok && res.type === 'cors') cache.put(req.url, res.clone()).catch(() => {});
  return res;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === self.location.origin) {
    if (req.cache === 'only-if-cached' && req.mode !== 'same-origin') return;
    event.respondWith(fromSite(req));
  } else if (CDN.test(req.url)) {
    event.respondWith(fromCdn(req));
  }
});
