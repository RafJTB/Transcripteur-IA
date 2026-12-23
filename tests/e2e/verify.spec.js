// Vérification (seconde écoute), avec une seconde écoute simulée : bandeau, corrections, doutes, annulation.
import { test, expect, boot } from './helpers.js';

/** Réunion avec audio (WAV de 30 s) et des phrases plus ou moins sûres. */
async function seed(page, extra = {}) {
  await page.evaluate(async (extra) => {
    const sr = 16000, n = sr * 30, ab = new ArrayBuffer(44 + n * 2), v = new DataView(ab);
    const w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
    w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.sin(i / 9) * 6000, true);
    await window.__app.Audios.put({ id: 'aud-v', blob: new Blob([ab], { type: 'audio/wav' }), name: 'reunion.wav', durationS: 30, createdAt: Date.now() });
    const d = {
      id: 'dv', title: 'Point Ledona', createdAt: Date.now(), durationS: 30, status: 'done', audioId: 'aud-v', modelId: 'base', model: 'Whisper Base', language: 'fr',
      segments: [
        { text: 'Bonjour à tous.', start: 0, end: 3, conf: 0.95, spk: 0 },
        { text: 'Il faut intégré le scanne dans revite.', start: 3, end: 8, conf: 0.42, spk: 0 }, // sera corrigée
        { text: 'Julie s’en occupe.', start: 8, end: 11, conf: 0.9, spk: 1 },
        { text: 'Le budget est valider.', start: 12, end: 16, conf: 0.5, spk: 1 }, // les deux écoutes concordent
        { text: 'On en reparle demain.', start: 16, end: 18, conf: 0.92, spk: 1 },
        { text: 'La grue arrive mardi.', start: 18, end: 23, conf: 0.4, spk: 0 }, // désaccord
        { text: 'Merci à tous.', start: 24, end: 27, conf: 0.93, spk: 0 },
      ],
      speakers: [{ name: 'Raf' }, { name: 'Julie' }],
      ...extra,
    };
    await window.__app.History.put(d);
    await window.__app.showDoc(d);
  }, extra);
}

/** Seconde écoute simulée : réponses selon le passage réécouté. */
async function fakeSecondListen(page) {
  await page.evaluate(() => {
    window.__heard = [];
    window.__verifyTranscribe = async ({ start, end, text }) => {
      window.__heard.push([start, end]);
      await new Promise((r) => setTimeout(r, 60));
      if (/scan/i.test(text)) return { segments: [{ text: 'Il faut intégrer le scan dans Revit.', start: 3.1, end: 7.9, conf: 0.88 }] };
      if (/budget/.test(text)) return { segments: [{ text: 'Le budget est validé.', start: 12, end: 16, conf: 0.55 }] };
      if (/grue/.test(text)) return { segments: [{ text: 'La grue arrive jeudi.', start: 18, end: 23, conf: 0.43 }] };
      return { segments: [] };
    };
  });
}

test('vérifier : passages douteux réécoutés, corrigé / à vérifier / validé, bandeau et marques', async ({ page }) => {
  await boot(page);
  await seed(page);
  await fakeSecondListen(page);
  const bar = page.locator('#verify-bar');
  await page.locator('[data-dtab="audio"]').click(); // le bandeau est dans l'onglet Analyse audio
  await expect(bar).toContainText('passages douteux');
  await bar.locator('[data-v="quick"]').click();
  await expect(bar).toContainText('Vérifiée');
  await expect(bar).toContainText('1 corrigé');
  await expect(bar).toContainText('1 à vérifier');
  // Seuls les passages douteux ont été réécoutés (élargis à ≥ 4 s)
  const heard = await page.evaluate(() => window.__heard);
  expect(heard.length).toBe(3);
  expect(heard.every(([a, b]) => b - a >= 4)).toBe(true);
  // Texte : correction appliquée (même intervenant), phrase d'accord validée, désaccord gardé
  const d = await page.evaluate(() => window.__app.History.get('dv'));
  expect(d.segments.map((s) => s.text)).toContain('Il faut intégrer le scan dans Revit.');
  expect(d.segments.find((s) => /Revit/.test(s.text)).spk).toBe(0);
  expect(d.segments.find((s) => /budget/.test(s.text)).text).toBe('Le budget est valider.'); // accord : inchangé
  expect(d.segments.find((s) => /grue/.test(s.text)).text).toBe('La grue arrive mardi.');
  await expect(page.locator('.segment.vfix .vmark')).toHaveText('corrigé');
  await expect(page.locator('.segment.vcheck .vmark')).toHaveText('à vérifier');
  await expect(page.locator('.segment.vok')).not.toHaveCount(0);
  // Onglet Analyse audio : seuls les passages encore douteux sont comptés ; le lien mène au passage
  await page.locator('[data-dtab="audio"]').click();
  await expect(page.locator('#q-list [data-tocheck]')).toHaveText('1 passage à vérifier');
  await page.locator('#q-list [data-tocheck]').click();
  await expect(page.locator('[data-dtab="tr"]')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#transcript .segment.vcheck.flash')).toHaveCount(1);
});

test('un désaccord sur deux phrases compte pour un seul passage, partout', async ({ page }) => {
  await boot(page);
  await seed(page, {
    segments: [
      { text: 'Bonjour à tous.', start: 0, end: 3, conf: 0.95, spk: 0 },
      { text: 'La grue arrive mardi.', start: 3, end: 7, conf: 0.4, spk: 0 },
      { text: 'Vers dix heures.', start: 7, end: 10, conf: 0.45, spk: 0 },
      { text: 'Merci à tous.', start: 11, end: 14, conf: 0.93, spk: 0 },
    ],
  });
  await fakeSecondListen(page);
  await page.locator('[data-dtab="audio"]').click();
  await page.locator('#verify-bar [data-v="quick"]').click();
  await expect(page.locator('#verify-bar')).toContainText('1 à vérifier');
  await expect(page.locator('.segment.vcheck')).toHaveCount(2); // les deux phrases sont marquées
  // La carte Qualité compte comme le bandeau : un passage, pas deux phrases
  await page.locator('[data-dtab="audio"]').click();
  await expect(page.locator('#q-list [data-tocheck]')).toHaveText('1 passage à vérifier');
  // Le lien mène au début du passage, et y revient (il n'y en a qu'un).
  // L'éclairage ne dure qu'un instant : on note chaque phrase éclairée au moment où elle l'est.
  await page.evaluate(() => {
    window.__lit = [];
    const rows = () => [...document.querySelectorAll('#transcript .segment')];
    new MutationObserver((ms) => ms.forEach((m) => { if (m.target.classList.contains('flash')) window.__lit.push(rows().indexOf(m.target)); }))
      .observe(document.querySelector('#transcript'), { subtree: true, attributeFilter: ['class'] });
  });
  for (let k = 1; k <= 2; k++) {
    await page.locator('[data-dtab="audio"]').click();
    await page.locator('#q-list [data-tocheck]').click();
    await expect.poll(() => page.evaluate(() => window.__lit.length)).toBeGreaterThanOrEqual(k);
    expect(await page.evaluate(() => [...new Set(window.__lit)])).toEqual([1]); // toujours la 1re phrase du passage
  }
});

test('seconde écoute : un passage en anglais est réécouté en anglais, pas traduit', async ({ page }) => {
  await boot(page);
  await seed(page, {
    language: 'auto',
    segments: [
      { text: 'Bonjour à tous.', start: 0, end: 4, conf: 0.9, spk: 0, lang: 'fr' },
      { text: 'On fait le point.', start: 4, end: 9, conf: 0.9, spk: 0, lang: 'fr' },
      { text: 'Ask not what your country can do for you.', start: 10, end: 16, conf: 0.9, spk: 1, lang: 'en', tr: 'Ne demandez pas ce que votre pays peut faire pour vous.' },
      { text: 'Ask what you can do for your country.', start: 16, end: 21, conf: 0.9, spk: 1, lang: 'en', tr: 'Demandez ce que vous pouvez faire pour votre pays.' },
    ],
  });
  await page.evaluate(() => {
    window.__langs = [];
    window.__verifyTranscribe = async ({ language, text }) => { window.__langs.push([language, text.slice(0, 3)]); return { segments: [] }; };
  });
  await page.locator('[data-dtab="audio"]').click();
  await page.locator('#verify-bar [data-v="full"]').click();
  await expect(page.locator('#verify-bar')).toContainText('Vérifiée');
  // Deux passages, chacun dans sa langue : le français et l'anglais ne sont pas réécoutés ensemble
  expect(await page.evaluate(() => window.__langs)).toEqual([['fr', 'Bon'], ['en', 'Ask']]);
});

test('annuler une correction, prendre la seconde écoute, garder', async ({ page }) => {
  await boot(page);
  await seed(page);
  await fakeSecondListen(page);
  await page.locator('[data-dtab="audio"]').click(); // le bandeau est dans l'onglet Analyse audio
  await page.locator('#verify-bar [data-v="quick"]').click();
  await expect(page.locator('#verify-bar')).toContainText('Vérifiée');
  // Correction (dans le texte) : avant / après, puis annulation
  await page.locator('[data-dtab="tr"]').click();
  await page.locator('.segment.vfix .vmark').click();
  const pop = page.locator('#v-pop');
  await expect(pop).toContainText('Il faut intégré le scanne dans revite.');
  await expect(pop).toContainText('Confiance : 42 % → 88 %');
  await pop.locator('[data-vp="undo"]').click();
  await expect(page.locator('#transcript')).toContainText('Il faut intégré le scanne dans revite.');
  await expect(page.locator('.segment.vfix')).toHaveCount(0);
  // Désaccord : prendre la seconde écoute
  await page.locator('.segment.vcheck .vmark').click();
  await expect(page.locator('#v-pop')).toContainText('La grue arrive jeudi.');
  await page.locator('#v-pop [data-vp="take"]').click();
  await expect(page.locator('#transcript')).toContainText('La grue arrive jeudi.');
  await expect(page.locator('#verify-bar')).toContainText('1 corrigé');
  await expect(page.locator('#verify-bar')).toContainText('0 à vérifier');
  const d = await page.evaluate(() => window.__app.History.get('dv'));
  expect(d.segments.find((s) => /grue/.test(s.text)).text).toBe('La grue arrive jeudi.');
  expect(d.verify.changes).toHaveLength(1);
  expect(d.verify.doubts).toHaveLength(0);
});

test('tout réécouter, phrases corrigées à la main intouchables, arrêt possible', async ({ page }) => {
  await boot(page);
  await seed(page);
  await page.evaluate(async () => {
    const d = await window.__app.History.get('dv');
    d.segments[1].edited = true; // corrigée à la main
    await window.__app.History.put(d);
    await window.__app.showDoc(d);
  });
  await fakeSecondListen(page);
  await page.locator('[data-dtab="audio"]').click(); // le bandeau est dans l'onglet Analyse audio
  await page.locator('#verify-bar [data-v="full"]').click();
  await expect(page.locator('#verify-bar')).toContainText('tout le texte');
  const heard = await page.evaluate(() => window.__heard);
  expect(heard.some(([a, b]) => a <= 4 && b >= 7)).toBe(false); // la phrase corrigée à la main n'est pas réécoutée
  const d = await page.evaluate(() => window.__app.History.get('dv'));
  expect(d.segments[1].text).toBe('Il faut intégré le scanne dans revite.');
});

test('vérification automatique à la fin d’une transcription (modèle déjà téléchargé)', async ({ page }) => {
  await boot(page);
  await expect(page.locator('#toggle-verify')).toBeChecked();
  // Le choix du modèle de vérification dépend du matériel détecté (plus lent sur les serveurs d'intégration)
  await page.waitForFunction(() => window.__app.state.caps, null, { timeout: 60_000 });
  await seed(page, { status: 'running', job: { modelId: 'base', language: 'fr', fromS: 0, baseSegments: [], seqs: [], total: null } });
  await fakeSecondListen(page);
  await page.evaluate(async () => {
    const st = window.__app.state;
    st.cache = { ...(st.cache || {}), cohere: true, turbo: true };
    const d = await window.__app.History.get('dv');
    d.job.baseSegments = d.segments;
    window.__app.finalizeDoc(d, []);
  });
  await expect(page.locator('#verify-bar')).toContainText('Vérifiée', { timeout: 15_000 });
  await expect(page.locator('#verify-bar')).toContainText('1 corrigé');
});

test('revérifier autant de fois qu’on veut : un autre modèle à chaque fois, puis un autre découpage', async ({ page }) => {
  await boot(page);
  await page.waitForFunction(() => window.__app.state.caps, null, { timeout: 60_000 });
  await seed(page, { modelId: 'turbo', model: 'Whisper Large v3 Turbo' });
  await page.evaluate(() => {
    window.__app.state.cache = { ...(window.__app.state.cache || {}), cohere: true, turbo: true };
    window.__rounds = [];
    // Cohere Nano entend « jeudi », Whisper Base aussi ; la phrase du scan reste disputée
    window.__verifyTranscribe = async ({ model, round, text, start, end }) => {
      window.__rounds.push([model, round, text.slice(0, 7)]);
      const t = /grue/.test(text) ? 'La grue arrive jeudi.' : /scan|Revit/.test(text) ? { cohere: 'Il faut intégrer le plan dans Revit.', base: 'Il faut intégrer la poutre dans Revit.' }[model] : text;
      return { segments: [{ text: t, start, end, conf: 0.45 }] };
    };
  });
  const bar = page.locator('#verify-bar');
  await page.locator('[data-dtab="audio"]').click();
  await bar.locator('[data-v="quick"]').click();
  await expect(bar).toContainText('2 à vérifier');
  // 2e écoute : ce qui reste en doute seulement, par un autre modèle
  await page.evaluate(() => { window.__rounds.length = 0; });
  await bar.getByRole('button', { name: 'Revérifier' }).click();
  await expect(bar).toContainText('2 réécoutes');
  await expect(bar).toContainText('1 à vérifier');
  expect((await page.evaluate(() => window.__rounds)).map((r) => r.slice(0, 2))).toEqual([['base', 0], ['base', 0]]);
  let d = await page.evaluate(() => window.__app.History.get('dv'));
  expect(d.segments.find((s) => /grue/.test(s.text))).toMatchObject({ text: 'La grue arrive jeudi.', spk: 0, start: 18, end: 23 });
  expect(d.segments.find((s) => /Revit/.test(s.text)).text).toBe('Il faut intégrer le plan dans Revit.'); // le plus juste des trois
  // Les autres versions restent proposées
  await page.locator('[data-dtab="tr"]').click();
  await page.locator('.segment.vcheck .vmark').click();
  await expect(page.locator('#v-pop [data-vp="take"]')).toHaveCount(2);
  await expect(page.locator('#v-pop')).toContainText('Whisper Base');
  await expect(page.locator('#v-pop')).toContainText('la poutre dans Revit');
  await page.keyboard.press('Escape');
  await page.locator('[data-dtab="audio"]').click();
  // Encore, et encore : le bouton est toujours là ; tous les modèles ont écouté, l'appli le dit
  for (const n of [3, 4]) {
    await bar.getByRole('button', { name: 'Revérifier' }).click();
    await expect(bar).toContainText(`${n} réécoutes`);
  }
  await expect(page.locator('.toast', { hasText: 'Tous tes modèles ont écouté' }).first()).toBeVisible();
  expect(await page.evaluate(() => window.__rounds.at(-1)[1])).toBe(1);
  // Une version choisie à la main est définitive : plus rien en doute, « Tout réécouter » reste possible et n'y touche pas
  await page.locator('[data-dtab="tr"]').click();
  await page.locator('.segment.vcheck .vmark').click();
  await page.locator('#v-pop .vp-row', { hasText: 'poutre' }).locator('[data-vp="take"]').click();
  await expect(page.locator('#transcript')).toContainText('la poutre dans Revit');
  await page.locator('[data-dtab="audio"]').click();
  await expect(bar.getByRole('button', { name: 'Revérifier' })).toHaveCount(0);
  await bar.locator('[data-v="full"]').click();
  await expect(bar).toContainText('5 réécoutes');
  d = await page.evaluate(() => window.__app.History.get('dv'));
  expect(d.segments.map((s) => s.text)).toContain('Il faut intégrer la poutre dans Revit.');
  expect(d.segments.filter((s) => s.vcheck)).toEqual([]);
});

test('revérifier une réunion vérifiée avant cette version (seul le nom du modèle était gardé)', async ({ page }) => {
  await boot(page);
  await page.waitForFunction(() => window.__app.state.caps, null, { timeout: 60_000 });
  await seed(page, {
    modelId: 'turbo',
    segments: [
      { text: 'Bonjour à tous.', start: 0, end: 5, conf: 0.95, spk: 0, vok: true },
      { text: 'La grue arrive mardi.', start: 5, end: 10, conf: 0.4, spk: 1, vcheck: 'd1', vgrp: 'd1' },
    ],
    verify: { at: Date.now(), model: 'Cohere Nano', mode: 'full', changes: [], doubts: [{ id: 'd1', start: 5, end: 10, alt: 'La grue arrive jeudi.', altSegs: [{ text: 'La grue arrive jeudi.', start: 5, end: 10 }] }] },
  });
  await page.evaluate(() => { window.__verifyTranscribe = async ({ model }) => { window.__m = model; return { segments: [{ text: 'La grue arrive jeudi.', start: 5, end: 10, conf: 0.4 }] }; }; });
  await page.locator('[data-dtab="audio"]').click();
  await page.locator('#verify-bar').getByRole('button', { name: 'Revérifier' }).click();
  await expect(page.locator('#verify-bar')).toContainText('1 corrigé');
  await expect(page.locator('#verify-bar')).toContainText('0 à vérifier');
  expect(await page.evaluate(() => window.__m)).toBe('base'); // ni Turbo (l'auteur), ni Cohere Nano (déjà écouté)
});

test('revérifier ne fait jamais monter le compteur : une phrase réglée au milieu ne coupe pas le passage en deux', async ({ page }) => {
  await boot(page);
  await page.waitForFunction(() => window.__app.state.caps, null, { timeout: 60_000 });
  const mark = { conf: 0.5, vcheck: 'd1', vgrp: 'd1' };
  await seed(page, {
    modelId: 'turbo',
    segments: [
      { text: 'La grue arrive mardi.', start: 0, end: 5, spk: 0, ...mark },
      { text: 'Le béton est commandé.', start: 5, end: 10, spk: 1, ...mark },
      { text: 'On coule samedi.', start: 10, end: 15, spk: 0, ...mark },
    ],
    verify: { at: Date.now(), model: 'Cohere Nano', mode: 'full', changes: [], doubts: [{ id: 'd1', start: 0, end: 15, alt: 'La grue arrive jeudi. Le ciment est commandé. On coule lundi.' }] },
  });
  await page.evaluate(() => { window.__verifyTranscribe = async () => ({ segments: [{ text: 'La grue arrive vendredi. Le ciment est commandé. On coule dimanche.', start: 0, end: 15, conf: 0.4 }] }); });
  await page.locator('[data-dtab="audio"]').click();
  const bar = page.locator('#verify-bar');
  await expect(bar).toContainText('1 à vérifier');
  await bar.getByRole('button', { name: 'Revérifier' }).click();
  await expect(bar).toContainText('1 corrigé');
  await expect(bar).toContainText('1 à vérifier');
  await expect(page.locator('#q-list [data-tocheck]')).toHaveText('1 passage à vérifier');
  await page.locator('[data-dtab="tr"]').click();
  await expect(page.locator('.segment.vcheck')).toHaveCount(2);
  await expect(page.locator('.segment.vcheck .vmark:visible')).toHaveCount(1);
  // Reprendre une version entière : les trois phrases changent, dans l'ordre. La fenêtre tient toujours dans l'écran
  await page.setViewportSize({ width: 1100, height: 420 });
  await page.locator('.segment.vcheck .vmark:visible').click();
  const box = await page.locator('#v-pop').boundingBox();
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(420);
  await expect(page.locator('#v-pop [data-vp="ok"]')).toBeInViewport();
  await expect(page.locator('#v-pop mark').first()).toHaveText('mardi.'); // le texte affiché dit « jeudi » : seul ce qui diffère est surligné
  await page.locator('#v-pop .vp-row', { hasText: 'vendredi' }).locator('[data-vp="take"]').click();
  await expect(page.locator('#transcript .segment .txt')).toHaveText(['La grue arrive vendredi.', 'Le ciment est commandé.', 'On coule dimanche.']);
  await expect(bar).toContainText('0 à vérifier');
});
