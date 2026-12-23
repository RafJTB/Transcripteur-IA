// Vérification d'une transcription : un modèle plus précis réécoute les passages douteux (ou tout),
// puis on compare. Accord → validé ; nouvelle écoute plus sûre → corrigé (annulable) ; désaccord → « à vérifier ».

import { MODELS, SAMPLE_RATE as SR, isStreaming, pickVariant, speaks } from '../config.js';
import { ASR_CLOUD } from '../cloud-asr.js';
import { decodeToMono16k } from '../audio.js';
import { fmtClock } from '../exporters.js';
import { blockLang, carrySpeakers, compareBlock, diffWords, judgeBlock, planAgain, planBlocks, settled, similarity } from '../verify.js';
import { $, caps, esc, progress, state, store, toast } from './core.js';
import { applyLexiconTo, renderMeta, renderSegments, showPassage } from './doc.js';
import { request } from './engine.js';
import { carryTranslations } from './translation.js';
import { confirmBigDownload, ensureLoaded, getAudio, persist } from './transcription.js';
import { player } from './recording.js';

// Du moins juste au plus juste (« small » : Whisper Small, dans les anciennes transcriptions)
const RANK = { base: 1, small: 2, turbo: 3, cohere: 4, 'cohere-max': 5 };
const clean = ({ vfix, vcheck, vok, vgrp, vseen, vkeep, ...s }) => s;
let seq = 0;
const declined = new Set(); // gros modèles refusés au téléchargement : pas reproposés avant le prochain chargement de la page

/** Justesse d'un modèle ; un texte transcrit en ligne passe avant tous les modèles de l'appareil. */
const trust = (id) => RANK[id] ?? (ASR_CLOUD[id] ? 9 : 0);
const authorOf = (doc) => doc.cloud || doc.modelId || '';
const nameOf = (id) => MODELS.find((m) => m.id === id)?.name || ASR_CLOUD[id]?.label || 'Texte d’origine';

/** Écoutes déjà faites, par modèle. (Vérifications d'avant : seul le nom du modèle était gardé.) */
function listens(doc) {
  const v = doc.verify;
  if (!v?.at) return {};
  if (v.heardBy) return v.heardBy;
  const m = MODELS.find((x) => x.name === v.model);
  return m ? { [m.id]: 1 } : {};
}
/** Autres versions connues d'un désaccord : [{ by, text }]. */
const heardOf = (doc, d) => d.heard || (d.alt ? [{ by: Object.keys(listens(doc))[0] || '', text: d.alt }] : []);

/**
 * Modèle de la prochaine réécoute : un modèle qui n'a pas encore écouté, le plus juste d'abord. Même modèle, même son :
 * il redirait la même chose. S'ils ont tous écouté, celui qui l'a fait le moins (avec un autre découpage).
 */
export function nextVerifier(doc) {
  const c = caps() || {};
  const heard = listens(doc);
  const cached = (m) => m.id === 'base' || !!state.cache?.[m.id];
  const all = MODELS.filter((m) => RANK[m.id] && m.id !== authorOf(doc) && speaks(m, doc.language || state.language) && pickVariant(m, c)
    && (cached(m) || (c.webgpu && !declined.has(m.id)) || m.id === 'cohere'));
  const fresh = all.filter((m) => !heard[m.id]);
  const ready = (m) => cached(m) && m.id !== 'base'; // Whisper Base : en dernier, il confirme mais corrige peu
  if (fresh.length) return fresh.sort((a, b) => ready(b) - ready(a) || RANK[b.id] - RANK[a.id])[0];
  return all.filter(cached).sort((a, b) => (heard[a.id] || 0) - (heard[b.id] || 0) || RANK[b.id] - RANK[a.id])[0] || null;
}

/** Vérifier automatiquement après chaque transcription (rapide, sur les passages douteux). */
export const autoVerifyOn = () => store.get('verify.auto', '1') === '1';

/**
 * Modèle qui réécoute : le plus juste disponible sur cet appareil (pas le direct Voxtral). « Précision max » seulement
 * s'il est déjà téléchargé. Un texte de Cohere, sans plus juste que lui, est réécouté par Whisper Turbo s'il peut
 * tourner vite : deux modèles différents ne font pas les mêmes erreurs, un désaccord signale un vrai doute.
 */
export function verifierModel(doc) {
  const c = caps() || {};
  const lang = doc?.language || state.language;
  const byCohere = /^cohere/.test(doc?.modelId || '');
  const order = byCohere && (c.webgpu || state.cache?.turbo) ? ['turbo', 'cohere', 'base'] : ['cohere', 'turbo', 'base'];
  if (state.cache?.['cohere-max'] && doc?.modelId !== 'cohere-max') order.unshift('cohere-max');
  const ok = order.map((id) => MODELS.find((m) => m.id === id)).filter((m) => m && !isStreaming(m) && speaks(m, lang) && pickVariant(m, c));
  const mine = RANK[doc?.modelId] || 0;
  return ok.find((m) => (RANK[m.id] || 0) > mine) || ok[0] || null;
}

/** Faut-il vérifier tout seul cette transcription (à la fin) ? Modèle déjà téléchargé seulement. */
export function shouldAutoVerify(doc) {
  if (!autoVerifyOn() || !doc?.segments?.length || !doc.audioId) return false;
  const m = verifierModel(doc);
  if (!m || !state.cache?.[m.id]) return false;
  if (m.kind === 'cohere' && /^cohere/.test(doc.modelId) && RANK[m.id] <= RANK[doc.modelId]) return false; // il redirait la même chose, ou moins bien
  return planBlocks(doc.segments, { mode: 'quick' }).length > 0;
}

async function pcmOf(doc) {
  if (state.audio?.docId === doc.id && state.audio.pcm) return state.audio.pcm;
  const rec = doc.audioId ? await getAudio(doc.audioId) : null;
  if (!rec?.blob) return null;
  return decodeToMono16k(rec.blob);
}

/** Un désaccord réécouté : les phrases réglées sortent du doute, les autres gardent toutes les versions entendues. */
function settle(doc, b, by, text, stats) {
  const v = doc.verify;
  const d = v.doubts.find((x) => x.id === b.group) || { id: b.group };
  const author = d.by || authorOf(doc);
  // Deux écoutes gardées par modèle, les plus récentes
  const known = heardOf(doc, d);
  const old = known.filter((h) => h.by === by);
  const heard = [...known.filter((h) => old.length < 2 || h !== old[0]), { by, text }];
  const res = judgeBlock(b.orig, author, heard, trust);
  // Le texte affiché est désormais celui du modèle le plus juste
  const best = heard.reduce((x, h) => (trust(h.by) > trust(x) ? h.by : x), author);
  // Un seul passage reste en doute, de la première à la dernière phrase non réglée : le compteur ne monte jamais
  const open = b.orig.map((s, n) => (res[n].open && s.vcheck ? n : -1)).filter((n) => n >= 0);
  const [from, to] = [open[0], open.at(-1)];
  const id = `d${Date.now().toString(36)}${++seq}`;
  const after = b.orig.map((s, n) => {
    const r = res[n];
    const before = clean(s);
    const next = r.fixed ? { ...before, text: r.text, tr: undefined } : before;
    if (r.fixed) carryTranslations([next], [s]);
    const group = n >= from && n <= to ? { vgrp: id } : {};
    if (open.includes(n)) return { ...next, ...group, vcheck: id };
    if (!r.fixed) { stats.ok++; return { ...next, ...group, ...(s.vfix ? { vfix: s.vfix } : r.open ? { vseen: true } : { vok: true }) }; }
    stats.fixed++;
    const cid = `c${Date.now().toString(36)}${++seq}`;
    v.changes.push({ id: cid, start: s.start, end: s.end, before: [before], after: [next], agreed: !r.open });
    return { ...next, ...group, vfix: cid };
  });
  if (open.length) {
    stats.doubt++;
    const all = [{ by: author, texts: b.orig.map((s) => s.text) }, ...heard.map((h, k) => ({ by: h.by, texts: res.map((r) => r.alts[k]) }))];
    // La version affichée n'est pas une « autre version »
    if (best === author) all.shift();
    v.doubts.push({ id, start: b.orig[from].start, end: b.orig[to].end, by: best, heard: all.map((h) => ({ by: h.by, text: h.texts.slice(from, to + 1).join(' ').trim() })) });
  }
  doc.segments.splice(doc.segments.indexOf(b.orig[0]), b.orig.length, ...after);
}

/**
 * Lance la vérification.
 * @param {object} doc transcription
 * @param {{mode?: 'quick'|'again'|'full', auto?: boolean}} o « again » : seulement ce qui reste à vérifier
 */
export async function verifyDoc(doc, { mode = 'quick', auto = false } = {}) {
  if (!doc?.segments?.length) return;
  if (state.phase !== 'idle') { if (!auto) toast('Attends la fin de la transcription en cours.', 'warn'); return; }
  if (!doc.audioId) { if (!auto) toast('L’audio de cette transcription n’est plus là : impossible de la réécouter.', 'warn', 5000); return; }
  const more = !!doc.verify?.at; // déjà vérifiée : on recommence, avec un autre modèle
  // Phrase corrigée à la main depuis : plus rien à vérifier
  if (more) doc.segments.forEach((s) => { if (s.edited) { delete s.vcheck; delete s.vgrp; } });
  const blocks = more ? planAgain(doc.segments, { mode }) : planBlocks(doc.segments, { mode });
  if (!blocks.length) {
    if (!auto) toast(mode !== 'full' ? 'Aucun passage douteux : le modèle était sûr de lui partout. « Tout réécouter » vérifie quand même tout le texte.' : 'Rien à vérifier (phrases corrigées à la main exclues).', 'ok', 6000);
    return;
  }
  // Tests automatisés : seconde écoute simulée (window.__verifyTranscribe), sans modèle à télécharger
  const fake = typeof window.__verifyTranscribe === 'function' ? window.__verifyTranscribe : null;
  let model = more ? nextVerifier(doc) : verifierModel(doc);
  while (model && !auto && !fake && !(await confirmBigDownload(model))) {
    if (!more) return;
    declined.add(model.id); // refusé : on continue avec un autre modèle
    const other = nextVerifier(doc);
    model = other?.id === model.id ? null : other;
  }
  if (!model) { if (!auto) toast('Aucun modèle de vérification disponible sur cet appareil.', 'warn'); return; }
  const past = listens(doc);
  const round = past[model.id] || 0; // ce modèle a déjà écouté : on découpe l'audio autrement
  const known = Math.max(trust(authorOf(doc)), ...Object.keys(past).map(trust));
  const weaker = trust(model.id) < trust(authorOf(doc));
  const same = trust(model.id) <= trust(authorOf(doc));
  state.phase = 'verifying';
  state.verifying = { cancel: false, docId: doc.id };
  renderBar();
  const label = `Vérification (${model.name.replace(/^Whisper /, '')})`;
  progress.show(`${label} : préparation…`, { sub: mode === 'full' ? 'tout le texte est réécouté' : `${blocks.length} passage${blocks.length > 1 ? 's' : ''} douteux à réécouter` });
  const stats = { checked: 0, ok: 0, fixed: 0, doubt: 0 };
  const v = (doc.verify ??= { changes: [], doubts: [] });
  try {
    const pcm = await pcmOf(doc);
    if (!pcm) throw new Error('Audio illisible.');
    if (!fake) await ensureLoaded(model);
    const lang = doc.language && doc.language !== 'auto' ? doc.language : state.language;
    const listen = async (segs, block) => {
      const start = segs[0].start, end = segs.at(-1).end ?? segs.at(-1).start;
      const pad = 0.3 + 0.2 * (round % 3);
      const a = Math.max(0, start - pad), e = Math.min(pcm.length / SR, end + pad);
      const audio = pcm.slice(Math.floor(a * SR), Math.ceil(e * SR));
      // Langue reconnue à la première écoute pour ce passage, sinon celle de la transcription
      const language = blockLang(block) || lang;
      const res = fake
        ? await fake({ start, end, offsetS: a, samples: audio.length, language, model: model.id, round, text: segs.map((s) => s.text).join(' ') })
        : await request({ type: 'transcribe', jobId: `verify-${++seq}`, audio, language, chunkLengthS: 0, offsetS: a, quiet: true }, ['result', 'cancelled'], [audio.buffer]);
      return applyLexiconTo((res.segments || []).filter((s) => s.text?.trim()));
    };
    // Phrases d'origine de chaque passage (les indices bougent quand on remplace)
    // Vérification arrêtée avant la fin : on reprend où ce modèle en était
    const todo = blocks.filter((b) => round || !v.doubts.find((d) => d.id === b.group)?.heard?.some((h) => h.by === model.id));
    const work = (todo.length ? todo : blocks).map((b) => ({ ...b, orig: doc.segments.slice(b.from, b.to + 1) }));
    for (let k = 0; k < work.length; k++) {
      if (state.verifying.cancel) break;
      const b = work[k];
      progress.show(`${label} : passage ${k + 1} / ${work.length}`, { value: (k / work.length) * 100, sub: `${fmtClock(b.start)} – ${fmtClock(b.end)} · ${stats.fixed} corrigé${stats.fixed > 1 ? 's' : ''}, ${stats.doubt} à vérifier` });
      const parts = round ? planBlocks(b.orig, { mode: 'full', maxS: [25, 12, 8][round % 3] }).map((p) => b.orig.slice(p.from, p.to + 1)) : [b.orig];
      const cand = [];
      for (const p of parts) cand.push(...await listen(p, b.orig));
      stats.checked += b.orig.length;
      const at = doc.segments.indexOf(b.orig[0]);
      if (at < 0) continue; // modifié entre-temps
      if (b.group) {
        settle(doc, b, model.id, cand.map((s) => s.text.trim()).join(' '), stats);
        if (state.doc === doc) { state.segments = doc.segments; renderSegments(state.segments); }
        continue;
      }
      const r = compareBlock(b.orig, cand, { focus: mode !== 'full' });
      // Déjà réglé par une écoute précédente : jamais remis en doute, et seul un modèle encore plus juste peut le changer
      const done = more ? b.orig.filter(settled) : [];
      const all = b.orig.filter((s) => !done.includes(s));
      const low = all.filter((s) => s.conf == null || s.conf < 0.8);
      const unsure = low.length ? low : done.length ? [] : all;
      const fixes = r.verdict === 'fixed' && !weaker && (!done.length || trust(model.id) > known);
      if (r.verdict === 'ok' || (!fixes && !unsure.length)) {
        stats.ok++;
        b.orig.forEach((s) => { if (r.verdict === 'ok') s.vok = true; else if (!settled(s)) s.vseen = true; });
      } else if (fixes) { // un modèle moins juste signale un doute, il ne corrige pas
        stats.fixed++;
        const id = `c${Date.now().toString(36)}${k}`;
        const after = carrySpeakers(cand, b.orig).map((s) => ({ ...s, vfix: id }));
        carryTranslations(after, b.orig);
        // Passage déjà corrigé dont le reste est ailleurs : cette correction-là ne peut plus s'annuler d'un bloc
        const cut = new Set(b.orig.map((s) => s.vfix).filter(Boolean));
        doc.segments.splice(at, b.orig.length, ...after);
        doc.segments.forEach((s) => { if (cut.has(s.vfix)) { delete s.vfix; s.vok = true; } });
        v.changes.push({ id, start: b.start, end: b.end, before: b.orig.map(clean), after: after.map(clean), conf: [r.before, r.after] });
      } else {
        stats.doubt++;
        const id = `d${Date.now().toString(36)}${k}`;
        // Tout le passage est mémorisé (vgrp) ; seules les phrases peu sûres sont marquées « à vérifier »,
        // pas les voisines ajoutées pour donner du contexte au modèle
        b.orig.forEach((s) => { s.vgrp = id; });
        unsure.forEach((s) => { s.vcheck = id; delete s.vok; });
        v.doubts.push({ id, start: b.start, end: b.end, heard: [{ by: model.id, text: cand.map((s) => s.text.trim()).join(' ') }], conf: [r.before, r.after] });
      }
      if (state.doc === doc) { state.segments = doc.segments; renderSegments(state.segments); }
    }
    const cancelled = !!state.verifying.cancel;
    const heardBy = cancelled ? past : { ...past, [model.id]: round + 1 };
    Object.assign(v, { at: Date.now(), model: model.name, mode, last: stats, same, cancelled, heardBy, rounds: (v.rounds || (more ? 1 : 0)) + 1 });
    // Les listes ne gardent que ce qui est encore dans le texte
    v.changes = v.changes.filter((c) => doc.segments.some((s) => s.vfix === c.id));
    v.doubts = v.doubts.filter((d) => doc.segments.some((s) => s.vcheck === d.id));
    doc.segments.forEach((s) => { if (s.vgrp && !v.doubts.some((d) => d.id === s.vgrp)) delete s.vgrp; });
    await persist(doc);
    const msg = `${stats.checked} phrase${stats.checked > 1 ? 's' : ''} réécoutée${stats.checked > 1 ? 's' : ''} : ${stats.fixed} corrigée${stats.fixed > 1 ? 's' : ''}, ${stats.doubt} à vérifier${cancelled ? ' (arrêtée avant la fin)' : ''}.`;
    // Tous les modèles ont écouté : le dire, plutôt que laisser relancer pour rien
    const last = !cancelled && v.doubts.length && listens(doc)[nextVerifier(doc)?.id];
    toast(`Vérification terminée · ${msg}${last ? ' Tous tes modèles ont écouté : pour le reste, fie-toi plutôt à ton oreille.' : ''}`, stats.doubt || stats.fixed ? 'info' : 'ok', last ? 9000 : 6000);
  } catch (e) {
    console.warn(e);
    toast(`Vérification impossible : ${e.message}`, 'err', 7000);
  } finally {
    state.phase = 'idle';
    state.verifying = null;
    progress.hide();
    if (state.doc === doc) { state.segments = doc.segments; renderSegments(state.segments); renderMeta(); }
    renderBar();
  }
}

/** Arrête la vérification après le passage en cours. */
export function stopVerify() { if (state.verifying) { state.verifying.cancel = true; progress.show('Arrêt de la vérification…', { sub: 'fin du passage en cours' }); } }

// ---------- Bandeau et marques dans le texte ----------
function issues() {
  const segs = state.segments || [];
  const out = [];
  const seen = new Set();
  segs.forEach((s, i) => {
    const key = s.vfix || s.vcheck;
    if (key && !seen.has(key) && seen.add(key)) out.push({ i, kind: s.vfix ? 'fix' : 'check' });
  });
  return out;
}

export function renderBar() {
  const bar = $('#verify-bar');
  if (!bar) return;
  const d = state.doc;
  const running = state.verifying?.docId === d?.id;
  const v = d?.verify;
  const list = issues();
  const fixes = list.filter((x) => x.kind === 'fix').length;
  const checks = list.length - fixes;
  bar.hidden = !d || !state.segments?.length || d.status === 'live' || d.status === 'running';
  if (bar.hidden) return;
  const ico = '<svg viewBox="0 0 24 24"><path d="M12 3 5 6v5c0 4.5 3 8.3 7 10 4-1.7 7-5.5 7-10V6z"/><path d="m9 12 2 2 4-4"/></svg>';
  let html;
  if (running) html = `<span class="vb-ico spin">${ico}</span><span class="vb-txt"><b>Vérification en cours…</b><small>Un modèle plus précis réécoute l’audio.</small></span><button class="btn xs" type="button" data-v="stop">Arrêter</button>`;
  else if (v?.at) {
    const when = new Date(v.at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
    const what = { full: 'tout le texte', again: 'passages à vérifier' }[v.mode] || 'passages douteux';
    const rounds = v.rounds || 1;
    const left = planAgain(state.segments).length;
    const next = left ? nextVerifier(d) : null;
    html = `<span class="vb-ico ${checks ? 'warn' : 'ok'}">${ico}</span><span class="vb-txt"><b>Vérifiée ${fixes || checks ? `· <i class="vfix-c">${fixes} corrigé${fixes > 1 ? 's' : ''}</i> · <i class="vcheck-c">${checks} à vérifier</i>` : '· aucune différence'}</b><small>${rounds > 1 ? `${rounds} réécoutes, la dernière` : 'Seconde écoute'} par ${esc(v.model || '')} le ${when} (${what})${v.same && rounds === 1 ? ' · même modèle que la transcription' : ''}</small></span>
      ${list.length ? '<span class="vb-nav"><button class="icon-btn xs" type="button" data-v="prev" aria-label="Différence précédente"><svg viewBox="0 0 24 24"><path d="m15 6-6 6 6 6"/></svg></button><button class="icon-btn xs" type="button" data-v="next" aria-label="Différence suivante"><svg viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg></button></span>' : ''}
      ${left ? `<button class="btn xs primary" type="button" data-v="again" title="Réécoute ce qui reste à vérifier${next ? `, avec ${esc(next.name)}` : ''}">Revérifier</button>` : ''}
      <button class="btn xs" type="button" data-v="full">Tout réécouter</button>`;
  } else {
    const low = planBlocks(state.segments, { mode: 'quick' }).length;
    html = `<span class="vb-ico">${ico}</span><span class="vb-txt"><b>${low ? `${low} passage${low > 1 ? 's' : ''} douteux` : 'Pas encore vérifiée'}</b><small>Un modèle plus précis peut réécouter l’audio et comparer.</small></span><button class="btn xs primary" type="button" data-v="quick"${low ? '' : ' hidden'}>Vérifier</button><button class="btn xs" type="button" data-v="full">Tout réécouter</button>`;
  }
  bar.innerHTML = html;
}

let cursor = -1;
function go(step) {
  const list = issues();
  if (!list.length) return;
  cursor = (cursor + step + list.length) % list.length;
  showPassage(list[cursor].i); // (depuis l'onglet Analyse audio : retour au texte)
}

const groupText = (segs, id) => segs.filter((x) => (x.vgrp || x.vcheck) === id).map((x) => x.text.trim()).join(' ');

/** Versions différentes du texte affiché, chacune une seule fois, avec les modèles qui l'ont entendue. */
function versions(doc, id) {
  const d = doc.verify?.doubts.find((x) => x.id === id);
  const now = groupText(doc.segments, id);
  const out = [];
  for (const h of d ? heardOf(doc, d) : []) {
    if (h.text && similarity(h.text, now, { soft: false }) >= 0.999) continue;
    const twin = out.find((x) => similarity(x.text, h.text, { soft: false }) >= 0.999);
    const name = nameOf(h.by);
    if (!twin) out.push({ ...h, names: [name] });
    else if (!twin.names.includes(name)) twin.names.push(name);
  }
  return out;
}

/** Petite fenêtre sur une phrase corrigée ou douteuse : avant / après, annuler, garder, remplacer, écouter. */
function openPop(btn) {
  const d = state.doc;
  const i = Number(btn.dataset.i);
  const s = state.segments[i];
  if (!d || !s) return;
  closePop();
  const pop = document.createElement('div');
  pop.className = 'v-pop';
  pop.id = 'v-pop';
  if (s.vfix) {
    const c = d.verify?.changes.find((x) => x.id === s.vfix);
    pop.innerHTML = `<p class="vp-h">Corrigé par la seconde écoute</p>
      <div class="vp-row"><small>Avant</small><p class="vp-before">${esc(c ? c.before.map((x) => x.text.trim()).join(' ') : '—')}</p></div>
      <div class="vp-row"><small>Après</small><p>${esc(c ? c.after.map((x) => x.text.trim()).join(' ') : s.text)}</p></div>
      ${c?.conf ? `<p class="vp-note">Confiance : ${Math.round((c.conf[0] ?? 0) * 100)} % → ${Math.round((c.conf[1] ?? 0) * 100)} %</p>` : c?.agreed ? '<p class="vp-note">Deux modèles ont entendu la même chose.</p>' : ''}
      <div class="vp-acts"><button class="btn xs" type="button" data-vp="play">Écouter</button><button class="btn xs" type="button" data-vp="undo">Annuler la correction</button><button class="btn xs primary" type="button" data-vp="keep">OK</button></div>`;
  } else {
    const list = versions(d, s.vcheck);
    const shown = groupText(state.segments, s.vcheck);
    pop.innerHTML = `<p class="vp-h">${list.length > 1 ? 'Les écoutes ne sont pas d’accord' : 'Les deux écoutes ne sont pas d’accord'}</p>
      <div class="vp-list"><div class="vp-row"><small>Transcription</small><p>${esc(shown)}</p></div>
      ${list.map((h, n) => `<div class="vp-row"><small>${esc(h.names.join(', '))}</small><p>${h.text ? diffWords(h.text, shown).map((w) => (w.diff ? `<mark>${esc(w.raw)}</mark>` : esc(w.raw))).join(' ').replaceAll('</mark> <mark>', ' ') : '<i>rien entendu</i>'}</p>${h.text ? `<button class="btn xs" type="button" data-vp="take" data-n="${n}">Prendre cette version</button>` : ''}</div>`).join('')}</div>
      <div class="vp-acts"><button class="btn xs" type="button" data-vp="play">Écouter</button><button class="btn xs primary" type="button" data-vp="ok">Garder</button></div>`;
  }
  pop.dataset.i = i;
  document.body.append(pop);
  const r = btn.getBoundingClientRect();
  pop.style.left = `${Math.max(12, Math.min(r.left - 8, innerWidth - pop.offsetWidth - 12))}px`;
  const top = r.bottom + pop.offsetHeight + 10 > innerHeight ? r.top - pop.offsetHeight - 8 : r.bottom + 8;
  pop.style.top = `${Math.max(12, Math.min(top, innerHeight - pop.offsetHeight - 12))}px`; // toujours entière à l'écran
}
function closePop() { document.getElementById('v-pop')?.remove(); }

async function popAction(act, i, n = 0) {
  const d = state.doc;
  const s = state.segments[i];
  if (!d || !s) return closePop();
  const v = d.verify;
  if (act === 'play') {
    const key = s.vfix || s.vcheck;
    const first = state.segments.findIndex((x) => (x.vfix || x.vcheck) === key);
    if (state.audio) player.seek(state.segments[first].start, { play: true });
    else toast('Ouvre l’audio de la transcription pour écouter.', 'info', 3000);
    return;
  }
  if (act === 'keep') return closePop();
  if (act === 'undo') {
    const c = v.changes.find((x) => x.id === s.vfix);
    const at = d.segments.findIndex((x) => x.vfix === s.vfix);
    const n = d.segments.filter((x) => x.vfix === s.vfix).length;
    if (c && at >= 0) d.segments.splice(at, n, ...c.before.map((x) => ({ ...x, vok: true, vkeep: true, ...(s.vgrp ? { vgrp: s.vgrp } : {}) })));
    v.changes = v.changes.filter((x) => x.id !== s.vfix);
  }
  if (act === 'ok') {
    const id = s.vcheck;
    d.segments.forEach((x) => { if (x.vcheck === id || x.vgrp === id) { const was = x.vcheck === id; delete x.vcheck; delete x.vgrp; x.vkeep = true; if (was) x.vok = true; } });
    v.doubts = v.doubts.filter((x) => x.id !== id);
  }
  if (act === 'take') {
    const id = s.vcheck;
    const o = versions(d, id)[n];
    const inGroup = (x) => (x.vgrp || x.vcheck) === id;
    const old = d.segments.filter(inGroup);
    if (o?.text && old.length) {
      const cid = `c${Date.now().toString(36)}`;
      // La version choisie est répartie sur les phrases du passage (heures et intervenants gardés)
      const parts = judgeBlock(old, '', [o]).map((x) => x.alts[0]);
      const after = old.map((x, k) => ({ ...clean(x), text: parts[k], tr: undefined })).filter((x) => x.text);
      carryTranslations(after, old);
      const at = d.segments.indexOf(old[0]);
      d.segments = d.segments.filter((x) => !inGroup(x));
      d.segments.splice(at, 0, ...after.map((x) => ({ ...x, vfix: cid, vkeep: true })));
      v.changes.push({ id: cid, start: old[0].start, end: old.at(-1).end, before: old.map(clean), after, byUser: true });
    }
    v.doubts = v.doubts.filter((x) => x.id !== id);
  }
  closePop();
  state.segments = d.segments;
  renderSegments(state.segments);
  renderMeta();
  renderBar();
  await persist(d);
}

export function bindVerify() {
  const t = $('#transcript');
  t?.addEventListener('click', (e) => {
    const b = e.target.closest('.vmark');
    if (!b) return;
    e.stopPropagation();
    openPop(b);
  }, true);
  document.addEventListener('click', (e) => {
    const vp = e.target.closest('#v-pop [data-vp]');
    if (vp) return popAction(vp.dataset.vp, Number(e.target.closest('#v-pop').dataset.i), Number(vp.dataset.n || 0));
    if (!e.target.closest('#v-pop, .vmark')) closePop();
    const vb = e.target.closest('#verify-bar [data-v]');
    if (!vb) return;
    const act = vb.dataset.v;
    if (act === 'stop') return stopVerify();
    if (act === 'prev') return go(-1);
    if (act === 'next') return go(1);
    if (act === 'quick' || act === 'again' || act === 'full') return verifyDoc(state.doc, { mode: act });
  });
  const tg = $('#toggle-verify');
  if (tg) {
    tg.checked = autoVerifyOn();
    tg.onchange = () => {
      store.set('verify.auto', tg.checked ? '1' : '0');
      toast(tg.checked ? 'Après chaque transcription, les passages douteux seront réécoutés par un modèle plus précis (s’il est déjà téléchargé).' : 'Vérification automatique désactivée.', 'ok', 5000);
    };
  }
}
