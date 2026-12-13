// Transformers.js (IA locale : transcription, voix, traduction, assistant) et son moteur de calcul
// ONNX Runtime, sans code venu d'un autre serveur.
// - Le JS de Transformers.js et celui du moteur sont copiés dans js/vendor/ (voir LICENCES.md).
// - Le fichier .wasm du moteur (27 Mo, ou 14 Mo pour les anciens Safari) est trop gros pour le dépôt :
//   il vient de jsDelivr, mais il n'est utilisé que si son empreinte SHA-256 est exactement celle notée
//   ici. Un fichier modifié, même d'un seul octet, est refusé. Sans cette vérification, un .wasm piraté
//   aurait les mêmes pouvoirs qu'un script : le moteur lui donne accès à tout l'environnement du worker.
// Les workers chargent ce module par TRANSFORMERS_URL (config.js), y trouvent tout ce qu'exporte
// Transformers.js, et attendent engineReady() avant de charger un modèle.
import { env } from './vendor/transformers.js';

export * from './vendor/transformers.js';

/** Version du moteur incluse dans Transformers.js 4.3.2 (celle qu'il irait chercher sur jsDelivr). */
export const ORT_VERSION = '1.31.0-dev.20260914-8d85527a0';
export const ORT_CDN = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VERSION}/dist/`;

/** Empreintes SHA-256 des fichiers .wasm du paquet npm onnxruntime-web (identiques sur jsDelivr), vérifiées le 13/12/2026. */
export const ORT_WASM = {
  'ort-wasm-simd-threaded.asyncify': '49871f5a4409519797e127440868a6d1923339d9185907f301a5b2a1d90af082',
  'ort-wasm-simd-threaded': '06ba057753da3847e4c24f02d91ab133455b0817c69a44993a9a53a2146df9e3',
};

// Transformers.js a déjà choisi la version du moteur adaptée au navigateur (sans « asyncify » pour les
// anciens Safari sans WebGPU) et noté ses adresses sur jsDelivr. On garde ce choix, mais le JS du moteur
// vient du site. Tant que engineReady() n'a pas fourni le .wasm vérifié, le moteur le chercherait à côté
// de son JS, dans js/vendor/, où il n'est pas : un oubli échoue, il ne charge rien d'un autre serveur.
const ort = env.backends.onnx.wasm;
const chosen = String(ort.wasmPaths?.wasm ?? '');
const NAME = chosen.startsWith(ORT_CDN) ? chosen.slice(ORT_CDN.length).replace(/\.wasm$/, '') : '';
if (!Object.hasOwn(ORT_WASM, NAME)) {
  throw new Error(`Moteur de calcul inattendu (${chosen || 'aucun'}) : les empreintes de transformers-loader.js ne correspondent pas à cette version de Transformers.js.`);
}
ort.wasmPaths = { mjs: new URL(`./vendor/${NAME}.js`, import.meta.url).href };

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

/** Copie gardée par le service worker (sw.js, cache des fichiers du CDN). */
const dropKept = (url) => globalThis.caches?.open('rjb-cdn').then((c) => c.delete(url)).catch(() => {});

let ready = null;
let refused = false;
/**
 * À attendre avant de charger un modèle. Télécharge le .wasm du moteur (le service worker en garde une
 * copie), vérifie son empreinte et le donne tel quel au moteur, qui ne le redemande pas. Une seule fois
 * par worker ; après un échec (réseau coupé), le prochain appel réessaie.
 */
export function engineReady() {
  ready ??= (async () => {
    const url = ORT_CDN + NAME + '.wasm';
    // Après un refus, la copie gardée par le service worker est effacée avant de redemander le fichier :
    // sinon chaque nouvel essai retomberait dessus.
    if (refused) await dropKept(url);
    const res = await fetch(url).catch((e) => {
      throw new Error(`Pas de connexion à cdn.jsdelivr.net pour télécharger le moteur de calcul, nécessaire la première fois (${e.message}).`);
    });
    if (!res.ok) throw new Error(`Moteur de calcul introuvable sur jsDelivr (erreur ${res.status}).`);
    const bytes = await res.arrayBuffer();
    if (hex(await crypto.subtle.digest('SHA-256', bytes)) !== ORT_WASM[NAME]) {
      refused = true;
      await dropKept(url);
      throw new Error('Le moteur de calcul téléchargé depuis jsDelivr n’est pas le fichier attendu : il a été refusé par sécurité.');
    }
    ort.wasmBinary = bytes;
    // Avant, Transformers.js gardait sa propre copie du moteur (27 Mo) : elle ne sert plus.
    globalThis.caches?.open('transformers-cache')
      .then(async (c) => { for (const r of await c.keys()) if (new URL(r.url).hostname === 'cdn.jsdelivr.net') await c.delete(r); })
      .catch(() => {});
  })();
  ready.catch(() => { ready = null; });
  return ready;
}
