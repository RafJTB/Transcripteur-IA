// Photos des logos (espaces partagés, réunions) : petite image carrée, gardée en texte (data:image/…).

export const PHOTO_SIZE = 128;
const MAX_CHARS = 150_000; // ≈ 110 Ko : bien au-dessus d'une photo 128 px compressée (10 à 30 Ko)

/** Une photo n'est affichée que si c'est vraiment une petite image (elle peut venir d'un autre membre). */
export function safePhoto(url) {
  return typeof url === 'string' && url.length <= MAX_CHARS && /^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/]+=*$/.test(url) ? url : null;
}

const HEIC = /hei[cf]/i;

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
    throw new Error(HEIC.test(file.type || file.name) ? 'Photo au format HEIC (iPhone) : ce navigateur ne sait pas la lire. Choisis une photo JPG ou PNG.' : 'Image illisible : choisis une photo JPG, PNG ou WebP.');
  } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
}

/** Recadre au centre en carré et compresse (WebP, sinon JPEG). */
export async function squarePhoto(file, size = PHOTO_SIZE) {
  if (!file?.type?.startsWith('image/') && !HEIC.test(file?.name || '')) throw new Error('Choisis une image (JPG, PNG, WebP…).');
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
  if (!safePhoto(url) || await blank(g, size) || await blank(url, size)) return original(file);
  return url;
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

/** Recadrage bloqué : la photo d'origine telle quelle si elle est assez légère, sinon une explication. */
async function original(file) {
  if (/^image\/(jpeg|png|webp)$/.test(file.type) && file.size < 100_000) {
    const url = await new Promise((ok, ko) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = ko; r.readAsDataURL(file); });
    if (safePhoto(url)) return url;
  }
  throw new Error('Ton navigateur bloque la lecture des images (protection anti-pistage de Firefox ou Brave). Autorise-la pour ce site, ou choisis une image de moins de 100 Ko.');
}

/** Ouvre le choix d'une image et renvoie la photo prête (ou null si annulé). */
export function pickPhoto() {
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
      squarePhoto(f).then(resolve, reject);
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
