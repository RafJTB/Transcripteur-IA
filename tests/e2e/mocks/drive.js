// Faux Google Drive (en mémoire, côté test) : fichiers envoyés par l'appli.
/** Faux Google Drive : fichiers envoyés (nom, type, taille). */
/** `email` : compte connecté. Un fichier de l'espace caché de l'appli (appDataFolder) porte `hidden: true`. */
export async function fakeDrive(context, files = new Map(), { email = 'raf@exemple.fr' } = {}) {
  let n = files.size;
  await context.route('https://www.googleapis.com/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const json = (o, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(o) });
    if (url.pathname.endsWith('/oauth2/v3/userinfo')) return json({ email, name: 'Raf' });
    if (url.pathname.startsWith('/upload/drive/v3/files')) {
      const body = req.postDataBuffer() || Buffer.from('');
      const txt = body.toString('latin1');
      const meta = JSON.parse(txt.match(/\{"name"[^\n]*\}/)?.[0] || '{}');
      // Numéro unique même quand deux « appareils » partagent ce Drive (un compteur par appareil donnait
      // le même numéro aux deux, et le 2e envoi écrasait le fichier du 1er)
      const at = url.pathname.split('/')[5]; // remplacement d'un fichier de l'espace caché : même numéro
      const id = files.get(at)?.hidden ? at : `f${Math.max(n, ...[...files.keys()].map((k) => Number(k.slice(1)) || 0)) + 1}`;
      n = Math.max(n, Number(id.slice(1)));
      const start = txt.indexOf('\r\n\r\n', txt.indexOf('Content-Type', txt.indexOf('}'))) + 4;
      const end = txt.lastIndexOf('\r\n--');
      files.set(id, { id, name: meta.name, appProperties: meta.appProperties || {}, data: body.subarray(start, end), ...(files.get(id)?.hidden || meta.parents?.[0] === 'appDataFolder' ? { hidden: true } : {}) });
      return json({ id });
    }
    if (url.pathname === '/drive/v3/files' && req.method() === 'POST') return json({ id: 'folder' });
    if (url.pathname === '/drive/v3/files') {
      const q = url.searchParams.get('q') || '';
      if (q.includes('application/vnd.google-apps.folder')) return json({ files: [{ id: 'folder' }] });
      return json({ files: [...files.values()].filter((f) => !!f.hidden === (url.searchParams.get('spaces') === 'appDataFolder')).map(({ data, ...f }) => f) });
    }
    const m = url.pathname.match(/\/drive\/v3\/files\/([^/]+)$/);
    if (m && url.searchParams.get('alt') === 'media') { const f = files.get(m[1]); return f ? route.fulfill({ status: 200, body: f.data }) : json({}, 404); }
    if (m && req.method() === 'DELETE') { files.delete(m[1]); return route.fulfill({ status: 204, body: '' }); }
    return json({});
  });
  return files;
}

