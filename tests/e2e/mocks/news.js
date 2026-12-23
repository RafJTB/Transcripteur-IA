// Fausse table « announcements » : mêmes règles que supabase/schema.sql (tout le monde lit, seuls les auteurs publient).
export const DAY = 864e5;
export const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
export const post = (id, title, daysAgo, extra = {}) => ({ id, kind: 'new', title, body: `Texte de « ${title} ».`, icon: 'spark', image: null, author_name: 'Raf', created_at: new Date(Date.now() - daysAgo * DAY).toISOString(), ...extra });

/** rows : les annonces (modifiées sur place). publisher : jeton autorisé à publier. Renvoie { rows, calls, down }. */
export async function fakeNews(page, rows = [], { publisher = 'jeton-u-raf' } = {}) {
  const db = { rows, calls: [], down: false };
  await page.context().route(/supabase\.co\/rest\/v1\/(announcements|rpc\/is_publisher)/, async (r) => {
    const q = r.request(), u = new URL(q.url()), m = q.method(), h = q.headers();
    db.calls.push({ method: m, path: u.pathname.split('/v1/')[1], query: decodeURIComponent(u.search), auth: h.authorization || '', cookie: h.cookie || '', referer: h.referer || '' });
    if (db.down) return r.abort();
    const may = h.authorization === `Bearer ${publisher}`;
    if (u.pathname.endsWith('is_publisher')) return r.fulfill({ json: may });
    const out = (x) => { const o = { ...x, has_image: !!x.image }; if (!/image(,|$)/.test((u.searchParams.get('select') || '').replace('has_image', ''))) delete o.image; return o; };
    const id = u.searchParams.get('id') || '';
    const hit = db.rows.filter((x) => (id.startsWith('eq.') ? x.id === id.slice(3) : id.startsWith('in.(') ? id.slice(4, -1).split(',').includes(x.id) : true));
    if (m === 'GET') return r.fulfill({ json: [...hit].sort((a, b) => (a.created_at < b.created_at ? 1 : -1)).map(out) });
    if (!may) return m === 'POST' ? r.fulfill({ status: 403, json: { code: '42501' } }) : r.fulfill({ json: [] });
    if (m === 'POST') { const x = { id: `n${Date.now()}`, created_at: new Date().toISOString(), author_name: 'Raf', ...q.postDataJSON() }; db.rows.push(x); return r.fulfill({ status: 201, json: [out(x)] }); }
    if (m === 'PATCH') { hit.forEach((x) => Object.assign(x, q.postDataJSON())); return r.fulfill({ json: hit.map(out) }); }
    db.rows = db.rows.filter((x) => !hit.includes(x));
    return r.fulfill({ json: hit.map(out) });
  });
  return db;
}
