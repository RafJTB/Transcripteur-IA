// Choix du moteur de transcription : un modèle sur l'appareil (state.modelId) ou une IA en ligne
// (state.asrCloud). Clé API (partagée avec l'assistant pour Gemini et ChatGPT), accord avant le premier envoi,
// et textes de l'interface qui disent où part l'audio.

import { ASR_CLOUD, asrKeyName, asrWho, checkKey, costFor, fmtCost, fmtRate } from '../cloud-asr.js';
import { $, $$, ask, lsGet, state, store, toast } from './core.js';
import { keepKey } from './keys-ui.js';

export const cloudKey = (p) => lsGet(asrKeyName(p), '');
export const saveCloudKey = (p, v) => keepKey(asrKeyName(p), v);

/**
 * Formulaire de clé (choix du moteur ou page Modèles) : vérifie la clé auprès du fournisseur,
 * l'enregistre et choisit ce moteur. Renvoie true si c'est fait.
 */
export async function submitKeyForm(form) {
  const p = form.dataset.p;
  const input = form.querySelector('input');
  const err = form.querySelector('.eng-key-err');
  const btn = form.querySelector('button[type="submit"]');
  const v = input.value.trim();
  err.textContent = '';
  if (!v) { err.textContent = 'Colle ta clé API dans le champ.'; input.focus(); return false; }
  btn.disabled = true;
  btn.textContent = 'Vérification…';
  try {
    await checkKey(p, v);
  } catch (e) {
    err.textContent = e.message;
    btn.disabled = false;
    btn.textContent = 'Ajouter';
    input.focus();
    return false;
  }
  saveCloudKey(p, v);
  setCloudEngine(p);
  toast(`Clé ${ASR_CLOUD[p].label} ajoutée : tes transcriptions se feront en ligne avec ${ASR_CLOUD[p].label}.`, 'ok', 4500);
  return true;
}

/** Moteur en ligne choisi (même sans clé : on la demandera). */
export const cloudEngine = () => (state.asrCloud && ASR_CLOUD[state.asrCloud] ? state.asrCloud : null);

/** Termes du lexique (« Toutes les corrections ») : ils aident l'IA en ligne à bien écrire les noms. */
export function lexiconTerms() {
  const out = [];
  for (const e of state.lexicon || []) {
    if (e.enabled === false) continue;
    const t = String(e.to || '').trim();
    if (t && t.length <= 60 && !out.includes(t)) out.push(t);
  }
  return out;
}

/** Prix estimé pour cette durée d'audio, lexique compris (« ≈ 0,19 $ »). */
export const priceFor = (p, seconds) => fmtCost(costFor(p, seconds, { vocab: lexiconTerms().length }), p);

/** Accord avant le premier envoi de l'audio à ce fournisseur (avec le prix estimé pour ce fichier). */
export async function cloudConsent(p, durationS = 0) {
  if (store.get(`asr.consent.${p}`) === '1') return true;
  const c = ASR_CLOUD[p];
  const price = durationS > 0 ? `Prix estimé pour cet audio : ${priceFor(p, durationS)}, facturé par ${c.company} sur ton compte.` : `Facturé par ${c.company} sur ton compte : environ ${fmtRate(p)} d’audio.`;
  const r = await ask(
    `Envoyer l’audio à ${c.company} ?`,
    `Pour transcrire, ton audio est envoyé à ${asrWho(p)} avec ta clé API, puis le texte revient ici. ${price} Les modèles « Sur ton PC » restent gratuits et ne laissent rien sortir.`,
    'Envoyer et transcrire',
    { checkbox: `Ne plus me le demander pour ${c.label}` }
  );
  if (!r) return false;
  if (r.checked) store.set(`asr.consent.${p}`, '1');
  return true;
}

/** Change de moteur : null (modèle sur l'appareil) ou un moteur en ligne (ASR_IDS). */
export function setCloudEngine(p) {
  state.asrCloud = p && ASR_CLOUD[p] ? p : null;
  if (state.asrCloud) store.set('asr.cloud', state.asrCloud);
  else store.del('asr.cloud');
  renderEngineTexts();
}

const CLOUD_PATH = '<path d="M7 18a4.5 4.5 0 0 1-.6-9 6 6 0 0 1 11.4 1.6A3.8 3.8 0 0 1 17.5 18z"/>';
const LOCK = '<svg viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';
const CLOUD_ICO = `<svg viewBox="0 0 24 24">${CLOUD_PATH}</svg>`;
const KEYS = '<kbd>Ctrl</kbd> + <kbd>Entrée</kbd>';

/** Textes qui disent où l'audio est traité : carte Transcription, page Enregistrer. */
export function renderEngineTexts() {
  const p = cloudEngine();
  const c = p && ASR_CLOUD[p];
  const co = $('#eng-send-co');
  if (co && c) co.textContent = c.company;
  renderGoHint();
  $$('[data-engine-note]').forEach((el) => { el.hidden = !c; });
  // Sous le dock : « Tout se règle tout seul », remplacé par l'avertissement d'envoi quand une IA en ligne transcrit
  if ($('#rec-tip')) $('#rec-tip').hidden = !!c;
}

/** Où l'audio de cette transcription a été transcrit (pour les textes de confidentialité). */
export const audioPlace = (doc) => (doc?.cloud && ASR_CLOUD[doc.cloud] ? `L’audio a été transcrit en ligne par ${asrWho(doc.cloud)}.` : 'L’audio, lui, ne quitte pas ton PC.');

/** Ligne sous « Transcrire » : où part l'audio (le prix est dans le choix du moteur). */
export function renderGoHint() {
  const el = $('#go-hint');
  if (!el) return;
  const p = cloudEngine();
  el.classList.toggle('online', !!p);
  el.innerHTML = p ? `${CLOUD_ICO}Envoyé à ${ASR_CLOUD[p].company} · ${KEYS}` : `${LOCK}Traitement local · ${KEYS}`;
}
