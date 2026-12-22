// Texte indicatif des champs (« Écrire aux membres… », « Rechercher… ») : partout à la couleur du thème, jamais le gris du navigateur.
import { test, expect, boot, nav } from './helpers.js';

for (const theme of ['dark', 'light']) {
  test(`texte indicatif de tous les champs à la couleur du thème (${theme === 'dark' ? 'sombre' : 'clair'})`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem('transcripteur.theme', t), theme);
    await boot(page);
    for (const p of ['actions', 'settings', 'calendar']) await nav(page, p);
    const m = await page.evaluate(() => {
      const probe = document.body.appendChild(document.createElement('i'));
      probe.style.color = 'var(--text-2)';
      const want = getComputedStyle(probe).color;
      probe.remove();
      const all = [...document.querySelectorAll('input[placeholder], textarea[placeholder]')];
      return { n: all.length, wrong: all.filter((e) => { const c = getComputedStyle(e, '::placeholder'); return c.color !== want || c.opacity !== '1'; }).map((e) => e.id || e.className) };
    });
    expect(m.n).toBeGreaterThan(5);
    expect(m.wrong).toEqual([]);
  });
}
