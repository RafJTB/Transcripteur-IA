// Orchestrateur de l'interface : source audio → transcription (worker) → résultat/export.
// Nouveautés : transcription en direct, reprise automatique, suppression des enregistrements.

import { maybeOnboard, openOnboarding } from './ui/onboarding.js';
import { commitStale } from './ui/undo.js';
import { bindSpeakerPick } from './ui/history.js';
import { Look } from './presentation.js';
import { Audios, History, RecChunks } from './history.js';
import { Auth, Folders, Sync } from './cloud.js';
import { CONF, Monitor } from './monitor.js';
import { DEFAULT_LEXICON, saveLexicon } from './lexicon.js';
import { LANGUAGES, TRANSFORMERS_VERSION, pickVariant } from './config.js';
import { Player } from './player.js';
import { buildPrompt } from './claude-export.js';
import { fmtClock, toMarkdown, toSrt, toTxt } from './exporters.js';
import { guessLang } from './langid.js';
import { bindAccount, bindInstall, clearMine, syncNow } from './ui/account.js';
import { $, $$, ask, caps, fmtMB, isPhone, modelById, state, status, store, toast } from './ui/core.js';
import { bindDashboard } from './ui/dashboard.js';
import { bindDuel } from './ui/duel.js';
import { bindPageHero } from './ui/page-hero.js';
import { bindPdfTab } from './ui/pdf-tab.js';
import { tool } from './ui/diagnostic.js';
import { applyLexiconTo, clearResult, copyText, deleteRecording, exportAs, find, onPlayerTime, renderMeta, renderMonitorState, renderSegments, renderView, saveDoc, sendToClaude, showDoc, shownSegments, updateButtons } from './ui/doc.js';
import { bindSpeakers, bindV3 } from './ui/doc-tabs.js';
import { freeModels, refreshCache, renderEngine, renderLangHint, renderLiveHint, renderModelPick, renderModels, renderStorage, request, signalCrash, startWorker } from './ui/engine.js';
import { renderHistory, renderLexicon } from './ui/history.js';
import { bindNews } from './ui/news.js';
import { bindNotifs, notify } from './ui/notifs.js';
import { bindPhoneHome } from './ui/phone-home.js';
import { bindDirect } from './ui/direct.js';
import { bindInterface } from './ui/interface.js';
import { bindSideTools } from './ui/side-tools.js';
import { applyThemeColors, showModel } from './ui/pages.js';
import { ASR_CLOUD, asrKeyName } from './cloud-asr.js';
import { cloudKey, saveCloudKey, setCloudEngine, submitKeyForm } from './ui/cloud-engine.js';
import { keyGone } from './ui/keys-ui.js';
import { bindCompare, closeCompare } from './ui/compare.js';
import { bindSphere } from './ui/sphere.js';
import { bindDocVideo, bindLater, chooseCapture, clearAudio, handleFiles, keepForLater, micBusy, monitor, player, recDiscard, recLater, recStop, recToggle, recorder, renderCapture, renderRec, renderRecState, selectTab, setAudioFromBlob, setMonitor, setPlayer, showFocus, showJoin, videoIdOf } from './ui/recording.js';
import { closeFocus, focusOpen } from './ui/focus.js';
import { autoSetup, bindSound, renderAutoInfo, setAutoTune, tooSmall } from './ui/sound.js';
import { applySpeakers, bindVoices, identifySpeakers, openSpeakerMenu, spkCache } from './ui/speakers.js';
import { cancel, hideResume, isMine, persist, renderResume, startTranscription } from './ui/transcription.js';
import { autoTranslate, translateDoc } from './ui/translation.js';
import { closeDrawers, openDrawer, setView } from './ui/views.js';
import { bindSettings } from './ui/settings-ui.js';
import { bindActionBoard } from './ui/actions-board.js';
import { bindReport } from './ui/report-ui.js';
import { handleCalendarReturn, initCalendar } from './ui/calendar-ui.js';
import { bindVerify, verifyDoc } from './ui/verify-ui.js';
import { finalizeDoc } from './ui/transcription.js';
import { bindStorage } from './ui/storage-ui.js';
import { bindFluidity } from './ui/fluidity.js';
import { bindMotion, calm } from './ui/motion.js';
import { bindAiAura } from './ui/ai-aura.js';

// ======================================================================
// Récupération après fermeture ou plantage de l'onglet
// ======================================================================
const lostRecs = () => { try { return JSON.parse(store.get('rec.lost', '[]')); } catch { return []; } };
/** Tout au début, avant que le micro soit utilisable : met de côté l'enregistrement interrompu.
    Lu plus tard, « rec.active » pouvait être celui qu'on venait de lancer, pris à tort pour un plantage. */
function noteLostRec() {
  let act = null;
  try { act = JSON.parse(store.get('rec.active', 'null')); } catch { /* ignore */ }
  if (act?.id) store.set('rec.lost', JSON.stringify([...lostRecs(), act]));
  store.del('rec.active');
}

async function recover() {
  // Enregistrement ou transcription déjà lancés pendant le démarrage : on les laisse finir
  while (micBusy() || state.finishing || state.phase !== 'idle') await new Promise((r) => setTimeout(r, 500));
  let autoDoc = null;
  // 1. Enregistrement micro interrompu : on reconstitue l'audio à partir des morceaux sauvegardés.
  for (const act of lostRecs()) {
    const blob = await RecChunks.blob(act.id, act.mime).catch(() => null);
    if (blob?.size) {
      const name = `Enregistrement récupéré (${new Date(act.startedAt).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })})`;
      await Audios.put({ id: act.id, blob, name, createdAt: Date.now() });
      await RecChunks.remove(act.id);
      if (act.video) {
        const vb = await RecChunks.blob(`${act.id}.video`, 'video/webm').catch(() => null);
        if (vb?.size) await Audios.put({ id: videoIdOf(act.id), blob: vb, name: `${name} (écran)`, createdAt: Date.now(), kind: 'video' }).catch(() => {});
        await RecChunks.remove(`${act.id}.video`).catch(() => {});
      }
      const doc = await History.get(act.id).catch(() => null);
      if ((act.later || isPhone()) && !doc) {
        toast(`Un enregistrement interrompu a été récupéré${isPhone() ? '.' : ' : tu peux le transcrire.'}`, 'ok', 9000);
        await keepForLater({ id: act.id, name, createdAt: act.startedAt, language: act.language, event: act.event });
      } else if (doc) {
        Object.assign(doc, { audioId: act.id, source: name, status: 'interrupted', stopReason: 'crash' });
        doc.job = { modelId: doc.modelId, language: doc.language, fromS: doc.liveP || 0, baseSegments: doc.segments || [], seqs: [], total: null };
        await persist(doc);
        autoDoc = doc;
      } else {
        await setAudioFromBlob(blob, name, { audioId: act.id });
        toast('Un enregistrement interrompu a été récupéré : tu peux le transcrire.', 'ok', 9000);
      }
    }
    store.set('rec.lost', JSON.stringify(lostRecs().filter((x) => x.id !== act.id)));
  }
  // 2. Transcriptions qui tournaient quand l'onglet s'est fermé.
  const docs = await History.list().catch(() => []);
  for (const d of docs) {
    if (d.status !== 'running' && d.status !== 'live') continue;
    if (d.status === 'live') Object.assign(d, { status: 'done', partial: true, job: null }); // audio perdu
    else Object.assign(d, { status: 'interrupted', stopReason: 'crash' });
    await persist(d);
    if (!autoDoc && d.status === 'interrupted') autoDoc = d;
  }
  if (!autoDoc || isPhone()) return false; // (téléphone : rien ne se transcrit ici, la reprise se fait sur le PC)
  showDoc(autoDoc);
  const rec = autoDoc.audioId ? await Audios.get(autoDoc.audioId).catch(() => null) : null;
  if (rec?.blob) await setAudioFromBlob(rec.blob, rec.name, { audioId: rec.id, docId: autoDoc.id });
  // (une transcription en ligne ne repart pas seule : elle est facturée, on attend « Reprendre »)
  const auto = !autoDoc.job?.cloud && (autoDoc.autoResumes || 0) < 3;
  renderResume(autoDoc, { auto });
  toast(auto ? 'Une transcription a été interrompue : elle va reprendre automatiquement.' : 'Une transcription a été interrompue plusieurs fois : clique sur « Reprendre » quand tu veux.', 'warn', 8000);
  return true;
}

// ======================================================================
// Événements
// ======================================================================
function bind() {
  bindCompare();
  // Menu : ouvert, ou réduit en icônes (choix mémorisé)
  const sideToggle = $('#side-toggle');
  const syncSide = () => {
    const mini = document.documentElement.classList.contains('side-mini');
    sideToggle.setAttribute('aria-expanded', String(!mini));
    sideToggle.setAttribute('aria-label', mini ? 'Ouvrir le menu' : 'Réduire le menu');
    sideToggle.title = sideToggle.getAttribute('aria-label');
  };
  sideToggle.onclick = () => {
    // Animation fluide (technique « FLIP ») : la largeur change d'un coup (une seule mise en page),
    // puis on anime seulement des transformations, que la carte graphique fait seule :
    // le contenu glisse depuis son ancienne place, le panneau s'étire, son contenu apparaît en fondu.
    const side = $('.sidebar'), main = $('.main'), hero = $('.hero');
    const before = { x: main.getBoundingClientRect().left, w: side.getBoundingClientRect().width };
    // Les animations de l'en-tête seraient recalculées à chaque image pendant le changement de largeur : pause le temps du changement
    hero?.classList.add('hs-busy');
    clearTimeout(sideToggle._t);
    sideToggle._t = setTimeout(() => { hero?.classList.remove('hs-busy'); document.dispatchEvent(new Event('hero-resume')); }, 380);
    const mini = document.documentElement.classList.toggle('side-mini');
    store.set('side.mini', mini ? '1' : '0');
    syncSide();
    if (calm() || !side.animate) return;
    const after = { x: main.getBoundingClientRect().left, w: side.getBoundingClientRect().width };
    const opts = { duration: 320, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' };
    if (before.x !== after.x) main.animate([{ transform: `translateX(${before.x - after.x}px)` }, { transform: 'none' }], opts);
    if (before.w && after.w && before.w !== after.w) {
      side.style.transformOrigin = 'left center';
      side.animate([{ transform: `scaleX(${before.w / after.w})` }, { transform: 'none' }], opts);
      // le contenu du panneau ne doit pas être étiré : il apparaît en fondu une fois le panneau en place
      for (const el of side.children) el.animate([{ opacity: 0 }, { opacity: 0, offset: 0.65 }, { opacity: 1 }], opts);
    }
  };
  syncSide();
  // Dock : Importer passe sur le fichier ; une source (Ma voix, Voix + visio, Visio seule, Téléphone) revient à l'enregistrement
  $$('#step-source [data-tab]').forEach((b) => (b.onclick = () => selectTab(b.dataset.tab)));
  $$('#capture-seg button').forEach((b) => (b.onclick = () => chooseCapture(b.dataset.capture)));
  renderCapture();
  $('#rec-main').onclick = recToggle;
  $('#phone-go').onclick = recToggle;
  $('#rec-stop').onclick = recStop;
  $('#rec-discard').onclick = recDiscard;
  $('#rec-pause').onclick = () => { recorder.state === 'paused' ? recorder.resume() : recorder.pause(); renderRec(); };
  // Mode focus pendant l'enregistrement : Pause, Arrêter, Réduire (l'appli revient, l'enregistrement continue)
  $('#fx-pause').onclick = () => $('#rec-pause').click();
  $('#fx-stop').onclick = () => $('#rec-stop').click();
  $('#fx-phone').onclick = () => showJoin(); // retardataire : le QR code par-dessus le texte
  $('#fx-min').onclick = () => { closeFocus({ keep: true }); monitor?.draw(); };
  $('#rb-focus').onclick = showFocus;

  const dz = $('#dropzone');
  $('#file-input').onchange = (e) => { handleFiles(e.target.files); e.target.value = ''; };
  ['dragenter', 'dragover'].forEach((t) => window.addEventListener(t, (e) => { e.preventDefault(); dz.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((t) => window.addEventListener(t, (e) => { e.preventDefault(); if (t === 'drop' || !e.relatedTarget) dz.classList.remove('over'); }));
  window.addEventListener('drop', (e) => { if (!isPhone()) handleFiles(e.dataTransfer?.files); else if (e.dataTransfer?.files?.length) toast('Pour transcrire un fichier, passe à l’interface complète.', 'info', 5000); });
  $('#audio-clear').onclick = () => { clearAudio(); hideResume(); };
  $('#audio-delete').onclick = deleteRecording;

  $('#models').addEventListener('change', (e) => {
    if (e.target.name !== 'model') return;
    const v = e.target.value;
    if (v.startsWith('cloud:')) {
      // IA en ligne : sans clé, le champ s'ouvre juste en dessous
      const p = v.slice(6);
      setCloudEngine(p);
      renderModels();
      if (cloudKey(p)) $('#model-pick').open = false;
      else setTimeout(() => $(`#models .eng-key[data-p="${p}"] input`)?.focus(), 30);
      return;
    }
    state.modelId = v;
    store.set('model', v);
    setCloudEngine(null);
    if (e.isTrusted && state.autoTune) { store.set('model.manual', '1'); renderAutoInfo(); }
    renderModels();
    $('#model-pick').open = false;
  });
  $('#models').addEventListener('submit', async (e) => {
    const f = e.target.closest('.eng-key');
    if (!f) return;
    e.preventDefault();
    if (!(await submitKeyForm(f))) return;
    status('');
    renderModels();
    $('#model-pick').open = false;
  });
  $('#models-page').addEventListener('submit', async (e) => {
    const f = e.target.closest('.eng-key');
    if (!f) return;
    e.preventDefault();
    if (!(await submitKeyForm(f))) return;
    showModel(`cloud:${f.dataset.p}`); // la carte reste au centre, avec son bouton « Sélectionner »
    renderModels();
  });
  $('#models-page').addEventListener('click', async (e) => {
    if (e.target.closest('[data-asst-settings]')) {
      document.querySelector('#nav [data-nav="settings"]')?.click();
      document.querySelector('[data-set="ia"]')?.click();
      return;
    }
    const forget = e.target.closest('[data-forget]')?.dataset.forget;
    if (forget) {
      const label = ASR_CLOUD[forget].label;
      const gone = keyGone(asrKeyName(forget));
      if (!(await ask(`Retirer la clé ${label} ?`, `Elle sera effacée ${gone}${ASR_CLOUD[forget].shared ? ', pour la transcription comme pour l’assistant' : ''}. Tu pourras la remettre quand tu veux.`, 'Retirer', { danger: true }))) return;
      saveCloudKey(forget, '');
      renderModels();
      toast(`Clé ${label} retirée ${gone}.`, 'ok', 3000);
      return;
    }
    const id = e.target.closest('[data-clear]')?.dataset.clear;
    if (!id) return;
    const m = modelById(id);
    const v = pickVariant(m, caps());
    if (!(await ask('Supprimer du cache ?', `${m.name} (${fmtMB(v.sizeMB)}) devra être retéléchargé à la prochaine utilisation.`, 'Supprimer'))) return;
    await request({ type: 'cache-clear', repo: m.repo, kind: m.kind, device: v.device, dtype: v.dtype }, ['cache-cleared']).catch(() => {});
    if (state.loadedKey?.startsWith(m.repo + '|')) state.loadedKey = null;
    await refreshCache();
    toast(`${m.name} supprimé du cache.`, 'ok', 2500);
  });
  const lang = $('#lang');
  lang.innerHTML = [['auto', 'Détection automatique de la langue'], ...LANGUAGES].map(([c, n]) => `<option value="${c}">${n}</option>`).join('');
  $('#toggle-autotr').checked = state.autoTr;
  $('#toggle-autotr').onchange = (e) => {
    state.autoTr = e.target.checked;
    store.set('autotr', state.autoTr ? '1' : '0');
    if (state.autoTr && state.doc && state.phase === 'idle' && !micBusy()) autoTranslate(state.doc);
  };
  lang.value = state.language;
  lang.onchange = () => { state.language = lang.value; store.set('lang', lang.value); };

  $('#btn-transcribe').onclick = startTranscription;
  $('#btn-cancel').onclick = cancel;
  $('#btn-resume-dismiss').onclick = hideResume;
  $('#btn-resume-google').onclick = () => Auth.signIn();
  bindLater();
  bindSphere();

  $('#toggle-ts').checked = store.get('ts', '1') === '1';
  $('#transcript').dataset.ts = $('#toggle-ts').checked ? 'on' : 'off';
  $('#toggle-ts').onchange = (e) => { $('#transcript').dataset.ts = e.target.checked ? 'on' : 'off'; store.set('ts', e.target.checked ? '1' : '0'); };

  $('#transcript').addEventListener('input', (e) => {
    const i = e.target.dataset?.i;
    if (i == null || !state.segments[i]) return;
    if (e.target.classList.contains('tr')) {
      state.segments[i] = { ...state.segments[i], tr: e.target.textContent };
      return saveDoc(600);
    }
    // Corrigé à la main : le passage n'est plus « à vérifier »
    state.segments[i] = { ...state.segments[i], text: e.target.textContent, conf: undefined, edited: true };
    e.target.closest('.segment')?.classList.remove('low-conf');
    e.target.title = '';
    saveDoc(600);
  });
  $('#transcript').addEventListener('click', (e) => {
    const chip = e.target.closest('.spk');
    if (chip) return openSpeakerMenu(chip);
    const ts = e.target.closest('.ts');
    if (!ts || !state.audio) return;
    player.seek(Number(ts.dataset.start), { play: true });
  });
  $('#result-title').addEventListener('input', () => saveDoc(600));

  $('#btn-copy').onclick = copyText;
  $('#btn-claude').onclick = sendToClaude;
  $('#btn-translate').onclick = translateDoc;
  bindSpeakers();
  bindVoices();
  bindSettings();
  bindActionBoard();
  bindSpeakerPick();
  $('#help-tour').onclick = () => openOnboarding();
  commitStale();
  bindV3();
  bindDashboard();
  bindPageHero();
  bindDocVideo();
  bindPdfTab();
  $$('#view-switch [data-view]').forEach((b) => (b.onclick = () => {
    state.view = b.dataset.view;
    store.set('view', state.view);
    renderView();
    find.refresh();
  }));
  $$('[data-export]').forEach((b) => (b.onclick = () => exportAs(b.dataset.export)));
  $('#btn-relex').onclick = () => {
    state.segments = applyLexiconTo(state.segments);
    renderSegments(state.segments, {});
    saveDoc();
    toast('Lexique appliqué.', 'ok', 2000);
  };

  $('#btn-lexicon').onclick = () => { renderLexicon(); openDrawer('#drawer-lexicon'); };
  $('#hist-search').addEventListener('input', () => renderHistory());
  $('#find').addEventListener('input', () => find.run());
  $('#find').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); find.step(e.shiftKey ? -1 : 1); }
    if (e.key === 'Escape') { e.stopPropagation(); find.clear(); $('#find').blur(); }
  });
  $('#find-prev').onclick = (e) => { e.preventDefault(); find.step(-1); };
  $('#find-next').onclick = (e) => { e.preventDefault(); find.step(1); };
  $('#free-models')?.addEventListener('click', freeModels);
  // Menu « Autres formats » (onglet PDF) : inactif sans texte
  $('#pdf-more > summary').addEventListener('click', (e) => { if ($('#pdf-more').classList.contains('disabled')) e.preventDefault(); });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#model-pick, #cmp')) $('#model-pick').open = false;
    if (!e.target.closest('#dk-sound, #modal, #tool')) $('#dk-sound').open = false;
  });
  // Raccourcis clavier
  document.addEventListener('keydown', (e) => {
    if (!$('#modal').hidden || !$('#tool').hidden || !$('#cmp').hidden) return;
    const el = e.target;
    const typing = el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName);
    if (e.ctrlKey && e.key === 'Enter') {
      if (!$('#btn-transcribe').disabled) { e.preventDefault(); startTranscription(); }
    } else if (e.ctrlKey && (e.key === 'f' || e.key === 'F') && state.segments.length) {
      e.preventDefault();
      $('#find').focus();
      $('#find').select();
    } else if (e.code === 'Space' && (e.ctrlKey || !typing) && !e.repeat) {
      if (!e.ctrlKey && /^(BUTTON|SUMMARY|A)$/.test(el.tagName)) return; // Espace active déjà le bouton
      if (micBusy() && !e.ctrlKey) { e.preventDefault(); $('#rec-pause').click(); }
      else if (player.loaded) { e.preventDefault(); player.toggle(); }
    }
  });
  $$('.drawer').forEach((d) => d.addEventListener('click', (e) => { if (e.target === d || e.target.closest('[data-close]')) closeDrawers(); }));
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (focusOpen() && $('#modal').hidden) return showJoin(false) || $('#fx-min')?.click();
    closeDrawers();
    if (!$('#modal').hidden) $('#modal-cancel').click();
    else if (!$('#tool').hidden) tool.close();
    else closeCompare();
  });
  $('#lex-add').onclick = () => {
    state.lexicon.push({ from: '', to: '', enabled: true });
    saveLexicon(state.lexicon);
    renderLexicon();
    $$('#lex-list [data-k=from]').pop()?.focus();
  };
  $('#lex-reset').onclick = async () => {
    if (!(await ask('Réinitialiser le lexique ?', 'Tes termes personnalisés seront remplacés par la liste par défaut.', 'Réinitialiser'))) return;
    state.lexicon = DEFAULT_LEXICON.map((e) => ({ ...e }));
    saveLexicon(state.lexicon);
    renderLexicon();
  };
  $('#hist-clear').onclick = async () => {
    if (state.phase !== 'idle' || micBusy()) return toast('Attends la fin de la transcription ou de l’enregistrement en cours.', 'warn');
    const where = Sync.enabled() ? 'de ce navigateur et de ton Google Drive' : 'de ce navigateur';
    if (!(await ask('Tout supprimer ?', `Toutes tes transcriptions et leurs audios seront définitivement effacés ${where}.`, 'Tout supprimer', { danger: true }))) return;
    await clearMine();
    store.del('rec.active');
    clearAudio();
    clearResult();
    renderHistory();
    renderStorage();
    updateButtons();
  };
  window.addEventListener('beforeunload', (e) => { if (state.phase !== 'idle' || micBusy()) e.preventDefault(); });
}

async function init() {
  // Retour de la page de connexion Google (ou reconnexion silencieuse si l'autorisation a expiré)
  let authResult = null;
  try { await handleCalendarReturn(); } catch (e) { console.warn(e); }
  try { authResult = await Auth.handleRedirect(); } catch (e) { authResult = { ok: false, error: e.message }; }
  if (!authResult && Auth.maybeSilentRefresh()) return;
  // Détection automatique de la langue par défaut (une seule fois, l'utilisateur peut revenir au français)
  if (store.get('lang.auto', '') !== '1') {
    store.set('lang.auto', '1');
    if (state.language === 'fr') { state.language = 'auto'; store.set('lang', 'auto'); }
  }
  $('#foot-version').textContent = TRANSFORMERS_VERSION;
  setMonitor(new Monitor($('#monitor-canvas'), { onState: renderMonitorState }));
  // Thème clair / sombre
  $('#btn-theme').onclick = () => {
    const t = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
    document.documentElement.dataset.theme = t;
    store.set('theme', t);
    applyThemeColors();
    Look.touch();
  };
  setPlayer(new Player({
    root: $('#player'), audio: $('#audio-player'), canvas: $('#pl-wave'), play: $('#pl-play'),
    time: $('#pl-time'), dur: $('#pl-dur'), speed: $('#pl-speed'), fmt: fmtClock, onTime: onPlayerTime,
    markers: () => state.segments.filter((x) => !x.tentative && x.conf != null && x.conf < CONF.fair).map((x) => x.start),
  }));
  applyThemeColors();
  renderHistory();
  noteLostRec();
  bind();
  bindAccount(authResult);
  bindInstall();
  maybeOnboard();
  bindReport();
  initCalendar();
  bindVerify();
  bindStorage();
  bindFluidity();
  bindMotion();
  bindAiAura();
  bindNotifs();
  bindNews();
  bindDuel();
  bindSideTools();
  bindPhoneHome();
  bindDirect();
  bindInterface();
  $('#toggle-auto').onchange = (e) => setAutoTune(e.target.checked, e.target.checked ? 'Réglage automatique activé : le son et le modèle seront réglés avant chaque enregistrement.' : '');
  $('#auto-redo').onclick = async () => {
    if (micBusy() || state.phase !== 'idle') return toast('Attends la fin de l’enregistrement en cours.', 'warn');
    if (await autoSetup({ force: true })) renderAutoInfo();
  };
  renderAutoInfo();
  bindSound();
  renderRec();
  // Interface prête : désarme le filet de sécurité des mises à jour (voir index.html)
  window.__appBoot = true;
  try { sessionStorage.removeItem('boot-retry'); } catch { /* ignore */ }
  // Hors connexion : l'appli marche (copie gardée par le service worker), seuls les services en ligne attendent le réseau
  const OFFLINE = isPhone() ? 'Tu es hors connexion. Tu peux enregistrer : l’envoi se fera au retour du réseau.' : 'Tu es hors connexion. La transcription sur ton PC et tes documents restent disponibles. L’IA en ligne et la synchronisation reprendront au retour du réseau.';
  if (navigator.onLine === false) toast(OFFLINE, 'warn', 8000);
  addEventListener('offline', () => toast(OFFLINE, 'warn', 8000));
  addEventListener('online', () => toast('Connexion revenue.', 'ok', 3000));
  if (!window.Worker || !window.OfflineAudioContext) {
    status('Ce navigateur est trop ancien. Utilise une version récente de Chrome ou Edge.', 'err');
    return;
  }
  navigator.storage?.persist?.().catch(() => {});
  try {
    await startWorker();
    const r = await request({ type: 'detect' }, ['caps']);
    state.caps = r.caps;
    if (!store.get('model') && tooSmall()) state.modelId = 'base'; // rien de choisi : le modèle léger
  } catch (e) {
    status(e.message, 'err');
    $('#pill-engine span').textContent = 'Moteur indisponible';
    return;
  }
  renderEngine();
  renderModels();
  updateButtons();
  await refreshCache();
  if (!state.caps.webgpu && !recLater()) status((state.caps.softwareGpu ? 'Pas de carte graphique exploitable (GPU logiciel détecté)' : 'WebGPU non disponible') + ' : transcription sur le processeur, plus lente. Évite « Multilingue », très lent ici.', 'warn');
  try {
    // L'accueil reste la page d'arrivée : la dernière transcription n'est plus rouverte d'office
    // (seul un enregistrement interrompu à récupérer ouvre directement sa transcription)
    await recover();
  } catch (e) { console.warn(e); }
}

init();

// Accès de débogage / tests automatisés
window.__app = {
  notify, verifyDoc, finalizeDoc,
  Auth, Sync, Folders, syncNow, isMine,
  recorder, monitor: () => monitor, renderMeta, identifySpeakers, applySpeakers, spkCache,
  state, exportAs, sendToClaude, translateDoc, shownSegments, autoTranslate, guessLang, buildPrompt, showDoc, find, player: () => player, toTxt, toSrt, toMarkdown, signalCrash, History, Audios, RecChunks,
  recorderState: () => recorder.state,
  monitorP90: () => { const w = monitor.levels.filter((l) => l.t >= monitor.now - 6).map((l) => l.db).sort((a, b) => a - b); return w[Math.floor(w.length * 0.9)]; },
};
