// Outils communs aux tests navigateur.
import { test as base, expect } from '@playwright/test';

// Messages sans rapport avec l'appli (moteur ONNX, bibliothèques externes)
const NOISE = /onnxruntime|ort-wasm|Some nodes were not assigned/;

/**
 * Page de test : thème fixé, erreurs JavaScript relevées (le test échoue s'il y en a).
 * `boot(page)` ouvre l'appli et attend qu'elle soit prête.
 */
export const test = base.extend({
  page: async ({ page }, use) => {
    const errors = [];
    page.on('pageerror', (e) => { if (!NOISE.test(e.message)) errors.push(e.message); });
    await page.addInitScript(() => {
      if (!localStorage.getItem('transcripteur.theme')) localStorage.setItem('transcripteur.theme', 'dark');
      localStorage.setItem('transcripteur.autospk', '0');
    });
    // Politique de sécurité du contenu : toute ressource bloquée fait échouer le test
    const csp = [];
    page.on('console', (m) => { if (/Content Security Policy|Refused to (load|connect|execute|apply|frame)/i.test(m.text())) csp.push(m.text().slice(0, 300)); });
    // Annonces : aucune par défaut, et jamais celles de la vraie base (elles changeraient l'affichage d'un jour à l'autre)
    await page.context().route(/supabase\.co\/rest\/v1\/(announcements|rpc\/is_publisher)/, (r) => r.fulfill({ json: /rpc/.test(r.request().url()) ? false : [] }));
    page.errors = errors;
    await use(page);
    expect(errors, 'erreurs JavaScript dans la page').toEqual([]);
    expect(csp, 'ressources bloquées par la politique de sécurité (CSP)').toEqual([]);
  },
});
export { expect };

/**
 * Aucun modèle d'IA locale : ni Hugging Face, ni ceux rangés dans l'appli (models/).
 * Pour les tests qui ne veulent pas de vraie transcription (lente, et qui charge le processeur).
 * Posé sur le contexte : couvre aussi les requêtes du service worker. `delay` : modèle long à charger.
 */
export const noModels = (page, { delay = 0 } = {}) => page.context().route(/huggingface\.co|hf\.co|\/models\/(onnx-community|Xenova)\//, async (r) => {
  if (delay) await new Promise((x) => setTimeout(x, delay));
  await r.abort();
});

export async function boot(page, path = '/') {
  await page.goto(path);
  // 1re visite : le service worker recharge une fois la page pour activer l'isolation (WASM multithread).
  // On attend ce rechargement : sous charge, il arrivait en plein test et effaçait ce qui était en cours.
  for (const t0 = Date.now(); Date.now() - t0 < 15_000;) {
    try { if (await page.evaluate(() => window.crossOriginIsolated)) break; } catch { /* page en train de se recharger */ }
    await page.waitForTimeout(100);
  }
  await page.waitForFunction(() => window.__appBoot && window.__app, null, { timeout: 30_000 });
}

/** Va sur une page de l'appli (bouton de navigation). */
export async function nav(page, name) {
  await page.evaluate((n) => document.querySelector(`[data-nav="${n}"]`).click(), name);
  const PAGE_OF = { projects: 'history' };
  await expect(page.locator('body')).toHaveAttribute('data-page', PAGE_OF[name] || name);
}

/**
 * Personnalisation : pose le fond id au centre du carrousel (le nom de sa famille, puis la flèche « suivant »),
 * et attend qu'il soit appliqué (il s'applique tout seul une fois posé).
 */
export async function pickBg(page, cat, id) {
  if (await page.locator('.pd-pop[open]').count()) await page.keyboard.press('Escape'); // une fenêtre du dock ouverte couvre la barre des familles
  await page.locator(`#bg-car .mcar-grp[data-grp="${cat}"] .mcar-glabel`).click();
  for (let i = 0; i < 8 && (await page.locator('#bg-car .pb-card.is-center').getAttribute('data-bg')) !== id; i++) {
    await page.locator('#bg-car .mcar-arrow.next').click();
  }
  await expect(page.locator('#bg-car .pb-card.is-center')).toHaveAttribute('data-bg', id);
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('transcripteur.perso') || '{}').bg)).toBe(id);
}

/** Page « Nouvelle transcription » (bouton « Transcrire »). */
export async function toRecord(page) {
  await page.locator('#nav-rec').click();
  await expect(page.locator('body')).toHaveAttribute('data-page', 'record');
}

/** Ouvre une réunion (sur ordinateur, son titre dans l'en-tête de l'Accueil) ; avec seedMeetings, d1 existe. */
export async function toDoc(page, id = 'd1') {
  await page.evaluate((id) => window.__app.History.get(id).then((d) => window.__app.showDoc(d)), id);
  await expect(page.locator('body')).toHaveAttribute('data-page', 'doc');
}

/** Réunion ouverte : onglet PDF, puis le menu « Autres formats » (Word, texte, sous-titres, copier, IA). */
export async function otherFormats(page) {
  await page.locator('#step-result .dtabs [data-dtab="pdf"]').click();
  await page.locator('#pdf-more > summary').click();
  await expect(page.locator('#pdf-more .menu-list')).toBeVisible();
}

const DAY = 86400000;
/** Réunions d'exemple, enregistrées dans l'historique de l'appli. */
export async function seedMeetings(page) {
  await page.evaluate(async (DAY) => {
    const now = Date.now();
    const mk = (id, title, ago, names, texts, extra = {}) => ({
      id, title, createdAt: now - ago * DAY, durationS: texts.length * 60, status: 'done',
      segments: texts.map((text, i) => ({ text, start: i * 60, end: i * 60 + 55, spk: i % names.length, conf: 0.9 })),
      speakers: names.map((name) => ({ name })), ...extra,
    });
    const docs = [
      mk('d1', 'Point équipe projet Ledona', 1, ['Raf', 'Julie', 'Marc'], [
        'Bonjour, on fait le point sur Ledona.',
        'Pour Ledona, on valide le scan 3D intérieur, il est complet.',
        'Il faut intégrer les données du scan dans Revit avant vendredi.',
        'Julie, tu peux t’en charger ?',
        'Oui, je m’en occupe.',
        'On part sur des familles BIM génériques pour les menuiseries.',
        'Marc va relancer le BET fluides pour les diamètres des réseaux.',
      ]),
      mk('d2', 'Réunion chantier – Lot Gros Œuvre', 3, ['Raf', 'Marc'], [
        'Le coulage de la dalle du R+2 est prévu lundi.',
        'Il faut vérifier la livraison de la grue.',
        'C’est validé pour le planning du chantier.',
      ]),
    ];
    for (const d of docs) await window.__app.History.put(d);
  }, DAY);
}

/** Une vraie image PNG (capture d'un carré dégradé), sans fichier à ranger dans le dépôt. */
export async function pngImage(page) {
  await page.evaluate(() => {
    const d = document.createElement('div');
    d.id = 'test-img';
    d.style.cssText = 'position:fixed;left:0;top:0;width:300px;height:200px;z-index:99999;background:linear-gradient(90deg,#f97316,#2563eb)';
    document.body.appendChild(d);
  });
  const buffer = await page.locator('#test-img').screenshot();
  await page.evaluate(() => document.getElementById('test-img').remove());
  return { name: 'photo.png', mimeType: 'image/png', buffer };
}

/** Faux serveur Claude : répond en flux (SSE) et garde les requêtes reçues. */
export async function fakeClaude(page, replies) {
  const bodies = [];
  await page.route('https://api.anthropic.com/**', (route) => {
    const body = JSON.parse(route.request().postData());
    bodies.push(body);
    const text = replies[Math.min(bodies.length - 1, replies.length - 1)];
    const ev = (t, d) => `event: ${t}\ndata: ${JSON.stringify(d)}\n\n`;
    route.fulfill({
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
      body: ev('message_start', { type: 'message_start', message: { id: `m${bodies.length}`, type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, usage: { input_tokens: 10, output_tokens: 0 } } })
        + ev('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } })
        + ev('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } })
        + ev('content_block_stop', { type: 'content_block_stop', index: 0 })
        + ev('message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 20 } })
        + ev('message_stop', { type: 'message_stop' }),
    });
  });
  return bodies;
}

/** Espaces partagés : souris sur la table ronde, qui s'arrête alors de tourner (on peut viser une place). */
export async function holdTable(page) {
  const b = await page.locator('#spc-table').boundingBox();
  await page.mouse.move(b.x + 12, b.y + 12);
  await expect(page.locator('#spc-table')).not.toHaveClass(/spin/);
}

/** Sphère : rend une fonction qui l'observe pendant `ms` et dit combien d'images ont été dessinées (`draws`) et si l'appli
    a demandé la cadence lente (`slow`). Les images par seconde dépendent de la machine, la cadence demandée, non. */
export async function watchSphere(page) {
  await page.evaluate(() => {
    window.__sphere = { draws: 0, pause: 0 };
    const ellipse = CanvasRenderingContext2D.prototype.ellipse, later = window.setTimeout;
    CanvasRenderingContext2D.prototype.ellipse = function (...a) { window.__sphere.draws += 0.5; return ellipse.apply(this, a); }; // (deux orbites par image)
    window.setTimeout = (fn, ms, ...a) => { if (/requestAnimationFrame\(tick\)/.test(fn)) window.__sphere.pause = ms; return later(fn, ms, ...a); };
  });
  return async (ms = 1500) => {
    const from = await page.evaluate(() => window.__sphere.draws);
    await page.waitForTimeout(ms);
    return page.evaluate((from) => ({ draws: window.__sphere.draws - from, slow: window.__sphere.pause > 50 }), from);
  };
}
