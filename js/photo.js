// Photos des logos (espaces partagés, réunions) : petite image carrée, gardée en texte (data:image/…).

export const PHOTO_SIZE = 128;
const MAX_CHARS = 150_000; // ≈ 110 Ko : bien au-dessus d'une photo 128 px compressée (10 à 30 Ko)

/** Une photo n'est affichée que si c'est vraiment une petite image (elle peut venir d'un autre membre). */
export function safePhoto(url, max = MAX_CHARS) {
  return typeof url === 'string' && url.length <= max && /^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/]+=*$/.test(url) ? url : null;
}

const HEIC = /hei[cf]/i;
const HEIC_MSG = 'Photo au format HEIC (iPhone) : ce navigateur ne sait pas la lire. Choisis une photo JPG ou PNG.';
const UNREADABLE = 'Image illisible : choisis une photo JPG, PNG ou WebP.';

/** Lit l'image : createImageBitmap, sinon une balise <img> (certains navigateurs ne décodent que par là). */
async function decode(file) {
  try { return await createImageBitmap(file); } catch { /* on essaie autrement */ }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } catch {
    throw new Error(HEIC.test(file.type || file.name) ? HEIC_MSG : UNREADABLE);
  } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
}

/**
 * Le navigateur rend-il les vraies couleurs d'un canevas ? Firefox (protection anti-pistage) renvoie à la place
 * un motif de rayures pastel semi-transparent, Brave touche quelques pixels à peine. On dessine deux couleurs
 * connues et on relit : si ce n'est pas ce qu'on a dessiné, on recadre la photo sans canevas.
 */
let honest;
export function canvasHonest() {
  if (honest !== undefined) return honest;
  try {
    const cv = document.createElement('canvas');
    cv.width = cv.height = 16;
    const g = cv.getContext('2d', { willReadFrequently: true });
    const cols = [[200, 40, 90], [20, 180, 60]];
    cols.forEach(([r, v, b], i) => { g.fillStyle = `rgb(${r},${v},${b})`; g.fillRect(i * 8, 0, 8, 16); });
    const d = g.getImageData(0, 0, 16, 16).data;
    let bad = 0;
    for (let i = 0; i < d.length; i += 4) {
      const c = cols[(i / 4) % 16 < 8 ? 0 : 1];
      if (Math.abs(d[i] - c[0]) + Math.abs(d[i + 1] - c[1]) + Math.abs(d[i + 2] - c[2]) > 12 || d[i + 3] < 250) bad++;
    }
    honest = bad < 8;
  } catch { honest = false; }
  return honest;
}

/** Recadre au centre en carré et compresse (WebP, sinon JPEG). */
export async function squarePhoto(file, size = PHOTO_SIZE) {
  if (!file?.type?.startsWith('image/') && !HEIC.test(file?.name || '')) throw new Error('Choisis une image (JPG, PNG, WebP…).');
  if (!canvasHonest()) return withoutCanvas(file, size);
  const bmp = await decode(file);
  const w = bmp.naturalWidth || bmp.width, h = bmp.naturalHeight || bmp.height;
  const side = Math.min(w, h);
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const g = cv.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(bmp, (w - side) / 2, (h - side) / 2, side, side, 0, 0, size, size);
  bmp.close?.();
  let url = cv.toDataURL('image/webp', 0.85);
  if (!url.startsWith('data:image/webp')) url = cv.toDataURL('image/jpeg', 0.85);
  // Firefox (anti-pistage renforcé) ou Brave peuvent rendre une image blanche à la place de la vraie
  if (!safePhoto(url) || await blank(g, size) || await blank(url, size)) return withoutCanvas(file, size);
  return url;
}

/** Image entière (annonces) : réduite à `max` points de large et compressée jusqu'à tenir dans `chars` caractères. */
export async function widePhoto(file, { max = 1280, chars = 400_000 } = {}) {
  if (!file?.type?.startsWith('image/') && !HEIC.test(file?.name || '')) throw new Error('Choisis une image (JPG, PNG, WebP…).');
  if (!canvasHonest()) return original(file);
  const bmp = await decode(file);
  const w = bmp.naturalWidth || bmp.width, h = bmp.naturalHeight || bmp.height;
  const cv = document.createElement('canvas');
  for (let side = max; side >= 480; side = Math.round(side * 0.75)) {
    const k = Math.min(1, side / Math.max(w, h));
    cv.width = Math.max(1, Math.round(w * k));
    cv.height = Math.max(1, Math.round(h * k));
    const g = cv.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.fillStyle = '#fff'; // (JPEG : pas de transparence)
    g.fillRect(0, 0, cv.width, cv.height);
    g.drawImage(bmp, 0, 0, cv.width, cv.height);
    for (const q of [0.85, 0.7]) {
      let url = cv.toDataURL('image/webp', q);
      if (!url.startsWith('data:image/webp')) url = cv.toDataURL('image/jpeg', q);
      if (safePhoto(url, chars)) { bmp.close?.(); return url; }
    }
  }
  throw new Error('Image trop lourde.');
}

// ---------- Recadrage sans canevas (navigateur qui brouille les images) ----------
const JPEG_LIB = './vendor/jpeg-js.js';
const PNG_LIB = './vendor/fast-png.js';

/** JPG et PNG : décodés, recadrés et recompressés en JavaScript. Autres formats : la photo d'origine si légère. */
async function withoutCanvas(file, size) {
  const kind = /jpe?g/i.test(file.type) ? 'jpeg' : /png/i.test(file.type) ? 'png' : '';
  if (!kind) return original(file);
  let jpeg, png;
  try {
    jpeg = await import(JPEG_LIB);
    if (kind === 'png') png = await import(PNG_LIB);
  } catch { return original(file); } // bibliothèque pas encore gardée (hors connexion)
  let img;
  try {
    const buf = new Uint8Array(await file.arrayBuffer());
    img = kind === 'jpeg' ? jpegPixels(jpeg, buf) : pngPixels(png, buf);
  } catch { throw new Error(UNREADABLE); }
  if (!img) return original(file);
  const rgba = squareSample(img, size);
  const out = jpeg.encode({ data: rgba, width: size, height: size }, 85).data;
  let bin = '';
  for (let i = 0; i < out.length; i += 0x8000) bin += String.fromCharCode.apply(null, out.subarray(i, i + 0x8000));
  const url = `data:image/jpeg;base64,${btoa(bin)}`;
  if (!safePhoto(url)) throw new Error('Image trop lourde.');
  return url;
}

function jpegPixels(lib, buf) {
  const r = lib.decode(buf, { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 1024 });
  const d = r.data, w = r.width;
  return { w, h: r.height, orient: exifOrientation(buf), get: (x, y) => { const i = (y * w + x) * 4; return [d[i], d[i + 1], d[i + 2], 255]; } };
}

function pngPixels(lib, buf) {
  const p = lib.decode(buf);
  const { width: w, height: h, data: d, channels: c, depth, palette } = p;
  if (palette) {
    if (depth !== 8) return null;
    return { w, h, orient: 1, get: (x, y) => { const e = palette[d[y * w + x]] || [0, 0, 0]; return [e[0], e[1], e[2], e[3] ?? 255]; } };
  }
  if (depth !== 8 && depth !== 16) return null;
  const k = depth === 16 ? 257 : 1;
  return {
    w, h, orient: 1,
    get: (x, y) => {
      const i = (y * w + x) * c;
      const v = (j) => d[i + j] / k;
      return c >= 3 ? [v(0), v(1), v(2), c === 4 ? v(3) : 255] : [v(0), v(0), v(0), c === 2 ? v(1) : 255];
    },
  };
}

/** Sens de la photo d'après l'appareil (EXIF) : 1 = droite, 6 = à tourner d'un quart, etc. */
export function exifOrientation(b) {
  if (b[0] !== 0xff || b[1] !== 0xd8) return 1;
  let i = 2;
  while (i + 10 < b.length && b[i] === 0xff) {
    const m = b[i + 1], len = (b[i + 2] << 8) | b[i + 3];
    if (m === 0xda) return 1;
    if (m === 0xe1 && b[i + 4] === 0x45 && b[i + 5] === 0x78 && b[i + 6] === 0x69 && b[i + 7] === 0x66) {
      const t = i + 10, le = b[t] === 0x49;
      const u16 = (o) => (le ? b[o] | (b[o + 1] << 8) : (b[o] << 8) | b[o + 1]);
      const u32 = (o) => (le ? (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) : ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3])) >>> 0;
      const ifd = t + u32(t + 4);
      if (ifd + 2 > b.length) return 1;
      for (let k = 0, n = u16(ifd); k < n; k++) {
        const e = ifd + 2 + k * 12;
        if (e + 10 > b.length) break;
        if (u16(e) === 0x0112) { const o = u16(e + 8); return o >= 1 && o <= 8 ? o : 1; }
      }
      return 1;
    }
    i += 2 + len;
  }
  return 1;
}

/** Carré central, redressé selon l'EXIF, réduit par moyenne de points (transparence posée sur du blanc). */
function squareSample({ w, h, orient, get }, size) {
  const side = Math.min(w, h), x0 = (w - side) / 2, y0 = (h - side) / 2;
  const n = Math.max(1, Math.min(6, Math.floor(side / size)));
  const map = [null, (u, v) => [u, v], (u, v) => [1 - u, v], (u, v) => [1 - u, 1 - v], (u, v) => [u, 1 - v],
    (u, v) => [v, u], (u, v) => [v, 1 - u], (u, v) => [1 - v, 1 - u], (u, v) => [1 - v, u]][orient] || ((u, v) => [u, v]);
  const out = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0;
      for (let sy = 0; sy < n; sy++) {
        for (let sx = 0; sx < n; sx++) {
          const [U, V] = map((x + (sx + 0.5) / n) / size, (y + (sy + 0.5) / n) / size);
          const px = Math.min(w - 1, Math.floor(x0 + U * side)), py = Math.min(h - 1, Math.floor(y0 + V * side));
          const [cr, cg, cb, ca] = get(px, py);
          const a = ca / 255;
          r += cr * a + 255 * (1 - a); g += cg * a + 255 * (1 - a); b += cb * a + 255 * (1 - a);
        }
      }
      const o = (y * size + x) * 4, k = n * n;
      out[o] = r / k; out[o + 1] = g / k; out[o + 2] = b / k; out[o + 3] = 255;
    }
  }
  return out;
}

/** Image d'une seule couleur (lecture bloquée par le navigateur) : impossible pour une vraie photo. */
async function blank(src, size) {
  try {
    let g = src;
    if (typeof src === 'string') {
      const img = new Image();
      img.src = src;
      await img.decode();
      const cv = document.createElement('canvas');
      cv.width = cv.height = size;
      g = cv.getContext('2d');
      g.drawImage(img, 0, 0, size, size);
    }
    const d = g.getImageData(0, 0, size, size).data;
    for (let i = 4; i < d.length; i += 4) if (Math.abs(d[i] - d[0]) + Math.abs(d[i + 1] - d[1]) + Math.abs(d[i + 2] - d[2]) > 12) return false;
    return true;
  } catch { return true; }
}

/** Recadrage bloqué : la photo d'origine telle quelle si elle est assez légère (et lisible), sinon une explication. */
async function original(file) {
  if (HEIC.test(file.type || file.name)) throw new Error(HEIC_MSG);
  if (/^image\/(jpeg|png|webp)$/.test(file.type) && file.size < 100_000) {
    const url = await new Promise((ok, ko) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = ko; r.readAsDataURL(file); });
    const img = new Image();
    img.src = url;
    if (!(await img.decode().then(() => true, () => false))) throw new Error(UNREADABLE);
    if (safePhoto(url)) return url;
  }
  throw new Error('Ton navigateur brouille les images (protection anti-pistage). Choisis une photo JPG ou PNG, ou désactive la protection pour ce site (bouclier à gauche de l’adresse).');
}

/** Ouvre le choix d'une image et renvoie la photo prête (ou null si annulé). prepare : carré (logos) ou widePhoto. */
export function pickPhoto(prepare = squarePhoto) {
  return new Promise((resolve, reject) => {
    // Le champ est mis dans la page : détaché, certains navigateurs (Safari iOS, Chrome après un
    // ramasse-miettes pendant que la fenêtre de choix est ouverte) ne préviennent jamais du choix.
    document.getElementById('photo-input')?.remove();
    const input = document.createElement('input');
    input.type = 'file';
    input.id = 'photo-input';
    input.accept = 'image/*';
    input.hidden = true;
    input.tabIndex = -1;
    const end = () => input.remove();
    input.onchange = () => {
      const f = input.files[0];
      end();
      if (!f) return resolve(null);
      prepare(f).then(resolve, reject);
    };
    input.oncancel = () => { end(); resolve(null); };
    document.body.appendChild(input);
    input.click();
  });
}

export const photoImg = (url) => `<img class="logo-photo" src="${safePhoto(url)}" alt="" draggable="false" />`;

const CAM = '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>';
export const CAM_ICON = `<svg viewBox="0 0 24 24">${CAM}</svg>`;

/** Petit menu « Changer la photo / Retirer la photo » sous un bouton. Renvoie 'photo', 'nophoto' ou null. */
export function photoMenu(anchor) {
  document.getElementById('photo-pop')?.remove();
  return new Promise((resolve) => {
    const pop = document.createElement('div');
    pop.id = 'photo-pop';
    pop.className = 'recent-pop spc-pop photo-pop';
    pop.setAttribute('role', 'menu');
    pop.innerHTML = `<button type="button" role="menuitem" data-ph="photo"><svg viewBox="0 0 24 24">${CAM}</svg>Changer la photo</button>`
      + `<button type="button" role="menuitem" data-ph="nophoto" class="danger"><svg viewBox="0 0 24 24">${CAM}<path d="M3 3l18 18"/></svg>Retirer la photo</button>`;
    document.body.appendChild(pop);
    const r = anchor.getBoundingClientRect();
    pop.style.top = `${Math.min(innerHeight - pop.offsetHeight - 12, r.bottom + 6)}px`;
    pop.style.left = `${Math.max(12, Math.min(innerWidth - pop.offsetWidth - 12, r.left))}px`;
    const done = (v) => { pop.remove(); document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', key, true); resolve(v); };
    const outside = (e) => { if (!pop.contains(e.target)) done(null); };
    const key = (e) => {
      const items = [...pop.querySelectorAll('[role="menuitem"]')];
      if (e.key === 'Escape') { e.preventDefault(); done(null); anchor.focus(); }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); items[(items.indexOf(document.activeElement) + 1) % 2].focus(); }
    };
    setTimeout(() => { document.addEventListener('pointerdown', outside, true); document.addEventListener('keydown', key, true); });
    pop.onclick = (e) => { const v = e.target.closest('[data-ph]')?.dataset.ph; if (v) done(v); };
    pop.querySelector('button').focus();
  });
}
