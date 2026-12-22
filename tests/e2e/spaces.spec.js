// Espaces collaboratifs, avec un faux Supabase (en mémoire, partagé entre onglets du même navigateur).
import { readFileSync } from 'node:fs';
import { test, expect, boot, nav, seedMeetings, holdTable } from './helpers.js';
import { fakeDrive } from './mocks/drive.js';

const MOCK = readFileSync(new URL('./mocks/supabase.js', import.meta.url), 'utf8');
const as = (page, u) => page.addInitScript((u) => sessionStorage.setItem('mock.sb.user', JSON.stringify(u)), u);
const RAF = { id: 'u-raf', email: 'raf@exemple.fr', name: 'Raf' };
const JULIE = { id: 'u-julie', email: 'julie@exemple.fr', name: 'Julie' };

test('créer un espace, inviter, partager ; l’invitée voit la réunion, un tiers rien', async ({ page, context }) => {
  await context.addInitScript(MOCK);
  await as(page, RAF);
  await boot(page);
  await page.evaluate(() => localStorage.removeItem('mock.sb.db'));
  await seedMeetings(page);
  await page.evaluate(async () => {
    const d = await window.__app.History.get('d1');
    d.event = { id: 'ev', title: 'Point équipe projet Ledona', start: 1, end: 2, joinUrl: 'https://teams.microsoft.com/l/meetup-join/secret', attendees: [{ name: 'Julie', email: 'julie@client.fr' }], organizer: { name: 'Raf', email: 'raf@exemple.fr' } };
    await window.__app.History.put(d);
  });
  await nav(page, 'spaces');

  // Nouvel espace (aucun espace : ni table ni raccourcis, le bouton est dans la carte vide)
  await expect(page.locator('#spc-table')).toBeHidden();
  await expect(page.locator('#spc-new')).toBeHidden();
  await page.locator('[data-spc="new"]').click();
  await page.locator('.modal input.text-input').fill('Projet Ledona');
  await page.locator('.modal [data-ok]').click();
  await expect(page.locator('#spc-name')).toHaveText('Projet Ledona');

  // Invitation : la place libre à la table, curseur dans l'adresse
  await holdTable(page);
  await page.locator('[data-seat="+"] .rt-av').click();
  await expect(page.locator('#spc-email')).toBeFocused();
  await page.fill('#spc-email', 'julie@exemple.fr');
  await page.locator('#spc-invite button').click();
  await expect(page.locator('#modal-text')).toContainText('julie@exemple.fr');
  await page.locator('#modal-cancel').click();
  // Deuxième invitation de la même personne : message clair
  await page.fill('#spc-email', 'julie@exemple.fr');
  await page.locator('#spc-invite button').click();
  await expect(page.locator('body')).toContainText('déjà membre');

  // Partage d'une réunion (sans audio)
  await page.locator('[data-spc="share"]').click();
  await page.locator('#tool-actions button.primary').click();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('mock.sb.db')).space_docs.length)).toBe(1);
  const shared = await page.evaluate(() => JSON.parse(localStorage.getItem('mock.sb.db')).space_docs[0]);
  expect(shared.author_email).toBe('raf@exemple.fr');
  expect(JSON.stringify(shared.doc.speakers)).not.toContain('emb'); // empreintes de voix jamais partagées
  // Réunion du calendrier : ni adresses des participants ni lien de visio envoyés
  expect(shared.doc.event).toEqual({ title: 'Point équipe projet Ledona', start: 1, end: 2 });

  // Julie
  const j = await context.newPage();
  await as(j, JULIE);
  await boot(j);
  await nav(j, 'spaces');
  await expect(j.locator('#spc-name')).toHaveText('Projet Ledona');
  await expect(j.locator('.rt-seat')).toHaveCount(2); // seule la propriétaire a une place « Inviter »
  await expect(j.locator('[data-seat="+"]')).toHaveCount(0);
  await holdTable(j);
  await j.locator('[data-seat="raf@exemple.fr"] .rt-av').click();
  await expect(j.locator('#spc-who')).toContainText('Propriétaire');
  await expect(j.locator('[data-remove]')).toHaveCount(0);
  await j.locator('.spc-doc').first().click();
  await expect.poll(() => j.evaluate(() => window.__app.state.doc?.fromSpace?.name)).toBe('Projet Ledona');

  // Une autre personne ne voit rien
  const x = await context.newPage();
  await as(x, { id: 'u-x', email: 'autre@exemple.fr', name: 'Autre' });
  await boot(x);
  await nav(x, 'spaces');
  await expect(x.locator('#spc-none')).toBeVisible();
  await expect(x.locator('.spc-item')).toHaveCount(0);
});

test('sans configuration ni connexion : écran d’explication', async ({ page }) => {
  await page.addInitScript(() => { window.__spacesClient = { auth: { async getSession() { return { data: { session: null } }; }, async signInWithOAuth() { return { error: null }; } } }; });
  await boot(page);
  await nav(page, 'spaces');
  await expect(page.locator('#view-spaces, [data-view="spaces"], body')).toContainText(/Google/);
});

test('compte des espaces ≠ compte Drive : avertissement, changement de compte, déconnexion commune', async ({ page, context }) => {
  await fakeDrive(context);
  await context.addInitScript(MOCK);
  await as(page, RAF);
  await page.addInitScript(() => {
    localStorage.setItem('transcripteur.cloud.user', JSON.stringify({ email: 'pro@exemple.fr', name: 'Raf Pro', picture: '' }));
    sessionStorage.setItem('transcripteur.cloud.token', JSON.stringify({ value: 'faux', exp: Date.now() + 3600e3 }));
    const c = window.__spacesClient;
    if (c) c.auth.signInWithOAuth = async (o) => { window.__oauth = o; return { error: null }; };
  });
  await boot(page);
  await nav(page, 'spaces');
  const box = page.locator('#spc-mismatch');
  await expect(box).toBeVisible();
  await expect(box).toContainText('raf@exemple.fr');
  await expect(box).toContainText('pro@exemple.fr');

  // « Garder » : masqué pour cette session
  await box.locator('[data-mm="keep"]').click();
  await expect(box).toBeHidden();
  await nav(page, 'home');
  await nav(page, 'spaces');
  await expect(box).toBeHidden();

  // « Passer à … » : déconnexion des espaces puis connexion Google proposée avec l'adresse Drive
  await page.evaluate(() => sessionStorage.removeItem('transcripteur.spaces.keep'));
  await nav(page, 'home');
  await nav(page, 'spaces');
  await box.locator('[data-mm="switch"]').click();
  await expect.poll(() => page.evaluate(() => window.__oauth?.options?.queryParams?.login_hint)).toBe('pro@exemple.fr');
  expect(await page.evaluate(() => sessionStorage.getItem('mock.sb.user'))).toBeNull();
});

test('se déconnecter de Google Drive ferme aussi la session des espaces', async ({ page, context }) => {
  await fakeDrive(context);
  await context.addInitScript(MOCK);
  await as(page, RAF);
  await page.addInitScript(() => {
    localStorage.setItem('transcripteur.cloud.user', JSON.stringify({ email: 'raf@exemple.fr', name: 'Raf', picture: '' }));
    sessionStorage.setItem('transcripteur.cloud.token', JSON.stringify({ value: 'faux', exp: Date.now() + 3600e3 }));
  });
  await boot(page);
  await nav(page, 'spaces');
  await expect(page.locator('#spc-main')).toBeVisible();
  await expect(page.locator('#spc-mismatch')).toBeHidden(); // même compte : pas d'avertissement
  await page.evaluate(() => document.querySelector('#acc-logout').click());
  await expect(page.locator('#modal-text')).toContainText('espaces partagés');
  await page.locator('#modal-ok').click();
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('mock.sb.user'))).toBeNull();
  await expect(page.locator('#spc-login')).toBeVisible();
});

test('réunion partagée : seulement dans l’espace, plus dans Mes projets ni sur l’Accueil ; elle y revient une fois retirée', async ({ page, context }) => {
  await context.addInitScript(MOCK);
  await as(page, RAF);
  await boot(page);
  await page.evaluate(() => localStorage.removeItem('mock.sb.db'));
  await seedMeetings(page);
  // Ancienne copie d'une réunion de Julie, enregistrée par une version précédente de l'appli : masquée aussi
  await page.evaluate(() => new Promise((ok, ko) => {
    const r = indexedDB.open('transcripteur');
    r.onsuccess = () => {
      const t = r.result.transaction('transcriptions', 'readwrite');
      t.objectStore('transcriptions').put({ id: 'vieille', title: 'Ancienne copie de Julie', createdAt: Date.now(), status: 'done', segments: [{ text: 'a', start: 0, end: 1 }], speakers: [], fromSpace: { spaceId: 's', name: 'X' } });
      t.oncomplete = () => { r.result.close(); ok(); };
      t.onerror = ko;
    };
  }));
  const row = (id) => page.locator(`.proj-row[data-doc="${id}"]`);
  const recent = (id) => page.locator(`#dash-recent [data-doc="${id}"]`);
  const saved = () => page.evaluate(async () => (await window.__app.History.list()).length);
  await nav(page, 'projects');
  await expect(row('d1')).toBeVisible();
  await expect(row('vieille')).toHaveCount(0);
  const n = await page.locator('.proj-row').count();
  const kept = await saved();

  await nav(page, 'spaces');
  await page.locator('[data-spc="new"]').click();
  await page.locator('.modal input.text-input').fill('Projet Ledona');
  await page.locator('.modal [data-ok]').click();
  await expect(page.locator('#spc-name')).toHaveText('Projet Ledona');
  await page.locator('[data-spc="share"]').click();
  await expect(page.locator('#tool-body')).toContainText('quitte « Mes projets »');
  await expect(page.locator('#tool-body')).not.toContainText('Ancienne copie');
  await page.locator('input[name="spc-doc"][value="d1"]').check({ force: true });
  await page.locator('#tool-actions button.primary').click();
  await expect(page.locator('.spc-doc')).toHaveCount(1);

  // Partagée : ni dans Mes projets, ni dans les réunions récentes ; rien n'est effacé sur ce PC
  await nav(page, 'projects');
  await expect(page.locator('.proj-row')).toHaveCount(n - 1);
  await expect(row('d1')).toHaveCount(0);
  await nav(page, 'home');
  await expect(page.locator('#dash-recent [data-doc]').first()).toBeVisible();
  await expect(recent('d1')).toHaveCount(0);
  await expect(recent('vieille')).toHaveCount(0);
  expect(await saved()).toBe(kept);

  // Toujours masquée à la prochaine ouverture ; ses actions restent dans Suivi des actions
  await boot(page);
  await expect(page.locator('#dash-recent [data-doc]').first()).toBeVisible();
  await expect(recent('d1')).toHaveCount(0);

  // Ouverte depuis l'espace : c'est mon original (mes corrections sont gardées), et le menu reste sur Espaces partagés
  await nav(page, 'spaces');
  await page.locator('.spc-open').first().click();
  await expect.poll(() => page.evaluate(() => window.__app.state.doc?.id)).toBe('d1');
  await expect(page.locator('body')).toHaveAttribute('data-page', 'doc');
  await expect(page.locator('#nav [data-nav="spaces"]')).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('#nav [data-nav="projects"]')).not.toHaveClass(/active/);
  await expect(page.locator('#doc-folder')).toBeHidden();

  // Retirée de l'espace : de retour dans Mes projets
  await nav(page, 'spaces');
  await page.locator('[data-unshare]').click();
  await expect(page.locator('#modal-text')).toContainText('revient dans « Mes projets »');
  await page.locator('#modal-ok').click();
  await expect(page.locator('.spc-doc')).toHaveCount(0);
  await nav(page, 'projects');
  await expect(row('d1')).toBeVisible();
  await expect(page.locator('.proj-row')).toHaveCount(n);
});

test('tout est partagé : Mes projets le dit et mène à Espaces partagés ; déconnecté des espaces, tout réapparaît', async ({ page, context }) => {
  await context.addInitScript(MOCK);
  await as(page, RAF);
  await boot(page);
  await seedMeetings(page);
  // Toutes mes réunions déjà partagées avant cette version (le serveur le sait, ce navigateur pas encore)
  await page.evaluate(async () => {
    const at = new Date().toISOString();
    const docs = await window.__app.History.list();
    localStorage.setItem('mock.sb.db', JSON.stringify({
      spaces: [{ id: 's1', name: 'Projet Ledona', owner: 'u-raf', created_at: at }], space_members: [{ space_id: 's1', email: 'raf@exemple.fr', role: 'owner', created_at: at }],
      space_docs: docs.map((d, i) => ({ id: `x${i}`, space_id: 's1', title: d.title, doc: d, created_by: 'u-raf', author_name: 'Raf', author_email: 'raf@exemple.fr', created_at: at })), space_messages: [], files: {},
    }));
  });
  await boot(page);
  await nav(page, 'projects');
  await expect(page.locator('#hist-list')).toContainText('Tes réunions sont dans Espaces partagés');
  await nav(page, 'home');
  await expect(page.locator('#dash-recent')).toContainText('Tes réunions sont dans Espaces partagés');
  await page.locator('#dash-recent [data-em="spaces"]').click();
  await expect(page.locator('body')).toHaveAttribute('data-page', 'spaces');
  await page.locator('[data-spc="menu"]').click();
  await page.locator('#spc-pop [data-spc="signout"]').click();
  await expect(page.locator('#spc-login')).toBeVisible();
  await nav(page, 'projects');
  await expect(page.locator('.proj-row').first()).toBeVisible();
});
