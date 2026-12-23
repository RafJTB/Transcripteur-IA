// Annonces : tri des réponses du serveur, compteur des non lues, règles de la base.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cleanPost, unreadCount } from '../../js/news.js';

const DAY = 864e5, now = Date.parse('2026-12-23T12:00:00Z');

test('annonce reçue : seuls les champs connus, bons types ; inutilisable → ignorée', () => {
  const p = cleanPost({ id: 'a1', kind: 'x', title: 'T'.repeat(300), body: null, icon: '"><img', has_image: 'oui', author_name: 'Raf', created_at: '2026-12-23T10:00:00Z', pirate: 1 });
  assert.deepEqual({ ...p, title: p.title.length }, { id: 'a1', kind: 'new', title: 120, body: '', icon: 'spark', has_image: false, author: 'Raf', at: Date.parse('2026-12-23T10:00:00Z') });
  for (const bad of [null, {}, { id: 'a"b', title: 'x', created_at: '2026-12-23' }, { id: 'a', title: ' ', created_at: '2026-12-23' }, { id: 'a', title: 'x', created_at: 'hier' }]) assert.equal(cleanPost(bad), null);
});

test('non lues : après la dernière lue ; première visite, une seule et récente', () => {
  const posts = [1, 2, 30].map((d) => ({ at: now - d * DAY }));
  assert.equal(unreadCount(posts, now - 2.5 * DAY, now), 2);
  assert.equal(unreadCount(posts, now, now), 0);
  assert.equal(unreadCount(posts, 0, now), 1);
  assert.equal(unreadCount([posts[2]], 0, now), 0);
});

test('base : les annonces ne s’écrivent qu’avec le droit de publier ; la liste des auteurs n’est lisible par personne', () => {
  const sql = readFileSync(new URL('../../supabase/schema.sql', import.meta.url), 'utf8');
  assert.match(sql, /alter table public\.announcements enable row level security/);
  assert.match(sql, /alter table public\.publishers enable row level security/);
  assert.match(sql, /revoke all on public\.publishers from public, anon, authenticated/);
  for (const op of ['insert', 'update', 'delete']) assert.match(sql, new RegExp(`on public\\.announcements for ${op} to authenticated[^;]*public\\.is_publisher\\(\\)`));
  assert.doesNotMatch(sql, /policy "[^"]*" on public\.publishers/);
  assert.doesNotMatch(sql.replace(/ton\.adresse@gmail\.com/g, ''), /@gmail\.com/); // aucune vraie adresse dans le dépôt
});
